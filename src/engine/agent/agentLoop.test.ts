import { describe, expect, it } from 'vitest';
import { ReadOnlyToolExecutor } from '@/engine/tools';
import type { LlmChatProvider, StreamChatOptions, StreamChatResult } from '@/engine/llm';
import type { RepoIndex } from '@/types';
import { runVerifyAndExplainAgent, type AgentLoopEvent } from './index';

function buildFixture(): { index: RepoIndex; fileContents: Record<string, string> } {
  const fileContents: Record<string, string> = {
    'src/auth/jwt.ts': [
      'import { config } from "../config";',
      '',
      'export function verifyToken(token: string): boolean {',
      '  if (!token) return false;',
      '  return token.startsWith(config.prefix);',
      '}',
    ].join('\n'),
    'src/routes/login.ts': [
      'import { verifyToken } from "../auth/jwt";',
      '',
      'export function handleLogin(token: string): boolean {',
      '  return verifyToken(token);',
      '}',
    ].join('\n'),
    'src/config.ts': [
      'export const config = {',
      '  prefix: "tok_",',
      '};',
    ].join('\n'),
  };

  const index: RepoIndex = {
    repoId: 'repo:fixture',
    name: 'fixture',
    rootFingerprint: 'fp-fixture',
    indexedAt: 1000,
    totalFiles: 3,
    totalLines: 14,
    languageCounts: { typescript: 3 },
    frameworksDetected: [],
    files: {
      'src/auth/jwt.ts': {
        path: 'src/auth/jwt.ts',
        language: 'typescript',
        sizeBytes: fileContents['src/auth/jwt.ts']!.length,
        lineCount: 6,
        sha256: 'sha1',
        isTestFile: false,
        isEntryPoint: false,
        symbolIds: ['src/auth/jwt.ts::verifyToken::3'],
        exportNames: ['verifyToken'],
        importsRaw: ['../config'],
        fanIn: 1,
        fanOut: 1,
        hubScore: 0.8,
        maxFunctionComplexity: 2,
        skeletonText: 'export function verifyToken(token: string): boolean',
      },
      'src/routes/login.ts': {
        path: 'src/routes/login.ts',
        language: 'typescript',
        sizeBytes: fileContents['src/routes/login.ts']!.length,
        lineCount: 5,
        sha256: 'sha2',
        isTestFile: false,
        isEntryPoint: true,
        symbolIds: ['src/routes/login.ts::handleLogin::3'],
        exportNames: ['handleLogin'],
        importsRaw: ['../auth/jwt'],
        fanIn: 0,
        fanOut: 1,
        hubScore: 0.5,
        maxFunctionComplexity: 1,
        skeletonText: 'export function handleLogin(token: string): boolean',
      },
      'src/config.ts': {
        path: 'src/config.ts',
        language: 'typescript',
        sizeBytes: fileContents['src/config.ts']!.length,
        lineCount: 3,
        sha256: 'sha3',
        isTestFile: false,
        isEntryPoint: false,
        symbolIds: [],
        exportNames: ['config'],
        importsRaw: [],
        fanIn: 1,
        fanOut: 0,
        hubScore: 0.4,
        maxFunctionComplexity: 1,
        skeletonText: 'export const config',
      },
    },
    symbols: {
      'src/auth/jwt.ts::verifyToken::3': {
        id: 'src/auth/jwt.ts::verifyToken::3',
        filePath: 'src/auth/jwt.ts',
        name: 'verifyToken',
        kind: 'function',
        signature: 'export function verifyToken(token: string): boolean',
        exported: true,
        startLine: 3,
        endLine: 6,
        cyclomaticComplexity: 2,
      },
      'src/routes/login.ts::handleLogin::3': {
        id: 'src/routes/login.ts::handleLogin::3',
        filePath: 'src/routes/login.ts',
        name: 'handleLogin',
        kind: 'function',
        signature: 'export function handleLogin(token: string): boolean',
        exported: true,
        startLine: 3,
        endLine: 5,
        cyclomaticComplexity: 1,
      },
    },
    edges: [
      {
        fromPath: 'src/routes/login.ts',
        toPath: 'src/auth/jwt.ts',
        importedSymbols: ['verifyToken'],
        isTypeOnly: false,
        isCircularMember: false,
      },
      {
        fromPath: 'src/auth/jwt.ts',
        toPath: 'src/config.ts',
        importedSymbols: ['config'],
        isTypeOnly: false,
        isCircularMember: false,
      },
    ],
    circularCycles: [],
    subsystems: [],
    preScanFindings: [],
    externalDeps: [],
  };

  return { index, fileContents };
}

