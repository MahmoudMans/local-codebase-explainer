import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface MockOllamaRequestLog {
  method: string;
  url: string;
  model?: string;
  messages?: Array<{ role: string; content: string }>;
}

export interface MockOllamaStreamPlan {
  chunks: string[];
  chunkDelayMs?: number;
  model?: string;
  evalCount?: number;
  promptEvalCount?: number;
}

export type MockOllamaChatHandler = (
  body: {
    model?: string;
    messages?: Array<{ role: string; content: string }>;
    stream?: boolean;
    format?: string;
  },
  callIndex: number,
) => MockOllamaStreamPlan;

export interface MockOllamaServer {
  readonly baseUrl: string;
  readonly port: number;
  readonly requests: MockOllamaRequestLog[];
  readonly abortedStreams: number;
  setChatHandler(handler: MockOllamaChatHandler): void;
  resetLogs(): void;
  close(): Promise<void>;
}

const DEFAULT_MODELS = [
  {
    name: 'qwen2.5-coder:3b',
    size: 2_100_000_000,
    details: {
      parameter_size: '3B',
      quantization_level: 'Q4_K_M',
      family: 'qwen2',
    },
  },
  {
    name: 'qwen2.5-coder:7b',
    size: 4_700_000_000,
    details: {
      parameter_size: '7B',
      quantization_level: 'Q4_K_M',
      family: 'qwen2',
    },
  },
];

function applyCorsHeaders(res: http.ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? (JSON.parse(text) as Record<string, unknown>) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

/**
 * Real local loopback HTTP server implementing Ollama's `/api/tags`, `/api/ps`,
 * `/api/show`, and chunked streaming NDJSON `/api/chat` endpoints for deterministic E2E tests.
 */
export async function startMockOllamaServer(
  initialHandler?: MockOllamaChatHandler,
): Promise<MockOllamaServer> {
  const requests: MockOllamaRequestLog[] = [];
  let chatCallIndex = 0;
  let abortedStreamsCount = 0;

  let chatHandler: MockOllamaChatHandler =
    initialHandler ??
    ((body) => ({
      chunks: [JSON.stringify({ finalAnswer: 'Mock response from local Ollama.' })],
      model: body.model ?? 'qwen2.5-coder:7b',
    }));

  const server = http.createServer(async (req, res) => {
    applyCorsHeaders(res);

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = req.url ?? '/';

    if (req.method === 'GET' && url === '/api/tags') {
      requests.push({ method: 'GET', url });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ models: DEFAULT_MODELS }));
      return;
    }

    if (req.method === 'GET' && url === '/api/ps') {
      requests.push({ method: 'GET', url });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          models: [
            {
              name: 'qwen2.5-coder:7b',
              size: 4_700_000_000,
              size_vram: 4_200_000_000,
              expires_at: new Date(Date.now() + 300_000).toISOString(),
            },
          ],
        }),
      );
      return;
    }

    if (req.method === 'POST' && url === '/api/show') {
      const body = await readJsonBody(req);
      const model = typeof body.model === 'string' ? body.model : 'qwen2.5-coder:7b';
      requests.push({ method: 'POST', url, model });
      const found = DEFAULT_MODELS.find((m) => m.name === model) ?? DEFAULT_MODELS[1]!;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          details: found.details,
          model_info: { 'qwen2.context_length': 16384 },
          capabilities: ['completion', 'tools'],
        }),
      );
      return;
    }

    if (req.method === 'POST' && url === '/api/chat') {
      const body = (await readJsonBody(req)) as {
        model?: string;
        messages?: Array<{ role: string; content: string }>;
        stream?: boolean;
        format?: string;
      };
      const idx = chatCallIndex;
      chatCallIndex += 1;
      requests.push({
        method: 'POST',
        url,
        ...(body.model !== undefined ? { model: body.model } : {}),
        ...(body.messages !== undefined ? { messages: body.messages } : {}),
      });

      const plan = chatHandler(body, idx);
      const replyModel = plan.model ?? body.model ?? 'qwen2.5-coder:7b';
      const delayMs = plan.chunkDelayMs ?? 10;

      res.writeHead(200, {
        'Content-Type': 'application/x-ndjson',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });

      let clientAborted = false;
      res.on('close', () => {
        if (!res.writableEnded) {
          clientAborted = true;
          abortedStreamsCount += 1;
        }
      });

      for (const delta of plan.chunks) {
        if (clientAborted || res.destroyed) {
          return;
        }
        const line = `${JSON.stringify({
          model: replyModel,
          message: { role: 'assistant', content: delta },
          done: false,
        })}\n`;
        res.write(line);
        if (delayMs > 0) {
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, delayMs);
            res.once('close', () => {
              clearTimeout(timer);
              resolve();
            });
          });
        }
      }

      if (clientAborted || res.destroyed) {
        return;
      }

      res.write(
        `${JSON.stringify({
          model: replyModel,
          message: { role: 'assistant', content: '' },
          done: true,
          done_reason: 'stop',
          prompt_eval_count: plan.promptEvalCount ?? 120,
          eval_count: plan.evalCount ?? 48,
          eval_duration: 1_000_000_000,
          total_duration: 1_200_000_000,
        })}\n`,
      );
      res.end();
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not Found');
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    port: addr.port,
    requests,
    get abortedStreams() {
      return abortedStreamsCount;
    },
    setChatHandler(handler: MockOllamaChatHandler) {
      chatHandler = handler;
      chatCallIndex = 0;
    },
    resetLogs() {
      requests.length = 0;
      chatCallIndex = 0;
      abortedStreamsCount = 0;
    },
    close() {
      return new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}
