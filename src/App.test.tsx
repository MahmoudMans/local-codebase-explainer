import path from 'node:path';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearToasts } from '@/components/toast';
import {
  closeAgentThreadDb,
  listRepoThreads,
  purgeAllAgentThreads,
} from '@/engine/agent';
import { closeAuditRuleDb, purgeAllAuditRuleConfigs } from '@/engine/audit/prescan';
import { closeTriageDb, purgeAllTriageEntries } from '@/engine/audit/triage';
import { OllamaClient } from '@/engine/llm';
import { createPhase1Pipeline } from '@/engine/pipeline';
import {
  closeRepoCacheDb,
  listCachedRepos,
  purgeAllRepoCaches,
} from '@/storage';
import { createWorkbenchStore, type WorkbenchStore } from '@/store';
import { createAnalysisClient } from '@/workers/analysisClient';
import { App } from './App';

const WASM_DIR = path.resolve(process.cwd(), 'public', 'wasm');

function createNdjsonResponse(lines: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const line of lines) {
        controller.enqueue(encoder.encode(line));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'application/x-ndjson' },
  });
}

function makeTestStore(ollamaFetch?: typeof fetch): WorkbenchStore {
  return createWorkbenchStore({
    analysisClient: createAnalysisClient({
      disableWorker: true,
      fallbackPipeline: createPhase1Pipeline({ wasmOptions: { wasmDirPath: WASM_DIR } }),
    }),
    ...(ollamaFetch ? { ollamaClient: new OllamaClient({ fetchImpl: ollamaFetch }) } : {}),
  });
}

