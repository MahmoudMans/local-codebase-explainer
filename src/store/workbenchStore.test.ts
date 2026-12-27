import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  closeAgentThreadDb,
  listRepoThreads,
  purgeAllAgentThreads,
} from '@/engine/agent';
import {
  closeAuditRuleDb,
  createDefaultAuditRuleConfig,
  loadAuditRuleConfig,
  purgeAllAuditRuleConfigs,
} from '@/engine/audit/prescan';
import {
  closeTriageDb,
  loadRepoTriageEntries,
  purgeAllTriageEntries,
} from '@/engine/audit/triage';
import { OllamaClient } from '@/engine/llm';
import { createWebLLMClient } from '@/engine/llm/webllm';
import { createPhase1Pipeline } from '@/engine/pipeline';
import { getSampleRepo } from '@/samples';
import { MINI_API_REPLAY_SNAPSHOT } from '@/samples/miniApiReplaySnapshot';
import { MODE_A_BUDGET, MODE_B_BUDGET } from '@/types';
import {
  closeRepoCacheDb,
  listCachedRepos,
  purgeAllRepoCaches,
} from '@/storage';
import { createAnalysisClient } from '@/workers/analysisClient';
import { applyThemeClass, createWorkbenchStore, type WorkbenchStore } from './workbenchStore';

const WASM_DIR = path.resolve(process.cwd(), 'public', 'wasm');

function createTestAnalysisClient() {
  return createAnalysisClient({
    disableWorker: true,
    fallbackPipeline: createPhase1Pipeline({ wasmOptions: { wasmDirPath: WASM_DIR } }),
  });
}

function createNdjsonResponse(chunks: string[]): Response {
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
  });
}

