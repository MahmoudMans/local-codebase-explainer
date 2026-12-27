import { WebWorkerMLCEngineHandler } from '@mlc-ai/web-llm';

/**
 * Dedicated ES module Web Worker isolating @mlc-ai/web-llm (WebGPU inference).
 * Loaded lazily ONLY after explicit user opt-in to Mode B.
 */
const handler = new WebWorkerMLCEngineHandler();

self.onmessage = (msg: MessageEvent) => {
  handler.onmessage(msg);
};
