import type {
  ChatCompletionChunk,
  ChatCompletionMessageParam,
  InitProgressReport,
} from '@mlc-ai/web-llm';
import type {
  ChatMessage,
  LlmChatProvider,
  StreamChatOptions,
  StreamChatResult,
} from '@/engine/llm';
import { checkWebGpuSupport, type WebGpuSupportStatus } from './catalog';

export type WebLLMClientStatus = 'idle' | 'loading' | 'ready' | 'generating' | 'unloading' | 'error';

export interface WebLLMProgressReport {
  progress: number;
  timeElapsed: number;
  text: string;
}

export interface WebLLMChatEngine {
  chat: {
    completions: {
      create(request: {
        messages: ChatCompletionMessageParam[];
        temperature?: number;
        stream: true;
        stream_options: { include_usage: true };
        response_format?: { type: 'json_object' };
      }): Promise<AsyncIterable<ChatCompletionChunk>>;
    };
  };
  interruptGenerate(): void | Promise<void>;
  unload(): Promise<void>;
}

export interface WebLLMWorkerLike {
  terminate(): void;
}

export interface WebLLMEngineFactoryResult {
  engine: WebLLMChatEngine;
  worker?: WebLLMWorkerLike;
}

export interface WebLLMClientOptions {
  engineFactory?: (params: {
    modelId: string;
    onProgress: (report: WebLLMProgressReport) => void;
    signal?: AbortSignal;
  }) => Promise<WebLLMEngineFactoryResult | WebLLMChatEngine>;
  checkSupport?: () => Promise<WebGpuSupportStatus>;
  workerFactory?: () => WebLLMWorkerLike;
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function clampProgress(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
}

function createAbortError(message = 'Operation aborted'): Error {
  const error = new Error(message);
  error.name = 'AbortError';
  return error;
}

function isAbortError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === 'AbortError') {
    return true;
  }
  if (err instanceof Error && err.name === 'AbortError') {
    return true;
  }
  return false;
}

function mapMessagesToOpenAI(messages: ChatMessage[]): ChatCompletionMessageParam[] {
  return messages.map((message, index): ChatCompletionMessageParam => {
    switch (message.role) {
      case 'system':
        return { role: 'system', content: message.content };
      case 'user':
        return { role: 'user', content: message.content };
      case 'assistant':
        return { role: 'assistant', content: message.content };
      case 'tool':
        return {
          role: 'tool',
          content: message.content,
          tool_call_id: message.tool_name ?? `tool-${index}`,
        };
    }
  });
}

function normalizeFactoryResult(
  result: WebLLMEngineFactoryResult | WebLLMChatEngine,
): WebLLMEngineFactoryResult {
  if ('engine' in result) {
    return result;
  }
  return { engine: result };
}

function safeInterrupt(engine: WebLLMChatEngine): void {
  try {
    const maybePromise = engine.interruptGenerate();
    if (maybePromise && typeof maybePromise.catch === 'function') {
      maybePromise.catch(() => {
        // Ignore interrupt rejections when stream is already terminating.
      });
    }
  } catch {
    // Ignore synchronous interrupt errors on torn-down engines.
  }
}

/**
 * Browser-local Mode B LLM provider backed by a lazy ES module Web Worker
 * running @mlc-ai/web-llm. Never imports @mlc-ai/web-llm at module top level.
 */
export class WebLLMClient implements LlmChatProvider {
  readonly mode = 'webllm' as const;

  private readonly engineFactory?: WebLLMClientOptions['engineFactory'];
  private readonly checkSupport: () => Promise<WebGpuSupportStatus>;
  private readonly workerFactory?: () => WebLLMWorkerLike;

  private engine: WebLLMChatEngine | null = null;
  private worker: WebLLMWorkerLike | null = null;
  private loadedModelId: string | null = null;
  private status: WebLLMClientStatus = 'idle';

  constructor(options: WebLLMClientOptions = {}) {
    this.engineFactory = options.engineFactory;
    this.checkSupport = options.checkSupport ?? (() => checkWebGpuSupport());
    this.workerFactory = options.workerFactory;
  }

  getLoadedModelId(): string | null {
    return this.loadedModelId;
  }

  getStatus(): WebLLMClientStatus {
    return this.status;
  }

