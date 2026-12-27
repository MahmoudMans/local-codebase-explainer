import { expect, test } from '@playwright/test';
import { startMockOllamaServer, type MockOllamaServer } from './helpers/mockOllama';

test.describe('E2E 02 — Mode A Local Ollama Q&A, Dual-Model Trace, Stop Abort, Audit Triage & Diagram Self-Repair', () => {
  let mockOllama: MockOllamaServer;

  test.beforeAll(async () => {
    mockOllama = await startMockOllamaServer();
  });

  test.afterAll(async () => {
    await mockOllama.close();
  });

  test('runs Mode A Q&A with dual-model badges, citation repair, hover-peek, click-to-jump, Stop abort, Audit Triage, and Diagram Self-Repair', async ({
    page,
  }) => {
    // Point app to our real local loopback mock Ollama HTTP server (validated via validateLoopbackOllamaUrl)
    await page.addInitScript((ollamaUrl: string) => {
      window.localStorage.setItem('ce-ollama-url', ollamaUrl);
    }, mockOllama.baseUrl);

    await page.goto('/');

    // Load mini-api quickly from welcome card
    await page.getByRole('button', { name: /Load mini-api/i }).click();
    await expect(page.getByRole('tree', { name: /Repository files/i })).toBeVisible({
      timeout: 20_000,
    });

    // 1. Verify Ollama auto-discovery & Diagnostics drawer shows Connected + models + /api/ps VRAM (US-3.04)
    await page.getByRole('button', { name: /Mode and model selector/i }).click();
    await page.getByRole('menuitem', { name: /Open Diagnostics/i }).click();
    const diagDialog = page.getByRole('dialog');
    await expect(diagDialog).toBeVisible();
    await expect(diagDialog.getByText(/Connected/i).first()).toBeVisible({ timeout: 10_000 });
    await expect(diagDialog.getByText('qwen2.5-coder:7b').first()).toBeVisible();
    await expect(diagDialog.getByText('qwen2.5-coder:3b').first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(diagDialog).toBeHidden();

    // 2. Enable Dual-Model Routing in Settings (planner: 3b, synthesizer: 7b) (US-3.41)
    await page.getByRole('button', { name: /Settings/i }).click();
    const settingsDialog = page.getByRole('dialog');
    await expect(settingsDialog).toBeVisible();
    const dualToggle = settingsDialog.getByRole('checkbox', { name: /Enable Dual-Model Routing/i });
    await dualToggle.check();
    await expect(dualToggle).toBeChecked();
    await page.keyboard.press('Escape');
    await expect(settingsDialog).toBeHidden();

    // 3. Configure mock Ollama for streaming NDJSON Q&A with planner tool step, synthesis handoff,
    //    and 1 citation verification repair turn producing Verified + Auto-Repaired badges (US-3.14, US-3.15, US-3.16, US-3.41)
    mockOllama.resetLogs();
    mockOllama.setChatHandler((body, callIndex) => {
      if (callIndex === 0) {
        // Planner (3b) requests read_file_lines
        const payload = JSON.stringify({
          checklist: ['Inspect JWT verification', 'Verify DB helper callers'],
          tool: {
            name: 'read_file_lines',
            args: { filePath: 'src/auth/jwt.ts', startLine: 1, endLine: 20 },
          },
        });
        return {
          model: body.model ?? 'qwen2.5-coder:3b',
          chunks: [payload.slice(0, 40), payload.slice(40)],
          chunkDelayMs: 15,
        };
      }
      if (callIndex === 1) {
        // Planner finishes investigation
        return {
          model: body.model ?? 'qwen2.5-coder:3b',
          chunks: [JSON.stringify({ finalAnswer: 'Draft ready for synthesis.' })],
          chunkDelayMs: 10,
        };
      }
      if (callIndex === 2) {
        // Synthesizer (7b) first draft includes one invalid path to trigger 1 repair turn
        const draft = JSON.stringify({
          finalAnswer:
            'Auth tokens are checked in `src/auth/jwt.ts:L1-L10` and imaginary `src/ghost/nope.ts:L5-L9`.',
        });
        return {
          model: body.model ?? 'qwen2.5-coder:7b',
          chunks: [draft.slice(0, 50), draft.slice(50)],
          chunkDelayMs: 15,
        };
      }
      // Citation repair turn (7b) fixes invalid path and includes basename-repaired client.ts
      const repaired = JSON.stringify({
        finalAnswer:
          'Auth verifies tokens in `src/auth/jwt.ts:L1-L10` and queries users via `client.ts:L1-L8`.',
      });
      return {
        model: body.model ?? 'qwen2.5-coder:7b',
        chunks: [repaired.slice(0, 45), repaired.slice(45)],
        chunkDelayMs: 15,
      };
    });

    const composer = page.getByLabel(/Ask the codebase agent/i);
    await composer.fill('How does authentication verify tokens?');
    await page.getByRole('button', { name: /^Send$/i }).click();

    // Wait for verified citation health strip to appear
    await expect(page.getByText(/1\/2 Verified/i)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/1 Auto-Repaired/i)).toBeVisible();
    await expect(page.getByText(/0 Unverified/i)).toBeVisible();

    // Verify live token budget meter reflects consumed tokens (US-3.42)
    const tokenMeter = page.getByTestId('agent-token-meter');
    await expect(tokenMeter).toBeVisible();
    await expect(tokenMeter).toContainText(/[1-9][\d,]*\s*\/\s*[\d,]+\s*tok/i);

    // Verify dual-model trace badges: synthesizer badge on turn card + planner badge on tool trace step
    await expect(page.getByTestId('turn-model-badge').first()).toHaveText('qwen2.5-coder:7b');
    const traceSummary = page.locator('details.ce-trace-details summary').first();
    await expect(traceSummary).toContainText(/Repaired 1×/i);
    // Ensure trace is expanded to inspect planner model badges
    const traceDetails = page.locator('details.ce-trace-details').first();
    if ((await traceDetails.getAttribute('open')) === null) {
      await traceSummary.click();
    }
    await expect(traceDetails.getByText('qwen2.5-coder:3b').first()).toBeVisible();
    await expect(traceDetails.getByText('read_file_lines').first()).toBeVisible();

    // Verify hover-peek card appears on hover over verified citation badge (US-3.16)
    const jwtBadge = page
      .locator('button[data-citation-status="verified"]', { hasText: 'src/auth/jwt.ts' })
      .first();
    await jwtBadge.hover();
    await expect(page.getByRole('tooltip')).toBeVisible({ timeout: 5_000 });

    // Click citation badge -> jumps straight to src/auth/jwt.ts in Code Reader
    await jwtBadge.click();
    await expect(page.getByRole('tab', { name: /Code Reader/i })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.getByText('src/auth/jwt.ts').first()).toBeVisible();

    // 4. Verify instant Stop abort mid-stream (US-3.20)
    mockOllama.resetLogs();
    mockOllama.setChatHandler((body) => ({
      model: body.model ?? 'qwen2.5-coder:3b',
      chunks: Array.from({ length: 40 }, () => ' '),
      chunkDelayMs: 120,
    }));

    await composer.fill('Slow stream that we will abort immediately');
    await page.getByRole('button', { name: /^Send$/i }).click();

    const stopButton = page.getByRole('button', { name: /Stop generation/i });
    await expect(stopButton).toBeVisible({ timeout: 5_000 });
    await stopButton.click();

    // Stop completes promptly, aborts the real HTTP stream on the mock server, and marks turn Stopped
    await expect(stopButton).toBeHidden({ timeout: 5_000 });
    await expect(page.getByText('Stopped').first()).toBeVisible({ timeout: 5_000 });
    await expect.poll(() => mockOllama.abortedStreams, { timeout: 5_000 }).toBeGreaterThanOrEqual(1);

    // 5. Verify Multi-Stage Audit Triage (Stage 2–3) against local mock Ollama (US-3.27, US-3.29)
    mockOllama.resetLogs();
    mockOllama.setChatHandler((body) => {
      const promptText = body.messages?.map((m) => m.content).join('\n') ?? '';
      if (promptText.includes('SEC-003')) {
        return {
          model: body.model ?? 'qwen2.5-coder:3b',
          chunks: [
            JSON.stringify({
              status: 'confirmed',
              confidence: 0.94,
              explanation:
                'Confirmed untrusted email input reaches SQL interpolation at `src/db/client.ts:L18-L24`.',
              suggestedPatchDiff: [
                '--- a/src/db/client.ts',
                '+++ b/src/db/client.ts',
                '@@ -20,1 +20,1 @@',
                '-  const sql = `SELECT id, email FROM users WHERE email = \'${email}\'`;',
                '+  const sql = "SELECT id, email FROM users WHERE email = $1";',
              ].join('\n'),
            }),
          ],
          chunkDelayMs: 5,
        };
      }
      if (promptText.includes('ARCH-004')) {
        return {
          model: body.model ?? 'qwen2.5-coder:3b',
          chunks: [
            JSON.stringify({
              status: 'false_positive',
              confidence: 0.88,
              explanation: 'Exported type used by external consumers; safe to suppress.',
            }),
          ],
          chunkDelayMs: 5,
        };
      }
      return {
        model: body.model ?? 'qwen2.5-coder:3b',
        chunks: [
          JSON.stringify({
            status: 'needs_review',
            confidence: 0.65,
            explanation: 'Requires manual context verification across dynamic callers.',
          }),
        ],
        chunkDelayMs: 5,
      };
    });

    await page.getByRole('tab', { name: /^Audit\s+\d+$/i }).click();
    const runTriageBtn = page.getByRole('button', { name: /Run Stage 2–3 LLM Triage/i });
    await expect(runTriageBtn).toBeEnabled({ timeout: 5_000 });
    await runTriageBtn.click();

    await expect(page.getByText(/Triage complete:/i)).toBeVisible({ timeout: 20_000 });
    const confirmedBadge = page.getByRole('list').getByText('LLM-Confirmed').first();
    await expect(confirmedBadge).toBeVisible();
    // Expand the confirmed SEC-003 finding to verify Read-Only Patch Preview + Copy Patch
    await page.getByRole('button', { name: /SEC-003/i }).first().click();
    await expect(page.getByRole('button', { name: /Copy Patch/i }).first()).toBeVisible();

    // 6. Verify Diagram Self-Repair loop (Attempt 0 syntax error -> Attempt 1 repaired -> LLM Repaired (1)) (US-3.22)
    mockOllama.resetLogs();
    mockOllama.setChatHandler((body, callIndex) => {
      if (callIndex === 0) {
        // Intentionally invalid Mermaid syntax so mermaid.parse() rejects it
        return {
          model: body.model ?? 'qwen2.5-coder:7b',
          chunks: ['flowchart TD\n  broken_node[Unclosed (label] -->--> ghost'],
          chunkDelayMs: 10,
        };
      }
      // Verify repair prompt received the Mermaid syntax error diagnostics and emit valid diagram
      const repairPrompt = body.messages?.map((m) => m.content).join('\n') ?? '';
      const hasErrorFeedback = /Parser error:/i.test(repairPrompt);
      const fixedSource = hasErrorFeedback
        ? [
            'flowchart TD',
            '  sub_api["API Routes"]',
            '  sub_core["Core Services"]',
            '  sub_db["Database Layer"]',
            '  sub_api --> sub_core',
            '  sub_core --> sub_db',
          ].join('\n')
        : 'invalid_still';
      return {
        model: body.model ?? 'qwen2.5-coder:7b',
        chunks: ['```mermaid\n', fixedSource, '\n```'],
        chunkDelayMs: 10,
      };
    });

    await page.getByRole('tab', { name: /Architecture Diagram/i }).click();
    const enhanceBtn = page.getByRole('button', { name: /Enhance with Local LLM/i });
    await expect(enhanceBtn).toBeEnabled({ timeout: 15_000 });
    await enhanceBtn.click();

    await expect(page.getByText(/LLM Repaired \(1\)/i)).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('svg').first()).toBeVisible();
    // Confirm dual-model synthesis routing used 7b for diagram enhancement
    const diagramChatCalls = mockOllama.requests.filter((r) => r.url === '/api/chat');
    expect(diagramChatCalls.length).toBeGreaterThanOrEqual(2);
    expect(diagramChatCalls[0]?.model).toBe('qwen2.5-coder:7b');
  });
});
