import { describe, expect, it, vi } from 'vitest';
import type { LlmChatProvider, StreamChatOptions, StreamChatResult } from '@/engine/llm';
import {
  createDualModelConfigFromTier,
  createRoleAwareProvider,
  resolveModelForRole,
  type DualModelRoutingConfig,
  type RoutedModelStepRecord,
} from './dualModelRouting';

function makeMockProvider(mode: LlmChatProvider['mode'] = 'ollama'): {
  provider: LlmChatProvider;
  calls: StreamChatOptions[];
} {
  const calls: StreamChatOptions[] = [];
  const provider: LlmChatProvider = {
    mode,
    async chat(options: StreamChatOptions): Promise<StreamChatResult> {
      calls.push(options);
      return {
        content: `reply-from-${options.model}`,
        durationMs: 12,
        aborted: false,
        promptEvalCount: 100,
        evalCount: 25,
      };
    },
  };
  return { provider, calls };
}

describe('dualModelRouting', () => {
  const routing: DualModelRoutingConfig = {
    enabled: true,
    plannerModel: 'qwen2.5-coder:3b',
    synthesizerModel: 'qwen2.5-coder:14b',
  };

  it('routes planner/triage to plannerModel and synthesis/patch to synthesizerModel when enabled', () => {
    expect(resolveModelForRole('planner', 'qwen2.5-coder:7b', routing)).toBe('qwen2.5-coder:3b');
    expect(resolveModelForRole('triage', 'qwen2.5-coder:7b', routing)).toBe('qwen2.5-coder:3b');
    expect(resolveModelForRole('synthesis', 'qwen2.5-coder:7b', routing)).toBe('qwen2.5-coder:14b');
    expect(resolveModelForRole('patch', 'qwen2.5-coder:7b', routing)).toBe('qwen2.5-coder:14b');
  });

  it('falls back to defaultModel when routing is disabled, omitted, or role model is blank', () => {
    expect(resolveModelForRole('planner', 'qwen2.5-coder:7b')).toBe('qwen2.5-coder:7b');
    expect(
      resolveModelForRole('planner', 'qwen2.5-coder:7b', { ...routing, enabled: false }),
    ).toBe('qwen2.5-coder:7b');
    expect(
      resolveModelForRole('synthesis', 'qwen2.5-coder:7b', {
        enabled: true,
        plannerModel: '  ',
        synthesizerModel: '',
      }),
    ).toBe('qwen2.5-coder:7b');
  });

  it('creates tier presets matching Blueprint Section 5 RAM recommendations', () => {
    expect(createDualModelConfigFromTier('8GB')).toEqual({
      enabled: true,
      plannerModel: 'qwen2.5-coder:1.5b',
      synthesizerModel: 'qwen2.5-coder:3b',
    });
    expect(createDualModelConfigFromTier('16GB')).toEqual({
      enabled: true,
      plannerModel: 'qwen2.5-coder:3b',
      synthesizerModel: 'qwen2.5-coder:7b',
    });
    expect(createDualModelConfigFromTier('32GB+')).toEqual({
      enabled: true,
      plannerModel: 'qwen2.5-coder:3b',
      synthesizerModel: 'qwen2.5-coder:14b',
    });
  });

  it('wraps a base provider to route by role and record modelUsed on every step', async () => {
    const { provider, calls } = makeMockProvider('ollama');
    const onModelUsed = vi.fn<(record: RoutedModelStepRecord) => void>();

    const routed = createRoleAwareProvider(provider, 'qwen2.5-coder:7b', routing, {
      onModelUsed,
    });

    const r1 = await routed.forRole('planner').chat({
      model: 'ignored-default',
      messages: [{ role: 'user', content: 'Plan investigation' }],
    });
    const r2 = await routed.forRole('triage').chat({
      model: 'ignored-default',
      messages: [{ role: 'user', content: 'Triage finding' }],
    });
    const r3 = await routed.forRole('synthesis').chat({
      model: 'ignored-default',
      messages: [{ role: 'user', content: 'Synthesize answer' }],
    });
    const r4 = await routed.chat({
      model: 'ignored-default',
      messages: [{ role: 'user', content: 'Direct default call' }],
    });

    expect(calls.map((c) => c.model)).toEqual([
      'qwen2.5-coder:3b',
      'qwen2.5-coder:3b',
      'qwen2.5-coder:14b',
      'qwen2.5-coder:14b',
    ]);
    expect([r1.model, r2.model, r3.model, r4.model]).toEqual([
      'qwen2.5-coder:3b',
      'qwen2.5-coder:3b',
      'qwen2.5-coder:14b',
      'qwen2.5-coder:14b',
    ]);

    expect(routed.getRecordedSteps()).toHaveLength(4);
    expect(routed.getRecordedSteps().map((s) => ({ role: s.role, modelUsed: s.modelUsed }))).toEqual([
      { role: 'planner', modelUsed: 'qwen2.5-coder:3b' },
      { role: 'triage', modelUsed: 'qwen2.5-coder:3b' },
      { role: 'synthesis', modelUsed: 'qwen2.5-coder:14b' },
      { role: 'synthesis', modelUsed: 'qwen2.5-coder:14b' },
    ]);
    expect(onModelUsed).toHaveBeenCalledTimes(4);

    routed.clearRecordedSteps();
    expect(routed.getRecordedSteps()).toHaveLength(0);
  });

  it('uses options.model when routing is disabled on a direct chat call', async () => {
    const { provider, calls } = makeMockProvider('ollama');
    const routed = createRoleAwareProvider(provider, 'qwen2.5-coder:7b', {
      ...routing,
      enabled: false,
    });

    const result = await routed.chat({
      model: 'custom-model:7b',
      messages: [{ role: 'user', content: 'Hello' }],
    });
    expect(calls[0]?.model).toBe('custom-model:7b');
    expect(result.model).toBe('custom-model:7b');
  });
});
