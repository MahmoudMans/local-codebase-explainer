import type {
  AnalysisIndexFilterOptions,
  AnalysisIndexResultEvent,
  AnalysisProgressEvent,
  AnalysisWorkerRequest,
  AnalysisWorkerResponse,
  RawRepoFile,
  RepoIndex,
  ToolInputMap,
  ToolName,
  ToolOutputMap,
} from '@/types';
import { createAnalysisWorkerRuntime, type AnalysisPipelineAdapter, type AnalysisWorkerRuntime } from './workerRuntime';

export interface IndexRepositoryParams {
  repoId: string;
  name: string;
  files: RawRepoFile[];
  previousIndex?: RepoIndex;
  wasmBaseUrl?: string;
  filterOptions?: AnalysisIndexFilterOptions;
  signal?: AbortSignal;
}

export interface AnalysisClient {
  readonly isWorkerBacked: boolean;
  indexRepository(
    params: IndexRepositoryParams,
    onProgress?: (event: AnalysisProgressEvent) => void,
  ): Promise<AnalysisIndexResultEvent>;
  runTool<T extends ToolName>(
    repoId: string,
    tool: T,
    args: ToolInputMap[T],
    signal?: AbortSignal,
  ): Promise<ToolOutputMap[T]>;
  cancel(requestId: string): void;
  dispose(): void;
}

export interface CreateAnalysisClientOptions {
  /** Force in-process Phase 1 pipeline fallback even when `Worker` exists. */
  disableWorker?: boolean;
  /** Optional custom worker factory for deterministic RPC tests. */
  workerFactory?: () => Worker;
  /** Optional pipeline adapter used in non-Worker fallback mode (e.g. tests passing `wasmDirPath`). */
  fallbackPipeline?: AnalysisPipelineAdapter;
  /** Default `wasmBaseUrl` passed to `INDEX_REPO` requests (defaults to `import.meta.env.BASE_URL`). */
  defaultWasmBaseUrl?: string;
}

interface PendingRequest {
  resolve: (response: AnalysisWorkerResponse) => void;
  reject: (error: Error) => void;
  onProgress?: (event: AnalysisProgressEvent) => void;
  cleanupAbort?: () => void;
}

let requestCounter = 0;

function nextRequestId(): string {
  requestCounter += 1;
  return `req-${Date.now()}-${requestCounter}`;
}

function getDefaultBaseUrl(): string {
  if (typeof import.meta !== 'undefined' && import.meta.env && typeof import.meta.env.BASE_URL === 'string') {
    return import.meta.env.BASE_URL;
  }
  return '/';
}

function createAbortError(message = 'Analysis cancelled'): Error & { code: 'CANCELLED' } {
  const error = new Error(message) as Error & { code: 'CANCELLED' };
  error.name = 'AbortError';
  error.code = 'CANCELLED';
  return error;
}

/**
 * Typed RPC client for Worker 1 (`analysis.worker.ts`) with automatic fallback to
 * the in-process Phase 1 pipeline when `Worker` is unavailable (e.g. jsdom/Node tests).
 */
