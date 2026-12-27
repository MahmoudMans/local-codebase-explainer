import type {
  AnalysisErrorEvent,
  AnalysisIndexRequest,
  AnalysisProgressEvent,
  AnalysisToolRequest,
  AnalysisWorkerRequest,
  AnalysisWorkerResponse,
  RepoIndex,
  ToolName,
  ToolOutputMap,
} from '@/types';

export interface AnalysisPipelineContext {
  requestId: string;
  signal: AbortSignal;
  emitProgress: (
    stage: AnalysisProgressEvent['stage'],
    completed: number,
    total: number,
    currentFile?: string,
  ) => void;
}

export interface AnalysisIndexOutcome {
  index: RepoIndex;
  reparsedFiles: number;
  reusedFiles: number;
}

export interface AnalysisPipelineAdapter {
  indexRepo: (
    request: AnalysisIndexRequest,
    context: AnalysisPipelineContext,
  ) => Promise<AnalysisIndexOutcome>;
  runTool: <T extends ToolName>(
    request: AnalysisToolRequest<T>,
    context: AnalysisPipelineContext,
  ) => Promise<ToolOutputMap[T]>;
}

export interface AnalysisWorkerRuntime {
  handleMessage: (request: AnalysisWorkerRequest) => Promise<void>;
  getActiveRequestIds: () => string[];
}

const VALID_ERROR_CODES = new Set<NonNullable<AnalysisErrorEvent['code']>>([
  'CANCELLED',
  'WASM_LOAD_FAILED',
  'INDEX_NOT_READY',
  'TOOL_ERROR',
  'INTERNAL',
]);

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

function classifyError(
  error: unknown,
  fallbackCode: NonNullable<AnalysisErrorEvent['code']>,
): { message: string; code: NonNullable<AnalysisErrorEvent['code']> } {
  const message = error instanceof Error ? error.message : String(error);
  if (error && typeof error === 'object' && 'code' in error) {
    const rawCode = (error as { code?: unknown }).code;
    if (
      typeof rawCode === 'string' &&
      VALID_ERROR_CODES.has(rawCode as NonNullable<AnalysisErrorEvent['code']>)
    ) {
      return {
        message,
        code: rawCode as NonNullable<AnalysisErrorEvent['code']>,
      };
    }
  }

  if (/wasm|tree-sitter|grammar/i.test(message)) {
    return { message, code: 'WASM_LOAD_FAILED' };
  }
  if (/index not ready|no index/i.test(message)) {
    return { message, code: 'INDEX_NOT_READY' };
  }
  return { message, code: fallbackCode };
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/**
 * Pure typed Worker RPC message handler decoupling analysis pipeline execution
 * from Web Worker globals so dispatch, progress, errors, and cancellation are directly testable.
 */
export function createAnalysisWorkerRuntime(
  pipeline: AnalysisPipelineAdapter,
  postResponse: (response: AnalysisWorkerResponse) => void,
): AnalysisWorkerRuntime {
  const activeControllers = new Map<string, AbortController>();
  const cancelledIds = new Set<string>();

  async function runIndexRequest(request: AnalysisIndexRequest): Promise<void> {
    const controller = new AbortController();
    activeControllers.set(request.requestId, controller);
    const startedAt = nowMs();

    const context: AnalysisPipelineContext = {
      requestId: request.requestId,
      signal: controller.signal,
      emitProgress(stage, completed, total, currentFile) {
        if (controller.signal.aborted || cancelledIds.has(request.requestId)) {
          return;
        }
        postResponse({
          type: 'PROGRESS',
          requestId: request.requestId,
          stage,
          completed,
          total,
          ...(currentFile !== undefined ? { currentFile } : {}),
        });
      },
    };

    try {
      const outcome = await pipeline.indexRepo(request, context);
      if (controller.signal.aborted || cancelledIds.has(request.requestId)) {
        return;
      }
      postResponse({
        type: 'INDEX_RESULT',
        requestId: request.requestId,
        index: outcome.index,
        reparsedFiles: outcome.reparsedFiles,
        reusedFiles: outcome.reusedFiles,
        durationMs: Math.max(0, Math.round(nowMs() - startedAt)),
      });
    } catch (error) {
      if (controller.signal.aborted || cancelledIds.has(request.requestId)) {
        return;
      }
      if (isAbortError(error)) {
        cancelledIds.add(request.requestId);
        postResponse({ type: 'CANCELLED', requestId: request.requestId });
        return;
      }
      const { message, code } = classifyError(error, 'INTERNAL');
      postResponse({ type: 'ERROR', requestId: request.requestId, message, code });
    } finally {
      activeControllers.delete(request.requestId);
      cancelledIds.delete(request.requestId);
    }
  }

  async function runToolRequest<T extends ToolName>(
    request: AnalysisToolRequest<T>,
  ): Promise<void> {
    const controller = new AbortController();
    activeControllers.set(request.requestId, controller);
    const startedAt = nowMs();

    const context: AnalysisPipelineContext = {
      requestId: request.requestId,
      signal: controller.signal,
      emitProgress(stage, completed, total, currentFile) {
        if (controller.signal.aborted || cancelledIds.has(request.requestId)) {
          return;
        }
        postResponse({
          type: 'PROGRESS',
          requestId: request.requestId,
          stage,
          completed,
          total,
          ...(currentFile !== undefined ? { currentFile } : {}),
        });
      },
    };

    try {
      const output = await pipeline.runTool(request, context);
      if (controller.signal.aborted || cancelledIds.has(request.requestId)) {
        return;
      }
      postResponse({
        type: 'TOOL_RESULT',
        requestId: request.requestId,
        tool: request.tool,
        output,
        durationMs: Math.max(0, Math.round(nowMs() - startedAt)),
      });
    } catch (error) {
      if (controller.signal.aborted || cancelledIds.has(request.requestId)) {
        return;
      }
      if (isAbortError(error)) {
        cancelledIds.add(request.requestId);
        postResponse({ type: 'CANCELLED', requestId: request.requestId });
        return;
      }
      const { message, code } = classifyError(error, 'TOOL_ERROR');
      postResponse({ type: 'ERROR', requestId: request.requestId, message, code });
    } finally {
      activeControllers.delete(request.requestId);
      cancelledIds.delete(request.requestId);
    }
  }

  async function handleMessage(request: AnalysisWorkerRequest): Promise<void> {
    switch (request.type) {
      case 'CANCEL': {
        const controller = activeControllers.get(request.requestId);
        if (controller && !cancelledIds.has(request.requestId)) {
          cancelledIds.add(request.requestId);
          controller.abort();
          postResponse({ type: 'CANCELLED', requestId: request.requestId });
        } else if (!cancelledIds.has(request.requestId)) {
          postResponse({ type: 'CANCELLED', requestId: request.requestId });
        }
        return;
      }
      case 'INDEX_REPO': {
        await runIndexRequest(request);
        return;
      }
      case 'RUN_TOOL': {
        await runToolRequest(request);
        return;
      }
    }
  }

  return {
    handleMessage,
    getActiveRequestIds: () => [...activeControllers.keys()],
  };
}
