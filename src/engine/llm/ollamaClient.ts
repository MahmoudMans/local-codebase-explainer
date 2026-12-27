import { estimateTokens } from '@/engine/budget';
import { DEFAULT_OLLAMA_BASE_URL, buildCorsCommands } from './recommendations';
import type {
  ChatToolCall,
  LlmChatProvider,
  OllamaBenchmarkResult,
  OllamaClientOptions,
  OllamaDiagnostics,
  OllamaInstalledModel,
  OllamaModelDetails,
  OllamaRunningModel,
  ProbeConnectionOptions,
  StreamChatOptions,
  StreamChatResult,
} from './types';

const ALLOWED_LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

const BENCHMARK_PROMPT =
  'Reply with one concise paragraph explaining how a hash map achieves O(1) average lookup.';

export class OllamaSecurityError extends Error {
  readonly url: string;

  constructor(url: string, message: string) {
    super(message);
    this.name = 'OllamaSecurityError';
    this.url = url;
  }
}

export class OllamaHttpError extends Error {
  readonly status: number;
  readonly url: string;

  constructor(status: number, url: string, bodyText: string) {
    const suffix = bodyText.trim().length > 0 ? `: ${bodyText.trim().slice(0, 240)}` : '';
    super(`Ollama request failed (${status}) for ${url}${suffix}`);
    this.name = 'OllamaHttpError';
    this.status = status;
    this.url = url;
  }
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function isAbortError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === 'AbortError') {
    return true;
  }
  return err instanceof Error && err.name === 'AbortError';
}

function getDefaultOrigin(): string {
  if (typeof globalThis.location?.origin === 'string' && globalThis.location.origin !== 'null') {
    return globalThis.location.origin;
  }
  return 'http://localhost:5173';
}

/**
 * Validates that an Ollama endpoint strictly targets local loopback only
 * (`localhost`, `127.0.0.1`, or `[::1]`) to uphold the zero-external-upload promise.
 */
export function validateLoopbackOllamaUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new OllamaSecurityError(rawUrl, `Invalid Ollama base URL: "${rawUrl}"`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new OllamaSecurityError(
      rawUrl,
      `Disallowed protocol "${parsed.protocol}" for Ollama endpoint; only http/https loopback URLs are allowed.`,
    );
  }

  if (parsed.username !== '' || parsed.password !== '') {
    throw new OllamaSecurityError(
      rawUrl,
      'Credentials in Ollama base URL are not allowed.',
    );
  }

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_LOOPBACK_HOSTS.has(host)) {
    throw new OllamaSecurityError(
      rawUrl,
      `Blocked non-loopback Ollama host "${parsed.hostname}". Only localhost, 127.0.0.1, or [::1] are permitted.`,
    );
  }

  if ((parsed.pathname !== '/' && parsed.pathname !== '') || parsed.search !== '' || parsed.hash !== '') {
    throw new OllamaSecurityError(
      rawUrl,
      `Ollama base URL must be a bare loopback origin without path, query, or hash ("${rawUrl}").`,
    );
  }

  return parsed.origin;
}

interface RawOllamaTagsResponse {
  models?: Array<{
    name?: string;
    size?: number;
    details?: {
      parameter_size?: string;
      quantization_level?: string;
      family?: string;
    };
  }>;
}

interface RawOllamaShowResponse {
  details?: {
    family?: string;
    parameter_size?: string;
    quantization_level?: string;
  };
  model_info?: Record<string, unknown>;
  capabilities?: unknown;
}

interface RawOllamaPsResponse {
  models?: Array<{
    name?: string;
    size?: number;
    size_vram?: number;
    expires_at?: string;
  }>;
}

interface RawOllamaChatChunk {
  model?: string;
  message?: {
    role?: string;
    content?: string;
    tool_calls?: ChatToolCall[];
  };
  done?: boolean;
  done_reason?: string;
  prompt_eval_count?: number;
  eval_count?: number;
  eval_duration?: number;
  total_duration?: number;
  error?: string;
}

function extractContextLength(modelInfo?: Record<string, unknown>): number | undefined {
  if (!modelInfo) {
    return undefined;
  }
  for (const [key, value] of Object.entries(modelInfo)) {
    if (key.endsWith('.context_length') && typeof value === 'number' && Number.isFinite(value) && value > 0) {
      return Math.floor(value);
    }
  }
  return undefined;
}

async function readResponseTextSafe(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return '';
  }
}

