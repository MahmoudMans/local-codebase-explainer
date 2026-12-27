import { expect, test } from '@playwright/test';

interface ContrastFailure {
  view: string;
  tag: string;
  text: string;
  fg: string;
  bg: string;
  ratio: number;
}

interface DomA11yAuditReport {
  contrastFailures: ContrastFailure[];
  brokenAriaRefs: string[];
  headingSkips: string[];
  h1Count: number;
  nestedAsides: number;
  orphanedInputs: Array<{ tag: string; id: string; placeholder: string }>;
}

async function auditCurrentViewA11y(
  page: import('@playwright/test').Page,
  viewLabel: string,
): Promise<DomA11yAuditReport> {
  return page.evaluate((vLabel) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;

    function resolveCssRgba(cssColor: string): [number, number, number, number] {
      if (!cssColor || cssColor === 'transparent' || cssColor === 'rgba(0, 0, 0, 0)') {
        return [0, 0, 0, 0];
      }
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = cssColor;
      ctx.fillRect(0, 0, 1, 1);
      const data = ctx.getImageData(0, 0, 1, 1).data;
      return [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0, (data[3] ?? 0) / 255];
    }

    function blend(
      fg: [number, number, number, number],
      bg: [number, number, number],
    ): [number, number, number] {
      const a = fg[3];
      return [
        Math.round(fg[0] * a + bg[0] * (1 - a)),
        Math.round(fg[1] * a + bg[1] * (1 - a)),
        Math.round(fg[2] * a + bg[2] * (1 - a)),
      ];
    }

    function effectiveBg(el: Element): [number, number, number] {
      const layers: Array<[number, number, number, number]> = [];
      let cur: Element | null = el;
      while (cur) {
        const bg = resolveCssRgba(window.getComputedStyle(cur).backgroundColor);
        if (bg[3] > 0) layers.push(bg);
        cur = cur.parentElement;
      }
      let rgb: [number, number, number] = document.documentElement.classList.contains('dark')
        ? [9, 12, 17]
        : [249, 250, 251];
      for (let i = layers.length - 1; i >= 0; i -= 1) {
        rgb = blend(layers[i]!, rgb);
      }
      return rgb;
    }

    function relLum(rgb: [number, number, number]): number {
      const [r, g, b] = rgb.map((c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      }) as [number, number, number];
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }

    function isVisible(el: Element): boolean {
      const st = window.getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) {
        return false;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width <= 1 || rect.height <= 1) return false;
      if (el.closest('.sr-only') || el.closest('[aria-hidden="true"]')) return false;
      return true;
    }

    const contrastFailures: ContrastFailure[] = [];
    for (const el of Array.from(document.querySelectorAll('*'))) {
      if (el.closest('svg, .cm-editor, pre')) continue;
      if (!isVisible(el)) continue;
      const directText = Array.from(el.childNodes)
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.textContent ?? '')
        .join('')
        .trim();
      if (!directText) continue;
      const disabledBtn = el.closest('button:disabled, input:disabled, select:disabled, textarea:disabled');
      if (disabledBtn) continue;

      const st = window.getComputedStyle(el);
      const bg = effectiveBg(el);
      const fgRgba = resolveCssRgba(st.color);
      const fg = blend(fgRgba, bg);
      const l1 = relLum(fg);
      const l2 = relLum(bg);
      const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      const fontSize = parseFloat(st.fontSize) || 12;
      const fontWeight = parseInt(st.fontWeight, 10) || 400;
      const isLargeText = fontSize >= 24 || (fontSize >= 18.66 && fontWeight >= 700);
      const threshold = isLargeText ? 3.0 : 4.5;
      if (ratio < threshold) {
        contrastFailures.push({
          view: vLabel,
          tag: el.tagName.toLowerCase(),
          text: directText.slice(0, 60),
          fg: `rgb(${fg.join(',')})`,
          bg: `rgb(${bg.join(',')})`,
          ratio: Math.round(ratio * 100) / 100,
        });
      }
    }

    const brokenAriaRefs: string[] = [];
    for (const el of Array.from(
      document.querySelectorAll('[aria-controls], [aria-labelledby], [aria-describedby]'),
    )) {
      if (!isVisible(el)) continue;
      for (const attr of ['aria-controls', 'aria-labelledby', 'aria-describedby']) {
        const val = el.getAttribute(attr);
        if (!val) continue;
        for (const id of val.trim().split(/\s+/)) {
          if (id && !document.getElementById(id)) {
            brokenAriaRefs.push(`${vLabel}: ${el.tagName.toLowerCase()} ${attr}="${id}"`);
          }
        }
      }
    }

    function isAccessibleHeading(el: Element): boolean {
      if (el.closest('[aria-hidden="true"], [hidden], dialog:not([open])')) {
        return false;
      }
      const st = window.getComputedStyle(el);
      return st.display !== 'none' && st.visibility !== 'hidden';
    }

    const accessibleHeadings = Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6'))
      .filter((h) => isAccessibleHeading(h))
      .map((h) => ({ level: Number(h.tagName.slice(1)), text: (h.textContent ?? '').trim().slice(0, 40) }));
    const headingSkips: string[] = [];
    for (let i = 1; i < accessibleHeadings.length; i += 1) {
      const prev = accessibleHeadings[i - 1]!;
      const cur = accessibleHeadings[i]!;
      if (cur.level > prev.level + 1) {
        headingSkips.push(`${vLabel}: h${prev.level} ("${prev.text}") -> h${cur.level} ("${cur.text}")`);
      }
    }
    const h1Count = accessibleHeadings.filter((h) => h.level === 1).length;
    const nestedAsides = document.querySelectorAll('aside aside').length;

    const orphanedInputs = Array.from(document.querySelectorAll('input, select, textarea'))
      .filter((el) => {
        const input = el as HTMLInputElement;
        if (!isVisible(input)) return false;
        const hasId = Boolean(input.id && document.querySelector(`label[for="${input.id}"]`));
        const hasAria = Boolean(
          input.getAttribute('aria-label') || input.getAttribute('aria-labelledby'),
        );
        return !hasId && !hasAria && !input.closest('label');
      })
      .map((el) => ({
        tag: el.tagName,
        id: el.id,
        placeholder: (el as HTMLInputElement).placeholder ?? '',
      }));

    return {
      contrastFailures,
      brokenAriaRefs,
      headingSkips,
      h1Count,
      nestedAsides,
      orphanedInputs,
    };
  }, viewLabel);
}

