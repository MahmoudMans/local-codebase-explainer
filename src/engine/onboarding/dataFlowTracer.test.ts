import { describe, expect, it } from 'vitest';
import { listTraceableEntryPoints, traceDataFlow } from './dataFlowTracer';
import { buildMiniApiFixture } from './testFixtures';

describe('listTraceableEntryPoints', () => {
  it('surfaces route symbols, entry point functions, and high-fanOut handlers excluding tests', () => {
    const { index } = buildMiniApiFixture();
    const entries = listTraceableEntryPoints(index);

    expect(entries.length).toBeGreaterThan(0);
    expect(entries.some((e) => e.kind === 'route' && e.symbolName.includes('/api/login'))).toBe(true);
    expect(entries.some((e) => e.kind === 'entry_function' && e.symbolName === 'startServer')).toBe(true);
    expect(entries.some((e) => e.filePath === 'src/routes/orders.ts' && e.symbolName === 'handleCreateOrder')).toBe(true);
    expect(entries.some((e) => e.filePath === 'src/routes/login.ts' && e.symbolName === 'handleLogin')).toBe(true);
    expect(entries.every((e) => !e.filePath.includes('__tests__'))).toBe(true);
  });
});

describe('traceDataFlow', () => {
  it('traces downstream calls across routes -> services -> db with verified line ranges and snippets', () => {
    const { index, fileContents } = buildMiniApiFixture();
    const ordersSym = Object.values(index.symbols).find((s) => s.name === 'handleCreateOrder');
    expect(ordersSym).toBeDefined();

    const trace = traceDataFlow(index, fileContents, {
      filePath: 'src/routes/orders.ts',
      symbolId: ordersSym!.id,
      maxDepth: 5,
    });

    expect(trace.steps[0]?.kind).toBe('entry');
    expect(trace.steps[0]?.filePath).toBe('src/routes/orders.ts');
    expect(trace.steps[0]?.symbolName).toBe('handleCreateOrder');

    const touchedFiles = new Set(trace.steps.map((s) => s.filePath));
    expect(touchedFiles.has('src/auth/jwt.ts')).toBe(true);
    expect(touchedFiles.has('src/services/pricingEngine.ts')).toBe(true);
    expect(touchedFiles.has('src/services/orderService.ts')).toBe(true);
    expect(touchedFiles.has('src/services/billingService.ts')).toBe(true);
    expect(touchedFiles.has('src/db/client.ts')).toBe(true);

    // Storage boundary identified
    expect(trace.steps.some((s) => s.kind === 'storage' && s.filePath === 'src/db/client.ts')).toBe(true);
    expect(trace.storageBoundaries).toContain('src/db/client.ts');

    // Every step has sequential numbering, verified filePath, valid line bounds, and code snippet
    trace.steps.forEach((step, idx) => {
      expect(step.stepNumber).toBe(idx + 1);
      const file = index.files[step.filePath];
      expect(file).toBeDefined();
      expect(step.startLine).toBeGreaterThanOrEqual(1);
      expect(step.endLine).toBeGreaterThanOrEqual(step.startLine);
      expect(step.endLine).toBeLessThanOrEqual(file!.lineCount);
      expect(step.snippetLines.length).toBeGreaterThan(0);
    });
  });

  it('terminates cleanly on runtime cycles and records cycleEdges', () => {
    const { index, fileContents } = buildMiniApiFixture();
    const placeOrderSym = Object.values(index.symbols).find((s) => s.name === 'placeOrder');
    expect(placeOrderSym).toBeDefined();

    const trace = traceDataFlow(index, fileContents, {
      filePath: 'src/services/orderService.ts',
      symbolId: placeOrderSym!.id,
      maxDepth: 6,
    });

    // orderService -> billingService -> notificationService -> orderService (cycle!)
    expect(trace.cycleEdges.length).toBeGreaterThan(0);
    expect(
      trace.steps.some(
        (s) =>
          s.cycleDetected === true &&
          s.fromFile === 'src/services/notificationService.ts' &&
          s.toFile === 'src/services/orderService.ts',
      ),
    ).toBe(true);
    expect(trace.steps.length).toBeLessThan(30);
  });

  it('respects maxDepth limit and flags truncatedByDepth when deeper calls remain', () => {
    const { index, fileContents } = buildMiniApiFixture();
    const trace = traceDataFlow(index, fileContents, {
      filePath: 'src/routes/orders.ts',
      maxDepth: 1,
    });

    expect(trace.maxDepth).toBe(1);
    expect(trace.truncatedByDepth).toBe(true);
    const touchedFiles = new Set(trace.steps.map((s) => s.filePath));
    expect(touchedFiles.has('src/services/orderService.ts')).toBe(true);
    expect(touchedFiles.has('src/services/notificationService.ts')).toBe(false);
  });

  it('emits strictly sanitized valid Mermaid sequenceDiagram syntax', () => {
    const { index, fileContents } = buildMiniApiFixture();
    const trace = traceDataFlow(index, fileContents, {
      filePath: 'src/routes/login.ts',
      maxDepth: 4,
    });

    const lines = trace.sequenceDiagramMermaid.split('\n');
    expect(lines[0]).toBe('sequenceDiagram');

    const participantLines = lines.filter((l) => l.trim().startsWith('participant '));
    expect(participantLines.length).toBeGreaterThanOrEqual(2);
    for (const line of participantLines) {
      // Strictly alphanumeric + underscore participant IDs
      expect(line.trim()).toMatch(/^participant [A-Za-z0-9_]+ as ".+"$/);
    }

    const messageLines = lines.filter((l) => /->>|-->>/.test(l));
    expect(messageLines.length).toBeGreaterThanOrEqual(1);
    for (const line of messageLines) {
      expect(line.trim()).toMatch(/^[A-Za-z0-9_]+(?:->>|-->>)[A-Za-z0-9_]+: ".+"$/);
      expect(line).not.toContain('<');
      // Allow only the arrow itself, strip ->> / -->> before checking stray >
      expect(line.replace(/--?>>/g, '')).not.toMatch(/[<>]/);
    }
  });

  it('sanitizes HTML tags, quotes, and semicolons and detects external fetch boundaries', () => {
    const { index, fileContents } = buildMiniApiFixture();
    const evilPath = 'src/routes/evil<script>.ts';
    const evilContent = `export async function callApi(url: string) {\n  return fetch(url);\n}\n`;
    const evilIndex = {
      ...index,
      files: {
        ...index.files,
        [evilPath]: {
          path: evilPath,
          language: 'typescript',
          sizeBytes: evilContent.length,
          lineCount: 4,
          sha256: 'evil',
          isTestFile: false,
          isEntryPoint: true,
          symbolIds: [`${evilPath}::callApi"<b>;::1`],
          exportNames: ['callApi"<b>;'],
          importsRaw: [],
          fanIn: 0,
          fanOut: 0,
          hubScore: 0,
          maxFunctionComplexity: 1,
          skeletonText: '',
        },
      },
      symbols: {
        ...index.symbols,
        [`${evilPath}::callApi"<b>;::1`]: {
          id: `${evilPath}::callApi"<b>;::1`,
          filePath: evilPath,
          name: 'callApi"<b>;',
          kind: 'function' as const,
          signature: 'export async function callApi(url: string)',
          exported: true,
          startLine: 1,
          endLine: 3,
          cyclomaticComplexity: 1,
        },
      },
    };

    const trace = traceDataFlow(evilIndex, { ...fileContents, [evilPath]: evilContent }, {
      filePath: evilPath,
      maxDepth: 3,
    });

    expect(trace.externalBoundaries).toContain('fetch');
    expect(trace.steps.some((s) => s.kind === 'external' && s.filePath === evilPath)).toBe(true);
    expect(trace.sequenceDiagramMermaid).not.toContain('<script>');
    expect(trace.sequenceDiagramMermaid).not.toContain('<b>');
    expect(trace.sequenceDiagramMermaid).not.toContain(';');
  });

  it('ignores type-only edges and returns safe fallback for unknown files', () => {
    const { index, fileContents } = buildMiniApiFixture();
    const jwtTrace = traceDataFlow(index, fileContents, {
      filePath: 'src/auth/jwt.ts',
      maxDepth: 3,
    });
    expect(jwtTrace.steps.some((s) => s.filePath === 'src/types/session.ts')).toBe(false);

    const missingTrace = traceDataFlow(index, fileContents, {
      filePath: 'src/does-not-exist.ts',
    });
    expect(missingTrace.steps).toEqual([]);
    expect(missingTrace.sequenceDiagramMermaid).toContain('sequenceDiagram');
  });
});
