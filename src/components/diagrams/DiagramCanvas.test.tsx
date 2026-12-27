import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  DiagramCanvas,
  applyThemeToMermaidSource,
  buildMermaidConfig,
  parseAndSanitizeSvg,
} from './index';
import type { LlmChatProvider, StreamChatResult } from '@/engine/llm';
import { sanitizeNodeId } from '@/engine/diagrams';
import type { RepoIndex } from '@/types';

function createFixtureIndex(): RepoIndex {
  return {
    repoId: 'demo-repo',
    name: 'demo-repo',
    rootFingerprint: 'fp-demo',
    indexedAt: 1700000000000,
    totalFiles: 5,
    totalLines: 180,
    languageCounts: { typescript: 5 },
    frameworksDetected: ['Express'],
    files: {
      'src/routes/orders.ts': {
        path: 'src/routes/orders.ts',
        language: 'typescript',
        sizeBytes: 300,
        lineCount: 40,
        sha256: '1',
        isTestFile: false,
        isEntryPoint: true,
        symbolIds: ['src/routes/orders.ts::handleOrders::1'],
        exportNames: ['handleOrders'],
        importsRaw: ['@/services/orderService'],
        fanIn: 0,
        fanOut: 1,
        hubScore: 0.4,
        maxFunctionComplexity: 3,
        skeletonText: 'export function handleOrders()',
      },
      'src/services/orderService.ts': {
        path: 'src/services/orderService.ts',
        language: 'typescript',
        sizeBytes: 400,
        lineCount: 50,
        sha256: '2',
        isTestFile: false,
        isEntryPoint: false,
        symbolIds: ['src/services/orderService.ts::Order::1'],
        exportNames: ['Order', 'placeOrder'],
        importsRaw: ['./billingService', '@/types/user'],
        fanIn: 2,
        fanOut: 2,
        hubScore: 0.85,
        maxFunctionComplexity: 4,
        skeletonText: 'export interface Order {}',
      },
      'src/services/billingService.ts': {
        path: 'src/services/billingService.ts',
        language: 'typescript',
        sizeBytes: 300,
        lineCount: 40,
        sha256: '3',
        isTestFile: false,
        isEntryPoint: false,
        symbolIds: [],
        exportNames: ['chargeInvoice'],
        importsRaw: ['./orderService'],
        fanIn: 1,
        fanOut: 1,
        hubScore: 0.6,
        maxFunctionComplexity: 2,
        skeletonText: 'export function chargeInvoice()',
      },
      'src/types/user.ts': {
        path: 'src/types/user.ts',
        language: 'typescript',
        sizeBytes: 120,
        lineCount: 20,
        sha256: '4',
        isTestFile: false,
        isEntryPoint: false,
        symbolIds: ['src/types/user.ts::User::1'],
        exportNames: ['User'],
        importsRaw: ['./session'],
        fanIn: 2,
        fanOut: 1,
        hubScore: 0.4,
        maxFunctionComplexity: 1,
        skeletonText: 'export interface User {}',
      },
      'src/types/session.ts': {
        path: 'src/types/session.ts',
        language: 'typescript',
        sizeBytes: 120,
        lineCount: 20,
        sha256: '5',
        isTestFile: false,
        isEntryPoint: false,
        symbolIds: [],
        exportNames: ['Session'],
        importsRaw: ['./user'],
        fanIn: 1,
        fanOut: 1,
        hubScore: 0.3,
        maxFunctionComplexity: 1,
        skeletonText: 'export interface Session {}',
      },
    },
    symbols: {
      'src/routes/orders.ts::handleOrders::1': {
        id: 'src/routes/orders.ts::handleOrders::1',
        filePath: 'src/routes/orders.ts',
        name: 'POST /orders',
        kind: 'route',
        signature: 'POST /orders -> handleOrders()',
        exported: true,
        startLine: 1,
        endLine: 20,
        cyclomaticComplexity: 2,
      },
      'src/services/orderService.ts::Order::1': {
        id: 'src/services/orderService.ts::Order::1',
        filePath: 'src/services/orderService.ts',
        name: 'Order',
        kind: 'interface',
        signature: 'export interface Order { id: string; user: User }',
        exported: true,
        startLine: 1,
        endLine: 8,
        cyclomaticComplexity: 1,
      },
      'src/types/user.ts::User::1': {
        id: 'src/types/user.ts::User::1',
        filePath: 'src/types/user.ts',
        name: 'User',
        kind: 'interface',
        signature: 'export interface User { id: string }',
        exported: true,
        startLine: 1,
        endLine: 6,
        cyclomaticComplexity: 1,
      },
    },
    edges: [
      { fromPath: 'src/routes/orders.ts', toPath: 'src/services/orderService.ts', importedSymbols: ['placeOrder'], isTypeOnly: false, isCircularMember: false },
      { fromPath: 'src/services/orderService.ts', toPath: 'src/services/billingService.ts', importedSymbols: ['chargeInvoice'], isTypeOnly: false, isCircularMember: true },
      { fromPath: 'src/services/billingService.ts', toPath: 'src/services/orderService.ts', importedSymbols: ['Order'], isTypeOnly: false, isCircularMember: true },
      { fromPath: 'src/services/orderService.ts', toPath: 'src/types/user.ts', importedSymbols: ['User'], isTypeOnly: true, isCircularMember: false },
      { fromPath: 'src/types/user.ts', toPath: 'src/types/session.ts', importedSymbols: ['Session'], isTypeOnly: true, isCircularMember: true },
      { fromPath: 'src/types/session.ts', toPath: 'src/types/user.ts', importedSymbols: ['User'], isTypeOnly: true, isCircularMember: true },
    ],
    circularCycles: [
      {
        id: 'c1',
        paths: ['src/services/orderService.ts', 'src/services/billingService.ts', 'src/services/orderService.ts'],
        runtimeCycle: true,
      },
      {
        id: 'c2',
        paths: ['src/types/user.ts', 'src/types/session.ts', 'src/types/user.ts'],
        runtimeCycle: false,
      },
    ],
    subsystems: [
      {
        id: 'src/routes',
        label: 'API Routes',
        role: 'api',
        filePaths: ['src/routes/orders.ts'],
        internalEdgeCount: 0,
        outboundClusterIds: ['src/services'],
      },
      {
        id: 'src/services',
        label: 'Services',
        role: 'service',
        filePaths: ['src/services/orderService.ts', 'src/services/billingService.ts'],
        internalEdgeCount: 2,
        outboundClusterIds: ['src/types'],
      },
      {
        id: 'src/types',
        label: 'Types',
        role: 'config',
        filePaths: ['src/types/user.ts', 'src/types/session.ts'],
        internalEdgeCount: 2,
        outboundClusterIds: [],
      },
    ],
    preScanFindings: [
      {
        id: 'f1',
        ruleId: 'ARCH-001',
        category: 'architecture',
        severity: 'high',
        filePath: 'src/services/orderService.ts',
        startLine: 1,
        endLine: 1,
        snippet: 'import billingService',
        message: 'Circular dependency',
        triageStatus: 'pending',
      },
    ],
    externalDeps: ['express'],
  };
}

