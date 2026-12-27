import { expect, test } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';

function buildZipBuffer(files: Record<string, string>): Buffer {
  const entries: Record<string, Uint8Array> = {};
  for (const [path, content] of Object.entries(files)) {
    entries[path] = strToU8(content);
  }
  return Buffer.from(zipSync(entries));
}

test.describe('E2E 04 — Dual-Input Manual Diff Explorer (git diff paste + Two-ZIP Snapshot Comparison)', () => {
  test('analyzes pasted git diff and two-ZIP Before vs After comparison into DiffImpactReport', async ({
    page,
  }) => {
    await page.goto('/');

    // Load mini-api
    await page.getByRole('button', { name: /Load mini-api/i }).click();
    await expect(page.getByRole('tree', { name: /Repository files/i })).toBeVisible({
      timeout: 20_000,
    });

    // Switch to Diff center tab
    await page.getByRole('tab', { name: /^Diff$/i }).click();

    // 1. Paste a realistic unified git diff altering verifyToken signature in src/auth/jwt.ts (US-3.34, US-3.36)
    const gitDiffPatch = [
      'diff --git a/src/auth/jwt.ts b/src/auth/jwt.ts',
      '--- a/src/auth/jwt.ts',
      '+++ b/src/auth/jwt.ts',
      '@@ -10,5 +10,5 @@',
      '-export function verifyToken(token: string): AuthClaims | null {',
      '+export function verifyToken(token: string, strictAudience: boolean): AuthClaims | null {',
      '   if (!token) return null;',
      '   return decodeClaims(token);',
      ' }',
    ].join('\n');

    const diffTextarea = page.getByRole('textbox').first();
    await diffTextarea.fill(gitDiffPatch);
    await page.getByRole('button', { name: /Analyze Diff/i }).click();

    // Verify DiffImpactReport sections: changed file, modified symbol, impacted dependents, hotspots & checklist
    await expect(page.getByText('src/auth/jwt.ts').first()).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/verifyToken/i).first()).toBeVisible();
    await expect(page.getByText(/Signature Changed/i).first()).toBeVisible();
    await expect(page.getByText(/Hop 1 — Direct Callers/i)).toBeVisible();
    await expect(page.getByText(/Risk Hotspots/i)).toBeVisible();
    await expect(page.getByText(/Manual Review Checklist/i)).toBeVisible();

    // 2. Switch to Before vs After Two-Snapshot Comparison tab and upload two real .zip archives (US-3.35)
    await page.getByRole('tab', { name: /Before vs\. After|Snapshots/i }).click();

    const beforeZip = buildZipBuffer({
      'snap/package.json': JSON.stringify({ name: 'delta-app', version: '1.0.0' }),
      'snap/src/core.ts': [
        'export function computePrice(amount: number): number {',
        '  return amount * 1.1;',
        '}',
      ].join('\n'),
      'snap/src/service.ts': [
        'import { computePrice } from "./core";',
        'export function quoteOrder(n: number): number {',
        '  return computePrice(n);',
        '}',
      ].join('\n'),
    });

    const afterZip = buildZipBuffer({
      'snap/package.json': JSON.stringify({ name: 'delta-app', version: '2.0.0' }),
      'snap/src/core.ts': [
        'import { quoteOrder } from "./service";',
        'export function computePrice(amount: number, currency: string): number {',
        '  if (!currency) return quoteOrder(amount);',
        '  return amount * 1.2;',
        '}',
      ].join('\n'),
      'snap/src/service.ts': [
        'import { computePrice } from "./core";',
        'export function quoteOrder(n: number): number {',
        '  return computePrice(n, "USD");',
        '}',
      ].join('\n'),
    });

    await page.getByLabel(/Upload before snapshot ZIP/i).setInputFiles({
      name: 'before.zip',
      mimeType: 'application/zip',
      buffer: beforeZip,
    });
    await expect(page.getByText('before.zip')).toBeVisible({ timeout: 15_000 });

    await page.getByLabel(/Upload after snapshot ZIP/i).setInputFiles({
      name: 'after.zip',
      mimeType: 'application/zip',
      buffer: afterZip,
    });
    await expect(page.getByText('after.zip')).toBeVisible({ timeout: 15_000 });

    // Verify snapshot comparison DiffImpactReport detected the new circular cycle & signature change
    await expect(page.getByText(/computePrice/i).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/New Circular|Circular Cycle|cycle/i).first()).toBeVisible();
    await expect(page.getByText(/src\/core\.ts/i).first()).toBeVisible();
  });
});
