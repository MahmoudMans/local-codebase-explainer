import { createPhase1Pipeline } from '@/engine/pipeline';
import type { AnalysisWorkerRequest, AnalysisWorkerResponse } from '@/types';
import { createAnalysisWorkerRuntime } from './workerRuntime';

const workerScope = self as unknown as DedicatedWorkerGlobalScope;

const runtime = createAnalysisWorkerRuntime(
  createPhase1Pipeline(),
  (response: AnalysisWorkerResponse) => {
    workerScope.postMessage(response);
  },
);

workerScope.onmessage = (event: MessageEvent<AnalysisWorkerRequest>) => {
  void runtime.handleMessage(event.data);
};