function buildFakeSvgForSource(source: string): string {
  // Emit a <g class="node"> per node id declared in the source so click binding & sanitization can be tested.
  const idMatches = Array.from(source.matchAll(/\b([nm]_[a-z0-9_]+)\b/g)).map((m) => m[1]!);
  const uniqueIds = Array.from(new Set(idMatches));
  const nodes = uniqueIds
    .map(
      (id, idx) =>
        `<g id="flowchart-${id}-${idx}" class="node" transform="translate(${idx * 100}, 20)" onclick="alert('xss')"><rect width="80" height="40"/><text>${id}</text></g>`,
    )
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 200"><script>window.__xss = true</script>${nodes}</svg>`;
}

describe('DiagramCanvas', () => {
  it('switches modes, strips unsafe SVG scripts/handlers, zooms/fits, and opens Node Inspector on node click', async () => {
    const user = userEvent.setup();
    const index = createFixtureIndex();
    const onOpenFile = vi.fn();
    const onAskAboutSubsystem = vi.fn();
    const renderedSources: string[] = [];

    const renderMermaidFn = vi.fn(async (_id: string, source: string) => {
      renderedSources.push(source);
      return { svg: buildFakeSvgForSource(source) };
    });

    const { container } = render(
      <DiagramCanvas
        index={index}
        theme="dark"
        onOpenFile={onOpenFile}
        onAskAboutSubsystem={onAskAboutSubsystem}
        renderMermaidFn={renderMermaidFn}
      />,
    );

    await waitFor(() => {
      expect(renderMermaidFn).toHaveBeenCalled();
    });

    // Single sleek top bar contains mode tablist + status badge + popover triggers (no stacked toolbar row)
    expect(container.querySelectorAll('header')).toHaveLength(1);
    const header = container.querySelector('header')!;
    expect(header.querySelector('[role="tablist"]')).not.toBeNull();
    expect(header.nextElementSibling?.contains(screen.getByTestId('diagram-svg-mount'))).toBe(true);

    // Status badge defaults to AST Grounded
    expect(screen.getByText('AST Grounded')).toBeInTheDocument();

    // Unsafe script tags and inline onclick attributes stripped by DOMParser sanitizer
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('[onclick]')).toBeNull();

    // Floating zoom controls update percentage display and clicking readout resets to 100%
    expect(screen.getByTestId('diagram-zoom-pct')).toHaveTextContent('100%');
    await user.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByTestId('diagram-zoom-pct')).toHaveTextContent('120%');
    await user.click(screen.getByTestId('diagram-zoom-pct'));
    expect(screen.getByTestId('diagram-zoom-pct')).toHaveTextContent('100%');
    await user.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByTestId('diagram-zoom-pct')).toHaveTextContent('120%');
    await user.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(screen.getByTestId('diagram-zoom-pct')).toHaveTextContent('100%');
    await user.click(screen.getByRole('button', { name: 'Fit diagram' }));
    expect(screen.getByTestId('diagram-zoom-pct')).toHaveTextContent('100%');

    // Click Services subsystem node
    const servicesNodeId = sanitizeNodeId('src/services', 'n');
    const routesNodeId = sanitizeNodeId('src/routes', 'n');
    const typesNodeId = sanitizeNodeId('src/types', 'n');
    const servicesGroup = container.querySelector(`[id^="flowchart-${servicesNodeId}-"]`);
    expect(servicesGroup).not.toBeNull();
    fireEvent.click(servicesGroup!);

    // Selected node and its upstream/downstream neighbors are highlighted
    expect(servicesGroup).toHaveAttribute('data-diagram-state', 'selected');
    expect(container.querySelector(`[id^="flowchart-${routesNodeId}-"]`)).toHaveAttribute(
      'data-diagram-state',
      'neighbor',
    );
    expect(container.querySelector(`[id^="flowchart-${typesNodeId}-"]`)).toHaveAttribute(
      'data-diagram-state',
      'neighbor',
    );

    // Node Inspector opens with stats, clickable files, and Ask button
    expect(screen.getByRole('region', { name: 'Node Inspector' })).toBeInTheDocument();
    expect(screen.getByText('Services')).toBeInTheDocument();
    expect(screen.getByTestId('inspector-finding-count')).toHaveTextContent('1');

    await user.click(screen.getByRole('button', { name: 'src/services/orderService.ts' }));
    expect(onOpenFile).toHaveBeenCalledWith('src/services/orderService.ts');

    await user.click(screen.getByRole('button', { name: /Ask about this subsystem/i }));
    expect(onAskAboutSubsystem).toHaveBeenCalledWith(
      expect.objectContaining({
        label: 'Services',
        role: 'service',
        filePaths: ['src/services/billingService.ts', 'src/services/orderService.ts'],
      }),
    );

    // Switch through remaining modes
    await user.click(screen.getByRole('tab', { name: 'Module Dependency' }));
    await waitFor(() => {
      expect(renderedSources.some((s) => s.startsWith('flowchart LR'))).toBe(true);
    });

    await user.click(screen.getByRole('tab', { name: 'Sequence' }));
    await waitFor(() => {
      expect(renderedSources.some((s) => s.startsWith('sequenceDiagram'))).toBe(true);
    });

    await user.click(screen.getByRole('tab', { name: 'Data / Type Model' }));
    await waitFor(() => {
      expect(renderedSources.some((s) => s.startsWith('classDiagram'))).toBe(true);
    });
  });

  it('toggles Hide Type-Only, Cycles, and N-Hop Focus Subgraph controls in Module Dependency mode', async () => {
    const user = userEvent.setup();
    const index = createFixtureIndex();
    const sources: string[] = [];

    const renderMermaidFn = vi.fn(async (_id: string, source: string) => {
      sources.push(source);
      return { svg: buildFakeSvgForSource(source) };
    });

    render(
      <DiagramCanvas
        index={index}
        initialKind="dependency_graph"
        renderMermaidFn={renderMermaidFn}
      />,
    );

    await waitFor(() => {
      expect(sources.length).toBeGreaterThan(0);
    });
    expect(sources[sources.length - 1]).toContain('session.ts');

    // Open Cycles popover and toggle Hide Type-Only
    const cyclesTrigger = screen.getByRole('button', { name: /Cycles/i });
    expect(cyclesTrigger).not.toHaveAttribute('aria-controls');
    await user.click(cyclesTrigger);
    expect(cyclesTrigger).toHaveAttribute('aria-controls');
    expect(screen.getByRole('button', { name: /Highlight Cycles/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await user.click(screen.getByRole('button', { name: /Hide Type-Only/i }));
    await waitFor(() => {
      expect(sources[sources.length - 1]).not.toContain('session.ts');
    });
    await user.keyboard('{Escape}');
    expect(cyclesTrigger).toHaveAttribute('aria-expanded', 'false');
    expect(cyclesTrigger).toHaveFocus();

    // Open Focus Subgraph popover and select focus file + 1 hop + downstream
    const focusTrigger = screen.getByRole('button', { name: /Focus Subgraph/i });
    expect(focusTrigger).not.toHaveAttribute('aria-controls');
    await user.click(focusTrigger);
    expect(focusTrigger).toHaveAttribute('aria-controls');
    await user.selectOptions(screen.getByLabelText('Focus file'), 'src/routes/orders.ts');
    await user.click(screen.getByRole('button', { name: '1 hop' }));
    await user.click(screen.getByRole('button', { name: 'Downstream' }));

    await waitFor(() => {
      const latest = sources[sources.length - 1] ?? '';
      expect(latest).toContain('orders.ts');
      expect(latest).toContain('orderService.ts');
      expect(latest).not.toContain('billingService.ts');
    });

    // Clear focus restores full graph
    await user.click(screen.getByRole('button', { name: 'Clear focus' }));
    await waitFor(() => {
      const latest = sources[sources.length - 1] ?? '';
      expect(latest).toContain('billingService.ts');
    });
  });

  it('enhances diagram with local LLM and shows LLM Repaired badge', async () => {
    const user = userEvent.setup();
    const index = createFixtureIndex();
    const llmProvider: LlmChatProvider = {
      mode: 'ollama',
      chat: vi
        .fn()
        .mockResolvedValueOnce({
          content: 'flowchart TD\n  bad(syntax)',
          durationMs: 10,
          aborted: false,
        } satisfies StreamChatResult)
        .mockResolvedValueOnce({
          content: 'flowchart TD\n  a["API"] --> b["Services"]',
          durationMs: 10,
          aborted: false,
        } satisfies StreamChatResult),
    };

    const mermaidParseFn = vi.fn(async (src: string) => {
      if (src.includes('bad(syntax)')) {
        throw new Error('Parse error on line 2: unexpected paren');
      }
      return { diagramType: 'flowchart-v2' };
    });

    const renderMermaidFn = vi.fn(async (_id: string, source: string) => ({
      svg: buildFakeSvgForSource(source),
    }));

    render(
      <DiagramCanvas
        index={index}
        mode="ollama"
        activeModel="qwen2.5-coder:7b"
        llmProvider={llmProvider}
        mermaidParseFn={mermaidParseFn}
        renderMermaidFn={renderMermaidFn}
      />,
    );

    await waitFor(() => {
      expect(renderMermaidFn).toHaveBeenCalled();
    });

    await user.click(screen.getByRole('button', { name: /Enhance with Local LLM/i }));
    await waitFor(() => {
      expect(screen.getByText('LLM Repaired (1)')).toBeInTheDocument();
    });
  });

  it('triggers SVG and .mmd downloads cleanly', async () => {
    const user = userEvent.setup();
    const index = createFixtureIndex();
    const originalCreateObjectUrl = URL.createObjectURL;
    const originalRevokeObjectUrl = URL.revokeObjectURL;
    const createObjectUrlMock = vi.fn(() => 'blob:diagram');
    const revokeObjectUrlMock = vi.fn();
    URL.createObjectURL = createObjectUrlMock;
    URL.revokeObjectURL = revokeObjectUrlMock;
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    const renderMermaidFn = vi.fn(async (_id: string, source: string) => ({
      svg: buildFakeSvgForSource(source),
    }));

    try {
      render(<DiagramCanvas index={index} renderMermaidFn={renderMermaidFn} />);
      await waitFor(() => {
        expect(renderMermaidFn).toHaveBeenCalled();
      });

      const exportTrigger = screen.getByRole('button', { name: /^Export$/i });
      expect(exportTrigger).toHaveAttribute('aria-haspopup', 'menu');
      expect(exportTrigger).not.toHaveAttribute('aria-controls');

      await user.click(exportTrigger);
      expect(exportTrigger).toHaveAttribute('aria-controls');
      await user.click(screen.getByRole('menuitem', { name: 'Export SVG' }));

      await user.click(exportTrigger);
      await user.click(screen.getByRole('menuitem', { name: 'Export .mmd' }));

      expect(createObjectUrlMock).toHaveBeenCalledTimes(2);
      expect(clickSpy).toHaveBeenCalledTimes(2);
      expect(revokeObjectUrlMock).toHaveBeenCalledTimes(2);
    } finally {
      URL.createObjectURL = originalCreateObjectUrl;
      URL.revokeObjectURL = originalRevokeObjectUrl;
      clickSpy.mockRestore();
    }
  });

  it('sets explicit pixel dimensions on Mermaid v11 responsive SVGs, auto-fits without double scaling, and resets pan/zoom on mode switch', async () => {
    const user = userEvent.setup();
    const index = createFixtureIndex();

    const renderMermaidFn = vi.fn(async (_id: string, source: string) => {
      if (source.startsWith('flowchart LR')) {
        return {
          svg: '<svg xmlns="http://www.w3.org/2000/svg" width="100%" style="max-width: 1200px;" viewBox="0 0 1200 600"><g class="node"><rect width="100" height="40"/></g></svg>',
        };
      }
      return {
        svg: '<svg xmlns="http://www.w3.org/2000/svg" width="100%" style="max-width: 2400px;" viewBox="0 0 2400 800"><g class="node"><rect width="100" height="40"/></g></svg>',
      };
    });

    const originalClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    const originalClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 800 });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 500 });

    try {
      const { container } = render(
        <DiagramCanvas index={index} renderMermaidFn={renderMermaidFn} />,
      );

      await waitFor(() => {
        expect(container.querySelector('[data-testid="diagram-svg-mount"] svg')).not.toBeNull();
      });

      const firstSvg = container.querySelector('[data-testid="diagram-svg-mount"] svg') as SVGSVGElement;
      expect(firstSvg.getAttribute('width')).toBe('2400');
      expect(firstSvg.getAttribute('height')).toBe('800');
      expect(firstSvg.style.width).toBe('2400px');
      expect(firstSvg.style.height).toBe('800px');
      expect(firstSvg.style.maxWidth).toBe('none');
      expect(firstSvg.style.maxHeight).toBe('none');
      expect(firstSvg.querySelector('g.node rect')).toHaveAttribute('rx', '6');
      expect(firstSvg.querySelector('g.node rect')).toHaveAttribute('ry', '6');

      // Auto-fit: min((800 - 32)/2400, (500 - 32)/800, 1.25) = min(0.32, 0.585, 1.25) = 0.32 -> 32%
      expect(screen.getByTestId('diagram-zoom-pct')).toHaveTextContent('32%');

      // Pan the viewport, then zoom in manually
      await user.click(screen.getByRole('button', { name: 'Zoom in' }));
      expect(screen.getByTestId('diagram-zoom-pct')).toHaveTextContent('52%');

      const svgMount = screen.getByTestId('diagram-svg-mount');
      const transformWrapper = svgMount.parentElement!;
      const viewport = transformWrapper.parentElement!;
      const makePointerEvent = (type: string, clientX: number, clientY: number) => {
        const evt = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY });
        Object.defineProperty(evt, 'pointerId', { value: 1 });
        return evt;
      };
      fireEvent(viewport, makePointerEvent('pointerdown', 100, 100));
      fireEvent(viewport, makePointerEvent('pointermove', 180, 140));
      fireEvent(viewport, makePointerEvent('pointerup', 180, 140));
      expect(transformWrapper.style.transform).toContain('translate(80px, 40px)');

      // Switching diagram mode resets pan to (0px, 0px) and re-fits cleanly to new SVG size (1200x600)
      await user.click(screen.getByRole('tab', { name: 'Module Dependency' }));
      await waitFor(() => {
        const nextSvg = container.querySelector('[data-testid="diagram-svg-mount"] svg') as SVGSVGElement | null;
        expect(nextSvg?.getAttribute('width')).toBe('1200');
      });

      // min((800 - 32)/1200, (500 - 32)/600, 1.25) = min(0.64, 0.78, 1.25) = 0.64 -> 64%
      expect(screen.getByTestId('diagram-zoom-pct')).toHaveTextContent('64%');
      expect(transformWrapper.style.transform).toContain('translate(0px, 0px)');
    } finally {
      if (originalClientWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', originalClientWidth);
      if (originalClientHeight) Object.defineProperty(HTMLElement.prototype, 'clientHeight', originalClientHeight);
    }
  });

  it('builds strict rounded Mermaid configs for Wave A dark and light palettes', () => {
    const darkCfg = buildMermaidConfig('dark');
    expect(darkCfg.startOnLoad).toBe(false);
    expect(darkCfg.securityLevel).toBe('strict');
    expect(darkCfg.theme).toBe('base');
    expect(darkCfg.flowchart).toEqual({
      htmlLabels: false,
      curve: 'basis',
      nodeSpacing: 44,
      rankSpacing: 52,
    });
    expect(darkCfg.themeVariables).toMatchObject({
      primaryColor: '#141b26',
      primaryBorderColor: '#334155',
      primaryTextColor: '#e6edf3',
      lineColor: '#60a5fa',
      clusterBkg: '#0e131b',
    });

    const lightCfg = buildMermaidConfig('light');
    expect(lightCfg.startOnLoad).toBe(false);
    expect(lightCfg.securityLevel).toBe('strict');
    expect(lightCfg.theme).toBe('base');
    expect(lightCfg.flowchart).toEqual({
      htmlLabels: false,
      curve: 'basis',
      nodeSpacing: 44,
      rankSpacing: 52,
    });
    expect(lightCfg.themeVariables).toMatchObject({
      primaryColor: '#ffffff',
      primaryBorderColor: '#cbd5e1',
      primaryTextColor: '#0f172a',
      lineColor: '#1d4ed8',
      clusterBkg: '#f3f4f6',
    });
  });

  it('rounds sharp flowchart node rects in parseAndSanitizeSvg without mutating viewBox or pill radii', () => {
    const svg = parseAndSanitizeSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200"><g class="node"><rect class="sharp" width="80" height="40"/></g><g class="node"><rect class="pill" rx="20" ry="20" width="80" height="40"/></g><g class="cluster"><rect class="box" width="200" height="120"/></g></svg>',
    );
    expect(svg.getAttribute('viewBox')).toBe('0 0 400 200');
    expect(svg.querySelector('.sharp')?.getAttribute('rx')).toBe('6');
    expect(svg.querySelector('.sharp')?.getAttribute('ry')).toBe('6');
    expect(svg.querySelector('.pill')?.getAttribute('rx')).toBe('20');
    expect(svg.querySelector('.pill')?.getAttribute('ry')).toBe('20');
    expect(svg.querySelector('.box')?.getAttribute('rx')).toBeNull();
  });

  it('renders adaptive dot-grid spatial canvas background and floating translucent zoom + legend HUD pills', async () => {
    const index = createFixtureIndex();
    const renderMermaidFn = vi.fn(async (_id: string, source: string) => ({
      svg: buildFakeSvgForSource(source),
    }));

    const { rerender } = render(
      <DiagramCanvas
        index={index}
        theme="dark"
        blastRadiusPaths={new Set(['src/services/orderService.ts'])}
        renderMermaidFn={renderMermaidFn}
      />,
    );

    await waitFor(() => {
      expect(renderMermaidFn).toHaveBeenCalled();
    });

    const viewport = screen.getByTestId('diagram-svg-mount').parentElement!.parentElement!;
    expect(viewport.style.backgroundImage).toMatch(/radial-gradient\(rgba\(148,\s*163,\s*184,\s*0\.14\)/);
    expect(viewport.style.backgroundSize).toBe('20px 20px');

    const zoomHud = screen.getByTestId('diagram-zoom-hud');
    const legendHud = screen.getByTestId('diagram-legend-hud');
    expect(zoomHud).toHaveClass('ce-popover-surface', 'backdrop-blur-md');
    expect(legendHud).toHaveClass('ce-popover-surface', 'backdrop-blur-md');
    expect(legendHud).toHaveTextContent(/Cycle/i);
    expect(legendHud).toHaveTextContent(/Impacted/i);
    expect(legendHud).toHaveTextContent(/Upstream \/ Downstream/i);
    expect(legendHud).toHaveTextContent(/Double-click node to focus 1-hop/i);

    rerender(
      <DiagramCanvas
        index={index}
        theme="light"
        blastRadiusPaths={new Set(['src/services/orderService.ts'])}
        renderMermaidFn={renderMermaidFn}
      />,
    );

    await waitFor(() => {
      expect(renderMermaidFn).toHaveBeenCalledTimes(2);
    });
    expect(viewport.style.backgroundImage).toMatch(/radial-gradient\(rgba\(15,\s*23,\s*42,\s*0\.10?\)/);
  });

  it('double-clicking a node isolates its 1-hop focus neighborhood, keeps inspector synced, and Reset restores full graph', async () => {
    const user = userEvent.setup();
    const index = createFixtureIndex();
    const sources: string[] = [];

    const renderMermaidFn = vi.fn(async (_id: string, source: string) => {
      sources.push(source);
      return { svg: buildFakeSvgForSource(source) };
    });

    const { container } = render(
      <DiagramCanvas index={index} renderMermaidFn={renderMermaidFn} />,
    );

    await waitFor(() => {
      expect(sources.length).toBeGreaterThan(0);
    });

    const servicesNodeId = sanitizeNodeId('src/services', 'n');
    const servicesGroup = container.querySelector(`[id^="flowchart-${servicesNodeId}-"]`);
    expect(servicesGroup).not.toBeNull();

    fireEvent.doubleClick(servicesGroup!);

    await waitFor(() => {
      expect(screen.getByRole('tab', { name: 'Module Dependency' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      const latest = sources[sources.length - 1] ?? '';
      expect(latest).toContain('billingService.ts');
      expect(latest).toContain('orderService.ts');
      expect(latest).not.toContain('orders.ts');
    });

    // Focused pill shown with 1-click Reset
    expect(screen.getByText(/Focused: src\/services\/billingService\.ts \(1 hop\)/i)).toBeInTheDocument();

    // Node Inspector remains open and synced to the focused file
    const inspector = screen.getByRole('region', { name: 'Node Inspector' });
    expect(inspector).toHaveTextContent('billingService.ts');

    // Reset returns to the full dependency graph
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    await waitFor(() => {
      expect(screen.queryByText(/Focused:/i)).toBeNull();
      const latest = sources[sources.length - 1] ?? '';
      expect(latest).toContain('orders.ts');
    });
  });

  it('supports outside-click and Escape menu navigation plus Sequence entry picker inside Focus popover', async () => {
    const user = userEvent.setup();
    const index = createFixtureIndex();
    const sources: string[] = [];

    const renderMermaidFn = vi.fn(async (_id: string, source: string) => {
      sources.push(source);
      return { svg: buildFakeSvgForSource(source) };
    });

    render(<DiagramCanvas index={index} renderMermaidFn={renderMermaidFn} />);
    await waitFor(() => {
      expect(renderMermaidFn).toHaveBeenCalled();
    });

    // Outside click dismisses Focus popover
    const focusTrigger = screen.getByRole('button', { name: /Focus Subgraph/i });
    await user.click(focusTrigger);
    expect(screen.getByLabelText('Focus file')).toBeInTheDocument();
    const viewport = screen.getByTestId('diagram-svg-mount').parentElement!.parentElement!;
    fireEvent.pointerDown(viewport);
    expect(screen.queryByLabelText('Focus file')).toBeNull();

    // Export menu keyboard navigation + Escape returns focus
    const exportTrigger = screen.getByRole('button', { name: /^Export$/i });
    exportTrigger.focus();
    await user.keyboard('{ArrowDown}');
    const svgItem = screen.getByRole('menuitem', { name: 'Export SVG' });
    expect(svgItem).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(exportTrigger).toHaveFocus();

    // Sequence entry selector inside Focus Subgraph popover
    await user.click(screen.getByRole('tab', { name: 'Sequence' }));
    await user.click(focusTrigger);
    await user.selectOptions(screen.getByLabelText('Sequence entry file'), 'src/services/orderService.ts');
    await waitFor(() => {
      expect(sources[sources.length - 1]).toContain('sequenceDiagram');
    });
  });

  it('shows a Stop button while LLM enhancement is in flight so users can cancel', async () => {
    const user = userEvent.setup();
    const index = createFixtureIndex();
    let capturedSignal: AbortSignal | undefined;
    const llmProvider: LlmChatProvider = {
      mode: 'ollama',
      chat: vi.fn((options) => {
        capturedSignal = options.signal;
        return new Promise<StreamChatResult>(() => {
          // Intentionally pending to test Stop cancellation
        });
      }),
    };

    const renderMermaidFn = vi.fn(async (_id: string, source: string) => ({
      svg: buildFakeSvgForSource(source),
    }));

    render(
      <DiagramCanvas
        index={index}
        mode="ollama"
        activeModel="qwen2.5-coder:7b"
        llmProvider={llmProvider}
        renderMermaidFn={renderMermaidFn}
      />,
    );

    await waitFor(() => {
      expect(renderMermaidFn).toHaveBeenCalled();
    });

    await user.click(screen.getByRole('button', { name: /Enhance with Local LLM/i }));
    const stopBtn = await screen.findByRole('button', { name: /Cancel LLM enhancement|Stop/i });
    // Status pill renders inside the canvas HUD instead of stretching the single-row header
    const header = stopBtn.closest('header');
    expect(header).not.toBeNull();
    expect(header?.textContent).not.toContain('Drafting diagram with local LLM');
    expect(screen.getByText(/Drafting diagram with local LLM|Preparing diagram prompt/i)).toBeInTheDocument();
    await user.click(stopBtn);
    expect(capturedSignal?.aborted).toBe(true);
    expect(screen.getByRole('button', { name: /Enhance with Local LLM/i })).toBeEnabled();
  });

  it('adapts dark Mermaid classDef declarations to high-contrast light fills in light theme', () => {
    const darkSource = [
      'flowchart LR',
      '  classDef normalNode fill:#161c27,stroke:#334155,color:#e6edf3,stroke-width:1px',
      '  classDef cycleNode fill:#2b1524,stroke:#f472b6,color:#e6edf3,stroke-width:2px',
      '  classDef typeCycleNode fill:#2c2210,stroke:#fbbf24,color:#e6edf3,stroke-width:1.5px,stroke-dasharray: 4 3',
      '  classDef storageNode fill:#132a2e,stroke:#2dd4bf,color:#e6edf3,stroke-width:1.5px',
      '  n1["src/index.ts"]',
    ].join('\n');

    expect(applyThemeToMermaidSource(darkSource, 'dark')).toBe(darkSource);

    const lightSource = applyThemeToMermaidSource(darkSource, 'light');
    expect(lightSource).toContain('classDef normalNode fill:#ffffff,stroke:#94a3b8,color:#0f172a');
    expect(lightSource).toContain('classDef cycleNode fill:#fce7f3,stroke:#be185d,color:#831843');
    expect(lightSource).toContain('classDef typeCycleNode fill:#fef3c7,stroke:#b45309,color:#78350f');
    expect(lightSource).toContain('classDef storageNode fill:#ccfbf1,stroke:#0f766e,color:#134e4a');
    expect(lightSource).not.toContain('#161c27');
  });

  it('overlays Node Inspector without shrinking viewport and auto-fits 1-hop subgraph on double-click in dependency mode', async () => {
    const index = createFixtureIndex();
    const renderMermaidFn = vi.fn(async (_id: string, source: string) => {
      const focused = !source.includes('orders.ts');
      const width = focused ? 600 : 1800;
      const height = focused ? 300 : 600;
      const idMatches = Array.from(source.matchAll(/\b([nm]_[a-z0-9_]+)\b/g)).map((m) => m[1]!);
      const uniqueIds = Array.from(new Set(idMatches));
      const nodes = uniqueIds
        .map((id, idx) => `<g id="flowchart-${id}-${idx}" class="node"><rect width="80" height="40"/><text>${id}</text></g>`)
        .join('');
      return {
        svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${nodes}</svg>`,
      };
    });

    const originalClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    const originalClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 800 });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 500 });

    try {
      const { container } = render(
        <DiagramCanvas
          index={index}
          initialKind="dependency_graph"
          renderMermaidFn={renderMermaidFn}
        />,
      );

      await waitFor(() => {
        expect(screen.getByTestId('diagram-zoom-pct')).toHaveTextContent('43%');
      });

      const billingId = sanitizeNodeId('src/services/billingService.ts', 'n');
      const billingNode = container.querySelector(`[id^="flowchart-${billingId}-"]`);
      expect(billingNode).not.toBeNull();

      // Single click opens Node Inspector as floating overlay at all widths so viewport never shifts mid-double-click
      fireEvent.click(billingNode!);
      const inspector = screen.getByRole('region', { name: 'Node Inspector' });
      expect(inspector.className).toContain('absolute');
      expect(inspector.className).not.toContain('@lg:bottom-14');

      // Double-click isolates 1-hop subgraph and auto-fits into unobscured left area beside floating inspector
      fireEvent.doubleClick(billingNode!);
      await waitFor(() => {
        expect(screen.getByText(/Focused: src\/services\/billingService\.ts \(1 hop\)/i)).toBeInTheDocument();
        // Available unobscured width at 800px beside 256px+24px right inspector = 488px -> 488/600 = 81%
        expect(screen.getByTestId('diagram-zoom-pct')).toHaveTextContent('81%');
        const transformWrapper = screen.getByTestId('diagram-svg-mount').parentElement!;
        expect(transformWrapper.style.transform).toContain('translate(-140px, 0px)');
      });
    } finally {
      if (originalClientWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', originalClientWidth);
      if (originalClientHeight) Object.defineProperty(HTMLElement.prototype, 'clientHeight', originalClientHeight);
    }
  });

  it('completes 1-hop focus when click #2 of a rapid double-click lands on the newly opened floating Node Inspector', async () => {
    const index = createFixtureIndex();
    const onAskAboutSubsystem = vi.fn();
    const renderMermaidFn = vi.fn(async (_id: string, source: string) => ({
      svg: buildFakeSvgForSource(source),
    }));

    const { container } = render(
      <DiagramCanvas
        index={index}
        initialKind="dependency_graph"
        onAskAboutSubsystem={onAskAboutSubsystem}
        renderMermaidFn={renderMermaidFn}
      />,
    );

    await waitFor(() => {
      expect(renderMermaidFn).toHaveBeenCalled();
    });

    const billingId = sanitizeNodeId('src/services/billingService.ts', 'n');
    const billingNode = container.querySelector(`[id^="flowchart-${billingId}-"]`);
    expect(billingNode).not.toBeNull();

    // Simulate click #1 on a node positioned where the floating inspector immediately appears
    fireEvent.click(billingNode!, { clientX: 900, clientY: 420 });
    const askBtn = screen.getByRole('button', { name: /Ask about this subsystem/i });

    // Click #2 at the exact same pointer coordinates lands on the newly-mounted inspector button
    fireEvent.click(askBtn, { clientX: 901, clientY: 421 });

    await waitFor(() => {
      expect(screen.getByText(/Focused: src\/services\/billingService\.ts \(1 hop\)/i)).toBeInTheDocument();
    });
    expect(onAskAboutSubsystem).not.toHaveBeenCalled();
  });
});
