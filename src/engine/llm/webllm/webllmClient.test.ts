import type { ChatCompletionChunk } from '@mlc-ai/web-llm';
import { describe, expect, it, vi } from 'vitest';
import {
  WebLLMClient,
  createWebLLMClient,
  type WebLLMChatEngine,
  type WebLLMProgressReport,
  type WebLLMWorkerLike,
} from './webllmClient';

function makeChunk(
  deltaContent: string,
  options?: { finishReason?: ChatCompletionChunk.Choice['finish_reason']; usage?: ChatCompletionChunk['usage'] },
): ChatCompletionChunk {
  return {
    id: 'chunk-1',
    object: 'chat.completion.chunk',
    created: 1_700_000_000,
    model: 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC',
    choices: [
      {
        index: 0,
        delta: { content: deltaContent, role: 'assistant' },
        finish_reason: options?.finishReason ?? null,
        logprobs: null,
      },
    ],
    ...(options?.usage ? { usage: options.usage } : {}),
  };
}

function makeMockEngine(
  streamFactory: () => AsyncIterable<ChatCompletionChunk>,
): {
  engine: WebLLMChatEngine;
  createSpy: ReturnType<typeof vi.fn>;
  interruptSpy: ReturnType<typeof vi.fn>;
  unloadSpy: ReturnType<typeof vi.fn>;
  worker: WebLLMWorkerLike;
  terminateSpy: ReturnType<typeof vi.fn>;
} {
  const createSpy = vi.fn().mockImplementation(async () => streamFactory());
  const interruptSpy = vi.fn();
  const unloadSpy = vi.fn().mockResolvedValue(undefined);
  const terminateSpy = vi.fn();

  return {
    engine: {
      chat: { completions: { create: createSpy } },
      interruptGenerate: interruptSpy,
      unload: unloadSpy,
    },
    createSpy,
    interruptSpy,
    unloadSpy,
    worker: { terminate: terminateSpy },
    terminateSpy,
  };
}

