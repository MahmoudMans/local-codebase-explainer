import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_OLLAMA_BASE_URL,
  OllamaClient,
  OllamaHttpError,
  OllamaSecurityError,
  RAM_TIER_RECOMMENDATIONS,
  buildCorsCommands,
  createOllamaClient,
  validateLoopbackOllamaUrl,
} from './index';

function createNdjsonResponse(chunks: string[], init: ResponseInit = {}): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'application/x-ndjson' },
    ...init,
  });
}

function createAbortableNdjsonResponse(
  chunks: string[],
  signal: AbortSignal | undefined,
  onCancel?: () => void,
): Response {
  const encoder = new TextEncoder();
  let index = 0;

  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (signal?.aborted) {
        controller.error(new DOMException('The operation was aborted.', 'AbortError'));
        return;
      }
      if (index === 0) {
        controller.enqueue(encoder.encode(chunks[0] ?? ''));
        index += 1;
        return;
      }
      // Pause until aborted or resolved after next microtask turn
      return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          if (index < chunks.length) {
            controller.enqueue(encoder.encode(chunks[index] ?? ''));
            index += 1;
            if (index >= chunks.length) {
              controller.close();
            }
          } else {
            controller.close();
          }
          resolve();
        }, 50);

        signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            reject(new DOMException('The operation was aborted.', 'AbortError'));
          },
          { once: true },
        );
      });
    },
    cancel() {
      onCancel?.();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'application/x-ndjson' },
  });
}

describe('RAM_TIER_RECOMMENDATIONS', () => {
  it('matches Blueprint Section 5 verbatim', () => {
    expect(RAM_TIER_RECOMMENDATIONS).toEqual([
      {
        tier: '8GB',
        fastPlannerModel: 'qwen2.5-coder:1.5b',
        primaryModel: 'qwen2.5-coder:3b',
        recommendedNumCtx: 8192,
      },
      {
        tier: '16GB',
        fastPlannerModel: 'qwen2.5-coder:3b',
        primaryModel: 'qwen2.5-coder:7b',
        recommendedNumCtx: 16384,
      },
      {
        tier: '32GB+',
        fastPlannerModel: 'qwen2.5-coder:3b',
        primaryModel: 'qwen2.5-coder:14b',
        recommendedNumCtx: 32768,
      },
    ]);
  });
});

describe('validateLoopbackOllamaUrl', () => {
  it('accepts localhost, 127.0.0.1, and IPv6 loopback URLs and strips trailing slashes', () => {
    expect(validateLoopbackOllamaUrl('http://localhost:11434')).toBe('http://localhost:11434');
    expect(validateLoopbackOllamaUrl('http://localhost:11434/')).toBe('http://localhost:11434');
    expect(validateLoopbackOllamaUrl('http://127.0.0.1:11434')).toBe('http://127.0.0.1:11434');
    expect(validateLoopbackOllamaUrl('http://[::1]:11434')).toBe('http://[::1]:11434');
  });

  it('rejects non-loopback remote hosts, subdomain spoofing, credentials, and bad schemes', () => {
    expect(() => validateLoopbackOllamaUrl('https://api.openai.com')).toThrow(OllamaSecurityError);
    expect(() => validateLoopbackOllamaUrl('http://192.168.1.10:11434')).toThrow(
      OllamaSecurityError,
    );
    expect(() => validateLoopbackOllamaUrl('http://localhost.evil.com:11434')).toThrow(
      OllamaSecurityError,
    );
    expect(() => validateLoopbackOllamaUrl('http://user:pass@localhost:11434')).toThrow(
      OllamaSecurityError,
    );
    expect(() => validateLoopbackOllamaUrl('ftp://localhost:11434')).toThrow(OllamaSecurityError);
    expect(() => validateLoopbackOllamaUrl('http://localhost:11434/proxy?url=evil')).toThrow(
      OllamaSecurityError,
    );
    expect(() => validateLoopbackOllamaUrl('not a url')).toThrow(OllamaSecurityError);
  });

  it('buildCorsCommands formats exact macOS/Linux and Windows PowerShell commands', () => {
    expect(buildCorsCommands('http://localhost:5173')).toEqual({
      macosLinux: 'OLLAMA_ORIGINS="http://localhost:5173" ollama serve',
      windowsPowerShell: '$env:OLLAMA_ORIGINS="http://localhost:5173"; ollama serve',
    });
    expect(buildCorsCommands('http://127.0.0.1:4173/some/path')).toEqual({
      macosLinux: 'OLLAMA_ORIGINS="http://127.0.0.1:4173" ollama serve',
      windowsPowerShell: '$env:OLLAMA_ORIGINS="http://127.0.0.1:4173"; ollama serve',
    });
  });
});