export function createAnalysisClient(options: CreateAnalysisClientOptions = {}): AnalysisClient {
  const defaultWasmBaseUrl = options.defaultWasmBaseUrl ?? getDefaultBaseUrl();
  const pending = new Map<string, PendingRequest>();

  let worker: Worker | null = null;
  let fallbackRuntimePromise: Promise<AnalysisWorkerRuntime> | null = null;
  let disposed = false;

  const shouldUseWorker =
    !options.disableWorker &&
    (typeof options.workerFactory === 'function' || typeof Worker !== 'undefined');

  function rejectPending(requestId: string, error: Error): void {
    const entry = pending.get(requestId);
    if (!entry) {
      return;
    }
    pending.delete(requestId);
    entry.cleanupAbort?.();
    entry.reject(error);
  }

  function handleResponse(response: AnalysisWorkerResponse): void {
    const entry = pending.get(response.requestId);
    if (!entry) {
      return;
    }

    if (response.type === 'PROGRESS') {
      entry.onProgress?.(response);
      return;
    }

    pending.delete(response.requestId);
    entry.cleanupAbort?.();

    if (response.type === 'ERROR') {
      const error = new Error(response.message) as Error & { code?: string };
      if (response.code) {
        error.code = response.code;
      }
      entry.reject(error);
      return;
    }

    if (response.type === 'CANCELLED') {
      entry.reject(createAbortError('Analysis cancelled'));
      return;
    }

    entry.resolve(response);
  }

  function ensureWorker(): Worker {
    if (!worker) {
      worker = options.workerFactory
        ? options.workerFactory()
        : new Worker(new URL('./analysis.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent<AnalysisWorkerResponse>) => {
        handleResponse(event.data);
      };
      worker.onerror = (event: ErrorEvent) => {
        const message = event.message || 'Analysis worker encountered an unexpected error';
        const ids = [...pending.keys()];
        for (const id of ids) {
          rejectPending(id, new Error(message));
        }
      };
    }
    return worker;
  }

  async function ensureFallbackRuntime(): Promise<AnalysisWorkerRuntime> {
    if (!fallbackRuntimePromise) {
      fallbackRuntimePromise = (
        options.fallbackPipeline
          ? Promise.resolve(options.fallbackPipeline)
          : import('@/engine/pipeline').then((mod) => mod.createPhase1Pipeline())
      ).then((pipeline) =>
        createAnalysisWorkerRuntime(pipeline, (response) => {
          handleResponse(response);
        }),
      );
    }
    return fallbackRuntimePromise;
  }

  function send(request: AnalysisWorkerRequest): void {
    if (shouldUseWorker) {
      ensureWorker().postMessage(request);
      return;
    }
    void ensureFallbackRuntime().then(
      (runtime) => runtime.handleMessage(request),
      (err: unknown) => {
        rejectPending(
          request.requestId,
          err instanceof Error ? err : new Error('Failed to initialize analysis fallback runtime'),
        );
      },
    );
  }

  function cancel(requestId: string): void {
    if (!pending.has(requestId) || disposed) {
      return;
    }
    send({ type: 'CANCEL', requestId });
  }

  function dispatch(
    request: AnalysisWorkerRequest,
    signal?: AbortSignal,
    onProgress?: (event: AnalysisProgressEvent) => void,
  ): Promise<AnalysisWorkerResponse> {
    if (disposed) {
      return Promise.reject(new Error('Analysis client has been disposed'));
    }
    if (signal?.aborted) {
      return Promise.reject(createAbortError('Analysis cancelled'));
    }

    return new Promise<AnalysisWorkerResponse>((resolve, reject) => {
      const cleanupAbort = signal
        ? () => {
            signal.removeEventListener('abort', onAbort);
          }
        : undefined;

      const onAbort = () => {
        cancel(request.requestId);
      };

      pending.set(request.requestId, {
        resolve,
        reject,
        ...(onProgress ? { onProgress } : {}),
        ...(cleanupAbort ? { cleanupAbort } : {}),
      });

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      send(request);
    });
  }

  return {
    get isWorkerBacked() {
      return shouldUseWorker;
    },

    async indexRepository(
      params: IndexRepositoryParams,
      onProgress?: (event: AnalysisProgressEvent) => void,
    ): Promise<AnalysisIndexResultEvent> {
      const requestId = nextRequestId();
      const response = await dispatch(
        {
          type: 'INDEX_REPO',
          requestId,
          repoId: params.repoId,
          name: params.name,
          files: params.files,
          wasmBaseUrl: params.wasmBaseUrl ?? defaultWasmBaseUrl,
          ...(params.previousIndex !== undefined ? { previousIndex: params.previousIndex } : {}),
          ...(params.filterOptions !== undefined ? { filterOptions: params.filterOptions } : {}),
        },
        params.signal,
        onProgress,
      );

      if (response.type !== 'INDEX_RESULT') {
        throw new Error(`Unexpected response type for INDEX_REPO: ${response.type}`);
      }
      return response;
    },

    async runTool<T extends ToolName>(
      repoId: string,
      tool: T,
      args: ToolInputMap[T],
      signal?: AbortSignal,
    ): Promise<ToolOutputMap[T]> {
      const requestId = nextRequestId();
      const response = await dispatch(
        {
          type: 'RUN_TOOL',
          requestId,
          repoId,
          tool,
          args,
        },
        signal,
      );

      if (response.type !== 'TOOL_RESULT') {
        throw new Error(`Unexpected response type for RUN_TOOL: ${response.type}`);
      }
      return response.output as ToolOutputMap[T];
    },

    cancel,

    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      const ids = [...pending.keys()];
      for (const id of ids) {
        rejectPending(id, createAbortError('Analysis client disposed'));
      }
      if (worker) {
        worker.terminate();
        worker = null;
      }
      fallbackRuntimePromise = null;
    },
  };
}

let sharedClient: AnalysisClient | null = null;

export function getAnalysisClient(): AnalysisClient {
  if (!sharedClient) {
    sharedClient = createAnalysisClient();
  }
  return sharedClient;
}

export function resetAnalysisClient(): void {
  if (sharedClient) {
    sharedClient.dispose();
    sharedClient = null;
  }
}