export class OllamaClient implements LlmChatProvider {
  readonly mode = 'ollama' as const;
  readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly defaultOrigin?: string;

  constructor(options: OllamaClientOptions = {}) {
    this.baseUrl = validateLoopbackOllamaUrl(options.baseUrl ?? DEFAULT_OLLAMA_BASE_URL);
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    if (options.origin !== undefined) {
      this.defaultOrigin = options.origin;
    }
  }

  async listModels(signal?: AbortSignal): Promise<OllamaInstalledModel[]> {
    const url = `${this.baseUrl}/api/tags`;
    const response = await this.fetchImpl(url, {
      method: 'GET',
      ...(signal ? { signal } : {}),
    });
    if (!response.ok) {
      throw new OllamaHttpError(response.status, url, await readResponseTextSafe(response));
    }
    const data = (await response.json()) as RawOllamaTagsResponse;
    const rawModels = Array.isArray(data.models) ? data.models : [];
    const models: OllamaInstalledModel[] = [];

    for (const raw of rawModels) {
      if (typeof raw.name !== 'string' || raw.name.length === 0) {
        continue;
      }
      models.push({
        name: raw.name,
        sizeBytes: typeof raw.size === 'number' && Number.isFinite(raw.size) ? raw.size : 0,
        ...(raw.details?.parameter_size ? { parameterSize: raw.details.parameter_size } : {}),
        ...(raw.details?.quantization_level ? { quantization: raw.details.quantization_level } : {}),
        ...(raw.details?.family ? { family: raw.details.family } : {}),
      });
    }
    return models;
  }