describe('App integrated 4-zone workbench', () => {
  let store: WorkbenchStore;

  beforeEach(async () => {
    localStorage.clear();
    clearToasts();
    document.documentElement.classList.add('dark');
    await purgeAllRepoCaches();
    await purgeAllAgentThreads();
    await purgeAllAuditRuleConfigs();
    await purgeAllTriageEntries();
  });

  afterEach(async () => {
    store?.getState().dispose();
    await purgeAllRepoCaches();
    await purgeAllAgentThreads();
    await purgeAllAuditRuleConfigs();
    await purgeAllTriageEntries();
    await closeRepoCacheDb();
    await closeAgentThreadDb();
    await closeAuditRuleDb();
    await closeTriageDb();
  });

  it('renders the 4-zone shell, privacy pill, and toggles dark/light theme', async () => {
    const user = userEvent.setup();
    store = makeTestStore();
    render(<App store={store} autoProbe={false} />);

    expect(screen.getByText(/CodeExplainer/i)).toBeInTheDocument();
    expect(screen.getByTestId('privacy-status-pill')).toHaveTextContent(/Localhost Ollama/i);
    expect(document.querySelectorAll('h1').length).toBe(1);
    expect(
      screen.getByRole('heading', {
        level: 1,
        name: /Understand any codebase in minutes/i,
      }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('welcome-drop-card')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Load mini-api/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Load py-service/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Start Interactive Tour/i })).toBeInTheDocument();

    // Switch mode to WebLLM and verify privacy pill reflects In-Browser Only
    act(() => {
      store.getState().setMode('webllm');
    });
    expect(screen.getByTestId('privacy-status-pill')).toHaveTextContent(/In-Browser Only/i);

    // Toggle theme dark -> light -> dark
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    await user.click(screen.getByRole('button', { name: /switch to light theme/i }));
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(localStorage.getItem('ce-theme')).toBe('light');

    await user.click(screen.getByRole('button', { name: /switch to dark theme/i }));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('loads mini-api, navigates file tree + outline, finds callers, runs agent turn with verified citation jump, and purges caches', async () => {
    const user = userEvent.setup();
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
        const files = Object.keys(store.getState().repoIndex?.files ?? {}).sort();
        const target = files[0] ?? 'src/server.ts';
        const envelope = JSON.stringify({
          checklist: ['Check indexed entry file'],
          finalAnswer: `Verified entry point is [${target}:1-2].`,
        });
        return createNdjsonResponse([
          `${JSON.stringify({ model: 'qwen2.5-coder:7b', message: { role: 'assistant', content: envelope }, done: false })}\n`,
          `${JSON.stringify({ model: 'qwen2.5-coder:7b', message: { role: 'assistant', content: '' }, done: true, eval_count: 16, eval_duration: 500_000_000 })}\n`,
        ]);
      }
      return new Response('Not Found', { status: 404 });
    });

    store = makeTestStore(fetchMock as typeof fetch);
    render(<App store={store} autoProbe />);

    // Wait for non-blocking Ollama probe
    await waitFor(() => {
      expect(store.getState().diagnostics.status).toBe('connected');
    });

    // Open and inspect Ollama Diagnostics Drawer via unified TopBar Status & Runtime pill menu
    const topBar = screen.getByRole('banner');
    await user.click(within(topBar).getByRole('button', { name: /mode and model selector/i }));
    await user.click(screen.getByRole('menuitem', { name: /open diagnostics/i }));
    expect(screen.getByRole('dialog', { name: /Ollama Diagnostics/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /close diagnostics/i }));

    // Load mini-api sample repository via quick-start button
    await user.click(screen.getByRole('button', { name: /Load mini-api/i }));
    await waitFor(
      () => {
        expect(store.getState().repoIndex?.repoId).toBe('sample:mini-api');
      },
      { timeout: 5_000 },
    );

    // Confirm file tree displays real repo files
    const filePaths = Object.keys(store.getState().repoIndex?.files ?? {}).sort();
    expect(filePaths.length).toBeGreaterThan(0);
    const targetFile = filePaths[0]!;
    const secondFile = filePaths[1] ?? targetFile;

    // Confirm repo-aware contextual starters appear automatically in AgentWorkbench on a new thread
    const startersGroup = screen.getByRole('group', {
      name: /suggested prompts for this repository/i,
    });
    expect(within(startersGroup).getAllByRole('button').length).toBeGreaterThan(0);

    // Select second file in store / verify real CodeReader (not Suspense fallback) reflects it
    act(() => {
      store.getState().selectFile(secondFile);
    });
    expect(
      await screen.findByTestId('code-reader-breadcrumb', undefined, { timeout: 5_000 }),
    ).toHaveTextContent(secondFile);

    // Trigger Find Callers via Outline button if present
    const findCallersButtons = screen.queryAllByRole('button', { name: /callers/i });
    if (findCallersButtons[0]) {
      await user.click(findCallersButtons[0]);
      await waitFor(() => {
        expect(Object.keys(store.getState().callerResults).length).toBeGreaterThan(0);
      });
    }

    // Run an agent Q&A turn against mocked Ollama NDJSON
    const composer = screen.getByLabelText(/Ask the codebase agent/i);
    // Focus directly due to jsdom lacking native HTMLDialogElement.showModal focus restoration.
    composer.focus();
    await user.type(composer, 'Where is the entry file?');
    expect(composer).toHaveValue('Where is the entry file?');
    const sendButton = screen.getByRole('button', { name: /^send$/i });
    expect(sendButton).toBeEnabled();
    await user.click(sendButton);

    await waitFor(() => {
      const assistant = store.getState().threads[0]?.turns.find((t) => t.role === 'assistant');
      expect(assistant).toBeDefined();
      expect(assistant?.error).toBeUndefined();
      expect(assistant?.content).toContain(targetFile);
    });
    expect(screen.getByText(`${targetFile}:L1-L2`)).toBeInTheDocument();

    // Clicking the verified citation jumps & highlights the Code Reader on targetFile
    await user.click(screen.getByRole('button', { name: new RegExp(`${targetFile}:L1-L2.*verified`, 'i') }));
    expect(store.getState().selectedFilePath).toBe(targetFile);
    expect(store.getState().highlightedRange?.startLine).toBe(1);
    expect(store.getState().highlightedRange?.status).toBe('verified');

    // Confirm IndexedDB stores populated
    expect((await listCachedRepos()).length).toBe(1);
    expect((await listRepoThreads('sample:mini-api')).length).toBe(1);

    // Purge Cache via store action clears both IndexedDB stores and returns to WelcomeCanvas
    await act(async () => {
      await store.getState().purgeAllCaches();
    });
    expect((await listCachedRepos()).length).toBe(0);
    expect((await listRepoThreads('sample:mini-api')).length).toBe(0);
    expect(screen.getByTestId('welcome-drop-card')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Load mini-api/i })).toBeInTheDocument();
  }, 15_000);

  it('switches cleanly across Findings, Blast, Audit sub-views, and Explore sub-views', async () => {
    const user = userEvent.setup();
    store = makeTestStore();
    render(<App store={store} autoProbe={false} />);

    await user.click(screen.getByRole('button', { name: /Load mini-api/i }));
    await waitFor(
      () => {
        expect(store.getState().repoIndex?.repoId).toBe('sample:mini-api');
      },
      { timeout: 5_000 },
    );

    // Left Findings tab shows real Stage 1 findings and opens full Audit Board.
    await user.click(screen.getByRole('tab', { name: /findings/i }));
    expect(screen.getByRole('button', { name: /open full audit board/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /open full audit board/i }));
    expect(store.getState().centerTab).toBe('audit');
    const auditPanel = screen.getByRole('tabpanel', { name: /^audit/i });
    expect(within(auditPanel).getByText(/Audit Findings Board/i)).toBeInTheDocument();

    // Audit sub-tabs: Refactor Advisor, Audit Rules, Dead Code.
    await user.click(within(auditPanel).getByRole('tab', { name: /refactor advisor/i }));
    expect(
      within(auditPanel).getByRole('region', { name: /prioritized refactoring roadmap/i }),
    ).toBeInTheDocument();

    await user.click(within(auditPanel).getByRole('tab', { name: /audit rules/i }));
    expect(
      within(auditPanel).getByRole('region', { name: /Custom Audit Rule Manager/i }),
    ).toBeInTheDocument();
    expect(within(auditPanel).getByRole('switch', { name: /SEC-001/i })).toBeInTheDocument();

    await user.click(within(auditPanel).getByRole('tab', { name: /dead code/i }));
    expect(within(auditPanel).getAllByText(/legacyFormatAmount/).length).toBeGreaterThanOrEqual(1);
    expect(
      within(auditPanel).getAllByRole('button', { name: /verify with agent/i }).length,
    ).toBeGreaterThanOrEqual(1);

    // Explore tab: Hotspot Matrix, Onboarding Tour, Data Flow Tracer.
    await user.click(screen.getByRole('tab', { name: /^explore$/i }));
    expect(store.getState().centerTab).toBe('explore');
    const explorePanel = screen.getByRole('tabpanel', { name: /^explore$/i });
    expect(within(explorePanel).getByRole('table')).toBeInTheDocument();

    await user.click(within(explorePanel).getByRole('tab', { name: /onboarding tour/i }));
    expect(within(explorePanel).getByRole('tab', { name: /reading playlist/i })).toBeInTheDocument();

    await user.click(within(explorePanel).getByRole('tab', { name: /data flow tracer/i }));
    expect(within(explorePanel).getByLabelText(/max depth/i)).toBeInTheDocument();

    // Left Blast tab renders full BlastRadiusPanel and syncs tab badge immediately.
    await user.click(screen.getByRole('tab', { name: /blast/i }));
    expect(screen.getByRole('button', { name: /view impact in diagram/i })).toBeInTheDocument();
    expect(store.getState().blastRadiusResult).not.toBeNull();
  });

  it('persists Onboarding Tour progress across Code Reader tab switches and renders the floating OnboardingDock', async () => {
    const user = userEvent.setup();
    store = makeTestStore();
    render(<App store={store} autoProbe={false} />);

    await user.click(screen.getByRole('button', { name: /Load mini-api/i }));
    await waitFor(
      () => {
        expect(store.getState().repoIndex?.repoId).toBe('sample:mini-api');
      },
      { timeout: 5_000 },
    );

    await user.click(screen.getByRole('tab', { name: /^explore$/i }));
    const explorePanel = screen.getByRole('tabpanel', { name: /^explore$/i });
    await user.click(within(explorePanel).getByRole('tab', { name: /onboarding tour/i }));
    expect(within(explorePanel).getByText(/step 1 of \d+/i)).toBeInTheDocument();

    // Clicking Next opens Code Reader with the floating OnboardingDock at Step 2.
    await user.click(within(explorePanel).getByRole('button', { name: /^next$/i }));
    expect(store.getState().centerTab).toBe('code');
    expect(store.getState().onboardingStepIndex).toBe(1);
    expect(store.getState().onboardingBannerActive).toBe(true);

    const dock = screen.getByTestId('onboarding-dock');
    expect(dock).toHaveAttribute('aria-label', 'Guided onboarding walkthrough');
    expect(within(dock).getByText(/step 2 of \d+/i)).toBeInTheDocument();

    // Step forward directly from the floating OnboardingDock -> Step 3.
    await user.click(within(dock).getByRole('button', { name: /^next:/i }));
    expect(store.getState().onboardingStepIndex).toBe(2);
    expect(within(dock).getByText(/step 3 of \d+/i)).toBeInTheDocument();

    // Step back -> Step 2, then forward -> Step 3.
    await user.click(within(dock).getByRole('button', { name: /^prev$/i }));
    expect(store.getState().onboardingStepIndex).toBe(1);
    await user.click(within(dock).getByRole('button', { name: /^next:/i }));
    expect(store.getState().onboardingStepIndex).toBe(2);

    // Mark read toggles completion state.
    await user.click(within(dock).getByRole('button', { name: /mark read/i }));
    expect(store.getState().onboardingCompletedPaths.length).toBe(1);
    expect(within(dock).getByRole('button', { name: /read ✓/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // Dismiss closes the floating dock.
    await user.click(within(dock).getByRole('button', { name: /dismiss onboarding tour/i }));
    expect(screen.queryByTestId('onboarding-dock')).not.toBeInTheDocument();

    // Return to Explore -> Onboarding Tour and verify Step 3 is preserved.
    await user.click(screen.getByRole('tab', { name: /^explore$/i }));
    const returnedExplorePanel = screen.getByRole('tabpanel', { name: /^explore$/i });
    expect(within(returnedExplorePanel).getByText(/step 3 of \d+/i)).toBeInTheDocument();
  });

  it('wires Phase 3 CommandPalette (Cmd/Ctrl+K), SettingsDrawer, ExportCenterModal, ManualDiffExplorer, and Mode C ReplayShowcaseViewer', async () => {
    const user = userEvent.setup();
    store = makeTestStore();
    render(<App store={store} autoProbe={false} />);

    await user.click(screen.getByRole('button', { name: /Load mini-api/i }));
    await waitFor(
      () => {
        expect(store.getState().repoIndex?.repoId).toBe('sample:mini-api');
      },
      { timeout: 5_000 },
    );

    // 1. CommandPalette opens via Ctrl+K and closes on Escape
    await user.keyboard('{Control>}k{/Control}');
    expect(store.getState().commandPaletteOpen).toBe(true);
    expect(screen.getByRole('combobox', { name: /quick jump/i })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(store.getState().commandPaletteOpen).toBe(false);

    // 2. SettingsDrawer opens from TopBar with Mode B WebLLM, Dual-Model Routing, and Budgets
    await user.click(screen.getByRole('button', { name: /^settings$/i }));
    expect(store.getState().settingsOpen).toBe(true);
    const settingsDialog = screen.getByRole('dialog', { name: /settings/i });
    expect(within(settingsDialog).getByRole('heading', { name: /browser webllm/i })).toBeInTheDocument();
    expect(within(settingsDialog).getByRole('heading', { name: /dual-model routing/i })).toBeInTheDocument();
    expect(within(settingsDialog).getByRole('heading', { name: /context budget/i })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(store.getState().settingsOpen).toBe(false);

    // 3. ExportCenterModal opens from TopBar with 4 tabs
    await user.click(screen.getByRole('button', { name: /export center/i }));
    expect(store.getState().exportModalOpen).toBe(true);
    const exportDialog = screen.getByRole('dialog', { name: /export & sanitized replay center/i });
    expect(within(exportDialog).getByRole('tab', { name: /architecture\.md/i })).toBeInTheDocument();
    expect(within(exportDialog).getByRole('tab', { name: /replay snapshot/i })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(store.getState().exportModalOpen).toBe(false);

    // 4. Diff tab renders ManualDiffExplorer
    await user.click(screen.getByRole('tab', { name: /^diff$/i }));
    expect(store.getState().centerTab).toBe('diff');
    const diffPanel = screen.getByRole('tabpanel', { name: /^diff$/i });
    expect(within(diffPanel).getByText(/offline diff analysis/i)).toBeInTheDocument();

    // 5. Mode C ReplayShowcaseViewer lazy-loads when opening Replay from unified Status & Runtime pill menu and exits cleanly
    await user.click(screen.getByRole('button', { name: /mode and model selector/i }));
    await user.click(screen.getByRole('menuitem', { name: /open replay showcase/i }));
    expect(store.getState().replayModeOpen).toBe(true);
    await waitFor(
      () => {
        expect(screen.getByRole('button', { name: /exit replay/i })).toBeInTheDocument();
      },
      { timeout: 5_000 },
    );
    expect(screen.getByTestId('privacy-status-pill')).toHaveTextContent(/static replay/i);
    await user.click(screen.getByRole('button', { name: /exit replay/i }));
    expect(store.getState().replayModeOpen).toBe(false);
  });

  it('keeps TopBar Mode B model isolated from Ollama, disables Export before repo load, preserves workbench h1 across tabs, and resets Diff state on repo switch', async () => {
    const user = userEvent.setup();
    store = makeTestStore();
    render(<App store={store} autoProbe={false} />);

    // 1. Export button is disabled when no repo is loaded
    const exportBtn = screen.getByRole('button', { name: /export center/i });
    expect(exportBtn).toBeDisabled();

    // 2. Mode B TopBar must NOT display Ollama selectedModel or Ollama model list
    act(() => {
      store.setState({
        selectedModel: 'qwen2.5-coder:7b',
        diagnostics: {
          ...store.getState().diagnostics,
          status: 'connected',
          models: [
            { name: 'qwen2.5-coder:7b', sizeBytes: 4_500_000_000 },
            { name: 'qwen2.5-coder:3b', sizeBytes: 2_000_000_000 },
          ],
        },
        mode: 'webllm',
        webllmLoadedModelId: null,
      });
    });

    const modeSelector = screen.getByRole('button', { name: /mode and model selector/i });
    expect(modeSelector).toHaveTextContent(/WebLLM: No model/i);
    expect(modeSelector).not.toHaveTextContent(/qwen2\.5-coder:7b/i);

    await user.click(modeSelector);
    expect(screen.queryByRole('menuitemradio', { name: /qwen2\.5-coder:7b/i })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');

    act(() => {
      store.setState({ mode: 'ollama' });
    });

    // 3. Load mini-api -> Export enabled + persistent h1 across all center tabs
    await user.click(screen.getByRole('button', { name: /Load mini-api/i }));
    await waitFor(
      () => {
        expect(store.getState().repoIndex?.repoId).toBe('sample:mini-api');
      },
      { timeout: 5_000 },
    );
    expect(screen.getByRole('button', { name: /export center/i })).toBeEnabled();

    for (const tabRegex of [/^audit/i, /^explore$/i, /^diff$/i, /code reader/i]) {
      await user.click(screen.getByRole('tab', { name: tabRegex }));
      expect(document.querySelectorAll('h1').length).toBe(1);
    }

    // 4. Load a diff on mini-api, then load py-service -> ManualDiffExplorer resets cleanly
    await user.click(screen.getByRole('tab', { name: /^diff$/i }));
    await user.click(screen.getByRole('button', { name: /load sample diff/i }));
    const diffTextarea = screen.getByRole('textbox', {
      name: /local git diff patch/i,
    }) as HTMLTextAreaElement;
    expect(diffTextarea.value.length).toBeGreaterThan(0);

    await act(async () => {
      await store.getState().loadSampleRepoById('py-service');
    });
    await user.click(screen.getByRole('tab', { name: /^diff$/i }));
    expect(screen.getByRole('textbox', { name: /local git diff patch/i })).toHaveValue('');
  }, 15_000);

  it('mounts ToastViewport for index/purge notifications and toggles sidebars once on Cmd/Ctrl+[ / ] without hijacking text inputs', async () => {
    const user = userEvent.setup();
    store = makeTestStore();
    render(<App store={store} autoProbe={false} />);

    // Load mini-api -> success toast appears in live region viewport
    await user.click(screen.getByRole('button', { name: /Load mini-api/i }));
    await waitFor(
      () => {
        expect(store.getState().repoIndex?.repoId).toBe('sample:mini-api');
      },
      { timeout: 5_000 },
    );
    const notifications = screen.getByRole('status', { name: /notifications/i });
    expect(within(notifications).getByText(/Indexed \d+ files in \d+ ms/i)).toBeInTheDocument();

    // Ensure Cmd/Ctrl+[ and Cmd/Ctrl+] do NOT hijack typing inside editable Agent composer
    const composer = screen.getByLabelText(/Ask the codebase agent/i);
    composer.focus();
    fireEvent.keyDown(composer, { key: '[', ctrlKey: true });
    fireEvent.keyDown(composer, { key: ']', ctrlKey: true });
    expect(screen.getByRole('button', { name: /collapse explorer panel/i })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(screen.getByRole('button', { name: /collapse agent workbench/i })).toHaveAttribute(
      'aria-expanded',
      'true',
    );

    // Blur input -> Cmd/Ctrl+[ collapses left Explorer ONCE (no double-toggle)
    composer.blur();
    fireEvent.keyDown(document.body, { key: '[', ctrlKey: true });
    expect(screen.getByRole('button', { name: /expand explorer panel/i })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    // Cmd/Ctrl+] collapses right Agent Workbench ONCE
    fireEvent.keyDown(document.body, { key: ']', ctrlKey: true });
    expect(screen.getByRole('button', { name: /expand agent workbench/i })).toHaveAttribute(
      'aria-expanded',
      'false',
    );

    // Re-expand Explorer via Cmd/Ctrl+[
    fireEvent.keyDown(document.body, { key: '[', ctrlKey: true });
    expect(screen.getByRole('button', { name: /collapse explorer panel/i })).toHaveAttribute(
      'aria-expanded',
      'true',
    );

    // Purge caches -> info toast appears in viewport
    await act(async () => {
      await store.getState().purgeAllCaches();
    });
    expect(within(notifications).getByText(/Local repository cache purged/i)).toBeInTheDocument();
  }, 15_000);
});
