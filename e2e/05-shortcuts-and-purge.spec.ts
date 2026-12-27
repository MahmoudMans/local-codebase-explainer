import { expect, test } from '@playwright/test';
import { startMockOllamaServer, type MockOllamaServer } from './helpers/mockOllama';

test.describe('E2E 05 — All 6 Keyboard Shortcuts & 1-Click Purge Repo Cache', () => {
  let mockOllama: MockOllamaServer;

  test.beforeAll(async () => {
    mockOllama = await startMockOllamaServer();
  });

  test.afterAll(async () => {
    await mockOllama.close();
  });

  test('verifies all 6 global keyboard shortcuts without input hijacking and 1-click Purge Repo Cache', async ({
    page,
  }) => {
    await page.addInitScript((ollamaUrl: string) => {
      window.localStorage.setItem('ce-ollama-url', ollamaUrl);
    }, mockOllama.baseUrl);

    await page.goto('/');

    // Load mini-api
    await page.getByRole('button', { name: /Load mini-api/i }).click();
    await expect(page.getByRole('tree', { name: /Repository files/i })).toBeVisible({
      timeout: 20_000,
    });

    // Wait for Ollama connection to be ready so we can test citation history (Alt+Left/Right)
    await page.getByRole('button', { name: /Mode and model selector/i }).click();
    await page.getByRole('menuitem', { name: /Open Diagnostics/i }).click();
    await expect(page.getByRole('dialog').getByText(/Connected/i).first()).toBeVisible({
      timeout: 10_000,
    });

    // Shortcut 6a: Esc closes modal overlay (Diagnostics Drawer)
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();

    // Shortcut 1: Cmd/Ctrl + K opens Command Palette and jumps to path:line
    await page.keyboard.press('ControlOrMeta+k');
    const paletteDialog = page.getByRole('dialog');
    await expect(paletteDialog).toBeVisible();
    const paletteInput = paletteDialog.getByRole('combobox');
    await paletteInput.fill('src/db/client.ts:8');
    await page.keyboard.press('Enter');
    await expect(paletteDialog).toBeHidden();
    await expect(page.getByText('src/db/client.ts').first()).toBeVisible();

    // Guardrail check: typing inside textarea must NOT hijack Ctrl+B
    const composer = page.getByLabel(/Ask the codebase agent/i);
    await composer.focus();
    await page.keyboard.press('ControlOrMeta+b');
    // Left tab should still be File Tree, NOT Blast
    await expect(page.getByRole('tab', { name: /File Tree/i })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    // Move focus out of input onto neutral body/tab
    await page.getByRole('tab', { name: /Code Reader/i }).focus();

    // Shortcut 2: Cmd/Ctrl + Shift + D toggles Interactive Architecture Diagram Canvas on & off
    await page.keyboard.press('ControlOrMeta+Shift+D');
    await expect(page.getByRole('tab', { name: /Architecture Diagram/i })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await page.keyboard.press('ControlOrMeta+Shift+D');
    await expect(page.getByRole('tab', { name: /Code Reader/i })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    // Shortcut 3: Cmd/Ctrl + Shift + F switches to Findings Board and focuses filter
    await page.keyboard.press('ControlOrMeta+Shift+F');
    await expect(page.getByRole('tab', { name: /^Audit\s+\d+$/i })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.getByText(/Audit Findings Board/i)).toBeVisible();
    await expect(page.getByTestId('executive-health-summary')).toBeVisible();

    // Return to Code Reader and focus directly inside read-only CodeMirror (.cm-content)
    // to prove global shortcuts work even while reading/selecting source code.
    await page.getByRole('tab', { name: /Code Reader/i }).click();
    const dbReader = page.locator('[aria-label="Read-only source code for src/db/client.ts"]');
    await expect(dbReader).toBeVisible({ timeout: 5_000 });
    await dbReader.click();

    // Shortcut 4: Cmd/Ctrl + B runs Blast-Radius Simulator on currently open file (src/db/client.ts)
    await page.keyboard.press('ControlOrMeta+b');
    await expect(page.getByRole('tab', { name: /^Blast/i })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.getByText(/Direct Callers/i)).toBeVisible({ timeout: 5_000 });
    // Verify highlight toggle reflects active Cmd/Ctrl+B highlight immediately and clears on 1st click
    const highlightBtn = page.getByRole('button', { name: /Highlight in Tree & Diagram/i });
    await expect(highlightBtn).toHaveAttribute('aria-pressed', 'true');
    await highlightBtn.click();
    await expect(highlightBtn).toHaveAttribute('aria-pressed', 'false');

    // Shortcut 5: Alt + Left / Alt + Right navigates citation jump history
    mockOllama.resetLogs();
    mockOllama.setChatHandler((body) => ({
      model: body.model ?? 'qwen2.5-coder:7b',
      chunks: [
        JSON.stringify({
          finalAnswer:
            'Entry is `src/index.ts:L1-L5` and JWT checks live in `src/auth/jwt.ts:L1-L6`.',
        }),
      ],
      chunkDelayMs: 5,
    }));

    await composer.fill('Cite two files');
    await page.getByRole('button', { name: /^Send$/i }).click();
    await expect(page.getByText(/2\/2 Verified/i)).toBeVisible({ timeout: 15_000 });

    // Jump to first citation (src/index.ts), then second citation (src/auth/jwt.ts)
    await page
      .locator('button[data-citation-status="verified"]', { hasText: 'src/index.ts' })
      .first()
      .click();
    await expect(
      page.locator('[aria-label="Read-only source code for src/index.ts"]'),
    ).toBeVisible({ timeout: 5_000 });

    await page
      .locator('button[data-citation-status="verified"]', { hasText: 'src/auth/jwt.ts' })
      .first()
      .click();
    await expect(
      page.locator('[aria-label="Read-only source code for src/auth/jwt.ts"]'),
    ).toBeVisible({ timeout: 5_000 });

    // Focus directly inside read-only CodeMirror .cm-content and test Alt+ArrowLeft / Alt+ArrowRight
    const jwtReader = page.locator('[aria-label="Read-only source code for src/auth/jwt.ts"]');
    await jwtReader.click();
    await page.keyboard.press('Alt+ArrowLeft');
    await expect(
      page.locator('[aria-label="Read-only source code for src/index.ts"]'),
    ).toBeVisible({ timeout: 5_000 });

    await page.keyboard.press('Alt+ArrowRight');
    await expect(jwtReader).toBeVisible({ timeout: 5_000 });

    // Shortcut 6b: Esc stops an active streaming generation
    mockOllama.resetLogs();
    mockOllama.setChatHandler((body) => ({
      model: body.model ?? 'qwen2.5-coder:7b',
      chunks: Array.from({ length: 40 }, () => ' '),
      chunkDelayMs: 120,
    }));

    await composer.fill('Long running stream to cancel via Esc');
    await page.getByRole('button', { name: /^Send$/i }).click();
    await expect(page.getByRole('button', { name: /Stop generation/i })).toBeVisible({
      timeout: 5_000,
    });
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: /Stop generation/i })).toBeHidden({
      timeout: 5_000,
    });

    // Populate audit-rules and triage IndexedDB stores too so the Purge Cache assertion is non-vacuous
    // across ALL 4 real IndexedDB databases.
    await page.getByRole('tab', { name: /^Audit\s+\d+$/i }).click();
    const auditPanel = page.getByRole('tabpanel', { name: /^Audit/i });
    // Expand first finding and save a local triage decision ('Confirmed')
    await auditPanel.locator('button[aria-expanded="false"]').first().click();
    await auditPanel.getByRole('button', { name: /^Confirmed$/i }).first().click();
    await expect(auditPanel.getByText(/Saved: confirmed/i).first()).toBeVisible({ timeout: 5_000 });
    // Switch to Audit Rules sub-tab and toggle SEC-001 switch to persist custom rule config
    await auditPanel.getByRole('tab', { name: /Audit Rules/i }).click();
    const sec001Switch = auditPanel.getByRole('switch', { name: /SEC-001/i });
    await sec001Switch.click();
    await expect(sec001Switch).toHaveAttribute('aria-checked', 'false');

    const readRealIdbCounts = async () =>
      page.evaluate(async () => {
        const dbNames = [
          'local-codebase-explainer',
          'local-codebase-explainer-threads',
          'local-codebase-explainer-audit-rules',
          'local-codebase-explainer-triage',
        ];
        const counts: Record<string, number> = {};
        for (const name of dbNames) {
          counts[name] = await new Promise<number>((resolve) => {
            const req = indexedDB.open(name);
            req.onerror = () => resolve(-1);
            req.onsuccess = () => {
              const db = req.result;
              const stores = Array.from(db.objectStoreNames);
              if (stores.length === 0) {
                db.close();
                resolve(0);
                return;
              }
              const tx = db.transaction(stores, 'readonly');
              let total = 0;
              let done = 0;
              for (const storeName of stores) {
                const countReq = tx.objectStore(storeName).count();
                countReq.onsuccess = () => {
                  total += countReq.result;
                  done += 1;
                  if (done === stores.length) {
                    db.close();
                    resolve(total);
                  }
                };
                countReq.onerror = () => {
                  done += 1;
                  if (done === stores.length) {
                    db.close();
                    resolve(total);
                  }
                };
              }
            };
          });
        }
        return {
          counts,
          lastActiveRepoId: window.localStorage.getItem('ce-last-active-repo-id'),
        };
      });

    // Confirm all 4 real IndexedDB databases and localStorage have real persisted records BEFORE purge
    await expect
      .poll(async () => {
        const state = await readRealIdbCounts();
        return Object.values(state.counts).every((c) => c > 0);
      }, { timeout: 5_000 })
      .toBe(true);
    const beforePurge = await readRealIdbCounts();
    for (const [dbName, count] of Object.entries(beforePurge.counts)) {
      expect(count, `IndexedDB "${dbName}" must have > 0 records before purge`).toBeGreaterThan(0);
    }
    expect(beforePurge.lastActiveRepoId).toBe('sample:mini-api');

    // 7. 1-Click Purge Repo Cache wipes ALL 4 IndexedDB databases & localStorage pointer (US-3.43)
    await page.getByRole('button', { name: /Repository switcher/i }).click();
    await page.getByRole('menuitem', { name: /Purge Cache/i }).click();

    await expect(page.getByText(/No repository loaded/i).first()).toBeVisible({ timeout: 10_000 });

    const afterPurge = await readRealIdbCounts();
    for (const [dbName, count] of Object.entries(afterPurge.counts)) {
      expect(count, `IndexedDB "${dbName}" must have 0 records after purge`).toBe(0);
    }
    expect(afterPurge.lastActiveRepoId).toBeNull();

    // Reloading confirms clean zero-cache state
    await page.reload();
    await expect(page.getByText(/No repository loaded/i).first()).toBeVisible();
  });
});