describe('WebLLMClient', () => {
  it('starts idle with no loaded model and rejects chat before loading', async () => {
    const client = createWebLLMClient();
    expect(client.mode).toBe('webllm');
    expect(client.getStatus()).toBe('idle');
    expect(client.getLoadedModelId()).toBeNull();

    await expect(
      client.streamChat({
        model: 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC',
        messages: [{ role: 'user', content: 'hi' }],
      }),
    ).rejects.toThrow(/no webllm model is loaded/i);
  });

  it('rejects loadModel cleanly when WebGPU is unsupported', async () => {
    const engineFactory = vi.fn();
    const client = new WebLLMClient({
      checkSupport: async () => ({ supported: false, reason: 'WebGPU unavailable' }),
      engineFactory,
    });

    await expect(client.loadModel('Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC')).rejects.toThrow(
      'WebGPU unavailable',
    );
    expect(engineFactory).not.toHaveBeenCalled();
    expect(client.getStatus()).toBe('error');
    expect(client.getLoadedModelId()).toBeNull();
  });

  it('loads a model with progress clamping, streams tokens + usage, and unloads cleanly', async () => {
    const { engine, createSpy, unloadSpy, worker, terminateSpy } = makeMockEngine(async function* () {
      yield makeChunk('Hello ');
      yield makeChunk('world!');
      yield {
        id: 'chunk-final',
        object: 'chat.completion.chunk',
        created: 1_700_000_001,
        model: 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC',
        choices: [],
        usage: {
          prompt_tokens: 42,
          completion_tokens: 2,
          total_tokens: 44,
          extra: {
            e2e_latency_s: 0.25,
            prefill_tokens_per_s: 210,
            decode_tokens_per_s: 40,
            time_to_first_token_s: 0.2,
            time_per_output_token_s: 0.025,
          },
        },
      };
    });

    const progressReports: WebLLMProgressReport[] = [];
    const client = new WebLLMClient({
      checkSupport: async () => ({ supported: true, hasShaderF16: true }),
      engineFactory: async ({ onProgress }) => {
        onProgress({ progress: -0.2, timeElapsed: 100, text: 'Fetching manifest' });
        onProgress({ progress: 0.5, timeElapsed: 500, text: 'Downloading shards' });
        onProgress({ progress: 1.4, timeElapsed: 1200, text: 'Compiling shaders' });
        return { engine, worker };
      },
    });

    await client.loadModel('Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC', (report) => {
      progressReports.push(report);
    });

    expect(client.getStatus()).toBe('ready');
    expect(client.getLoadedModelId()).toBe('Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC');
    expect(progressReports.map((r) => r.progress)).toEqual([0, 0.5, 1]);

    const tokens: string[] = [];
    const result = await client.chat({
      model: 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC',
      messages: [
        { role: 'system', content: 'Be concise.' },
        { role: 'user', content: 'Greet me.' },
        { role: 'assistant', content: 'Sure.' },
        { role: 'tool', content: '{"ok":true}', tool_name: 'get_repo_map' },
      ],
      temperature: 0.2,
      format: 'json',
      onToken: (delta) => tokens.push(delta),
    });

    expect(createSpy).toHaveBeenCalledWith({
      messages: [
        { role: 'system', content: 'Be concise.' },
        { role: 'user', content: 'Greet me.' },
        { role: 'assistant', content: 'Sure.' },
        { role: 'tool', content: '{"ok":true}', tool_call_id: 'get_repo_map' },
      ],
      temperature: 0.2,
      stream: true,
      stream_options: { include_usage: true },
      response_format: { type: 'json_object' },
    });

    expect(tokens).toEqual(['Hello ', 'world!']);
    expect(result.content).toBe('Hello world!');
    expect(result.aborted).toBe(false);
    expect(result.promptEvalCount).toBe(42);
    expect(result.evalCount).toBe(2);
    expect(result.model).toBe('Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC');
    expect(client.getStatus()).toBe('ready');

    await client.unload();
    expect(unloadSpy).toHaveBeenCalledTimes(1);
    expect(terminateSpy).toHaveBeenCalledTimes(1);
    expect(client.getStatus()).toBe('idle');
    expect(client.getLoadedModelId()).toBeNull();
  });

  it('calls engine.interruptGenerate() immediately when AbortSignal aborts during streaming', async () => {
    const controller = new AbortController();
    let releaseSecondChunk: (() => void) | null = null;

    const { engine, interruptSpy } = makeMockEngine(async function* () {
      yield makeChunk('Part 1 ');
      await new Promise<void>((resolve) => {
        releaseSecondChunk = resolve;
      });
      yield makeChunk('Part 2');
    });

    const client = new WebLLMClient({
      checkSupport: async () => ({ supported: true }),
      engineFactory: async () => engine,
    });

    await client.loadModel('Qwen2.5-Coder-0.5B-Instruct-q4f16_1-MLC');

    const tokens: string[] = [];
    const streamPromise = client.streamChat({
      model: 'Qwen2.5-Coder-0.5B-Instruct-q4f16_1-MLC',
      messages: [{ role: 'user', content: 'Stream something long' }],
      signal: controller.signal,
      onToken: (delta) => {
        tokens.push(delta);
        controller.abort();
        // Verify interrupt fires synchronously on abort, before next chunk resolves
        expect(interruptSpy).toHaveBeenCalledTimes(1);
        releaseSecondChunk?.();
      },
    });

    const result = await streamPromise;
    expect(interruptSpy).toHaveBeenCalledTimes(1);
    expect(tokens).toEqual(['Part 1 ']);
    expect(result.content).toBe('Part 1 ');
    expect(result.aborted).toBe(true);
    expect(client.getStatus()).toBe('ready');
  });

  it('handles pre-aborted signals without calling completions.create', async () => {
    const controller = new AbortController();
    controller.abort();

    const { engine, createSpy, interruptSpy } = makeMockEngine(async function* () {
      yield makeChunk('never');
    });

    const client = new WebLLMClient({
      checkSupport: async () => ({ supported: true }),
      engineFactory: async () => engine,
    });
    await client.loadModel('Qwen2.5-Coder-0.5B-Instruct-q4f16_1-MLC');

    const result = await client.streamChat({
      model: 'Qwen2.5-Coder-0.5B-Instruct-q4f16_1-MLC',
      messages: [{ role: 'user', content: 'noop' }],
      signal: controller.signal,
    });

    expect(createSpy).not.toHaveBeenCalled();
    expect(interruptSpy).toHaveBeenCalledTimes(1);
    expect(result.aborted).toBe(true);
    expect(result.content).toBe('');
  });

  it('resets status to error when engineFactory fails and unloads previous model on reload', async () => {
    const first = makeMockEngine(async function* () {
      yield makeChunk('ok');
    });
    const second = makeMockEngine(async function* () {
      yield makeChunk('ok');
    });

    let call = 0;
    const client = new WebLLMClient({
      checkSupport: async () => ({ supported: true }),
      engineFactory: async () => {
        call += 1;
        if (call === 1) {
          return { engine: first.engine, worker: first.worker };
        }
        if (call === 2) {
          throw new Error('Shader compilation failed');
        }
        return { engine: second.engine, worker: second.worker };
      },
    });

    await client.loadModel('Qwen2.5-Coder-0.5B-Instruct-q4f16_1-MLC');
    expect(client.getLoadedModelId()).toBe('Qwen2.5-Coder-0.5B-Instruct-q4f16_1-MLC');

    await expect(client.loadModel('Llama-3.2-1B-Instruct-q4f16_1-MLC')).rejects.toThrow(
      'Shader compilation failed',
    );
    expect(first.unloadSpy).toHaveBeenCalledTimes(1);
    expect(first.terminateSpy).toHaveBeenCalledTimes(1);
    expect(client.getStatus()).toBe('error');
    expect(client.getLoadedModelId()).toBeNull();

    await client.loadModel('Llama-3.2-1B-Instruct-q4f16_1-MLC');
    expect(client.getStatus()).toBe('ready');
    expect(client.getLoadedModelId()).toBe('Llama-3.2-1B-Instruct-q4f16_1-MLC');
  });

  it('restores ready status when streaming throws a non-abort error', async () => {
    const { engine, createSpy } = makeMockEngine(async function* () {
      yield makeChunk('never');
    });
    createSpy.mockRejectedValueOnce(new Error('WebGPU device lost'));

    const client = new WebLLMClient({
      checkSupport: async () => ({ supported: true }),
      engineFactory: async () => engine,
    });
    await client.loadModel('Qwen2.5-Coder-0.5B-Instruct-q4f16_1-MLC');

    await expect(
      client.streamChat({
        model: 'Qwen2.5-Coder-0.5B-Instruct-q4f16_1-MLC',
        messages: [{ role: 'user', content: 'boom' }],
      }),
    ).rejects.toThrow('WebGPU device lost');
    expect(client.getStatus()).toBe('ready');
  });
});