  async showModel(model: string, signal?: AbortSignal): Promise<OllamaModelDetails> {
    const url = `${this.baseUrl}/api/show`;
    const response = await this.fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model }),
      ...(signal ? { signal } : {}),
    });
    if (!response.ok) {
      throw new OllamaHttpError(response.status, url, await readResponseTextSafe(response));
    }

    const data = (await response.json()) as RawOllamaShowResponse;
    const contextLength = extractContextLength(data.model_info);
    const capabilities = Array.isArray(data.capabilities)
      ? data.capabilities.filter((item): item is string => typeof item === 'string')
      : undefined;

    return {
      model,
      ...(data.details?.family ? { family: data.details.family } : {}),
      ...(data.details?.parameter_size ? { parameterSize: data.details.parameter_size } : {}),
      ...(data.details?.quantization_level ? { quantization: data.details.quantization_level } : {}),
      ...(contextLength !== undefined ? { contextLength } : {}),
      ...(capabilities !== undefined ? { capabilities } : {}),
    };
  }

  async listRunningModels(signal?: AbortSignal): Promise<OllamaRunningModel[]> {
    const url = `${this.baseUrl}/api/ps`;
    const response = await this.fetchImpl(url, {
      method: 'GET',
      ...(signal ? { signal } : {}),
    });
    if (!response.ok) {
      throw new OllamaHttpError(response.status, url, await readResponseTextSafe(response));
    }
    const data = (await response.json()) as RawOllamaPsResponse;
    const rawModels = Array.isArray(data.models) ? data.models : [];
    const running: OllamaRunningModel[] = [];

    for (const raw of rawModels) {
      if (typeof raw.name !== 'string' || raw.name.length === 0) {
        continue;
      }
      running.push({
        name: raw.name,
        sizeBytes: typeof raw.size === 'number' && Number.isFinite(raw.size) ? raw.size : 0,
        sizeVramBytes:
          typeof raw.size_vram === 'number' && Number.isFinite(raw.size_vram) ? raw.size_vram : 0,
        ...(raw.expires_at ? { expiresAt: raw.expires_at } : {}),
      });
    }
    return running;
  }

  async streamChat(options: StreamChatOptions): Promise<StreamChatResult> {
    const startMs = nowMs();
    const url = `${this.baseUrl}/api/chat`;
    let content = '';
    const toolCalls: ChatToolCall[] = [];
    let model: string | undefined;
    let doneReason: string | undefined;
    let promptEvalCount: number | undefined;
    let evalCount: number | undefined;
    let evalDurationNs: number | undefined;
    let totalDurationNs: number | undefined;

    const buildResult = (aborted: boolean): StreamChatResult => ({
      content,
      ...(toolCalls.length > 0 ? { toolCalls } : {}),
      ...(model !== undefined ? { model } : {}),
      ...(doneReason !== undefined ? { doneReason } : {}),
      ...(promptEvalCount !== undefined ? { promptEvalCount } : {}),
      ...(evalCount !== undefined ? { evalCount } : {}),
      ...(evalDurationNs !== undefined ? { evalDurationNs } : {}),
      ...(totalDurationNs !== undefined ? { totalDurationNs } : {}),
      durationMs: Math.max(0, nowMs() - startMs),
      aborted,
    });

    if (options.signal?.aborted) {
      return buildResult(true);
    }

    const requestOptions: Record<string, number> = {};
    if (options.numCtx !== undefined) {
      requestOptions.num_ctx = options.numCtx;
    }
    if (options.temperature !== undefined) {
      requestOptions.temperature = options.temperature;
    }

    const payload: Record<string, unknown> = {
      model: options.model,
      messages: options.messages,
      stream: true,
      ...(Object.keys(requestOptions).length > 0 ? { options: requestOptions } : {}),
      ...(options.format !== undefined ? { format: options.format } : {}),
      ...(options.tools !== undefined && options.tools.length > 0 ? { tools: options.tools } : {}),
    };

    const processLine = (rawLine: string): void => {
      const trimmed = rawLine.trim();
      if (trimmed.length === 0) {
        return;
      }
      const chunk = JSON.parse(trimmed) as RawOllamaChatChunk;
      if (typeof chunk.error === 'string' && chunk.error.length > 0) {
        throw new Error(`Ollama chat error: ${chunk.error}`);
      }
      if (typeof chunk.model === 'string') {
        model = chunk.model;
      }
      const delta = chunk.message?.content;
      if (typeof delta === 'string' && delta.length > 0) {
        content += delta;
        options.onToken?.(delta);
      }
      if (Array.isArray(chunk.message?.tool_calls) && chunk.message.tool_calls.length > 0) {
        toolCalls.push(...chunk.message.tool_calls);
      }
      if (chunk.done) {
        if (typeof chunk.done_reason === 'string') {
          doneReason = chunk.done_reason;
        }
        if (typeof chunk.prompt_eval_count === 'number') {
          promptEvalCount = chunk.prompt_eval_count;
        }
        if (typeof chunk.eval_count === 'number') {
          evalCount = chunk.eval_count;
        }
        if (typeof chunk.eval_duration === 'number') {
          evalDurationNs = chunk.eval_duration;
        }
        if (typeof chunk.total_duration === 'number') {
          totalDurationNs = chunk.total_duration;
        }
      }
    };

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        ...(options.signal ? { signal: options.signal } : {}),
      });
    } catch (err: unknown) {
      if (options.signal?.aborted || isAbortError(err)) {
        return buildResult(true);
      }
      throw err;
    }

    if (!response.ok) {
      throw new OllamaHttpError(response.status, url, await readResponseTextSafe(response));
    }

    if (!response.body) {
      const fullText = await response.text();
      for (const line of fullText.split(/\r?\n/)) {
        processLine(line);
      }
      return buildResult(Boolean(options.signal?.aborted));
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    const cancelReaderSafely = async (): Promise<void> => {
      try {
        await reader.cancel();
      } catch {
        // Ignore stream cancel errors after abort
      }
    };

    try {
      while (true) {
        if (options.signal?.aborted) {
          await cancelReaderSafely();
          return buildResult(true);
        }

        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        buffer += decoder.decode(value, { stream: true });

        let newlineIdx = buffer.indexOf('\n');
        while (newlineIdx !== -1) {
          const line = buffer.slice(0, newlineIdx);
          buffer = buffer.slice(newlineIdx + 1);
          processLine(line);
          if (options.signal?.aborted) {
            await cancelReaderSafely();
            return buildResult(true);
          }
          newlineIdx = buffer.indexOf('\n');
        }
      }

      buffer += decoder.decode();
      if (buffer.trim().length > 0 && !options.signal?.aborted) {
        processLine(buffer);
      }
      return buildResult(Boolean(options.signal?.aborted));
    } catch (err: unknown) {
      if (options.signal?.aborted || isAbortError(err)) {
        await cancelReaderSafely();
        return buildResult(true);
      }
      throw err;
    } finally {
      reader.releaseLock();
    }
  }

  chat(options: StreamChatOptions): Promise<StreamChatResult> {
    return this.streamChat(options);
  }

  async probeConnection(options: ProbeConnectionOptions = {}): Promise<OllamaDiagnostics> {
    const origin = options.origin ?? this.defaultOrigin ?? getDefaultOrigin();
    const isHttpsOrigin = origin.startsWith('https:');
    const corsCommands = buildCorsCommands(origin);

    if (isHttpsOrigin && this.baseUrl.startsWith('http:')) {
      return {
        status: 'mixed_content_blocked',
        baseUrl: this.baseUrl,
        origin,
        isHttpsOrigin: true,
        models: [],
        runningModels: [],
        corsCommands,
        lastError:
          'Browsers block HTTPS pages from calling plain HTTP http://localhost:11434 (mixed content). Use Mode B (Browser WebLLM) or Mode C (Static Replay), or run locally over http://localhost.',
      };
    }

    try {
      let models = await this.listModels(options.signal);
      if (options.includeModelDetails && models.length > 0) {
        const detailed = await Promise.all(
          models.map(async (model) => {
            try {
              const info = await this.showModel(model.name, options.signal);
              return {
                ...model,
                ...(info.family ? { family: info.family } : {}),
                ...(info.parameterSize ? { parameterSize: info.parameterSize } : {}),
                ...(info.quantization ? { quantization: info.quantization } : {}),
                ...(info.contextLength !== undefined ? { contextLength: info.contextLength } : {}),
              };
            } catch {
              return model;
            }
          }),
        );
        models = detailed;
      }

      let runningModels: OllamaRunningModel[] = [];
      try {
        runningModels = await this.listRunningModels(options.signal);
      } catch {
        // Older Ollama builds may omit /api/ps; keep connected status cleanly.
        runningModels = [];
      }

      return {
        status: 'connected',
        baseUrl: this.baseUrl,
        origin,
        isHttpsOrigin,
        models,
        runningModels,
        corsCommands,
      };
    } catch (err: unknown) {
      if (options.signal?.aborted && isAbortError(err)) {
        throw err;
      }

      if (err instanceof OllamaHttpError && err.status === 403) {
        return {
          status: 'cors_blocked',
          baseUrl: this.baseUrl,
          origin,
          isHttpsOrigin,
          models: [],
          runningModels: [],
          corsCommands,
          lastError: `Ollama rejected origin "${origin}" (HTTP 403). Restart Ollama with OLLAMA_ORIGINS configured.`,
        };
      }

      // Distinguish CORS block vs daemon not running using a lightweight no-cors reachability probe.
      try {
        await this.fetchImpl(`${this.baseUrl}/api/tags`, {
          method: 'GET',
          mode: 'no-cors',
          ...(options.signal ? { signal: options.signal } : {}),
        });
        return {
          status: 'cors_blocked',
          baseUrl: this.baseUrl,
          origin,
          isHttpsOrigin,
          models: [],
          runningModels: [],
          corsCommands,
          lastError: `Ollama is reachable at ${this.baseUrl}, but CORS blocked origin "${origin}". Restart Ollama with OLLAMA_ORIGINS set.`,
        };
      } catch (probeErr: unknown) {
        if (options.signal?.aborted && isAbortError(probeErr)) {
          throw probeErr;
        }
        const detail = err instanceof Error ? err.message : String(err);
        return {
          status: 'not_running',
          baseUrl: this.baseUrl,
          origin,
          isHttpsOrigin,
          models: [],
          runningModels: [],
          corsCommands,
          lastError: `Could not reach Ollama at ${this.baseUrl}: ${detail}`,
        };
      }
    }
  }

  async runTokenBenchmark(model: string, signal?: AbortSignal): Promise<OllamaBenchmarkResult> {
    const result = await this.streamChat({
      model,
      messages: [{ role: 'user', content: BENCHMARK_PROMPT }],
      numCtx: 2048,
      temperature: 0,
      ...(signal ? { signal } : {}),
    });

    const evalCount =
      result.evalCount !== undefined && result.evalCount > 0
        ? result.evalCount
        : estimateTokens(result.content);

    let rawTokPerSec = 0;
    if (result.evalDurationNs !== undefined && result.evalDurationNs > 0 && evalCount > 0) {
      rawTokPerSec = evalCount / (result.evalDurationNs / 1e9);
    } else if (result.durationMs > 0 && evalCount > 0) {
      rawTokPerSec = evalCount / (result.durationMs / 1000);
    }

    return {
      model,
      tokensPerSec: Math.round(rawTokPerSec * 10) / 10,
      evalCount,
      durationMs: Math.round(result.durationMs),
    };
  }
}

export function createOllamaClient(options?: OllamaClientOptions): OllamaClient {
  return new OllamaClient(options);
}
