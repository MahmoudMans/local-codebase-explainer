import { describe, expect, it } from 'vitest';
import type { AnalysisWorkerResponse, RepoIndex } from '@/types';
import {
  createAnalysisWorkerRuntime,
  type AnalysisPipelineAdapter,
} from './workerRuntime';

function makeEmptyIndex(repoId: string, name: string): RepoIndex {
  return {
    repoId,
    name,
    rootFingerprint: 'fp',
    indexedAt: 1,
    totalFiles: 0,
    totalLines: 0,
    languageCounts: {},
    frameworksDetected: [],
    files: {},
    symbols: {},
    edges: [],
    circularCycles: [],
    subsystems: [],
    preScanFindings: [],
    externalDeps: [],
  };
}

describe('createAnalysisWorkerRuntime', () => {
  it('dispatches INDEX_REPO, streams PROGRESS events, and emits INDEX_RESULT', async () => {
    const responses: AnalysisWorkerResponse[] = [];
    const adapter: AnalysisPipelineAdapter = {
      async indexRepo(req, ctx) {
        ctx.emitProgress('wasm_load', 0, 1);
        ctx.emitProgress('parsing', 1, 1, 'src/index.ts');
        return {
          index: makeEmptyIndex(req.repoId, req.name),
          reparsedFiles: 1,
          reusedFiles: 0,
        };
      },
      async runTool() {
        throw new Error('unused');
      },
    };

    const runtime = createAnalysisWorkerRuntime(adapter, (msg) => responses.push(msg));
    await runtime.handleMessage({
      type: 'INDEX_REPO',
      requestId: 'req-1',
      repoId: 'mini-api',
      name: 'mini-api',
      files: [],
    });

    expect(responses.map((r) => r.type)).toEqual(['PROGRESS', 'PROGRESS', 'INDEX_RESULT']);
    const result = responses[2];
    expect(result?.type).toBe('INDEX_RESULT');
    if (result?.type === 'INDEX_RESULT') {
      expect(result.reparsedFiles).toBe(1);
      expect(result.reusedFiles).toBe(0);
      expect(result.durationMs).toBeGreaterThanOrEqual(0);
    }
    expect(runtime.getActiveRequestIds()).toEqual([]);
  });

  it('dispatches RUN_TOOL and emits TOOL_RESULT or typed error codes', async () => {
    const responses: AnalysisWorkerResponse[] = [];
    const adapter: AnalysisPipelineAdapter = {
      async indexRepo() {
        throw new Error('unused');
      },
      async runTool(req) {
        if (req.tool === 'get_repo_map') {
          return { mapText: 'src/index.ts', includedFiles: 1, omittedFiles: 0 } as never;
        }
        throw Object.assign(new Error('Index not ready'), { code: 'INDEX_NOT_READY' as const });
      },
    };

    const runtime = createAnalysisWorkerRuntime(adapter, (msg) => responses.push(msg));
    await runtime.handleMessage({
      type: 'RUN_TOOL',
      requestId: 'tool-1',
      repoId: 'mini-api',
      tool: 'get_repo_map',
      args: { maxTokens: 800 },
    });
    await runtime.handleMessage({
      type: 'RUN_TOOL',
      requestId: 'tool-2',
      repoId: 'mini-api',
      tool: 'read_file_skeleton',
      args: { filePath: 'src/index.ts' },
    });

    expect(responses[0]).toMatchObject({
      type: 'TOOL_RESULT',
      requestId: 'tool-1',
      tool: 'get_repo_map',
      output: { mapText: 'src/index.ts', includedFiles: 1, omittedFiles: 0 },
    });
    expect(responses[1]).toMatchObject({
      type: 'ERROR',
      requestId: 'tool-2',
      code: 'INDEX_NOT_READY',
      message: 'Index not ready',
    });
  });

  it('supports CANCEL for in-flight requests and suppresses late results', async () => {
    const responses: AnalysisWorkerResponse[] = [];
    let release!: () => void;
    let sawAbort = false;

    const adapter: AnalysisPipelineAdapter = {
      async indexRepo(req, ctx) {
        await new Promise<void>((resolve) => {
          release = resolve;
          ctx.signal.addEventListener('abort', () => {
            sawAbort = true;
            resolve();
          });
        });
        return {
          index: makeEmptyIndex(req.repoId, req.name),
          reparsedFiles: 1,
          reusedFiles: 0,
        };
      },
      async runTool() {
        throw new Error('unused');
      },
    };

    const runtime = createAnalysisWorkerRuntime(adapter, (msg) => responses.push(msg));
    const pending = runtime.handleMessage({
      type: 'INDEX_REPO',
      requestId: 'req-cancel',
      repoId: 'mini-api',
      name: 'mini-api',
      files: [],
    });

    expect(runtime.getActiveRequestIds()).toEqual(['req-cancel']);
    await runtime.handleMessage({ type: 'CANCEL', requestId: 'req-cancel' });
    release();
    await pending;

    expect(sawAbort).toBe(true);
    expect(responses).toEqual([{ type: 'CANCELLED', requestId: 'req-cancel' }]);
    expect(runtime.getActiveRequestIds()).toEqual([]);
  });

  it('maps WASM load failures to WASM_LOAD_FAILED code', async () => {
    const responses: AnalysisWorkerResponse[] = [];
    const adapter: AnalysisPipelineAdapter = {
      async indexRepo() {
        throw new Error('Failed to load WASM grammar tree-sitter-python.wasm');
      },
      async runTool() {
        throw new Error('unused');
      },
    };

    const runtime = createAnalysisWorkerRuntime(adapter, (msg) => responses.push(msg));
    await runtime.handleMessage({
      type: 'INDEX_REPO',
      requestId: 'req-wasm-err',
      repoId: 'py-service',
      name: 'py-service',
      files: [],
    });

    expect(responses).toEqual([
      {
        type: 'ERROR',
        requestId: 'req-wasm-err',
        code: 'WASM_LOAD_FAILED',
        message: 'Failed to load WASM grammar tree-sitter-python.wasm',
      },
    ]);
  });

  it('handles CANCEL for unknown IDs, AbortError exceptions, and generic TOOL_ERROR codes', async () => {
    const responses: AnalysisWorkerResponse[] = [];
    const adapter: AnalysisPipelineAdapter = {
      async indexRepo() {
        throw new DOMException('Aborted', 'AbortError');
      },
      async runTool() {
        throw new Error('Bad grep pattern');
      },
    };

    const runtime = createAnalysisWorkerRuntime(adapter, (msg) => responses.push(msg));
    await runtime.handleMessage({ type: 'CANCEL', requestId: 'unknown-req' });
    await runtime.handleMessage({
      type: 'INDEX_REPO',
      requestId: 'abort-req',
      repoId: 'r1',
      name: 'r1',
      files: [],
    });
    await runtime.handleMessage({
      type: 'RUN_TOOL',
      requestId: 'bad-tool',
      repoId: 'r1',
      tool: 'grep_code',
      args: { pattern: '[' },
    });

    expect(responses).toEqual([
      { type: 'CANCELLED', requestId: 'unknown-req' },
      { type: 'CANCELLED', requestId: 'abort-req' },
      { type: 'ERROR', requestId: 'bad-tool', code: 'TOOL_ERROR', message: 'Bad grep pattern' },
    ]);
  });
});