describe('OllamaClient', () => {
  it('defaults to http://localhost:11434 and rejects non-loopback baseUrl', () => {
    const client = createOllamaClient();
    expect(client.baseUrl).toBe(DEFAULT_OLLAMA_BASE_URL);
    expect(client.mode).toBe('ollama');
    expect(() => new OllamaClient({ baseUrl: 'https://example.com:11434' })).toThrow(
      OllamaSecurityError,
    );
  });

  it('lists installed models from GET /api/tags', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          models: [
            {
              name: 'qwen2.5-coder:7b',
              size: 4683075440,
              details: {
                parameter_size: '7.6B',
                quantization_level: 'Q4_K_M',
                family: 'qwen2',
              },
            },
            {
              name: 'qwen2.5-coder:3b',
              size: 1929912432,
              details: {
                parameter_size: '3.1B',
                quantization_level: 'Q4_K_M',
                family: 'qwen2',
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const client = new OllamaClient({ fetchImpl: fetchMock });
    const models = await client.listModels();

    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:11434/api/tags',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(models).toEqual([
      {
        name: 'qwen2.5-coder:7b',
        sizeBytes: 4683075440,
        parameterSize: '7.6B',
        quantization: 'Q4_K_M',
        family: 'qwen2',
      },
      {
        name: 'qwen2.5-coder:3b',
        sizeBytes: 1929912432,
        parameterSize: '3.1B',
        quantization: 'Q4_K_M',
        family: 'qwen2',
      },
    ]);
  });

  it('reads context length and family metadata from POST /api/show', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          details: {
            family: 'qwen2',
            parameter_size: '7.6B',
            quantization_level: 'Q4_K_M',
          },
          model_info: {
            'general.architecture': 'qwen2',
            'qwen2.context_length': 32768,
          },
          capabilities: ['completion', 'tools'],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const client = new OllamaClient({ fetchImpl: fetchMock });
    const details = await client.showModel('qwen2.5-coder:7b');

    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:11434/api/show',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ model: 'qwen2.5-coder:7b' }),
      }),
    );
    expect(details).toEqual({
      model: 'qwen2.5-coder:7b',
      family: 'qwen2',
      parameterSize: '7.6B',
      quantization: 'Q4_K_M',
      contextLength: 32768,
      capabilities: ['completion', 'tools'],
    });
  });

  it('lists running models and VRAM usage from GET /api/ps', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          models: [
            {
              name: 'qwen2.5-coder:7b',
              size: 5200000000,
              size_vram: 4800000000,
              expires_at: '2026-12-26T14:00:00Z',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const client = new OllamaClient({ fetchImpl: fetchMock });
    const running = await client.listRunningModels();

    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:11434/api/ps',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(running).toEqual([
      {
        name: 'qwen2.5-coder:7b',
        sizeBytes: 5200000000,
        sizeVramBytes: 4800000000,
        expiresAt: '2026-12-26T14:00:00Z',
      },
    ]);
  });

  it('streams NDJSON from POST /api/chat with chunk boundaries, options, format, tools, and stats', async () => {
    const line1 = JSON.stringify({
      model: 'qwen2.5-coder:7b',
      message: { role: 'assistant', content: '{"final' },
      done: false,
    });
    const line2 = JSON.stringify({
      model: 'qwen2.5-coder:7b',
      message: { role: 'assistant', content: 'Answer":"ok"}' },
      done: false,
    });
    const line3 = JSON.stringify({
      model: 'qwen2.5-coder:7b',
      message: { role: 'assistant', content: '' },
      done: true,
      done_reason: 'stop',
      prompt_eval_count: 140,
      eval_count: 24,
      eval_duration: 600_000_000,
      total_duration: 950_000_000,
    });

    // Split across arbitrary chunk boundaries
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      createNdjsonResponse([
        line1.slice(0, 20),
        `${line1.slice(20)}\n${line2.slice(0, 15)}`,
        `${line2.slice(15)}\n${line3}`,
      ]),
    );

    const tokens: string[] = [];
    const client = new OllamaClient({ fetchImpl: fetchMock });
    const result = await client.streamChat({
      model: 'qwen2.5-coder:7b',
      messages: [{ role: 'user', content: 'hello' }],
      numCtx: 16384,
      temperature: 0.1,
      format: 'json',
      tools: [
        {
          type: 'function',
          function: {
            name: 'search_symbols',
            description: 'Search symbols',
            parameters: { type: 'object', properties: {} },
          },
        },
      ],
      onToken: (delta) => tokens.push(delta),
    });

    const call = fetchMock.mock.calls[0];
    expect(call?.[0]).toBe('http://localhost:11434/api/chat');
    const body = JSON.parse(String(call?.[1]?.body)) as Record<string, unknown>;
    expect(body).toEqual({
      model: 'qwen2.5-coder:7b',
      messages: [{ role: 'user', content: 'hello' }],
      stream: true,
      options: { num_ctx: 16384, temperature: 0.1 },
      format: 'json',
      tools: [
        {
          type: 'function',
          function: {
            name: 'search_symbols',
            description: 'Search symbols',
            parameters: { type: 'object', properties: {} },
          },
        },
      ],
    });

    expect(tokens).toEqual(['{"final', 'Answer":"ok"}']);
    expect(result.content).toBe('{"finalAnswer":"ok"}');
    expect(result.aborted).toBe(false);
    expect(result.doneReason).toBe('stop');
    expect(result.promptEvalCount).toBe(140);
    expect(result.evalCount).toBe(24);
    expect(result.evalDurationNs).toBe(600_000_000);
    expect(result.totalDurationNs).toBe(950_000_000);
  });

  it('supports instant mid-stream AbortController cancellation while preserving streamed tokens', async () => {
    const controller = new AbortController();
    const cancelSpy = vi.fn();

    const fetchMock = vi.fn<typeof fetch>().mockImplementation((_input, init) => {
      const sig = init?.signal ?? undefined;
      return Promise.resolve(
        createAbortableNdjsonResponse(
          [
            `${JSON.stringify({ message: { role: 'assistant', content: 'Hello ' }, done: false })}\n`,
            `${JSON.stringify({ message: { role: 'assistant', content: 'world' }, done: true })}\n`,
          ],
          sig,
          cancelSpy,
        ),
      );
    });

    const tokens: string[] = [];
    const client = new OllamaClient({ fetchImpl: fetchMock });

    const result = await client.streamChat({
      model: 'qwen2.5-coder:7b',
      messages: [{ role: 'user', content: 'hi' }],
      signal: controller.signal,
      onToken: (delta) => {
        tokens.push(delta);
        controller.abort();
      },
    });

    expect(tokens).toEqual(['Hello ']);
    expect(result.content).toBe('Hello ');
    expect(result.aborted).toBe(true);
    expect(cancelSpy).toHaveBeenCalledTimes(1);
  });

  it('throws OllamaHttpError on non-OK HTTP status', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('model not found', { status: 404 }));

    const client = new OllamaClient({ fetchImpl: fetchMock });
    await expect(client.listModels()).rejects.toBeInstanceOf(OllamaHttpError);
  });

  it('classifies probeConnection as connected, mixed_content_blocked, cors_blocked, and not_running', async () => {
    // 1. Mixed content blocked (https origin -> http localhost)
    const neverFetch = vi.fn<typeof fetch>();
    const httpsClient = new OllamaClient({
      baseUrl: 'http://localhost:11434',
      origin: 'https://demo.example.com',
      fetchImpl: neverFetch,
    });
    const mixedDiag = await httpsClient.probeConnection();
    expect(mixedDiag.status).toBe('mixed_content_blocked');
    expect(mixedDiag.isHttpsOrigin).toBe(true);
    expect(neverFetch).not.toHaveBeenCalled();

    // 2. Connected
    const connectedFetch = vi.fn<typeof fetch>().mockImplementation((url) => {
      const target = String(url);
      if (target.endsWith('/api/tags')) {
        return Promise.resolve(
          new Response(JSON.stringify({ models: [{ name: 'qwen2.5-coder:3b', size: 123 }] }), {
            status: 200,
          }),
        );
      }
      if (target.endsWith('/api/ps')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              models: [{ name: 'qwen2.5-coder:3b', size: 123, size_vram: 100 }],
            }),
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });
    const connectedClient = new OllamaClient({
      origin: 'http://localhost:5173',
      fetchImpl: connectedFetch,
    });
    const connectedDiag = await connectedClient.probeConnection();
    expect(connectedDiag.status).toBe('connected');
    expect(connectedDiag.isHttpsOrigin).toBe(false);
    expect(connectedDiag.models).toHaveLength(1);
    expect(connectedDiag.runningModels).toHaveLength(1);
    expect(connectedDiag.corsCommands.macosLinux).toBe(
      'OLLAMA_ORIGINS="http://localhost:5173" ollama serve',
    );
    expect(connectedDiag.corsCommands.windowsPowerShell).toBe(
      '$env:OLLAMA_ORIGINS="http://localhost:5173"; ollama serve',
    );

    // 3. CORS blocked via 403 Forbidden from Ollama
    const forbiddenFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('Forbidden', { status: 403 }));
    const forbiddenDiag = await new OllamaClient({
      origin: 'http://localhost:5173',
      fetchImpl: forbiddenFetch,
    }).probeConnection();
    expect(forbiddenDiag.status).toBe('cors_blocked');

    // 4. CORS blocked via failed CORS fetch + resolving no-cors probe
    const opaqueFetch = vi.fn<typeof fetch>().mockImplementation((_url, init) => {
      if (init?.mode === 'no-cors') {
        return Promise.resolve({ type: 'opaque', ok: false, status: 0 } as Response);
      }
      return Promise.reject(new TypeError('Failed to fetch'));
    });
    const corsDiag = await new OllamaClient({
      origin: 'http://localhost:5173',
      fetchImpl: opaqueFetch,
    }).probeConnection();
    expect(corsDiag.status).toBe('cors_blocked');
    expect(corsDiag.lastError).toMatch(/CORS|OLLAMA_ORIGINS/i);

    // 5. Not running when both CORS and no-cors probes reject
    const downFetch = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));
    const downDiag = await new OllamaClient({
      origin: 'http://localhost:5173',
      fetchImpl: downFetch,
    }).probeConnection();
    expect(downDiag.status).toBe('not_running');
    expect(downDiag.models).toEqual([]);
  });

  it('computes tokensPerSec in runTokenBenchmark from eval_count and eval_duration', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      createNdjsonResponse([
        `${JSON.stringify({
          model: 'qwen2.5-coder:7b',
          message: { role: 'assistant', content: 'A hash map stores key-value pairs.' },
          done: false,
        })}\n`,
        `${JSON.stringify({
          model: 'qwen2.5-coder:7b',
          message: { role: 'assistant', content: '' },
          done: true,
          eval_count: 45,
          eval_duration: 1_500_000_000, // 1.5s => 30.0 tok/s
          total_duration: 1_700_000_000,
        })}\n`,
      ]),
    );

    const client = new OllamaClient({ fetchImpl: fetchMock });
    const benchmark = await client.runTokenBenchmark('qwen2.5-coder:7b');

    expect(benchmark.model).toBe('qwen2.5-coder:7b');
    expect(benchmark.evalCount).toBe(45);
    expect(benchmark.tokensPerSec).toBe(30);
    expect(benchmark.durationMs).toBeGreaterThanOrEqual(0);
  });
});