describe('workbenchStore', () => {
  let store: WorkbenchStore;

  beforeEach(async () => {
    localStorage.clear();
    document.documentElement.classList.add('dark');
    await purgeAllRepoCaches();
    await purgeAllAgentThreads();
    await purgeAllAuditRuleConfigs();
    await purgeAllTriageEntries();
    store = createWorkbenchStore({ analysisClient: createTestAnalysisClient() });
  });

  afterEach(async () => {
    store.getState().dispose();
    await purgeAllRepoCaches();
    await purgeAllAgentThreads();
    await purgeAllAuditRuleConfigs();
    await purgeAllTriageEntries();
    await closeRepoCacheDb();
    await closeAgentThreadDb();
    await closeAuditRuleDb();
    await closeTriageDb();
    vi.unstubAllGlobals();
  });

  it('defaults to dark theme and syncs theme toggles with DOM and localStorage', () => {
    expect(store.getState().theme).toBe('dark');
    store.getState().toggleTheme();
    expect(store.getState().theme).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(localStorage.getItem('ce-theme')).toBe('light');

    store.getState().toggleTheme();
    expect(store.getState().theme).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(localStorage.getItem('ce-theme')).toBe('dark');
  });

  it('loads mini-api, computes blast radius, finds callers, and switches cached repos', async () => {
    await store.getState().loadSampleRepoById('mini-api');

    const state = store.getState();
    expect(state.repoIndex?.repoId).toBe('sample:mini-api');
    expect(state.cachedRepos.length).toBe(1);
    expect(state.selectedFilePath).toBeTruthy();

    const files = Object.keys(state.repoIndex?.files ?? {});
    const targetFile = files.find((f) => f.includes('db')) ?? files[0]!;
    state.selectFile(targetFile);
    expect(store.getState().selectedFilePath).toBe(targetFile);

    await store.getState().runBlastRadius(targetFile);
    expect(store.getState().blastRadiusResult).not.toBeNull();
    expect(store.getState().leftTab).toBe('blast');

    const symbol = Object.values(store.getState().repoIndex?.symbols ?? {})[0];
    if (symbol) {
      await store.getState().findCallersForSymbol(symbol);
      expect(store.getState().callerResults[symbol.id]).toBeDefined();
    }

    // Load second sample and switch back from IndexedDB cache
    await store.getState().loadSampleRepoById('py-service');
    expect(store.getState().repoIndex?.repoId).toBe('sample:py-service');
    expect(store.getState().cachedRepos.length).toBe(2);

    await store.getState().switchCachedRepo('sample:mini-api');
    expect(store.getState().repoIndex?.repoId).toBe('sample:mini-api');
  });

  it('records an honest error directing user to diagnostics when Ollama is not connected', async () => {
    await store.getState().loadSampleRepoById('mini-api');
    store.setState({
      mode: 'ollama',
      diagnostics: {
        ...store.getState().diagnostics,
        status: 'not_running',
      },
    });

    await store.getState().sendQuestion('Explain the architecture');
    const thread = store.getState().threads.find((t) => t.id === store.getState().activeThreadId);
    const assistantTurn = thread?.turns.find((turn) => turn.role === 'assistant');

    expect(assistantTurn?.error).toMatch(/Ollama Diagnostics/i);
  });

  it('runs a mocked Ollama NDJSON agent turn, verifies citations, supports jump history, and purges both IndexedDB stores', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/api/tags')) {
        return new Response(
          JSON.stringify({
            models: [{ name: 'qwen2.5-coder:7b', size: 4_500_000_000 }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/ps')) {
        return new Response(JSON.stringify({ models: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/show')) {
        return new Response(
          JSON.stringify({
            details: { family: 'qwen2', parameter_size: '7B', quantization_level: 'Q4_K_M' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/chat')) {
        const files = Object.keys(store.getState().repoIndex?.files ?? {});
        const firstFile = files[0] ?? 'src/server.ts';
        const envelope = JSON.stringify({
          checklist: ['Inspect repository map', 'Cite entry point'],
          finalAnswer: `Entry module is defined at [${firstFile}:1-2].`,
        });
        return createNdjsonResponse([
          `${JSON.stringify({ model: 'qwen2.5-coder:7b', message: { role: 'assistant', content: envelope }, done: false })}\n`,
          `${JSON.stringify({ model: 'qwen2.5-coder:7b', message: { role: 'assistant', content: '' }, done: true, eval_count: 24, eval_duration: 1_000_000_000 })}\n`,
        ]);
      }
      return new Response('Not Found', { status: 404 });
    });

    const ollamaClient = new OllamaClient({ fetchImpl: fetchMock as typeof fetch });
    store = createWorkbenchStore({
      analysisClient: createTestAnalysisClient(),
      ollamaClient,
    });

    await store.getState().loadSampleRepoById('mini-api');
    await store.getState().probeOllama();
    expect(store.getState().diagnostics.status).toBe('connected');
    expect(store.getState().selectedModel).toBe('qwen2.5-coder:7b');

    await store.getState().sendQuestion('Where is the entry module?');

    const activeThread = store
      .getState()
      .threads.find((t) => t.id === store.getState().activeThreadId);
    expect(activeThread).toBeDefined();
    const assistantTurn = activeThread?.turns.find((t) => t.role === 'assistant');
    expect(assistantTurn?.error).toBeUndefined();
    expect(assistantTurn?.citationHealth?.verified).toBeGreaterThanOrEqual(1);

    const firstCitation = assistantTurn?.citationHealth?.citations[0];
    expect(firstCitation).toBeDefined();
    if (firstCitation) {
      store.getState().jumpToCitation(firstCitation);
      expect(store.getState().selectedFilePath).toBe(firstCitation.filePath);
      expect(store.getState().highlightedRange?.startLine).toBe(firstCitation.startLine);
      expect(store.getState().centerTab).toBe('code');
      expect(store.getState().citationHistory.length).toBeGreaterThanOrEqual(1);
    }

    // Confirm both IndexedDB stores hold data prior to purge
    expect((await listCachedRepos()).length).toBe(1);
    expect((await listRepoThreads('sample:mini-api')).length).toBe(1);

    await store.getState().purgeAllCaches();
    expect((await listCachedRepos()).length).toBe(0);
    expect((await listRepoThreads('sample:mini-api')).length).toBe(0);
    expect(store.getState().repoIndex).toBeNull();
    expect(store.getState().threads).toEqual([]);
    expect(store.getState().selectedFilePath).toBeNull();
  });

  it('accumulates all streaming deltas during the citation repair phase', async () => {
    let chatCall = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/api/tags')) {
        return new Response(
          JSON.stringify({
            models: [{ name: 'qwen2.5-coder:7b', size: 4_500_000_000 }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/ps')) {
        return new Response(JSON.stringify({ models: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/show')) {
        return new Response(
          JSON.stringify({
            details: { family: 'qwen2', parameter_size: '7B', quantization_level: 'Q4_K_M' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/chat')) {
        chatCall += 1;
        if (chatCall === 1) {
          // Unverified file path triggers citation_verification repair pass
          const badEnvelope = JSON.stringify({
            checklist: ['Verify citation'],
            finalAnswer: 'See [src/does-not-exist.ts:1-2].',
          });
          return createNdjsonResponse([
            `${JSON.stringify({ model: 'qwen2.5-coder:7b', message: { role: 'assistant', content: badEnvelope }, done: false })}\n`,
            `${JSON.stringify({ model: 'qwen2.5-coder:7b', message: { role: 'assistant', content: '' }, done: true, eval_count: 12, eval_duration: 500_000_000 })}\n`,
          ]);
        }
        const files = Object.keys(store.getState().repoIndex?.files ?? {}).sort();
        const validFile = files[0] ?? 'package.json';
        return createNdjsonResponse([
          `${JSON.stringify({ model: 'qwen2.5-coder:7b', message: { role: 'assistant', content: 'Chunk1 ' }, done: false })}\n`,
          `${JSON.stringify({ model: 'qwen2.5-coder:7b', message: { role: 'assistant', content: 'Chunk2 ' }, done: false })}\n`,
          `${JSON.stringify({ model: 'qwen2.5-coder:7b', message: { role: 'assistant', content: `[${validFile}:1-2].` }, done: false })}\n`,
          `${JSON.stringify({ model: 'qwen2.5-coder:7b', message: { role: 'assistant', content: '' }, done: true, eval_count: 15, eval_duration: 500_000_000 })}\n`,
        ]);
      }
      return new Response('Not Found', { status: 404 });
    });

    store = createWorkbenchStore({
      analysisClient: createTestAnalysisClient(),
      ollamaClient: new OllamaClient({ fetchImpl: fetchMock as typeof fetch }),
    });

    const seenLiveSnapshots: string[] = [];
    const unsubscribe = store.subscribe((state) => {
      if (state.liveStreamingContent) {
        seenLiveSnapshots.push(state.liveStreamingContent);
      }
    });

    await store.getState().loadSampleRepoById('mini-api');
    await store.getState().probeOllama();
    await store.getState().sendQuestion('Verify streaming repair');
    unsubscribe();

    expect(chatCall).toBe(2);
    expect(seenLiveSnapshots.some((text) => text.includes('Chunk1 Chunk2'))).toBe(true);
  });

  it('persists custom audit rules, local triage decisions across reload, syncs diagram focus, and purges all 4 IndexedDB stores', async () => {
    await store.getState().loadSampleRepoById('mini-api');
    const initialFindings = store.getState().repoIndex?.preScanFindings ?? [];
    expect(initialFindings.length).toBeGreaterThan(0);
    expect(initialFindings.some((f) => f.ruleId === 'SEC-001')).toBe(true);

    // Offline triage records an honest error instead of throwing.
    await store.getState().runAuditTriage();
    expect(store.getState().auditTriageError).toMatch(/Ollama is not connected/i);

    // Persist a local triage decision (false_positive) on a non-SEC-001 finding so it survives rule edits & reload.
    const targetFinding = initialFindings.find((f) => f.ruleId === 'ARCH-004') ?? initialFindings[0]!;
    await store.getState().saveLocalTriage(targetFinding, 'false_positive', 'Intentional shim');
    expect(
      store.getState().repoIndex?.preScanFindings.find((f) => f.id === targetFinding.id)?.triageStatus,
    ).toBe('false_positive');
    expect((await loadRepoTriageEntries('sample:mini-api')).length).toBe(1);

    // Update custom audit rule config: disable SEC-001 and add a safe custom rule.
    const customConfig = createDefaultAuditRuleConfig();
    customConfig.enabledRules['SEC-001'] = false;
    customConfig.customRules = [
      {
        id: 'CUST-001',
        name: 'Detect calculateOrderTotal',
        pattern: 'calculateOrderTotal',
        category: 'architecture',
        severity: 'info',
        message: 'Custom marker hit',
        enabled: true,
      },
    ];
    await store.getState().updateAuditRuleConfig(customConfig);

    const updatedFindings = store.getState().repoIndex?.preScanFindings ?? [];
    expect(updatedFindings.some((f) => f.ruleId === 'SEC-001')).toBe(false);
    expect(updatedFindings.some((f) => f.ruleId === 'CUST-001')).toBe(true);
    expect(await loadAuditRuleConfig('sample:mini-api')).toBeDefined();

    // Triage decision survives custom rule re-run and full repo switch/reload.
    expect(
      updatedFindings.find((f) => f.id === targetFinding.id)?.triageStatus,
    ).toBe('false_positive');

    await store.getState().loadSampleRepoById('py-service');
    await store.getState().switchCachedRepo('sample:mini-api');
    const reloadedFindings = store.getState().repoIndex?.preScanFindings ?? [];
    expect(reloadedFindings.some((f) => f.ruleId === 'SEC-001')).toBe(false);
    expect(reloadedFindings.some((f) => f.ruleId === 'CUST-001')).toBe(true);
    expect(
      reloadedFindings.find((f) => f.id === targetFinding.id)?.triageStatus,
    ).toBe('false_positive');

    // Diagram focus sync updates target focus, hops, kind, and blast highlights.
    store.getState().openDiagramWithFocus('src/db/client.ts', 3);
    expect(store.getState().centerTab).toBe('diagram');
    expect(store.getState().diagramPreferredKind).toBe('dependency_graph');
    expect(store.getState().diagramFocusPath).toBe('src/db/client.ts');
    expect(store.getState().diagramFocusHops).toBe(3);
    expect(store.getState().highlightedTreePaths.has('src/db/client.ts')).toBe(true);
    expect(store.getState().highlightedTreePaths.has('src/index.ts')).toBe(true);

    store.getState().openSequenceDiagramForFile('src/routes/orders.ts');
    expect(store.getState().diagramPreferredKind).toBe('sequence');
    expect(store.getState().diagramSequenceEntryPath).toBe('src/routes/orders.ts');
    expect(store.getState().diagramFocusSyncKey).toBeGreaterThanOrEqual(2);

    // Purge clears all 4 IndexedDB databases and resets Phase 2 state.
    await store.getState().purgeAllCaches();
    expect((await listCachedRepos()).length).toBe(0);
    expect((await listRepoThreads('sample:mini-api')).length).toBe(0);
    expect(await loadAuditRuleConfig('sample:mini-api')).toBeUndefined();
    expect((await loadRepoTriageEntries('sample:mini-api')).length).toBe(0);
    expect(store.getState().localTriageEntries).toEqual([]);
    expect(store.getState().auditRuleConfig.customRules).toEqual([]);
    expect(store.getState().diagramFocusPath).toBeNull();
    expect(store.getState().auditTriageError).toBeNull();
  });

  it('persists lastActiveRepoId, auto-restores it on hydrateCachedRepos, persists onboarding state, and resets on repo switch/purge', async () => {
    await store.getState().loadSampleRepoById('mini-api');
    expect(localStorage.getItem('ce-last-active-repo-id')).toBe('sample:mini-api');

    store.getState().setOnboardingStepIndex(3);
    store.getState().toggleOnboardingStepCompleted('src/index.ts');
    store.getState().dismissOnboardingBanner();
    expect(store.getState().onboardingStepIndex).toBe(3);
    expect(store.getState().onboardingCompletedPaths).toEqual(['src/index.ts']);
    expect(store.getState().onboardingBannerActive).toBe(false);

    // Simulate a fresh page reload creating a new store instance with empty repoIndex.
    store.getState().dispose();
    store = createWorkbenchStore({ analysisClient: createTestAnalysisClient() });
    expect(store.getState().repoIndex).toBeNull();

    await store.getState().hydrateCachedRepos();
    expect(store.getState().repoIndex?.repoId).toBe('sample:mini-api');

    // Loading a different repo resets onboarding progress.
    store.getState().setOnboardingStepIndex(2);
    store.getState().toggleOnboardingStepCompleted('src/index.ts');
    await store.getState().loadSampleRepoById('py-service');
    expect(localStorage.getItem('ce-last-active-repo-id')).toBe('sample:py-service');
    expect(store.getState().onboardingStepIndex).toBe(0);
    expect(store.getState().onboardingCompletedPaths).toEqual([]);
    expect(store.getState().onboardingBannerActive).toBe(false);

    // Purge clears lastActiveRepoId and onboarding state.
    await store.getState().purgeAllCaches();
    expect(localStorage.getItem('ce-last-active-repo-id')).toBeNull();
    expect(store.getState().onboardingStepIndex).toBe(0);
    expect(store.getState().onboardingCompletedPaths).toEqual([]);
    expect(store.getState().onboardingBannerActive).toBe(false);
  });

  it('supports Phase 3 Mode B WebLLM lifecycle, dual-model routing, context budgets, replay snapshot state, isolated snapshot indexing, and citation history navigation', async () => {
    const unloadSpy = vi.fn(async () => {});
    const mockWebLLM = createWebLLMClient({
      checkSupport: async () => ({ supported: true, adapterName: 'Test GPU' }),
      engineFactory: async ({ onProgress }) => {
        onProgress({ progress: 0.5, timeElapsed: 1, text: 'Loading weights' });
        return {
          engine: {
            chat: {
              completions: {
                async create() {
                  const envelope = JSON.stringify({
                    checklist: ['Inspect mini-api'],
                    finalAnswer: 'WebLLM verified [src/index.ts:1-2].',
                  });
                  return (async function* () {
                    yield {
                      id: 'chunk-1',
                      object: 'chat.completion.chunk',
                      created: 0,
                      model: 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC',
                      choices: [{ index: 0, delta: { content: envelope }, finish_reason: 'stop' }],
                    };
                  })();
                },
              },
            },
            interruptGenerate() {},
            unload: unloadSpy,
          },
        };
      },
    });

    const requestedModels: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/api/tags')) {
        return new Response(
          JSON.stringify({
            models: [
              { name: 'qwen2.5-coder:3b', size: 2_000_000_000 },
              { name: 'qwen2.5-coder:7b', size: 4_500_000_000 },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/ps')) {
        return new Response(JSON.stringify({ models: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/show')) {
        return new Response(JSON.stringify({ details: { parameter_size: '7B' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/chat')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { model?: string; messages?: Array<{ content?: string }> };
        requestedModels.push(body.model ?? '');
        const lastMsg = body.messages?.[body.messages.length - 1]?.content ?? '';
        const isFirstCall = requestedModels.length === 1;
        const payload = lastMsg.includes('finding') || lastMsg.includes('rule')
          ? JSON.stringify({
              status: 'confirmed',
              confidence: 0.9,
              explanation: 'Confirmed at [src/index.ts:1-2].',
            })
          : isFirstCall
            ? JSON.stringify({
                checklist: ['List tree'],
                tool: { name: 'list_directory_tree', args: { depth: 1 } },
              })
            : JSON.stringify({
                finalAnswer: 'Routed answer [src/index.ts:1-2].',
              });
        return createNdjsonResponse([
          `${JSON.stringify({ model: body.model, message: { role: 'assistant', content: payload }, done: false })}\n`,
          `${JSON.stringify({ model: body.model, message: { role: 'assistant', content: '' }, done: true })}\n`,
        ]);
      }
      return new Response('Not Found', { status: 404 });
    });

    store.getState().dispose();
    store = createWorkbenchStore({
      analysisClient: createTestAnalysisClient(),
      ollamaClient: new OllamaClient({ fetchImpl: fetchMock as typeof fetch }),
      webllmClient: mockWebLLM,
    });

    await store.getState().loadSampleRepoById('mini-api');
    expect(store.getState().budgetControls.maxSteps).toBe(MODE_A_BUDGET.maxSteps);

    // Budget clamping enforces mode ceilings
    store.getState().updateBudgetControls({ maxSteps: 999 });
    expect(store.getState().budgetControls.maxSteps).toBe(MODE_A_BUDGET.maxSteps);
    store.getState().setMode('webllm');
    expect(store.getState().budgetControls.maxSteps).toBe(MODE_B_BUDGET.maxSteps);

    // Prompt honestly when Mode B WebLLM has no model loaded yet
    await store.getState().sendQuestion('Explain auth');
    const unloadedTurn = store.getState().threads[0]?.turns.at(-1);
    expect(unloadedTurn?.error).toMatch(/No Mode B WebLLM model is loaded/i);

    // Load WebLLM model and run live Q&A
    await store.getState().loadWebLLMModel('Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC');
    expect(store.getState().webllmLoadedModelId).toBe('Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC');
    expect(store.getState().webllmStatus).toBe('ready');

    await store.getState().sendQuestion('Explain mini-api entry');
    const webllmTurn = store.getState().threads[0]?.turns.at(-1);
    expect(webllmTurn?.content).toContain('WebLLM verified');
    expect(store.getState().lastTokenUsage).toBeGreaterThan(0);

    // Switch to Ollama + Dual-Model Routing and confirm plannerModel recorded on tool step
    store.getState().setMode('ollama');
    await store.getState().probeOllama();
    store.getState().setSelectedModel('qwen2.5-coder:7b');
    store.getState().setDualModelRouting({
      enabled: true,
      plannerModel: 'qwen2.5-coder:3b',
      synthesizerModel: 'qwen2.5-coder:7b',
    });

    requestedModels.length = 0;
    await store.getState().sendQuestion('Trace directory layout');
    const routedTurn = store.getState().threads[0]?.turns.at(-1);
    expect(routedTurn?.traceSteps[0]?.modelUsed).toBe('qwen2.5-coder:3b');
    expect(requestedModels[0]).toBe('qwen2.5-coder:3b');

    // Replay snapshot helper + isolated snapshot indexing (does not overwrite active repo)
    store.getState().openReplayWithSnapshot(MINI_API_REPLAY_SNAPSHOT);
    expect(store.getState().replayModeOpen).toBe(true);
    expect(store.getState().activeReplaySnapshot.repoName).toBe(MINI_API_REPLAY_SNAPSHOT.repoName);

    const pySample = getSampleRepo('py-service')!;
    const snapshotResult = await store.getState().indexSnapshotPayload({
      repoId: 'snap-py',
      name: pySample.name,
      rootFingerprint: 'snap-py-fp',
      files: pySample.files.map((f) => ({
        path: f.path,
        content: f.content,
        sizeBytes: new TextEncoder().encode(f.content).byteLength,
      })),
      skippedFiles: [],
      skippedDirs: [],
      budget: {
        totalFiles: pySample.files.length,
        includedFiles: pySample.files.length,
        skippedFiles: 0,
        languageCounts: { python: pySample.files.length },
        estimatedLoc: 100,
        largestFiles: [],
        skippedDirs: [],
        wasmGrammarsNeeded: ['python'],
        estimatedParseTimeMs: 10,
        monorepoPackages: [],
      },
      monorepoPackages: [],
      gitignoreContents: [],
    });
    expect(snapshotResult.index.name).toBe(pySample.name);
    expect(store.getState().repoIndex?.repoId).toBe('sample:mini-api');

    // Citation history navigation back & forward
    store.getState().jumpToCitation({
      raw: '[src/index.ts:1-2]',
      label: 'src/index.ts:1-2',
      filePath: 'src/index.ts',
      startLine: 1,
      endLine: 2,
      status: 'verified',
    });
    store.getState().jumpToCitation({
      raw: '[src/db/client.ts:3-4]',
      label: 'src/db/client.ts:3-4',
      filePath: 'src/db/client.ts',
      startLine: 3,
      endLine: 4,
      status: 'verified',
    });
    expect(store.getState().selectedFilePath).toBe('src/db/client.ts');
    store.getState().navigateCitationHistory('back');
    expect(store.getState().selectedFilePath).toBe('src/index.ts');
    expect(store.getState().scrollToLine).toBe(1);
    store.getState().navigateCitationHistory('forward');
    expect(store.getState().selectedFilePath).toBe('src/db/client.ts');
    expect(store.getState().scrollToLine).toBe(3);

    // Purge unloads WebLLM model if loaded
    await store.getState().purgeAllCaches();
    expect(unloadSpy).toHaveBeenCalledTimes(1);
    expect(store.getState().webllmLoadedModelId).toBeNull();
  });

  it('enforces user and Mode B maxLinesPerRead budgets during agent tool calls and exits Replay mode on setMode', async () => {
    const longContent = Array.from({ length: 140 }, (_, i) => `export const line${i + 1} = ${i + 1};`).join('\n');
    let observedToolResult = '';
    let chatCall = 0;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/api/tags')) {
        return new Response(
          JSON.stringify({ models: [{ name: 'qwen2.5-coder:7b', size: 4_500_000_000 }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/ps')) {
        return new Response(JSON.stringify({ models: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/show')) {
        return new Response(JSON.stringify({ details: { parameter_size: '7B' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/chat')) {
        chatCall += 1;
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          messages?: Array<{ content?: string }>;
        };
        if (chatCall === 1) {
          const toolCall = JSON.stringify({
            checklist: ['Read long file slice'],
            tool: {
              name: 'read_file_lines',
              args: { filePath: 'src/long.ts', startLine: 1, endLine: 140 },
            },
          });
          return createNdjsonResponse([
            `${JSON.stringify({ model: 'qwen2.5-coder:7b', message: { role: 'assistant', content: toolCall }, done: false })}\n`,
            `${JSON.stringify({ model: 'qwen2.5-coder:7b', message: { role: 'assistant', content: '' }, done: true })}\n`,
          ]);
        }
        observedToolResult = body.messages?.[body.messages.length - 1]?.content ?? '';
        const finalEnv = JSON.stringify({
          finalAnswer: 'Checked `src/long.ts:L1-L20`.',
        });
        return createNdjsonResponse([
          `${JSON.stringify({ model: 'qwen2.5-coder:7b', message: { role: 'assistant', content: finalEnv }, done: false })}\n`,
          `${JSON.stringify({ model: 'qwen2.5-coder:7b', message: { role: 'assistant', content: '' }, done: true })}\n`,
        ]);
      }
      return new Response('Not Found', { status: 404 });
    });

    store.getState().dispose();
    store = createWorkbenchStore({
      analysisClient: createTestAnalysisClient(),
      ollamaClient: new OllamaClient({ fetchImpl: fetchMock as typeof fetch }),
    });

    await store.getState().indexPayload({
      repo: {
        repoId: 'budget-test-repo',
        name: 'budget-test',
        rootFingerprint: 'fp-budget',
        files: [
          {
            path: 'src/long.ts',
            content: longContent,
            sizeBytes: new TextEncoder().encode(longContent).byteLength,
          },
        ],
        skippedFiles: [],
        skippedDirs: [],
        budget: {
          totalFiles: 1,
          includedFiles: 1,
          skippedFiles: 0,
          languageCounts: { typescript: 1 },
          estimatedLoc: 140,
          largestFiles: [],
          skippedDirs: [],
          wasmGrammarsNeeded: ['typescript' as const],
          estimatedParseTimeMs: 10,
          monorepoPackages: [],
        },
        monorepoPackages: [],
        gitignoreContents: [],
      },
      files: [
        {
          path: 'src/long.ts',
          content: longContent,
          sizeBytes: new TextEncoder().encode(longContent).byteLength,
        },
      ],
      budget: {
        totalFiles: 1,
        includedFiles: 1,
        skippedFiles: 0,
        languageCounts: { typescript: 1 },
        estimatedLoc: 140,
        largestFiles: [],
        skippedDirs: [],
        wasmGrammarsNeeded: ['typescript' as const],
        estimatedParseTimeMs: 10,
        monorepoPackages: [],
      },
      filterOptions: { skipTests: false, skipGenerated: false },
      isResync: false,
    });

    await store.getState().probeOllama();
    store.getState().updateBudgetControls({ maxLinesPerRead: 25 });
    await store.getState().sendQuestion('Inspect src/long.ts');

    const turn = store.getState().threads[0]?.turns.at(-1);
    const readStep = turn?.traceSteps.find((s) => s.tool === 'read_file_lines');
    expect(readStep?.linesRead).toBeLessThanOrEqual(25);
    expect(observedToolResult).toContain('"truncated":true');
    expect(observedToolResult).toContain('"endLine":25');

    // Mode switching exits Replay showcase cleanly when switching to Ollama or WebLLM
    store.getState().openReplayWithSnapshot(MINI_API_REPLAY_SNAPSHOT);
    expect(store.getState().replayModeOpen).toBe(true);
    store.getState().setMode('ollama');
    expect(store.getState().replayModeOpen).toBe(false);
    store.getState().setMode('replay');
    expect(store.getState().replayModeOpen).toBe(true);
    store.getState().setMode('webllm');
    expect(store.getState().replayModeOpen).toBe(false);
  });

  it('unpins scopePath for find_callers selection action so cross-file callers remain visible, while pinning scope for file-local actions', async () => {
    const authSource = [
      'export function verifyToken(raw: string): boolean {',
      '  return raw.startsWith("tok_");',
      '}',
    ].join('\n');
    const loginSource = [
      "import { verifyToken } from '../auth';",
      '',
      'export function handleLogin(token: string): boolean {',
      '  return verifyToken(token);',
      '}',
    ].join('\n');

    let observedFindRefsResult = '';
    let chatCall = 0;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/api/tags')) {
        return new Response(
          JSON.stringify({ models: [{ name: 'qwen2.5-coder:7b', size: 4_500_000_000 }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/ps')) {
        return new Response(JSON.stringify({ models: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/show')) {
        return new Response(JSON.stringify({ details: { parameter_size: '7B' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/chat')) {
        chatCall += 1;
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          messages?: Array<{ content?: string }>;
        };
        if (chatCall === 1) {
          const toolCall = JSON.stringify({
            checklist: ['Find cross-file references to verifyToken'],
            tool: {
              name: 'find_references',
              args: { symbolName: 'verifyToken', limit: 20 },
            },
          });
          return createNdjsonResponse([
            `${JSON.stringify({ model: 'qwen2.5-coder:7b', message: { role: 'assistant', content: toolCall }, done: false })}\n`,
            `${JSON.stringify({ model: 'qwen2.5-coder:7b', message: { role: 'assistant', content: '' }, done: true })}\n`,
          ]);
        }
        if (chatCall === 2) {
          observedFindRefsResult = body.messages?.[body.messages.length - 1]?.content ?? '';
          const finalEnv = JSON.stringify({
            finalAnswer:
              'verifyToken is defined in `src/auth.ts:L1-L3` and called in `src/routes/login.ts:L4`.',
          });
          return createNdjsonResponse([
            `${JSON.stringify({ model: 'qwen2.5-coder:7b', message: { role: 'assistant', content: finalEnv }, done: false })}\n`,
            `${JSON.stringify({ model: 'qwen2.5-coder:7b', message: { role: 'assistant', content: '' }, done: true })}\n`,
          ]);
        }
        const explainEnv = JSON.stringify({
          finalAnswer: 'Line-by-line summary of `src/auth.ts:L1-L3`.',
        });
        return createNdjsonResponse([
          `${JSON.stringify({ model: 'qwen2.5-coder:7b', message: { role: 'assistant', content: explainEnv }, done: false })}\n`,
          `${JSON.stringify({ model: 'qwen2.5-coder:7b', message: { role: 'assistant', content: '' }, done: true })}\n`,
        ]);
      }
      return new Response('Not Found', { status: 404 });
    });

    store.getState().dispose();
    store = createWorkbenchStore({
      analysisClient: createTestAnalysisClient(),
      ollamaClient: new OllamaClient({ fetchImpl: fetchMock as typeof fetch }),
    });

    const files = [
      {
        path: 'src/auth.ts',
        content: authSource,
        sizeBytes: new TextEncoder().encode(authSource).byteLength,
      },
      {
        path: 'src/routes/login.ts',
        content: loginSource,
        sizeBytes: new TextEncoder().encode(loginSource).byteLength,
      },
    ];
    const budget = {
      totalFiles: files.length,
      includedFiles: files.length,
      skippedFiles: 0,
      languageCounts: { typescript: files.length },
      estimatedLoc: 8,
      largestFiles: [],
      skippedDirs: [],
      wasmGrammarsNeeded: ['typescript' as const],
      estimatedParseTimeMs: 10,
      monorepoPackages: [],
    };

    await store.getState().indexPayload({
      repo: {
        repoId: 'selection-scope-repo',
        name: 'selection-scope',
        rootFingerprint: 'fp-selection-scope',
        files,
        skippedFiles: [],
        skippedDirs: [],
        budget,
        monorepoPackages: [],
        gitignoreContents: [],
      },
      files,
      budget,
      filterOptions: { skipTests: false, skipGenerated: false },
      isResync: false,
    });

    await store.getState().probeOllama();

    const verifySymbol = Object.values(store.getState().repoIndex?.symbols ?? {}).find(
      (sym) => sym.name === 'verifyToken' && sym.filePath === 'src/auth.ts',
    );
    expect(verifySymbol).toBeDefined();

    // Pre-pin scope to a narrower path so we verify find_callers explicitly clears it to null.
    store.getState().setScopePath('src/auth.ts');

    await store.getState().runSelectionAction({
      action: 'find_callers',
      filePath: 'src/auth.ts',
      startLine: 1,
      endLine: 3,
      selectedText: authSource,
      ...(verifySymbol ? { enclosingSymbol: verifySymbol } : {}),
    });

    expect(store.getState().scopePath).toBeNull();
    expect(observedFindRefsResult).toContain('src/routes/login.ts');
    const findCallersTurn = store.getState().threads[0]?.turns.at(-1);
    expect(findCallersTurn?.scopePath).toBeUndefined();
    expect(findCallersTurn?.content).toContain('src/routes/login.ts');
    if (verifySymbol) {
      expect(
        store
          .getState()
          .callerResults[verifySymbol.id]?.usages.some((u) => u.filePath === 'src/routes/login.ts'),
      ).toBe(true);
    }

    // Non-cross-file selection actions still pin scope to the selected file.
    await store.getState().runSelectionAction({
      action: 'explain_line_by_line',
      filePath: 'src/auth.ts',
      startLine: 1,
      endLine: 3,
      selectedText: authSource,
      ...(verifySymbol ? { enclosingSymbol: verifySymbol } : {}),
    });

    expect(store.getState().scopePath).toBe('src/auth.ts');
    const explainTurn = store.getState().threads[0]?.turns.at(-1);
    expect(explainTurn?.scopePath).toBe('src/auth.ts');
  });

  it('unpins scopePath for check_security selection action so caller sanitization is visible cross-file', async () => {
    const authSource = [
      'export function runRawQuery(sql: string): string {',
      '  return sql;',
      '}',
    ].join('\n');
    const loginSource = [
      "import { runRawQuery } from '../auth';",
      '',
      'export function handleSearch(q: string): string {',
      '  return runRawQuery(q);',
      '}',
    ].join('\n');

    let observedToolResult = '';
    let chatCall = 0;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/api/tags')) {
        return new Response(
          JSON.stringify({ models: [{ name: 'qwen2.5-coder:7b', size: 4_500_000_000 }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/ps')) {
        return new Response(JSON.stringify({ models: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/show')) {
        return new Response(JSON.stringify({ details: { parameter_size: '7B' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/chat')) {
        chatCall += 1;
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          messages?: Array<{ content?: string }>;
        };
        if (chatCall === 1) {
          const toolCall = JSON.stringify({
            checklist: ['Verify caller sanitization for runRawQuery'],
            tool: {
              name: 'find_references',
              args: { symbolName: 'runRawQuery', limit: 20 },
            },
          });
          return createNdjsonResponse([
            `${JSON.stringify({ model: 'qwen2.5-coder:7b', message: { role: 'assistant', content: toolCall }, done: false })}\n`,
            `${JSON.stringify({ model: 'qwen2.5-coder:7b', message: { role: 'assistant', content: '' }, done: true })}\n`,
          ]);
        }
        observedToolResult = body.messages?.[body.messages.length - 1]?.content ?? '';
        const finalEnv = JSON.stringify({
          finalAnswer:
            'runRawQuery in `src/auth.ts:L1-L3` receives unsanitized input from `src/routes/login.ts:L4`.',
        });
        return createNdjsonResponse([
          `${JSON.stringify({ model: 'qwen2.5-coder:7b', message: { role: 'assistant', content: finalEnv }, done: false })}\n`,
          `${JSON.stringify({ model: 'qwen2.5-coder:7b', message: { role: 'assistant', content: '' }, done: true })}\n`,
        ]);
      }
      return new Response('Not Found', { status: 404 });
    });

    store.getState().dispose();
    store = createWorkbenchStore({
      analysisClient: createTestAnalysisClient(),
      ollamaClient: new OllamaClient({ fetchImpl: fetchMock as typeof fetch }),
    });

    const files = [
      { path: 'src/auth.ts', content: authSource, sizeBytes: authSource.length },
      { path: 'src/routes/login.ts', content: loginSource, sizeBytes: loginSource.length },
    ];
    const budget = {
      totalFiles: 2,
      includedFiles: 2,
      skippedFiles: 0,
      languageCounts: { typescript: 2 },
      estimatedLoc: 8,
      largestFiles: [],
      skippedDirs: [],
      wasmGrammarsNeeded: ['typescript' as const],
      estimatedParseTimeMs: 10,
      monorepoPackages: [],
    };

    await store.getState().indexPayload({
      repo: {
        repoId: 'security-scope-repo',
        name: 'security-scope',
        rootFingerprint: 'fp-security-scope',
        files,
        skippedFiles: [],
        skippedDirs: [],
        budget,
        monorepoPackages: [],
        gitignoreContents: [],
      },
      files,
      budget,
      filterOptions: { skipTests: false, skipGenerated: false },
      isResync: false,
    });
    await store.getState().probeOllama();

    store.getState().setScopePath('src/auth.ts');
    await store.getState().runSelectionAction({
      action: 'check_security',
      filePath: 'src/auth.ts',
      startLine: 1,
      endLine: 3,
      selectedText: authSource,
    });

    expect(store.getState().scopePath).toBeNull();
    expect(observedToolResult).toContain('src/routes/login.ts');
  });

  it('invalidates cached localExecutorCache after runAuditTriage so agent tools see updated triage statuses', async () => {
    const vulnerableSource = [
      'export function runDynamic(userInput: string): unknown {',
      '  return eval(userInput);',
      '}',
    ].join('\n');

    let observedPostTriageFindings = '';
    let agentChatCall = 0;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/api/tags')) {
        return new Response(
          JSON.stringify({ models: [{ name: 'qwen2.5-coder:7b', size: 4_500_000_000 }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/ps')) {
        return new Response(JSON.stringify({ models: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/show')) {
        return new Response(JSON.stringify({ details: { parameter_size: '7B' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/chat')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          messages?: Array<{ role?: string; content?: string }>;
        };
        const systemMsg = body.messages?.[0]?.content ?? '';
        // Stage 2 / Stage 3 triage calls use triage system prompts
        if (
          systemMsg.includes('security and code-quality triage reviewer') ||
          systemMsg.includes('triage')
        ) {
          const triageJson = JSON.stringify({
            status: 'confirmed',
            confidence: 0.95,
            explanation: 'Direct eval() on unsanitized input in `src/vuln.ts:L2-L2`.',
          });
          return createNdjsonResponse([
            `${JSON.stringify({ model: 'qwen2.5-coder:7b', message: { role: 'assistant', content: triageJson }, done: false })}\n`,
            `${JSON.stringify({ model: 'qwen2.5-coder:7b', message: { role: 'assistant', content: '' }, done: true })}\n`,
          ]);
        }

        agentChatCall += 1;
        // Agent Q&A calls: 1st & 3rd ask for get_prescan_findings; 2nd & 4th return finalAnswer
        if (agentChatCall === 1 || agentChatCall === 3) {
          const toolCall = JSON.stringify({
            checklist: ['Inspect pre-scan findings'],
            tool: { name: 'get_prescan_findings', args: {} },
          });
          return createNdjsonResponse([
            `${JSON.stringify({ model: 'qwen2.5-coder:7b', message: { role: 'assistant', content: toolCall }, done: false })}\n`,
            `${JSON.stringify({ model: 'qwen2.5-coder:7b', message: { role: 'assistant', content: '' }, done: true })}\n`,
          ]);
        }
        if (agentChatCall === 4) {
          observedPostTriageFindings = body.messages?.[body.messages.length - 1]?.content ?? '';
        }
        const finalEnv = JSON.stringify({
          finalAnswer: 'Checked findings in `src/vuln.ts:L2-L2`.',
        });
        return createNdjsonResponse([
          `${JSON.stringify({ model: 'qwen2.5-coder:7b', message: { role: 'assistant', content: finalEnv }, done: false })}\n`,
          `${JSON.stringify({ model: 'qwen2.5-coder:7b', message: { role: 'assistant', content: '' }, done: true })}\n`,
        ]);
      }
      return new Response('Not Found', { status: 404 });
    });

    store.getState().dispose();
    store = createWorkbenchStore({
      analysisClient: createTestAnalysisClient(),
      ollamaClient: new OllamaClient({ fetchImpl: fetchMock as typeof fetch }),
    });

    const files = [
      { path: 'src/vuln.ts', content: vulnerableSource, sizeBytes: vulnerableSource.length },
    ];
    const budget = {
      totalFiles: 1,
      includedFiles: 1,
      skippedFiles: 0,
      languageCounts: { typescript: 1 },
      estimatedLoc: 3,
      largestFiles: [],
      skippedDirs: [],
      wasmGrammarsNeeded: ['typescript' as const],
      estimatedParseTimeMs: 10,
      monorepoPackages: [],
    };

    await store.getState().indexPayload({
      repo: {
        repoId: 'triage-cache-repo',
        name: 'triage-cache',
        rootFingerprint: 'fp-triage-cache',
        files,
        skippedFiles: [],
        skippedDirs: [],
        budget,
        monorepoPackages: [],
        gitignoreContents: [],
      },
      files,
      budget,
      filterOptions: { skipTests: false, skipGenerated: false },
      isResync: false,
    });
    await store.getState().probeOllama();

    expect(store.getState().repoIndex?.preScanFindings.length).toBeGreaterThan(0);
    expect(store.getState().repoIndex?.preScanFindings[0]?.triageStatus).toBe('pending');

    // Call 1 + 2: warm localExecutorCache with pre-triage findings ('pending')
    await store.getState().sendQuestion('List findings before triage');

    // Call 3: run Stage 2/3 LLM triage -> updates finding to 'confirmed'
    await store.getState().runAuditTriage();
    expect(store.getState().repoIndex?.preScanFindings[0]?.triageStatus).toBe('confirmed');

    // Call 4 + 5: agent calls get_prescan_findings again -> MUST see 'confirmed', not stale 'pending'
    await store.getState().sendQuestion('List findings after triage');
    expect(observedPostTriageFindings).toContain('"triageStatus":"confirmed"');
    expect(observedPostTriageFindings).not.toContain('"triageStatus":"pending"');
  });

  it('guards exportModalOpen when no repo is loaded and exits Replay mode on repo index, switch, or purge', async () => {
    // 1. Export modal cannot become invisibly stuck open when repoIndex is null
    store.getState().setExportModalOpen(true);
    expect(store.getState().exportModalOpen).toBe(false);

    // 2. Load mini-api, then enter Replay mode, then load py-service -> must exit Replay cleanly
    await store.getState().loadSampleRepoById('mini-api');
    store.getState().setMode('replay');
    expect(store.getState().mode).toBe('replay');
    expect(store.getState().replayModeOpen).toBe(true);

    await store.getState().loadSampleRepoById('py-service');
    expect(store.getState().repoIndex?.repoId).toBe('sample:py-service');
    expect(store.getState().replayModeOpen).toBe(false);
    expect(store.getState().mode).toBe('ollama');

    // 3. Re-enter Replay mode, then switchCachedRepo to mini-api -> must exit Replay cleanly
    store.getState().setMode('replay');
    expect(store.getState().replayModeOpen).toBe(true);
    await store.getState().switchCachedRepo('sample:mini-api');
    expect(store.getState().repoIndex?.repoId).toBe('sample:mini-api');
    expect(store.getState().replayModeOpen).toBe(false);
    expect(store.getState().mode).toBe('ollama');

    // 4. Re-enter Replay mode + open export modal, then purgeAllCaches -> exits Replay & closes export
    store.getState().setExportModalOpen(true);
    expect(store.getState().exportModalOpen).toBe(true);
    store.getState().setMode('replay');
    await store.getState().purgeAllCaches();
    expect(store.getState().replayModeOpen).toBe(false);
    expect(store.getState().mode).toBe('ollama');
    expect(store.getState().exportModalOpen).toBe(false);
  });

  it('preserves user Pre-Index Filter choices across resyncActiveFolder', async () => {
    const encoder = new TextEncoder();
    const makeFileHandle = (name: string, content: string) => {
      const bytes = encoder.encode(content);
      return {
        kind: 'file' as const,
        name,
        async getFile() {
          return {
            size: bytes.byteLength,
            lastModified: Date.now(),
            async arrayBuffer() {
              return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
            },
          };
        },
      };
    };

    const appSource = 'export const appVersion = 1;\n';
    const testSource = 'export const shouldStaySkipped = true;\n';
    // ~540 KB markdown doc (> 512 KB default, < 1024 KB custom, fast non-AST indexing)
    const largeDoc = `${'# Documentation line with standard width padding\n'.repeat(11_500)}`;

    const dirHandle = {
      kind: 'directory' as const,
      name: 'filter-resync-repo',
      async *values() {
        yield {
          kind: 'directory' as const,
          name: 'src',
          async *values() {
            yield makeFileHandle('app.ts', appSource);
            yield makeFileHandle('app.test.ts', testSource);
            yield makeFileHandle('large.md', largeDoc);
          },
        };
      },
    };

    const initialFiles = [
      { path: 'src/app.ts', content: appSource, sizeBytes: encoder.encode(appSource).byteLength },
      { path: 'src/large.md', content: largeDoc, sizeBytes: encoder.encode(largeDoc).byteLength },
    ];
    const budget = {
      totalFiles: 3,
      includedFiles: 2,
      skippedFiles: 1,
      languageCounts: { typescript: 1, markdown: 1 },
      estimatedLoc: 11_501,
      largestFiles: [],
      skippedDirs: [],
      wasmGrammarsNeeded: ['typescript' as const],
      estimatedParseTimeMs: 10,
      monorepoPackages: [],
    };

    await store.getState().indexPayload({
      repo: {
        repoId: 'filter-resync-repo',
        name: 'filter-resync-repo',
        rootFingerprint: 'fp-filter-resync',
        files: initialFiles,
        skippedFiles: [],
        skippedDirs: [],
        budget,
        monorepoPackages: [],
        gitignoreContents: [],
      },
      files: initialFiles,
      budget,
      filterOptions: { skipTests: true, skipGenerated: true, maxFileSizeKb: 1024 },
      isResync: false,
      directoryHandle: dirHandle,
    });

    expect(store.getState().repoIndex?.files['src/app.ts']).toBeDefined();
    expect(store.getState().repoIndex?.files['src/large.md']).toBeDefined();
    expect(store.getState().repoIndex?.files['src/app.test.ts']).toBeUndefined();

    // Re-sync must keep skipTests: true (no src/app.test.ts) and maxFileSizeKb: 1024 (keep src/large.md)
    await store.getState().resyncActiveFolder();

    expect(store.getState().repoIndex?.files['src/app.ts']).toBeDefined();
    expect(store.getState().repoIndex?.files['src/large.md']).toBeDefined();
    expect(store.getState().repoIndex?.files['src/app.test.ts']).toBeUndefined();
  });

  it('suppresses CSS transitions synchronously via ce-theme-switching during Dark <-> Light flips', () => {
    document.documentElement.classList.add('dark');
    const sawSwitchingClass: boolean[] = [];
    const originalToggle = DOMTokenList.prototype.toggle;
    const toggleSpy = vi
      .spyOn(document.documentElement.classList, 'toggle')
      .mockImplementation(function (this: DOMTokenList, token: string, force?: boolean) {
        if (token === 'dark') {
          sawSwitchingClass.push(document.documentElement.classList.contains('ce-theme-switching'));
        }
        return originalToggle.call(this, token, force);
      });

    try {
      applyThemeClass('light');
      expect(sawSwitchingClass).toEqual([true]);
      expect(document.documentElement.classList.contains('dark')).toBe(false);
      expect(document.documentElement.classList.contains('ce-theme-switching')).toBe(false);

      applyThemeClass('dark');
      expect(sawSwitchingClass).toEqual([true, true]);
      expect(document.documentElement.classList.contains('dark')).toBe(true);
      expect(document.documentElement.classList.contains('ce-theme-switching')).toBe(false);
    } finally {
      toggleSpy.mockRestore();
    }
  });
});
