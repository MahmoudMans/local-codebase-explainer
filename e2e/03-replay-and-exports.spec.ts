import fs from 'node:fs/promises';
import { expect, test } from '@playwright/test';

test.describe('E2E 03 — Mode C Replay Showcase, Sanitized Export Round-Trip & ARCHITECTURE.md / HTML / JSON Downloads', () => {
  test('explores bundled Mode C Replay, downloads ARCHITECTURE.md / HTML / JSON, and round-trips sanitized ReplaySnapshot JSON', async ({
    page,
  }) => {
    await page.goto('/');

    // 1. Open Mode C Replay Showcase from TopBar unified Status & Runtime pill (zero install, zero Ollama) (US-3.06)
    await page.getByRole('button', { name: /Mode and model selector/i }).click();
    await page.getByRole('menuitem', { name: /Open Replay Showcase/i }).click();
    const replayViewer = page.getByTestId('replay-showcase-viewer');
    await expect(replayViewer).toBeVisible();
    await expect(page.getByTestId('privacy-status-pill')).toHaveText(/Static Replay/i);

    // Click a verified citation in Recorded Q&A -> highlights snippet lines in Snippet Reader
    const firstCitation = replayViewer
      .getByRole('button', { name: /src\/routes\/orders\.ts|src\/auth\/jwt\.ts|src\/db\/client\.ts/i })
      .first();
    await firstCitation.click();
    await expect(replayViewer.getByTestId('replay-snippet-filepath')).not.toHaveText(
      /No file selected/i,
    );

    // Inspect Diagrams, Findings, and Curated Files tabs inside Mode C Replay
    await replayViewer.getByRole('tab', { name: /Diagrams/i }).click();
    await expect(replayViewer.locator('svg').first()).toBeVisible({ timeout: 10_000 });

    await replayViewer.getByRole('tab', { name: /Findings/i }).click();
    await expect(replayViewer.getByText(/SEC-|ARCH-|BUG-/i).first()).toBeVisible();

    await replayViewer.getByRole('tab', { name: /Curated Files/i }).click();
    await expect(replayViewer.getByText(/src\//i).first()).toBeVisible();

    // Exit Replay via TopBar Mode dropdown (verifying mode switching exits Mode C cleanly)
    await page.getByRole('button', { name: /Mode and model selector/i }).click();
    await page.getByRole('menuitemradio', { name: /Localhost Ollama/i }).click();
    await expect(replayViewer).toBeHidden();

    // 2. Load mini-api, apply Audit Findings Board filters, and open Export Center (US-3.37–US-3.40)
    await page.getByRole('button', { name: /Load mini-api/i }).click();
    await expect(page.getByRole('tree', { name: /Repository files/i })).toBeVisible({
      timeout: 20_000,
    });

    // Apply severity + triage status filters in Audit Board so US-3.39 filtered export is verified end-to-end
    await page.getByRole('tab', { name: /^Audit\s+\d+$/i }).click();
    await page.getByLabel(/^Severity$/i).selectOption('high');
    await page.getByLabel(/^Status$/i).selectOption('pending');
    // Switch away to Code Reader and back to Audit to verify active filters persist across tab switches
    await page.getByRole('tab', { name: /Code Reader/i }).click();
    await page.getByRole('tab', { name: /^Audit\s+\d+$/i }).click();
    await expect(page.getByLabel(/^Severity$/i)).toHaveValue('high');
    await expect(page.getByLabel(/^Status$/i)).toHaveValue('pending');

    await page.getByRole('button', { name: /Export Center/i }).click();
    const exportDialog = page.getByRole('dialog');
    await expect(exportDialog).toBeVisible();

    // 3. Download ARCHITECTURE.md and verify 6-part grounded Markdown template (US-3.37)
    const archDownloadPromise = page.waitForEvent('download');
    await exportDialog.getByRole('button', { name: /Download \.md/i }).click();
    const archDownload = await archDownloadPromise;
    expect(archDownload.suggestedFilename()).toBe('ARCHITECTURE.md');
    const archPath = await archDownload.path();
    expect(archPath).toBeTruthy();
    const archMarkdown = await fs.readFile(archPath!, 'utf8');
    expect(archMarkdown).toContain('## 1. Repository Snapshot');
    expect(archMarkdown).toContain('## 2. System Architecture Diagram');
    expect(archMarkdown).toContain('```mermaid');
    expect(archMarkdown).toContain('## 6. New-Developer Reading Order');

    // 3b. Switch to Module Docs tab and download MODULE_REFERENCE.md (US-3.38)
    await exportDialog.getByRole('tab', { name: /Module Docs/i }).click();
    const modDownloadPromise = page.waitForEvent('download');
    await exportDialog.getByRole('button', { name: /Download \.md/i }).click();
    const modDownload = await modDownloadPromise;
    expect(modDownload.suggestedFilename()).toBe('MODULE_REFERENCE.md');
    const modMarkdown = await fs.readFile((await modDownload.path())!, 'utf8');
    expect(modMarkdown).toContain('# Module Reference');
    expect(modMarkdown).toContain('src/');

    // 4. Switch to Audit Report tab and verify active FindingsBoard filters carry into HTML & JSON downloads (US-3.39)
    await exportDialog.getByRole('tab', { name: /Audit Report/i }).click();
    await expect(exportDialog.getByText('Severities: high', { exact: true })).toBeVisible();
    await expect(exportDialog.getByText('Statuses: pending', { exact: true })).toBeVisible();

    await exportDialog.getByRole('button', { name: /Standalone HTML/i }).click();
    const htmlDownloadPromise = page.waitForEvent('download');
    await exportDialog.getByRole('button', { name: /Download \.html/i }).click();
    const htmlDownload = await htmlDownloadPromise;
    expect(htmlDownload.suggestedFilename()).toMatch(/\.html$/);
    const htmlContent = await fs.readFile((await htmlDownload.path())!, 'utf8');
    expect(htmlContent).toContain('<!doctype html>');
    expect(htmlContent).toContain('mini-api');
    expect(htmlContent).toContain('Statuses: pending');

    await exportDialog.getByRole('button', { name: /^JSON$/i }).click();
    const jsonDownloadPromise = page.waitForEvent('download');
    await exportDialog.getByRole('button', { name: /Download \.json/i }).click();
    const jsonDownload = await jsonDownloadPromise;
    expect(jsonDownload.suggestedFilename()).toMatch(/\.json$/);
    const jsonContent = await fs.readFile((await jsonDownload.path())!, 'utf8');
    const parsedAudit = JSON.parse(jsonContent) as {
      repo?: { name?: string };
      findings?: Array<{ severity: string; triageStatus: string }>;
    };
    expect(parsedAudit.repo?.name).toBe('mini-api');
    expect(Array.isArray(parsedAudit.findings)).toBe(true);
    expect((parsedAudit.findings ?? []).length).toBeGreaterThan(0);
    for (const f of parsedAudit.findings ?? []) {
      expect(f.severity).toBe('high');
      expect(f.triageStatus).toBe('pending');
    }

    // 5. Switch to Replay Snapshot tab -> verify secret masking, download sanitized .json,
    //    Preview in Mode C, AND re-import the downloaded .json file cleanly (US-3.40)
    await exportDialog.getByRole('tab', { name: /Replay Snapshot/i }).click();
    await expect(exportDialog.getByTestId('replay-export-size')).toBeVisible();
    await expect(exportDialog.getByText(/Masked Secrets Audit/i)).toBeVisible();

    const replayDownloadPromise = page.waitForEvent('download');
    await exportDialog.getByRole('button', { name: /Download \.json/i }).click();
    const replayDownload = await replayDownloadPromise;
    expect(replayDownload.suggestedFilename()).toBe('mini-api-replay-snapshot.json');
    const replayFilePath = (await replayDownload.path())!;
    const replayJsonRaw = await fs.readFile(replayFilePath, 'utf8');
    const replayParsed = JSON.parse(replayJsonRaw) as {
      schemaVersion: number;
      repoName: string;
      sampleFiles: Record<string, string>;
    };
    expect(replayParsed.schemaVersion).toBe(1);
    expect(replayParsed.repoName).toBe('mini-api');
    // Verify secret masking replaced the intentional hardcoded key in mini-api
    expect(replayJsonRaw).toContain('[REDACTED:');
    expect(replayJsonRaw).not.toContain('ce_signing_9f8A7d6S5g4H3j2K1m0N9p8Q7r6T5u4V');

    // Preview directly in Mode C
    await exportDialog.getByRole('button', { name: /Preview in Mode C/i }).click();
    await expect(replayViewer).toBeVisible();

    // Round-trip re-import via the file input inside Mode C Replay
    const importInput = replayViewer.getByLabel(/Import \.json Snapshot/i);
    await importInput.setInputFiles({
      name: 'mini-api-replay-snapshot.json',
      mimeType: 'application/json',
      buffer: Buffer.from(replayJsonRaw, 'utf8'),
    });

    await expect(replayViewer.getByRole('heading', { level: 1, name: 'mini-api' })).toBeVisible();
    await replayViewer.getByRole('tab', { name: /Curated Files/i }).click();
    await expect(replayViewer.getByText('redacted').first()).toBeVisible();
  });
});
