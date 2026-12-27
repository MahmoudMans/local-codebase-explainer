import { expect, test } from '@playwright/test';

test.describe('E2E 01 — Ingestion, Pre-Index Filter, Tree Heatmaps, Symbol Outline & Hotspot Matrix', () => {
  test('ingests mini-api via Pre-Index Filter modal, explores heatmaps, outline callers, and hotspot sorting', async ({
    page,
  }) => {
    await page.goto('/');

    // Verify editorial WelcomeCanvas renders on `/` before loading any repo
    await expect(page.getByTestId('welcome-drop-card')).toBeVisible();
    await expect(page.getByRole('button', { name: /Start Interactive Tour/i })).toBeVisible();

    // 1. Open Ingestion Modal and stage mini-api to verify the Pre-Index Filter budget screen (US-3.01, US-3.02, US-3.05)
    await page.getByRole('button', { name: /Open \/ Import Repo/i }).first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    await dialog.getByRole('button', { name: /Load mini-api/i }).click();

    // Verify Pre-Index Filter budget preview metrics & Skip Tests toggle live updates
    await expect(dialog.getByText(/Included Files/i)).toBeVisible();
    await expect(dialog.getByText(/Total scanned: 15 files/i)).toBeVisible();
    const skipTestsCheckbox = dialog.getByLabel(/Skip Tests/i);
    await expect(skipTestsCheckbox).toBeVisible();

    const includedMetricCard = dialog.locator('div', { hasText: /^Included Files\d+$/ }).first();
    await expect(includedMetricCard).toContainText('15');
    await skipTestsCheckbox.check();
    await expect(includedMetricCard).toContainText('14');

    // Uncheck Skip Tests so all mini-api files index cleanly, then trigger indexing
    await skipTestsCheckbox.uncheck();
    await expect(includedMetricCard).toContainText('15');
    await dialog.getByRole('button', { name: /Index Repository/i }).click();

    // Wait for modal close and real WASM worker indexing completion
    await expect(dialog).toBeHidden({ timeout: 20_000 });
    await expect(page.getByRole('tree', { name: /Repository files/i })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByRole('button', { name: /Repository switcher:.*mini-api/i })).toBeVisible();

    // 2. Verify File Tree Heatmap overlays (Complexity, Coupling, Findings) + language/LOC badges (US-3.13)
    const heatmapGroup = page.getByRole('radiogroup', { name: /Heatmap/i });
    await expect(heatmapGroup).toBeVisible();

    await heatmapGroup.getByRole('radio', { name: /^Complexity$/i }).click();
    await expect(heatmapGroup.getByRole('radio', { name: /^Complexity$/i })).toBeChecked();
    await expect(page.getByText(/CC\s*\d+/i).first()).toBeVisible();

    await heatmapGroup.getByRole('radio', { name: /^Coupling$/i }).click();
    await expect(heatmapGroup.getByRole('radio', { name: /^Coupling$/i })).toBeChecked();
    await expect(page.getByText(/hub|in\s*\d+|\d+↑/i).first()).toBeVisible();

    await heatmapGroup.getByRole('radio', { name: /^Findings$/i }).click();
    await expect(heatmapGroup.getByRole('radio', { name: /^Findings$/i })).toBeChecked();
    await expect(page.getByText(/\d+!/i).first()).toBeVisible();

    await heatmapGroup.getByRole('radio', { name: /^None$/i }).click();

    // 3. Open src/db/client.ts, open Symbol Outline, inspect symbols & Find Callers (US-3.11)
    await page.getByRole('button', { name: /^client\.ts$/i }).first().click();
    await expect(page.getByText('src/db/client.ts').first()).toBeVisible();

    const outlineToggle = page.getByRole('button', { name: /^Outline$/i }).first();
    const isPressed = await outlineToggle.getAttribute('aria-pressed');
    if (isPressed !== 'true') {
      await outlineToggle.click();
    }

    await expect(page.getByRole('heading', { name: /^Outline$/i })).toBeVisible();
    await expect(page.getByText('findUserByEmail').first()).toBeVisible();

    // Trigger Find Callers for findUserByEmail and verify cross-file usage in src/auth/jwt.ts
    const findCallersBtn = page
      .getByRole('button', { name: /Find callers of findUserByEmail/i })
      .first();
    await findCallersBtn.click();
    await expect(page.getByRole('button', { name: /src\/auth\/jwt\.ts/i }).first()).toBeVisible({
      timeout: 10_000,
    });

    // 4. Switch to Explore -> Hotspot Matrix, sort columns, click a row to open file (US-3.09)
    await page.getByRole('tab', { name: /^Explore$/i }).click();
    await expect(page.getByRole('tab', { name: /Hotspot Matrix/i })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    const locSortBtn = page.getByRole('button', { name: /^LOC$/i });
    await locSortBtn.click();
    await expect(
      page.locator('th[aria-sort="descending"], th[aria-sort="ascending"]').first(),
    ).toBeVisible();

    const ccSortBtn = page.getByRole('button', { name: /^CC$/i });
    await ccSortBtn.click();

    // Click pricingEngine.ts row in Hotspot Matrix -> switches to Code Reader showing that file
    const pricingRowBtn = page.getByRole('button', { name: /pricingEngine\.ts/i }).first();
    await pricingRowBtn.click();
    await expect(page.getByRole('tab', { name: /Code Reader/i })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.getByText('src/services/pricingEngine.ts').first()).toBeVisible();
  });
});