class ScriptedLlmProvider implements LlmChatProvider {
  readonly mode = 'ollama' as const;
  readonly calls: StreamChatOptions[] = [];
  private readonly responder: (
    callIndex: number,
    options: StreamChatOptions,
  ) => string | StreamChatResult | Promise<StreamChatResult>;

  constructor(
    responder: (
      callIndex: number,
      options: StreamChatOptions,
    ) => string | StreamChatResult | Promise<StreamChatResult>,
  ) {
    this.responder = responder;
  }

  async chat(options: StreamChatOptions): Promise<StreamChatResult> {
    const callIndex = this.calls.length;
    this.calls.push(options);
    const reply = await this.responder(callIndex, options);
    if (typeof reply === 'string') {
      options.onToken?.(reply);
      return {
        content: reply,
        durationMs: 5,
        aborted: false,
      };
    }
    return reply;
  }
}

describe('runVerifyAndExplainAgent', () => {
  it('emits checklist, runs multi-step tool loop, and returns verified citations', async () => {
    const { index, fileContents } = buildFixture();
    const executor = new ReadOnlyToolExecutor({ index, fileContents });
    const events: AgentLoopEvent[] = [];

    const responses = [
      JSON.stringify({
        checklist: ['Find verifyToken', 'Read implementation', 'Check dependents'],
        tool: { name: 'search_symbols', args: { query: 'verifyToken' } },
      }),
      JSON.stringify({
        tool: { name: 'read_file_lines', args: { filePath: 'src/auth/jwt.ts', startLine: 1, endLine: 6 } },
      }),
      JSON.stringify({
        tool: { name: 'get_dependents', args: { filePath: 'src/auth/jwt.ts', depth: 2 } },
      }),
      JSON.stringify({
        finalAnswer:
          '`verifyToken` is implemented in `src/auth/jwt.ts:L3-L6` and called by `handleLogin` at `src/routes/login.ts:L3-L5`.',
      }),
    ];

    const provider = new ScriptedLlmProvider((i) => responses[i] ?? '{}');

    const turn = await runVerifyAndExplainAgent({
      question: 'How does authentication work end to end?',
      index,
      toolExecutor: executor,
      llmProvider: provider,
      model: 'qwen2.5-coder:7b',
      mode: 'ollama',
      onEvent: (event) => events.push(event),
    });

    expect(turn.role).toBe('assistant');
    expect(turn.stopped).toBe(false);
    expect(turn.error).toBeUndefined();
    expect(turn.repairedOnce).toBe(false);
    expect(turn.checklist).toEqual(['Find verifyToken', 'Read implementation', 'Check dependents']);
    expect(turn.traceSteps.map((s) => s.tool)).toEqual([
      'get_repo_map',
      'search_symbols',
      'read_file_lines',
      'get_dependents',
    ]);
    expect(turn.traceSteps[2]?.linesRead).toBe(6);
    expect(turn.citationHealth).toMatchObject({
      total: 2,
      verified: 2,
      repaired: 0,
      unverified: 0,
    });
    expect(turn.totalTokens).toBeGreaterThan(0);
    expect(events[0]?.type).toBe('checklist');
    expect(events.some((e) => e.type === 'step_complete')).toBe(true);
    expect(events.some((e) => e.type === 'citation_health')).toBe(true);
    expect(events[events.length - 1]?.type).toBe('done');
  });

  it('enforces scopePath pinning across get_repo_map, grep_code, search_symbols, and find_references', async () => {
    const { index, fileContents } = buildFixture();
    const executor = new ReadOnlyToolExecutor({ index, fileContents });

    const responses = [
      JSON.stringify({
        tool: { name: 'search_symbols', args: { query: 'handleLogin' } },
      }),
      JSON.stringify({
        tool: { name: 'grep_code', args: { pattern: 'export', glob: '**/*.ts' } },
      }),
      JSON.stringify({
        tool: { name: 'find_references', args: { symbolName: 'verifyToken', scopePath: 'src' } },
      }),
      JSON.stringify({
        finalAnswer: 'Scoped check complete in `src/auth/jwt.ts:L3-L6`.',
      }),
    ];

    const provider = new ScriptedLlmProvider((i) => responses[i] ?? '{}');

    const turn = await runVerifyAndExplainAgent({
      question: 'Inspect auth only',
      index,
      toolExecutor: executor,
      llmProvider: provider,
      model: 'qwen2.5-coder:3b',
      mode: 'webllm',
      scopePath: 'src/auth',
    });

    // Initial repo map injected into prompt must only contain src/auth/jwt.ts
    const initialUserMsg = provider.calls[0]?.messages.find((m) => m.role === 'user')?.content ?? '';
    expect(initialUserMsg).toContain('src/auth/jwt.ts');
    expect(initialUserMsg).not.toContain('src/routes/login.ts');
    expect(initialUserMsg).not.toContain('src/config.ts');

    // Verify search_symbols / grep_code / find_references tool results excluded src/routes/login.ts
    const toolResultMessages = provider.calls
      .flatMap((c) => c.messages)
      .filter((m) => m.content.startsWith('[TOOL_RESULT:'));

    const searchResult = toolResultMessages.find((m) => m.content.includes('search_symbols'))?.content ?? '';
    expect(searchResult).not.toContain('src/routes/login.ts');

    const grepResult = toolResultMessages.find((m) => m.content.includes('grep_code'))?.content ?? '';
    expect(grepResult).toContain('src/auth/jwt.ts');
    expect(grepResult).not.toContain('src/routes/login.ts');
    expect(grepResult).not.toContain('src/config.ts');

    const refResult = toolResultMessages.find((m) => m.content.includes('find_references'))?.content ?? '';
    expect(refResult).toContain('src/auth/jwt.ts');
    expect(refResult).not.toContain('src/routes/login.ts');

    expect(turn.scopePath).toBe('src/auth');
  });

  it('retries malformed JSON once before recovering cleanly', async () => {
    const { index, fileContents } = buildFixture();
    const executor = new ReadOnlyToolExecutor({ index, fileContents });
    const events: AgentLoopEvent[] = [];

    const responses = [
      'not valid json at all',
      JSON.stringify({
        finalAnswer: 'Recovered: `src/config.ts:L1-L3`.',
      }),
    ];
    const provider = new ScriptedLlmProvider((i) => responses[i] ?? '{}');

    const turn = await runVerifyAndExplainAgent({
      question: 'Where is config?',
      index,
      toolExecutor: executor,
      llmProvider: provider,
      model: 'qwen2.5-coder:3b',
      mode: 'ollama',
      onEvent: (e) => events.push(e),
    });

    expect(provider.calls).toHaveLength(2);
    expect(events.some((e) => e.type === 'repair_start' && e.reason === 'malformed_json')).toBe(true);
    expect(turn.error).toBeUndefined();
    expect(turn.citationHealth?.verified).toBe(1);
  });

  it('fails gracefully after exceeding max 1 malformed JSON retry', async () => {
    const { index, fileContents } = buildFixture();
    const executor = new ReadOnlyToolExecutor({ index, fileContents });
    const provider = new ScriptedLlmProvider(() => 'still broken {{{');

    const turn = await runVerifyAndExplainAgent({
      question: 'Broken model test',
      index,
      toolExecutor: executor,
      llmProvider: provider,
      model: 'qwen2.5-coder:1.5b',
      mode: 'ollama',
    });

    expect(provider.calls).toHaveLength(2);
    expect(turn.error).toBeDefined();
    expect(turn.stopped).toBe(false);
  });

  it('runs exactly 1 citation repair turn when draft contains an unverified citation', async () => {
    const { index, fileContents } = buildFixture();
    const executor = new ReadOnlyToolExecutor({ index, fileContents });
    const events: AgentLoopEvent[] = [];

    const responses = [
      JSON.stringify({
        finalAnswer: 'Auth lives in `src/auth/fakeFile.ts:L99-L105`.',
      }),
      JSON.stringify({
        finalAnswer: 'Auth lives in `src/auth/jwt.ts:L3-L6`.',
      }),
    ];
    const provider = new ScriptedLlmProvider((i) => responses[i] ?? '{}');

    const turn = await runVerifyAndExplainAgent({
      question: 'Where is auth?',
      index,
      toolExecutor: executor,
      llmProvider: provider,
      model: 'qwen2.5-coder:7b',
      mode: 'ollama',
      onEvent: (e) => events.push(e),
    });

    expect(provider.calls).toHaveLength(2);
    expect(turn.repairedOnce).toBe(true);
    expect(
      events.some((e) => e.type === 'repair_start' && e.reason === 'citation_verification'),
    ).toBe(true);
    expect(turn.citationHealth).toMatchObject({
      total: 1,
      verified: 1,
      repaired: 0,
      unverified: 0,
    });
    expect(turn.content).toContain('src/auth/jwt.ts:L3-L6');
  });

  it('aborts cleanly mid-loop and preserves all completed trace steps', async () => {
    const { index, fileContents } = buildFixture();
    const executor = new ReadOnlyToolExecutor({ index, fileContents });
    const controller = new AbortController();

    const provider = new ScriptedLlmProvider((callIndex) => {
      if (callIndex === 0) {
        return JSON.stringify({
          checklist: ['Step A', 'Step B'],
          tool: { name: 'search_symbols', args: { query: 'verifyToken' } },
        });
      }
      controller.abort();
      return {
        content: '',
        aborted: true,
        durationMs: 3,
      };
    });

    const turn = await runVerifyAndExplainAgent({
      question: 'Cancel me',
      index,
      toolExecutor: executor,
      llmProvider: provider,
      model: 'qwen2.5-coder:7b',
      mode: 'ollama',
      signal: controller.signal,
    });

    expect(turn.stopped).toBe(true);
    expect(turn.traceSteps.map((s) => s.tool)).toEqual(['get_repo_map', 'search_symbols']);
    expect(turn.checklist).toEqual(['Step A', 'Step B']);
  });

  it('triggers final synthesis when maxSteps is reached and recovers from tool errors', async () => {
    const { index, fileContents } = buildFixture();
    const executor = new ReadOnlyToolExecutor({ index, fileContents });

    const provider = new ScriptedLlmProvider((callIndex) => {
      if (callIndex === 0) {
        return JSON.stringify({
          tool: { name: 'read_file_lines', args: { filePath: 'src/missing.ts', startLine: 1, endLine: 5 } },
        });
      }
      if (callIndex === 1) {
        return JSON.stringify({
          tool: { name: 'read_file_lines', args: { filePath: 'src/auth/jwt.ts', startLine: 1, endLine: 6 } },
        });
      }
      return JSON.stringify({
        finalAnswer: 'Synthesized from budget limit: `src/auth/jwt.ts:L3-L6`.',
      });
    });

    const turn = await runVerifyAndExplainAgent({
      question: 'Synthesize after 2 steps',
      index,
      toolExecutor: executor,
      llmProvider: provider,
      model: 'qwen2.5-coder:3b',
      mode: 'webllm',
      budgetOverrides: { maxSteps: 2 },
    });

    expect(provider.calls).toHaveLength(3);
    expect(turn.traceSteps[1]?.error).toMatch(/not found/i);
    expect(turn.traceSteps[2]?.linesRead).toBe(6);
    expect(turn.citationHealth?.verified).toBe(1);
    expect(turn.content).toContain('Synthesized from budget limit');
  });

  it('stops cleanly on evidence token ceiling without overflowing tracker', async () => {
    const { index, fileContents } = buildFixture();
    const executor = new ReadOnlyToolExecutor({ index, fileContents });

    const provider = new ScriptedLlmProvider((callIndex) => {
      if (callIndex === 0) {
        return JSON.stringify({
          tool: { name: 'read_file_lines', args: { filePath: 'src/auth/jwt.ts', startLine: 1, endLine: 6 } },
        });
      }
      return JSON.stringify({
        finalAnswer: 'Bounded answer: `src/auth/jwt.ts:L3-L6`.',
      });
    });

    const turn = await runVerifyAndExplainAgent({
      question: 'Tiny token budget',
      index,
      toolExecutor: executor,
      llmProvider: provider,
      model: 'qwen2.5-coder:1.5b',
      mode: 'webllm',
      budgetOverrides: { maxEvidenceTokens: 5 },
    });

    expect(provider.calls).toHaveLength(2);
    expect(turn.error).toBeUndefined();
    expect(turn.citationHealth?.verified).toBe(1);
  });

  it('routes planner tool steps to plannerModel and final synthesis to synthesizerModel in dual-model mode', async () => {
    const { index, fileContents } = buildFixture();
    const executor = new ReadOnlyToolExecutor({ index, fileContents });

    const provider = new ScriptedLlmProvider((callIndex, opts) => {
      if (callIndex === 0) {
        return {
          content: JSON.stringify({
            checklist: ['Inspect jwt.ts'],
            tool: { name: 'read_file_lines', args: { filePath: 'src/auth/jwt.ts', startLine: 1, endLine: 6 } },
          }),
          model: opts.model,
          durationMs: 5,
          aborted: false,
        };
      }
      if (callIndex === 1) {
        return {
          content: JSON.stringify({
            finalAnswer: 'Planner draft: `verifyToken` is at `src/auth/jwt.ts:L3-L6`.',
          }),
          model: opts.model,
          durationMs: 5,
          aborted: false,
        };
      }
      return {
        content: JSON.stringify({
          finalAnswer: 'Synthesized answer: `verifyToken` lives in `src/auth/jwt.ts:L3-L6`.',
        }),
        model: opts.model,
        durationMs: 8,
        aborted: false,
      };
    });

    const turn = await runVerifyAndExplainAgent({
      question: 'How does verifyToken work?',
      index,
      toolExecutor: executor,
      llmProvider: provider,
      model: 'qwen2.5-coder:7b',
      plannerModel: 'qwen2.5-coder:3b',
      synthesizerModel: 'qwen2.5-coder:7b',
      mode: 'ollama',
    });

    expect(provider.calls.map((c) => c.model)).toEqual([
      'qwen2.5-coder:3b',
      'qwen2.5-coder:3b',
      'qwen2.5-coder:7b',
    ]);
    expect(turn.traceSteps[0]?.modelUsed).toBe('qwen2.5-coder:3b');
    expect(turn.traceSteps[1]?.modelUsed).toBe('qwen2.5-coder:3b');
    expect(turn.modelUsed).toBe('qwen2.5-coder:7b');
    expect(turn.content).toContain('Synthesized answer');
    expect(turn.citationHealth?.verified).toBe(1);
  });

  it('honors skeletonFirst=false and strictVerification=false budget toggles', async () => {
    const { index, fileContents } = buildFixture();
    const executor = new ReadOnlyToolExecutor({ index, fileContents });

    const provider = new ScriptedLlmProvider(() =>
      JSON.stringify({
        finalAnswer: 'Unverified ref `src/missing/phantom.ts:L1-L2`.',
      }),
    );

    const turn = await runVerifyAndExplainAgent({
      question: 'Direct check',
      index,
      toolExecutor: executor,
      llmProvider: provider,
      model: 'qwen2.5-coder:3b',
      mode: 'ollama',
      skeletonFirst: false,
      strictVerification: false,
    });

    expect(turn.traceSteps.some((s) => s.tool === 'get_repo_map')).toBe(false);
    expect(provider.calls).toHaveLength(1);
    expect(turn.repairedOnce).toBe(false);
    expect(turn.citationHealth?.unverified).toBe(1);
  });

  it('accounts for initial get_repo_map tokens against the evidence token budget', async () => {
    const { index, fileContents } = buildFixture();
    const executor = new ReadOnlyToolExecutor({ index, fileContents });
    const mapPreview = await executor.executeTool('get_repo_map', { maxTokens: 800 });
    const readPreview = await executor.executeTool('read_file_lines', {
      filePath: 'src/auth/jwt.ts',
      startLine: 1,
      endLine: 6,
    });
    const mapTokens = Math.ceil(mapPreview.output.mapText.length / 4);
    const readTokens = Math.ceil(JSON.stringify(readPreview.output).length / 4);
    // Budget comfortably fits read_file_lines alone, but NOT mapTokens + readTokens together
    const tightBudget = readTokens + Math.floor(mapTokens / 2);

    const provider = new ScriptedLlmProvider((callIndex) => {
      if (callIndex === 0) {
        return JSON.stringify({
          tool: { name: 'read_file_lines', args: { filePath: 'src/auth/jwt.ts', startLine: 1, endLine: 6 } },
        });
      }
      return JSON.stringify({
        finalAnswer: 'Verified `src/auth/jwt.ts:L3-L6`.',
      });
    });

    const turn = await runVerifyAndExplainAgent({
      question: 'Check evidence budget accounting',
      index,
      toolExecutor: executor,
      llmProvider: provider,
      model: 'qwen2.5-coder:3b',
      mode: 'webllm',
      budgetOverrides: { maxEvidenceTokens: tightBudget },
    });

    const mapStep = turn.traceSteps.find((s) => s.tool === 'get_repo_map');
    const readStep = turn.traceSteps.find((s) => s.tool === 'read_file_lines');
    expect(mapStep).toBeDefined();
    expect(readStep).toBeDefined();
    const secondCallUserMsg = provider.calls[1]?.messages.find((m) =>
      m.content.includes('[TOOL_RESULT: read_file_lines]'),
    );
    expect(secondCallUserMsg?.content).toContain('truncated to stay within evidence token budget');
  });

  it('hands off to synthesizerModel even on direct planner answers after repo map and keeps planner attribution if synthesizer returns malformed JSON', async () => {
    const { index, fileContents } = buildFixture();
    const executor = new ReadOnlyToolExecutor({ index, fileContents });

    // Case 1: Planner answers directly after skeleton-first get_repo_map -> synthesizer still runs
    const provider1 = new ScriptedLlmProvider((callIndex, opts) => {
      if (callIndex === 0) {
        return {
          content: JSON.stringify({
            finalAnswer: 'Planner direct draft: `src/auth/jwt.ts:L3-L6`.',
          }),
          model: opts.model,
          durationMs: 4,
          aborted: false,
        };
      }
      return {
        content: JSON.stringify({
          finalAnswer: 'Synthesizer polished answer: `src/auth/jwt.ts:L3-L6`.',
        }),
        model: opts.model,
        durationMs: 6,
        aborted: false,
      };
    });

    const turn1 = await runVerifyAndExplainAgent({
      question: 'Direct planner answer with dual-model',
      index,
      toolExecutor: executor,
      llmProvider: provider1,
      model: 'qwen2.5-coder:7b',
      plannerModel: 'qwen2.5-coder:3b',
      synthesizerModel: 'qwen2.5-coder:7b',
      mode: 'ollama',
    });

    expect(provider1.calls.map((c) => c.model)).toEqual(['qwen2.5-coder:3b', 'qwen2.5-coder:7b']);
    expect(turn1.modelUsed).toBe('qwen2.5-coder:7b');
    expect(turn1.content).toContain('Synthesizer polished answer');

    // Case 2: Synthesizer returns malformed JSON -> fallback keeps planner draft AND planner model attribution
    const provider2 = new ScriptedLlmProvider((callIndex, opts) => {
      if (callIndex === 0) {
        return {
          content: JSON.stringify({
            finalAnswer: 'Planner grounded draft: `src/auth/jwt.ts:L3-L6`.',
          }),
          model: opts.model,
          durationMs: 4,
          aborted: false,
        };
      }
      return {
        content: 'NOT VALID JSON {{{',
        model: opts.model,
        durationMs: 4,
        aborted: false,
      };
    });

    const turn2 = await runVerifyAndExplainAgent({
      question: 'Malformed synthesizer output test',
      index,
      toolExecutor: executor,
      llmProvider: provider2,
      model: 'qwen2.5-coder:7b',
      plannerModel: 'qwen2.5-coder:3b',
      synthesizerModel: 'qwen2.5-coder:7b',
      mode: 'ollama',
    });

    expect(turn2.content).toContain('Planner grounded draft');
    expect(turn2.modelUsed).toBe('qwen2.5-coder:3b');
  });

  it('over-fetches search_symbols and filters get_prescan_findings when scopePath is pinned', async () => {
    const { index, fileContents } = buildFixture();
    // Add an out-of-scope symbol that ranks ahead of the in-scope symbol and out-of-scope pre-scan findings
    index.symbols['src/routes/orders.ts::verifyToken'] = {
      id: 'src/routes/orders.ts::verifyToken',
      name: 'verifyToken',
      kind: 'function',
      filePath: 'src/routes/orders.ts',
      startLine: 1,
      endLine: 3,
      signature: 'export function verifyToken()',
      exported: true,
      cyclomaticComplexity: 1,
    };
    index.preScanFindings = [
      {
        id: 'f-orders',
        ruleId: 'SEC-001',
        category: 'security',
        severity: 'high',
        filePath: 'src/routes/orders.ts',
        startLine: 1,
        endLine: 1,
        snippet: 'orders',
        message: 'Out of scope finding',
        triageStatus: 'pending',
      },
      {
        id: 'f-jwt',
        ruleId: 'SEC-002',
        category: 'security',
        severity: 'medium',
        filePath: 'src/auth/jwt.ts',
        startLine: 3,
        endLine: 4,
        snippet: 'jwt',
        message: 'In scope finding',
        triageStatus: 'pending',
      },
    ];

    // Custom delegate returning out-of-scope match first so limit=1 without over-fetching misses src/auth/jwt.ts
    const executor = new ReadOnlyToolExecutor({
      index,
      fileContents,
      searchSymbolsDelegate: (input) => {
        const all = [
          {
            symbolId: 'src/routes/orders.ts::verifyToken',
            filePath: 'src/routes/orders.ts',
            name: 'verifyToken',
            kind: 'function' as const,
            signature: 'export function verifyToken()',
            startLine: 1,
            endLine: 3,
          },
          {
            symbolId: 'src/auth/jwt.ts::verifyToken',
            filePath: 'src/auth/jwt.ts',
            name: 'verifyToken',
            kind: 'function' as const,
            signature: 'export function verifyToken(token: string)',
            startLine: 3,
            endLine: 6,
          },
        ];
        return all.slice(0, input.limit ?? 20);
      },
    });

    const provider = new ScriptedLlmProvider((callIndex) => {
      if (callIndex === 0) {
        return JSON.stringify({
          tool: { name: 'search_symbols', args: { query: 'verifyToken', limit: 1 } },
        });
      }
      if (callIndex === 1) {
        return JSON.stringify({
          tool: { name: 'get_prescan_findings', args: {} },
        });
      }
      return JSON.stringify({
        finalAnswer: 'Scoped check `src/auth/jwt.ts:L3-L6`.',
      });
    });

    const turn = await runVerifyAndExplainAgent({
      question: 'Inspect auth findings and symbols',
      index,
      toolExecutor: executor,
      llmProvider: provider,
      model: 'qwen2.5-coder:7b',
      mode: 'ollama',
      scopePath: 'src/auth',
    });

    const searchToolMsg = provider.calls[1]?.messages.find((m) =>
      m.content.includes('[TOOL_RESULT: search_symbols]'),
    );
    expect(searchToolMsg?.content).toContain('src/auth/jwt.ts');
    expect(searchToolMsg?.content).not.toContain('src/routes/orders.ts');

    const findingsToolMsg = provider.calls[2]?.messages.find((m) =>
      m.content.includes('[TOOL_RESULT: get_prescan_findings]'),
    );
    expect(findingsToolMsg?.content).toContain('f-jwt');
    expect(findingsToolMsg?.content).not.toContain('f-orders');
    expect(turn.citationHealth?.verified).toBe(1);
  });
});