  async loadModel(
    modelId: string,
    onProgress?: (report: WebLLMProgressReport) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    if (signal?.aborted) {
      throw createAbortError('Model load aborted before starting.');
    }

    if (this.engine || this.worker) {
      await this.unload();
    }

    this.status = 'loading';
    const support = await this.checkSupport();
    if (!support.supported) {
      this.status = 'error';
      throw new Error(support.reason ?? 'WebGPU is not supported in this browser.');
    }

    if (signal?.aborted) {
      this.status = 'idle';
      throw createAbortError('Model load aborted.');
    }

    const reportProgress = (report: InitProgressReport | WebLLMProgressReport) => {
      onProgress?.({
        progress: clampProgress(report.progress),
        timeElapsed: Number.isFinite(report.timeElapsed) ? report.timeElapsed : 0,
        text: report.text,
      });
    };

    let spawnedWorker: WebLLMWorkerLike | undefined;
    let createdEngine: WebLLMChatEngine | undefined;

    try {
      if (this.engineFactory) {
        const result = normalizeFactoryResult(
          await this.engineFactory({
            modelId,
            onProgress: reportProgress,
            ...(signal ? { signal } : {}),
          }),
        );
        createdEngine = result.engine;
        spawnedWorker = result.worker;
      } else {
        const webllm = await import('@mlc-ai/web-llm');
        if (signal?.aborted) {
          this.status = 'idle';
          throw createAbortError('Model load aborted.');
        }

        spawnedWorker = this.workerFactory
          ? this.workerFactory()
          : new Worker(new URL('../../../workers/webllm.worker.ts', import.meta.url), {
              type: 'module',
            });

        const webWorkerEngine = await webllm.CreateWebWorkerMLCEngine(spawnedWorker, modelId, {
          initProgressCallback: reportProgress,
        });
        createdEngine = webWorkerEngine;
      }

      if (signal?.aborted) {
        await createdEngine.unload().catch(() => {});
        spawnedWorker?.terminate();
        this.status = 'idle';
        throw createAbortError('Model load aborted.');
      }

      this.engine = createdEngine;
      this.worker = spawnedWorker ?? null;
      this.loadedModelId = modelId;
      this.status = 'ready';
    } catch (err: unknown) {
      if (createdEngine) {
        await createdEngine.unload().catch(() => {});
      }
      spawnedWorker?.terminate();
      this.engine = null;
      this.worker = null;
      this.loadedModelId = null;
      this.status = isAbortError(err) ? 'idle' : 'error';
      throw err;
    }
  }

  async streamChat(options: StreamChatOptions): Promise<StreamChatResult> {
    const engine = this.engine;
    if (!engine) {
      throw new Error('No WebLLM model is loaded. Load a model in Settings first.');
    }

    const startMs = nowMs();
    const activeModel = this.loadedModelId ?? options.model;
    let content = '';
    let doneReason: string | undefined;
    let promptEvalCount: number | undefined;
    let evalCount: number | undefined;
    let aborted = false;
    let interrupted = false;

    const buildResult = (isAborted: boolean): StreamChatResult => ({
      content,
      model: activeModel,
      ...(doneReason !== undefined ? { doneReason } : {}),
      ...(promptEvalCount !== undefined ? { promptEvalCount } : {}),
      ...(evalCount !== undefined ? { evalCount } : {}),
      durationMs: Math.max(0, Math.round(nowMs() - startMs)),
      aborted: isAborted,
    });

    const triggerInterrupt = () => {
      if (interrupted) {
        return;
      }
      interrupted = true;
      safeInterrupt(engine);
    };

    if (options.signal?.aborted) {
      triggerInterrupt();
      return buildResult(true);
    }

    const handleAbort = () => {
      aborted = true;
      triggerInterrupt();
    };

    options.signal?.addEventListener('abort', handleAbort, { once: true });
    this.status = 'generating';

    try {
      const stream = await engine.chat.completions.create({
        messages: mapMessagesToOpenAI(options.messages),
        ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
        stream: true,
        stream_options: { include_usage: true },
        ...(options.format !== undefined ? { response_format: { type: 'json_object' } } : {}),
      });

      for await (const chunk of stream) {
        if (options.signal?.aborted || aborted) {
          aborted = true;
          triggerInterrupt();
          break;
        }

        const choice = chunk.choices[0];
        const delta = choice?.delta?.content;
        if (typeof delta === 'string' && delta.length > 0) {
          content += delta;
          options.onToken?.(delta);
        }

        if (choice?.finish_reason) {
          doneReason = choice.finish_reason;
          if (choice.finish_reason === 'abort') {
            aborted = true;
          }
        }

        if (chunk.usage) {
          promptEvalCount = chunk.usage.prompt_tokens;
          evalCount = chunk.usage.completion_tokens;
        }

        if (options.signal?.aborted || aborted) {
          aborted = true;
          triggerInterrupt();
          break;
        }
      }

      return buildResult(aborted || Boolean(options.signal?.aborted));
    } catch (err: unknown) {
      if (aborted || options.signal?.aborted || isAbortError(err)) {
        triggerInterrupt();
        return buildResult(true);
      }
      throw err;
    } finally {
      options.signal?.removeEventListener('abort', handleAbort);
      if (this.engine === engine && this.status === 'generating') {
        this.status = 'ready';
      }
    }
  }

  chat(options: StreamChatOptions): Promise<StreamChatResult> {
    return this.streamChat(options);
  }

  async unload(): Promise<void> {
    const engine = this.engine;
    const worker = this.worker;

    this.engine = null;
    this.worker = null;
    this.loadedModelId = null;

    if (!engine && !worker) {
      this.status = 'idle';
      return;
    }

    this.status = 'unloading';
    try {
      await engine?.unload();
    } finally {
      worker?.terminate();
      this.status = 'idle';
    }
  }
}

export function createWebLLMClient(options?: WebLLMClientOptions): WebLLMClient {
  return new WebLLMClient(options);
}