test.describe('E2E 06 — Production Audit (A11y, LCP & Lazy WASM Hygiene, Memory Stability, Mobile Replay)', () => {
  test('1. Accessibility Audit: landmarks, AX tree, zero orphaned inputs, 4-zone keyboard focus rings, zero broken ARIA/heading skips, full-DOM WCAG AA contrast in Dark & Light themes', async ({
    page,
    context,
  }) => {
    const cdp = await context.newCDPSession(page);
    await page.goto('/');
    await expect(page.getByRole('button', { name: /Load mini-api/i })).toBeVisible();

    // Global page checks (from a11y-debugging skill)
    const globalChecks = await page.evaluate(() => ({
      lang: document.documentElement.lang,
      title: document.title,
      viewport: document.querySelector('meta[name="viewport"]')?.getAttribute('content') ?? '',
    }));
    expect(globalChecks.lang).toBe('en');
    expect(globalChecks.title.length).toBeGreaterThan(0);
    expect(globalChecks.viewport).not.toContain('user-scalable=no');

    // Audit Landing view in BOTH Dark and Light modes
    const landingDark = await auditCurrentViewA11y(page, 'dark:landing');
    expect(landingDark.contrastFailures).toEqual([]);
    expect(landingDark.brokenAriaRefs).toEqual([]);
    expect(landingDark.headingSkips).toEqual([]);
    expect(landingDark.h1Count).toBe(1);
    expect(landingDark.orphanedInputs).toEqual([]);

    await page.getByRole('button', { name: /Switch to light theme/i }).click();
    await expect(page.locator('html')).not.toHaveClass(/dark/);
    const landingLight = await auditCurrentViewA11y(page, 'light:landing');
    expect(landingLight.contrastFailures).toEqual([]);
    expect(landingLight.brokenAriaRefs).toEqual([]);
    expect(landingLight.headingSkips).toEqual([]);
    expect(landingLight.h1Count).toBe(1);
    expect(landingLight.orphanedInputs).toEqual([]);

    // Switch back to Dark before loading mini-api
    await page.getByRole('button', { name: /Switch to dark theme/i }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);

    // Load mini-api so all 4 workbench zones are populated
    await page.getByRole('button', { name: /Load mini-api/i }).click();
    await expect(page.getByRole('tree', { name: /Repository files/i })).toBeVisible({
      timeout: 20_000,
    });

    // Verify semantic landmarks via Chrome DevTools Protocol Accessibility Tree
    const axTree = (await cdp.send('Accessibility.getFullAXTree')) as {
      nodes: Array<{ role?: { value?: string }; name?: { value?: string } }>;
    };
    const landmarkRoles = new Set(axTree.nodes.map((n) => n.role?.value).filter(Boolean));
    expect(landmarkRoles.has('banner')).toBe(true);
    expect(landmarkRoles.has('main')).toBe(true);
    expect(landmarkRoles.has('complementary')).toBe(true);

    // Keyboard-only focus verification across ALL 4 zones (TopBar, Left Explorer, Center Workspace, Right Agent)
    const zoneSelectors = [
      { zone: 'TopBar', selector: 'header button' },
      { zone: 'LeftExplorer', selector: 'aside[aria-label="Explorer"] [role="tab"]' },
      { zone: 'CenterWorkspace', selector: 'main [role="tab"]' },
      { zone: 'RightAgent', selector: 'aside[aria-label="Agent Workbench"] textarea' },
    ];
    for (const { zone, selector } of zoneSelectors) {
      await page.locator(selector).first().focus();
      // Trigger keyboard focus-visible state by pressing Shift+Tab then Tab
      await page.keyboard.press('Tab');
      await page.keyboard.press('Shift+Tab');
      const focusInfo = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el) return { focused: false, hasRing: false };
        const st = window.getComputedStyle(el);
        const outlineW = parseFloat(st.outlineWidth) || 0;
        const hasRing =
          (st.outlineStyle !== 'none' && outlineW > 0) ||
          (st.boxShadow !== 'none' && st.boxShadow.length > 0);
        return { focused: true, hasRing };
      });
      expect(focusInfo.focused, `${zone} must be keyboard focusable`).toBe(true);
      expect(focusInfo.hasRing, `${zone} active control must show a visible focus ring`).toBe(true);
    }

    // Run exhaustive full-DOM WCAG AA contrast, ARIA ref, heading hierarchy, and orphaned input audit
    // across ALL Workbench zones, sub-tabs, modals, drawers, and Mode C Replay in BOTH Dark and Light themes!
    const runSuiteForTheme = async (themeLabel: 'dark' | 'light') => {
      const views: DomA11yAuditReport[] = [];

      // Workbench Code view + Left Findings & Left Blast tabs
      await page.getByRole('tab', { name: /File Tree/i }).click();
      await page.getByRole('tab', { name: /Code Reader/i }).click();
      views.push(await auditCurrentViewA11y(page, `${themeLabel}:code`));

      await page.getByRole('tab', { name: /^Findings/i }).click();
      views.push(await auditCurrentViewA11y(page, `${themeLabel}:left-findings`));

      await page.getByRole('tab', { name: /^Blast/i }).click();
      views.push(await auditCurrentViewA11y(page, `${themeLabel}:left-blast`));
      await page.getByRole('tab', { name: /File Tree/i }).click();

      // Architecture Diagram
      await page.getByRole('tab', { name: /Architecture Diagram/i }).click();
      views.push(await auditCurrentViewA11y(page, `${themeLabel}:diagram`));

      // Audit: Board + Refactor Advisor + Audit Rules + Dead Code
      await page.getByRole('tab', { name: /^Audit\s+\d+$/i }).click();
      views.push(await auditCurrentViewA11y(page, `${themeLabel}:audit-board`));
      const auditPanel = page.getByRole('tabpanel', { name: /^Audit/i });
      await auditPanel.getByRole('tab', { name: /Refactor Advisor/i }).click();
      views.push(await auditCurrentViewA11y(page, `${themeLabel}:audit-refactor`));
      await auditPanel.getByRole('tab', { name: /Audit Rules/i }).click();
      views.push(await auditCurrentViewA11y(page, `${themeLabel}:audit-rules`));
      await auditPanel.getByRole('tab', { name: /Dead Code/i }).click();
      views.push(await auditCurrentViewA11y(page, `${themeLabel}:audit-deadcode`));
      await auditPanel.getByRole('tab', { name: /Findings Board/i }).click();

      // Explore: Hotspot Matrix + Onboarding Tour + Data Flow Tracer
      await page.getByRole('tab', { name: /^Explore$/i }).click();
      views.push(await auditCurrentViewA11y(page, `${themeLabel}:explore-hotspots`));
      await page.getByRole('tab', { name: /Onboarding Tour/i }).click();
      views.push(await auditCurrentViewA11y(page, `${themeLabel}:explore-onboarding`));
      await page.getByRole('tabpanel', { name: /^Explore$/i }).getByRole('button', { name: /^Next$/i }).click();
      await expect(page.getByTestId('onboarding-dock')).toBeVisible();
      views.push(await auditCurrentViewA11y(page, `${themeLabel}:code-onboarding`));
      await page.getByRole('button', { name: /Dismiss onboarding tour/i }).click();
      await expect(page.getByTestId('onboarding-dock')).toBeHidden();
      await page.getByRole('tab', { name: /^Explore$/i }).click();
      await page.getByRole('tab', { name: /Data Flow Tracer/i }).click();
      views.push(await auditCurrentViewA11y(page, `${themeLabel}:explore-dataflow`));

      // Manual Diff: Paste git diff + Compare Snapshots
      await page.getByRole('tab', { name: /^Diff$/i }).click();
      views.push(await auditCurrentViewA11y(page, `${themeLabel}:diff-paste`));
      await page.getByRole('tab', { name: /Compare Snapshots/i }).click();
      views.push(await auditCurrentViewA11y(page, `${themeLabel}:diff-snapshots`));
      await page.getByRole('tab', { name: /Paste git diff/i }).click();

      // Command Palette
      await page.keyboard.press('ControlOrMeta+k');
      await expect(page.getByRole('dialog')).toBeVisible();
      views.push(await auditCurrentViewA11y(page, `${themeLabel}:command-palette`));
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toBeHidden();

      // Settings Drawer
      await page.getByRole('button', { name: /Settings/i }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      views.push(await auditCurrentViewA11y(page, `${themeLabel}:settings`));
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toBeHidden();

      // Diagnostics Drawer
      await page.getByRole('button', { name: /Mode and model selector/i }).click();
      await page.getByRole('menuitem', { name: /Open Diagnostics/i }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      views.push(await auditCurrentViewA11y(page, `${themeLabel}:diagnostics`));
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toBeHidden();

      // Ingestion Modal + Pre-Index Filter Budget view
      await page.getByRole('button', { name: /Repository switcher/i }).click();
      await page.getByRole('menuitem', { name: /Open \/ Import Repo/i }).click();
      const ingestionDialog = page.getByRole('dialog');
      await expect(ingestionDialog).toBeVisible();
      views.push(await auditCurrentViewA11y(page, `${themeLabel}:ingestion-modal`));
      await ingestionDialog.getByRole('button', { name: /Load py-service/i }).click();
      await expect(ingestionDialog.getByText(/Pre-Index Filter/i)).toBeVisible();
      views.push(await auditCurrentViewA11y(page, `${themeLabel}:pre-index-budget`));
      await page.keyboard.press('Escape');
      await expect(ingestionDialog).toBeHidden();

      // Export Center Modal (all 4 tabs)
      await page.getByRole('button', { name: /Export Center/i }).click();
      const exportDialog = page.getByRole('dialog');
      await expect(exportDialog).toBeVisible();
      views.push(await auditCurrentViewA11y(page, `${themeLabel}:export-arch`));
      await exportDialog.getByRole('tab', { name: /Module Docs/i }).click();
      views.push(await auditCurrentViewA11y(page, `${themeLabel}:export-modules`));
      await exportDialog.getByRole('tab', { name: /Audit Report/i }).click();
      views.push(await auditCurrentViewA11y(page, `${themeLabel}:export-audit`));
      await exportDialog.getByRole('tab', { name: /Replay Snapshot/i }).click();
      views.push(await auditCurrentViewA11y(page, `${themeLabel}:export-replay`));
      await page.keyboard.press('Escape');
      await expect(exportDialog).toBeHidden();

      // Mode C Replay Showcase
      await page.getByRole('button', { name: /Mode and model selector/i }).click();
      await page.getByRole('menuitem', { name: /Open Replay Showcase/i }).click();
      await expect(page.getByTestId('replay-showcase-viewer')).toBeVisible();
      views.push(await auditCurrentViewA11y(page, `${themeLabel}:replay`));
      await page.getByRole('button', { name: /Exit Replay/i }).click();
      await expect(page.getByTestId('replay-showcase-viewer')).toBeHidden();

      for (const report of views) {
        expect(report.contrastFailures).toEqual([]);
        expect(report.brokenAriaRefs).toEqual([]);
        expect(report.headingSkips).toEqual([]);
        expect(report.h1Count).toBe(1);
        expect(report.nestedAsides).toBe(0);
        expect(report.orphanedInputs).toEqual([]);
      }
    };

    await runSuiteForTheme('dark');

    // Toggle to Light theme and re-run the entire audit matrix
    await page.getByRole('button', { name: /Switch to light theme/i }).click();
    await expect(page.locator('html')).not.toHaveClass(/dark/);
    await runSuiteForTheme('light');
  });

  test('2. Performance & Bundle Hygiene: LCP < 2.5s, zero third-party requests, zero unused .wasm grammars on initial load, strictly lazy per-language WASM', async ({
    page,
  }) => {
    const requestedUrls: string[] = [];
    page.on('request', (req) => {
      requestedUrls.push(req.url());
    });

    await page.goto('/');
    await expect(page.getByRole('button', { name: /Load mini-api/i })).toBeVisible();
    await page.waitForTimeout(300);

    // Measure real LCP via PerformanceObserver + DOM LCP issues (debug-optimize-lcp skill)
    const lcpReport = await page.evaluate(async () => {
      const lcp = await new Promise<{
        element: string | undefined;
        startTime: number;
        size: number;
      }>((resolve) => {
        interface LcpEntry {
          element?: Element;
          startTime: number;
          size?: number;
        }
        let last: LcpEntry | undefined;
        const obs = new PerformanceObserver((list) => {
          const entries = list.getEntries() as unknown as LcpEntry[];
          last = entries[entries.length - 1];
        });
        obs.observe({ type: 'largest-contentful-paint', buffered: true } as PerformanceObserverInit);
        setTimeout(() => {
          obs.disconnect();
          resolve({
            element: last?.element?.tagName,
            startTime: last?.startTime ?? 0,
            size: last?.size ?? 0,
          });
        }, 150);
      });

      const renderBlockingScripts = document.querySelectorAll(
        'head script:not([async]):not([defer]):not([type="module"])',
      ).length;
      const lazyViewportImages = Array.from(document.querySelectorAll('img[loading="lazy"]')).filter(
        (img) => img.getBoundingClientRect().top < window.innerHeight,
      ).length;

      return { lcp, renderBlockingScripts, lazyViewportImages };
    });

    expect(lcpReport.renderBlockingScripts).toBe(0);
    expect(lcpReport.lazyViewportImages).toBe(0);
    expect(lcpReport.lcp.startTime).toBeLessThan(2500);

    // ZERO .wasm files downloaded on initial load!
    const initialWasmRequests = requestedUrls.filter((url) => url.includes('.wasm'));
    expect(initialWasmRequests, 'Zero .wasm assets may download on initial page load').toEqual([]);

    // ZERO WebLLM, CodeMirror, Orama pipeline, or Mermaid chunks downloaded on initial load!
    const initialLazyChunks = requestedUrls.filter(
      (url) =>
        url.includes('webllm') ||
        url.includes('lib-') ||
        url.includes('codemirror-vendor') ||
        url.includes('pipeline-') ||
        url.includes('diagrams-') ||
        url.includes('replay-'),
    );
    expect(
      initialLazyChunks,
      'Lazy WebLLM/CodeMirror/Pipeline/Mermaid chunks must not load on initial page visit',
    ).toEqual([]);

    // ZERO third-party external network requests!
    const nonLoopbackRequests = requestedUrls.filter((url) => {
      try {
        const parsed = new URL(url);
        return (
          parsed.protocol !== 'data:' &&
          parsed.protocol !== 'blob:' &&
          parsed.hostname !== '127.0.0.1' &&
          parsed.hostname !== 'localhost'
        );
      } catch {
        return false;
      }
    });
    expect(nonLoopbackRequests, 'Zero third-party external network calls allowed').toEqual([]);

    // Now load mini-api (TypeScript only) -> ONLY tree-sitter.wasm + tree-sitter-typescript.wasm should download
    await page.getByRole('button', { name: /Load mini-api/i }).click();
    await expect(page.getByRole('tree', { name: /Repository files/i })).toBeVisible({
      timeout: 20_000,
    });

    const wasmAfterTs = requestedUrls
      .filter((url) => url.includes('.wasm'))
      .map((url) => url.split('/').pop() ?? url);
    expect(wasmAfterTs).toContain('tree-sitter.wasm');
    expect(wasmAfterTs).toContain('tree-sitter-typescript.wasm');
    for (const unusedGrammar of ['python', 'go', 'rust', 'java', '-c.wasm', 'cpp']) {
      expect(
        wasmAfterTs.some((name) => name.includes(unusedGrammar)),
        `Unused grammar "${unusedGrammar}" must not load for TypeScript repo`,
      ).toBe(false);
    }

    // Now load py-service (Python) -> tree-sitter-python.wasm loads lazily on demand; Go/Rust/Java/C/C++ stay unloaded
    await page.getByRole('button', { name: /Repository switcher/i }).click();
    await page.getByRole('menuitem', { name: /Open \/ Import Repo/i }).click();
    const modal = page.getByRole('dialog');
    await modal.getByRole('button', { name: /Load py-service/i }).click();
    await modal.getByRole('button', { name: /Index Repository|Index \d+/i }).click();
    await expect(modal).toBeHidden({ timeout: 20_000 });
    await expect(page.getByRole('button', { name: /Repository switcher:.*py-service/i })).toBeVisible();

    const wasmAfterPy = requestedUrls
      .filter((url) => url.includes('.wasm'))
      .map((url) => url.split('/').pop() ?? url);
    expect(wasmAfterPy).toContain('tree-sitter-python.wasm');
    for (const unusedGrammar of ['go', 'rust', 'java', '-c.wasm', 'cpp']) {
      expect(
        wasmAfterPy.some((name) => name.includes(unusedGrammar)),
        `Unused grammar "${unusedGrammar}" must remain unloaded`,
      ).toBe(false);
    }
  });

  test('3. Memory Stability Audit: repeated repo switches & re-indexing show bounded heap, DOM nodes, and listeners', async ({
    page,
    context,
  }) => {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Performance.enable');
    await cdp.send('HeapProfiler.enable');

    await page.goto('/');

    // Load both mini-api and py-service once to warm up caches and establish steady-state baseline
    await page.getByRole('button', { name: /Load mini-api/i }).click();
    await expect(page.getByRole('tree', { name: /Repository files/i })).toBeVisible({
      timeout: 20_000,
    });
    await page.getByRole('tab', { name: /Architecture Diagram/i }).click();
    await expect(page.locator('svg').first()).toBeVisible({ timeout: 10_000 });
    await page.getByRole('tab', { name: /Code Reader/i }).click();

    await page.getByRole('button', { name: /Repository switcher/i }).click();
    await page.getByRole('menuitem', { name: /Open \/ Import Repo/i }).click();
    const importModal = page.getByRole('dialog');
    await importModal.getByRole('button', { name: /Load py-service/i }).click();
    await importModal.getByRole('button', { name: /Index Repository|Index \d+/i }).click();
    await expect(importModal).toBeHidden({ timeout: 20_000 });

    // Switch back to mini-api so both baseline and post-cycle snapshots compare identical DOM state
    await page.getByRole('button', { name: /Repository switcher/i }).click();
    await page.getByRole('menuitem', { name: /mini-api/i }).click();
    await expect(page.getByRole('tree', { name: /Repository files/i })).toBeVisible();

    const countDetachedNodesFromHeapSnapshot = async (): Promise<number> => {
      const chunks: string[] = [];
      const onChunk = (params: { chunk: string }) => {
        chunks.push(params.chunk);
      };
      cdp.on('HeapProfiler.addHeapSnapshotChunk', onChunk);
      try {
        await cdp.send('HeapProfiler.takeHeapSnapshot', {
          reportProgress: false,
          treatGlobalObjectsAsRoots: true,
        });
      } finally {
        cdp.off('HeapProfiler.addHeapSnapshotChunk', onChunk);
      }
      const snapshot = JSON.parse(chunks.join('')) as {
        snapshot: { meta: { node_fields: string[] } };
        nodes: number[];
        strings: string[];
      };
      const fields = snapshot.snapshot.meta.node_fields;
      const stride = fields.length;
      const nameIdx = fields.indexOf('name');
      let detached = 0;
      for (let i = 0; i < snapshot.nodes.length; i += stride) {
        const name = snapshot.strings[snapshot.nodes[i + nameIdx] ?? 0] ?? '';
        if (name.startsWith('Detached ')) {
          detached += 1;
        }
      }
      return detached;
    };

    const captureMemorySnapshot = async () => {
      await cdp.send('HeapProfiler.collectGarbage');
      const detachedNodes = await countDetachedNodesFromHeapSnapshot();
      await cdp.send('HeapProfiler.collectGarbage');
      await page.waitForTimeout(100);
      const perf = (await cdp.send('Performance.getMetrics')) as {
        metrics: Array<{ name: string; value: number }>;
      };
      const domCounters = (await cdp.send('Memory.getDOMCounters')) as {
        documents: number;
        nodes: number;
        jsEventListeners: number;
      };
      const liveDomElements = await page.evaluate(() => document.querySelectorAll('*').length);
      const map = Object.fromEntries(perf.metrics.map((m) => [m.name, m.value]));
      return {
        jsHeapUsedMb: Number(((map.JSHeapUsedSize ?? 0) / (1024 * 1024)).toFixed(2)),
        nodes: domCounters.nodes,
        liveDomElements,
        jsEventListeners: domCounters.jsEventListeners,
        documents: domCounters.documents,
        detachedNodes,
      };
    };

    const baseline = await captureMemorySnapshot();

    // Perform 6 full switch + re-index + diagram mount/unmount cycles
    for (let cycle = 0; cycle < 6; cycle += 1) {
      const targetName = cycle % 2 === 0 ? /py-service/i : /mini-api/i;
      await page.getByRole('button', { name: /Repository switcher/i }).click();
      await page.getByRole('menuitem', { name: targetName }).click();
      await expect(page.getByRole('tree', { name: /Repository files/i })).toBeVisible();

      // Open Diagram tab (mounts Mermaid SVG) then return to Code Reader (unmounts DiagramCanvas)
      await page.getByRole('tab', { name: /Architecture Diagram/i }).click();
      await expect(page.locator('svg').first()).toBeVisible({ timeout: 10_000 });
      await page.getByRole('tab', { name: /Code Reader/i }).click();
    }

    // Trigger 2 full re-indexes via Ingestion Modal to verify worker state & DOM cleanup
    for (let i = 0; i < 2; i += 1) {
      await page.getByRole('button', { name: /Repository switcher/i }).click();
      await page.getByRole('menuitem', { name: /Open \/ Import Repo/i }).click();
      const modal = page.getByRole('dialog');
      await modal.getByRole('button', { name: /Load mini-api/i }).click();
      await modal.getByRole('button', { name: /Index Repository|Index \d+/i }).click();
      await expect(modal).toBeHidden({ timeout: 20_000 });
    }

    const afterCycles = await captureMemorySnapshot();

    // Assert bounded heap, live DOM elements, CDP DOM counters, JS event listeners, and zero detached DOM leak
    const heapGrowthMb = afterCycles.jsHeapUsedMb - baseline.jsHeapUsedMb;
    const liveDomGrowth = afterCycles.liveDomElements - baseline.liveDomElements;
    const nodeGrowth = afterCycles.nodes - baseline.nodes;
    const listenerGrowth = afterCycles.jsEventListeners - baseline.jsEventListeners;
    const detachedGrowth = afterCycles.detachedNodes - baseline.detachedNodes;

    expect(
      heapGrowthMb,
      `JS Heap grew by ${heapGrowthMb} MB (baseline=${baseline.jsHeapUsedMb}MB, after=${afterCycles.jsHeapUsedMb}MB)`,
    ).toBeLessThan(35);
    expect(
      liveDomGrowth,
      `Live DOM element count grew by ${liveDomGrowth} (baseline=${baseline.liveDomElements}, after=${afterCycles.liveDomElements})`,
    ).toBeLessThanOrEqual(25);
    expect(
      nodeGrowth,
      `CDP DOM node counter grew excessively by ${nodeGrowth} (baseline=${baseline.nodes}, after=${afterCycles.nodes})`,
    ).toBeLessThan(1200);
    expect(
      listenerGrowth,
      `JS Event Listener count grew excessively by ${listenerGrowth} (baseline=${baseline.jsEventListeners}, after=${afterCycles.jsEventListeners})`,
    ).toBeLessThan(200);
    expect(
      detachedGrowth,
      `Detached DOM nodes grew by ${detachedGrowth} (baseline=${baseline.detachedNodes}, after=${afterCycles.detachedNodes})`,
    ).toBeLessThanOrEqual(2);
  });

  test('4. Responsive Mobile Replay Check: Mode C Replay renders cleanly at 375px & 390px with zero horizontal overflow', async ({
    page,
  }) => {
    for (const width of [375, 390]) {
      await page.setViewportSize({ width, height: 812 });
      await page.goto('/');

      await page.getByRole('button', { name: /Mode and model selector/i }).click();
      await page.getByRole('menuitem', { name: /Open Replay Showcase/i }).click();
      const viewer = page.getByTestId('replay-showcase-viewer');
      await expect(viewer).toBeVisible();
      await expect(page.getByTestId('privacy-status-pill')).toBeVisible();

      // Initial mount on mobile must keep Recorded Q&A scrolled at the top (no auto-scroll jump to bottom snippet reader)
      const initialScroll = await page.evaluate(() => {
        const v = document.querySelector('[data-testid="replay-showcase-viewer"]');
        const m = v?.querySelector('main');
        return { viewerScrollTop: v?.scrollTop ?? 0, mainScrollTop: m?.scrollTop ?? 0 };
      });
      expect(initialScroll.viewerScrollTop).toBe(0);
      expect(initialScroll.mainScrollTop).toBe(0);

      for (const tabLabel of [/Recorded Q&A/i, /Diagrams/i, /Findings/i, /Curated Files/i]) {
        await viewer.getByRole('tab', { name: tabLabel }).click();
        await page.waitForTimeout(100);
        const overflow = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        }));
        expect(
          overflow.scrollWidth,
          `Horizontal overflow at ${width}px on tab ${String(tabLabel)}: scrollWidth=${overflow.scrollWidth} > innerWidth=${overflow.innerWidth}`,
        ).toBeLessThanOrEqual(overflow.innerWidth);
      }
    }
  });

  test('5. UI/UX Polish Gate (1440x900): single-row Diagram bar, double-click 1-hop focus, light SVG fills, toast above composer, readable audit rows, 36px rails', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');

    // Load mini-api and immediately verify bottom-right toast clears Agent composer textarea
    await page.getByRole('button', { name: /Load mini-api/i }).click();
    await expect(page.getByRole('tree', { name: /Repository files/i })).toBeVisible({
      timeout: 20_000,
    });
    const toastEl = page.locator('[data-toast-tone]').first();
    if (await toastEl.isVisible()) {
      const clearance = await page.evaluate(() => {
        const toast = document.querySelector('[data-toast-tone]')?.getBoundingClientRect();
        const textarea = document
          .querySelector('aside[aria-label="Agent Workbench"] textarea')
          ?.getBoundingClientRect();
        return {
          toastBottom: toast?.bottom ?? 0,
          textareaTop: textarea?.top ?? 0,
        };
      });
      expect(clearance.toastBottom).toBeLessThan(clearance.textareaTop);
    }

    // Verify 36px collapsible icon rails via Cmd/Ctrl+[ and ]
    await page.keyboard.press('ControlOrMeta+[');
    await page.keyboard.press('ControlOrMeta+]');
    const railWidths = await page.evaluate(() => ({
      left: Math.round(
        document.querySelector('aside[aria-label="Explorer"]')?.getBoundingClientRect().width ?? 0,
      ),
      right: Math.round(
        document.querySelector('aside[aria-label="Agent Workbench"]')?.getBoundingClientRect()
          .width ?? 0,
      ),
    }));
    expect(railWidths.left).toBe(36);
    expect(railWidths.right).toBe(36);
    await page.keyboard.press('ControlOrMeta+[');
    await page.keyboard.press('ControlOrMeta+]');

    // Architecture Diagram (Module Dependency): single top bar, single-baseline bottom HUD, real mouse dblclick 1-hop focus
    await page.getByRole('tab', { name: /Architecture Diagram/i }).click();
    await expect(page.locator('[data-testid="diagram-svg-mount"] svg')).toBeVisible({
      timeout: 15_000,
    });
    await page.getByRole('tab', { name: /Module Dependency/i }).click();
    await expect(page.locator('[data-testid="diagram-svg-mount"] g.node').first()).toBeVisible({
      timeout: 10_000,
    });

    const diagramLayout = await page.evaluate(() => {
      const header = document.querySelector(
        'section[aria-label="Architecture Diagram Canvas"] > header',
      );
      const zoomHud = document.querySelector('[data-testid="diagram-zoom-hud"]')?.getBoundingClientRect();
      const legendHud = document
        .querySelector('[data-testid="diagram-legend-hud"]')
        ?.getBoundingClientRect();
      return {
        headerHeight: Math.round(header?.getBoundingClientRect().height ?? 999),
        bottomDelta: zoomHud && legendHud ? Math.abs(zoomHud.bottom - legendHud.bottom) : 999,
      };
    });
    expect(diagramLayout.headerHeight).toBeLessThanOrEqual(46);
    expect(diagramLayout.bottomDelta).toBeLessThanOrEqual(4);

    // Real mouse double-click on billingService node activates 1-hop focus & floating Node Inspector
    const billingNode = page
      .locator('[data-testid="diagram-svg-mount"] g.node')
      .filter({ hasText: /billingService/i })
      .first();
    await billingNode.dblclick();
    await expect(page.getByText(/Focused: src\/services\/billingService\.ts \(1 hop\)/i)).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByRole('region', { name: 'Node Inspector' })).toBeVisible();

    // Auto-fitted 1-hop SVG must sit unobscured to the left of the floating Node Inspector
    const focusClearance = await page.evaluate(() => {
      const svg = document.querySelector('[data-testid="diagram-svg-mount"] svg')?.getBoundingClientRect();
      const ins = document.querySelector('[aria-label="Node Inspector"]')?.getBoundingClientRect();
      return {
        svgRight: Math.round(svg?.right ?? 9999),
        inspectorLeft: Math.round(ins?.left ?? 0),
      };
    });
    expect(focusClearance.svgRight).toBeLessThanOrEqual(focusClearance.inspectorLeft);

    // Sequence diagram participant boxes render clean unquoted labels (no literal "Caller")
    await page.getByRole('button', { name: /^Reset$/i }).click();
    await page.getByRole('button', { name: /Close inspector/i }).click();
    await page.getByRole('tab', { name: /^Sequence$/i }).click();
    await expect(page.locator('[data-testid="diagram-svg-mount"] svg')).toBeVisible();
    const seqHasQuotedActor = await page.evaluate(() => {
      const texts = Array.from(
        document.querySelectorAll('[data-testid="diagram-svg-mount"] svg text'),
      ).map((t) => (t.textContent ?? '').trim());
      return texts.some((t) => t === '"Caller"' || t.startsWith('"index.ts'));
    });
    expect(seqHasQuotedActor).toBe(false);

    // Light Mode diagram uses readable light fills (never dark #161c27 node rects)
    await page.getByRole('tab', { name: /Module Dependency/i }).click();
    await expect(page.locator('[data-testid="diagram-svg-mount"] g.node').first()).toBeVisible({
      timeout: 10_000,
    });
    await page.getByRole('button', { name: /Switch to light theme/i }).click();
    await expect(page.locator('html')).not.toHaveClass(/dark/);
    await page.waitForTimeout(300);
    const hasDarkRectFillInLightMode = await page.evaluate(() => {
      const svg = document.querySelector('[data-testid="diagram-svg-mount"] svg');
      return (svg?.outerHTML ?? '').toLowerCase().includes('#161c27');
    });
    expect(hasDarkRectFillInLightMode).toBe(false);
    await page.getByRole('button', { name: /Switch to dark theme/i }).click();

    // Findings Board: messages stay readable (never crushed) with 3px severity stripes
    await page.getByRole('tab', { name: /^Audit\s+\d+$/i }).click();
    await expect(page.getByTestId('executive-health-summary')).toBeVisible();
    const minMessageWidth = await page.evaluate(() => {
      const msgs = Array.from(
        document.querySelectorAll('ul > li button[aria-expanded] span.truncate'),
      );
      return Math.min(...msgs.map((el) => Math.round(el.getBoundingClientRect().width)));
    });
    expect(minMessageWidth).toBeGreaterThanOrEqual(120);

    // Responsive 1280x800 & 1024x768 regression gate: single-row diagram header has zero clipping
    // (including while LLM Enhance is in flight) and double-click 1-hop works below @lg (1024x768)
    await page.route('http://localhost:11434/api/tags', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ models: [{ name: 'qwen2.5-coder:7b', size: 4700000000 }] }),
      });
    });
    await page.route('http://localhost:11434/api/chat', async (route) => {
      await new Promise((r) => setTimeout(r, 800));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          message: { role: 'assistant', content: '```mermaid\nflowchart TD\n  a-->b\n```' },
          done: true,
        }),
      });
    });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByRole('tab', { name: /Architecture Diagram/i }).click();
    await page.getByRole('tab', { name: /Module Dependency/i }).click();
    await expect(page.locator('[data-testid="diagram-svg-mount"] g.node').first()).toBeVisible({
      timeout: 10_000,
    });
    const header1280 = await page.evaluate(() => {
      const h = document.querySelector('section[aria-label="Architecture Diagram Canvas"] > header');
      return {
        scrollW: h?.scrollWidth ?? 999,
        clientW: h?.clientWidth ?? 0,
        height: Math.round(h?.getBoundingClientRect().height ?? 999),
      };
    });
    expect(header1280.scrollW).toBeLessThanOrEqual(header1280.clientW);
    expect(header1280.height).toBeLessThanOrEqual(46);

    const enhanceBtn = page.getByRole('button', { name: /Enhance with Local LLM/i });
    if (await enhanceBtn.isVisible()) {
      await enhanceBtn.click();
      const stopBtn = page.getByRole('button', { name: /Cancel LLM enhancement/i });
      await expect(stopBtn).toBeVisible();
      const enhancingHeader = await page.evaluate(() => {
        const h = document.querySelector('section[aria-label="Architecture Diagram Canvas"] > header');
        const stop = document.querySelector('button[aria-label="Cancel LLM enhancement"]')?.getBoundingClientRect();
        const hdrRect = h?.getBoundingClientRect();
        return {
          scrollW: h?.scrollWidth ?? 999,
          clientW: h?.clientWidth ?? 0,
          stopRight: Math.round(stop?.right ?? 9999),
          hdrRight: Math.round(hdrRect?.right ?? 0),
        };
      });
      expect(enhancingHeader.scrollW).toBeLessThanOrEqual(enhancingHeader.clientW);
      expect(enhancingHeader.stopRight).toBeLessThanOrEqual(enhancingHeader.hdrRight);
      await stopBtn.click();
    }

    // Below @lg (1024x768, center < 512px): real mouse dblclick still focuses 1-hop cleanly
    // and top Focus pill never collides with top-right AST Grounded badge
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.waitForTimeout(200);
    await page
      .locator('[data-testid="diagram-svg-mount"] g.node')
      .filter({ hasText: /billingService/i })
      .first()
      .dblclick();
    await expect(page.getByText(/Focused: src\/services\/billingService\.ts \(1 hop\)/i)).toBeVisible({
      timeout: 10_000,
    });
    const topHudClearance = await page.evaluate(() => {
      const focusPill = document.querySelector('[data-testid="diagram-focus-pill"]')?.getBoundingClientRect();
      const statusHud = document.querySelector('[data-testid="diagram-status-hud"]')?.getBoundingClientRect();
      return {
        focusRight: Math.round(focusPill?.right ?? 9999),
        statusLeft: Math.round(statusHud?.left ?? 0),
      };
    });
    expect(topHudClearance.focusRight).toBeLessThanOrEqual(topHudClearance.statusLeft);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
