import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ingestSampleRepo } from '@/engine/ingestion';
import { createPhase1Pipeline } from '@/engine/pipeline';
import type { AnalysisWorkerRequest, AnalysisWorkerResponse } from '@/types';
import { createAnalysisClient } from './analysisClient';

const WASM_DIR = path.resolve(process.cwd(), 'public', 'wasm');

describe('analysisClient', () => {
  it('falls back to in-process Phase 1 pipeline when Worker is unavailable', async () => {
    const sample = await ingestSampleRepo('mini-api');
    const client = createAnalysisClient({
      disableWorker: true,
      fallbackPipeline: createPhase1Pipeline({ wasmOptions: { wasmDirPath: WASM_DIR } }),
    });
    const stages: string[] = [];

    const result = await client.indexRepository(
      {
        repoId: sample.repoId,
        name: sample.name,
        files: sample.files,
      },
      (event) => {
        stages.push(event.stage);
      },
    );

    expect(result.type).toBe('INDEX_RESULT');
    expect(result.index.repoId).toBe('sample:mini-api');
    expect(result.index.totalFiles).toBeGreaterThan(0);
    expect(stages).toContain('filtering');
    expect(stages).toContain('done');

    const treeOutput = await client.runTool(sample.repoId, 'list_directory_tree', {
      depth: 2,
    });
    expect(treeOutput.entries.length).toBeGreaterThan(0);

    client.dispose();
  });

  it('communicates over module Worker RPC, forwards wasmBaseUrl, and handles progress/results', async () => {
    const posted: AnalysisWorkerRequest[] = [];
    let workerOnMessage: ((event: MessageEvent<AnalysisWorkerResponse>) => void) | null = null;
    const terminate = vi.fn();

    const fakeWorker = {
      postMessage(msg: AnalysisWorkerRequest) {
        posted.push(msg);
        if (msg.type === 'INDEX_REPO') {
          queueMicrotask(() => {
            workerOnMessage?.({
              data: {
                type: 'PROGRESS',
                requestId: msg.requestId,
                stage: 'parsing',
                completed: 1,
                total: 2,
                currentFile: 'src/index.ts',
              },
            } as unknown as MessageEvent<AnalysisWorkerResponse>);
            workerOnMessage?.({
              data: {
                type: 'INDEX_RESULT',
                requestId: msg.requestId,
                reparsedFiles: 2,
                reusedFiles: 0,
                durationMs: 12,
                index: {
                  repoId: msg.repoId,
                  name: msg.name,
                  rootFingerprint: 'abc123',
                  indexedAt: 1000,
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
                },
              },
            } as unknown as MessageEvent<AnalysisWorkerResponse>);
          });
        } else if (msg.type === 'RUN_TOOL') {
          queueMicrotask(() => {
            workerOnMessage?.({
              data: {
                type: 'TOOL_RESULT',
                requestId: msg.requestId,
                tool: msg.tool,
                output: { entries: [] },
                durationMs: 3,
              },
            } as unknown as MessageEvent<AnalysisWorkerResponse>);
          });
        }
      },
      terminate,
      set onmessage(handler: ((event: MessageEvent<AnalysisWorkerResponse>) => void) | null) {
        workerOnMessage = handler;
      },
      get onmessage() {
        return workerOnMessage;
      },
      onerror: null,
    };

    const client = createAnalysisClient({
      workerFactory: () => fakeWorker as unknown as Worker,
    });
    const progressFiles: Array<string | undefined> = [];

    const result = await client.indexRepository(
      {
        repoId: 'r1',
        name: 'demo',
        files: [{ path: 'src/index.ts', content: 'export const x = 1;', sizeBytes: 19 }],
        wasmBaseUrl: '/subpath/',
      },
      (event) => {
        progressFiles.push(event.currentFile);
      },
    );

    expect(posted[0]?.type).toBe('INDEX_REPO');
    if (posted[0]?.type === 'INDEX_REPO') {
      expect(posted[0].wasmBaseUrl).toBe('/subpath/');
    }
    expect(progressFiles).toContain('src/index.ts');
    expect(result.index.repoId).toBe('r1');

    const toolRes = await client.runTool('r1', 'list_directory_tree', { depth: 1 });
    expect(toolRes).toEqual({ entries: [] });

    client.dispose();
    expect(terminate).toHaveBeenCalledTimes(1);
  });

  it('rejects pending requests cleanly when cancelled or disposed', async () => {
    let workerOnMessage: ((event: MessageEvent<AnalysisWorkerResponse>) => void) | null = null;
    const posted: AnalysisWorkerRequest[] = [];
    const fakeWorker = {
      postMessage(msg: AnalysisWorkerRequest) {
        posted.push(msg);
        if (msg.type === 'CANCEL') {
          queueMicrotask(() => {
            workerOnMessage?.({
              data: { type: 'CANCELLED', requestId: msg.requestId },
            } as MessageEvent<AnalysisWorkerResponse>);
          });
        }
      },
      terminate: vi.fn(),
      set onmessage(handler: ((event: MessageEvent<AnalysisWorkerResponse>) => void) | null) {
        workerOnMessage = handler;
      },
      get onmessage() {
        return workerOnMessage;
      },
      onerror: null,
    };

    const client = createAnalysisClient({
      workerFactory: () => fakeWorker as unknown as Worker,
    });
    const controller = new AbortController();
    const promise = client.indexRepository(
      {
        repoId: 'r2',
        name: 'cancel-test',
        files: [],
        signal: controller.signal,
      },
    );

    controller.abort();
    await expect(promise).rejects.toThrow(/cancel/i);
    expect(posted.some((m) => m.type === 'CANCEL')).toBe(true);

    client.dispose();
  });
});
