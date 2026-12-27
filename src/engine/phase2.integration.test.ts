// @vitest-environment node
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  buildOnboardingTour,
  computeReverseBlastRadius,
  findDeadCodeCandidates,
  generateValidatedDiagram,
  indexRepositoryEndToEnd,
  ingestSampleRepo,
  listTraceableEntryPoints,
  traceDataFlow,
  type LlmChatProvider,
} from '@/engine';
import { MODE_A_BUDGET } from '@/types';

const WASM_DIR_PATH = path.resolve(process.cwd(), 'public', 'wasm');

describe('Phase 2 end-to-end integration (real WASM grammars)', () => {
  it('runs Stage 1 Pre-Scan on mini-api, repairs broken Mermaid, falls back to AST, computes exact blast radius, tour, and route trace', async () => {
    const sample = await ingestSampleRepo('mini-api');
    const indexed = await indexRepositoryEndToEnd(
      {
        type: 'INDEX_REPO',
        requestId: 'p2-mini-1',
        repoId: 'sample:mini-api',
        name: sample.name,
        files: sample.files,
      },
      { wasmOptions: { wasmDirPath: WASM_DIR_PATH } },
    );

    const { index, fileContents } = indexed;
    const ruleIds = new Set(index.preScanFindings.map((f) => f.ruleId));

    for (const expectedRule of [
      'SEC-001',
      'SEC-003',
      'BUG-001',
      'BUG-002',
      'ARCH-001',
      'ARCH-003',
      'ARCH-004',
    ]) {
      expect(ruleIds, `Expected mini-api to report ${expectedRule}`).toContain(expectedRule);
    }

    // Intentional unused export in mini-api.
    expect(
      index.preScanFindings.some(
        (f) => f.ruleId === 'ARCH-004' && f.message.includes('legacyFormatAmount'),
      ),
    ).toBe(true);

    // Test file findings must be suppressed.
    expect(
      index.preScanFindings.filter((f) => f.filePath === 'src/__tests__/jwt.test.ts'),
    ).toEqual([]);

    // Dead-code explorer excludes entry points while surfacing legacyFormatAmount.
    const deadCode = findDeadCodeCandidates(index, fileContents);
    expect(deadCode.excludedEntryPoints).toContain('src/index.ts');
    expect(deadCode.unusedExports.some((u) => u.exportName === 'legacyFormatAmount')).toBe(true);

    // Diagram self-repair: 1st draft broken, 2nd draft valid.
    let repairCall = 0;
    const repairingProvider: LlmChatProvider = {
      mode: 'ollama',
      chat: vi.fn(async () => {
        repairCall += 1;
        if (repairCall === 1) {
          return {
            content: '```mermaid\nflowchart TD\n  A -->\n```',
            durationMs: 10,
            aborted: false,
          };
        }
        return {
          content: '```mermaid\nflowchart TD\n  orders["Orders"] --> db["DB"]\n```',
          durationMs: 10,
          aborted: false,
        };
      }),
    };

    const repaired = await generateValidatedDiagram({
      index,
      kind: 'system_architecture',
      mode: 'ollama',
      llmProvider: repairingProvider,
      model: 'mock-coder',
      mermaidParseFn: (src) => {
        if (src.includes('A -->\n') || src.trimEnd().endsWith('-->')) {
          throw new Error('Parse error on line 2: unexpected EOF after arrow');
        }
        return true;
      },
    });
    expect(repaired.validationStatus).toBe('llm_repaired');
    expect(repaired.repairAttempts).toBe(1);
    expect(repairCall).toBe(2);

    // Diagram AST fallback when all retry attempts remain invalid.
    const failingChat = vi.fn(async () => ({
      content: '```mermaid\nflowchart TD\n  BROKEN -->\n```',
      durationMs: 10,
      aborted: false,
    }));
    const alwaysBrokenProvider: LlmChatProvider = {
      mode: 'ollama',
      chat: failingChat,
    };

    const fallback = await generateValidatedDiagram({
      index,
      kind: 'dependency_graph',
      mode: 'ollama',
      llmProvider: alwaysBrokenProvider,
      model: 'mock-coder',
      mermaidParseFn: (src) => {
        if (src.includes('BROKEN')) {
          throw new Error('Syntax error at BROKEN');
        }
        return true;
      },
    });
    expect(fallback.validationStatus).toBe('ast_fallback');
    expect(failingChat).toHaveBeenCalledTimes(1 + MODE_A_BUDGET.diagramRepairRetries);
    expect(fallback.mermaidSource).toContain('flowchart');
    expect(fallback.mermaidSource).toContain('orderService.ts');

    // Exact reverse-BFS blast radius closure on src/db/client.ts.
    const directExpected = [
      ...new Set(
        index.edges
          .filter((edge) => edge.toPath === 'src/db/client.ts')
          .map((edge) => edge.fromPath),
      ),
    ].sort();
    const blast = computeReverseBlastRadius('src/db/client.ts', index.edges, 3);
    expect([...blast.direct].sort()).toEqual(directExpected);
    expect(blast.direct).toContain('src/index.ts');
    expect(blast.direct).toContain('src/auth/jwt.ts');
    expect(blast.totalImpacted).toBe(blast.direct.length + blast.transitive.length);
    for (const entry of blast.transitive) {
      expect(entry.hop).toBeGreaterThanOrEqual(2);
      expect(blast.direct).not.toContain(entry.path);
    }

    // Onboarding tour produces 5-8 steps excluding test files with verified glossary.
    const tour = buildOnboardingTour(index, fileContents, { maxSteps: 8 });
    expect(tour.steps.length).toBeGreaterThanOrEqual(5);
    expect(tour.steps.length).toBeLessThanOrEqual(8);
    expect(tour.steps.every((s) => !s.filePath.includes('__tests__'))).toBe(true);
    expect(tour.excludedTestCount).toBeGreaterThanOrEqual(1);
    expect(tour.glossary.length).toBeGreaterThan(0);

    // Data-Flow tracer produces verified route trace with sanitized sequence diagram.
    const entries = listTraceableEntryPoints(index);
    expect(entries.length).toBeGreaterThan(0);
    const ordersEntry = entries.find((e) => e.filePath === 'src/routes/orders.ts') ?? entries[0]!;
    const trace = traceDataFlow(index, fileContents, {
      filePath: ordersEntry.filePath,
      ...(ordersEntry.symbolId ? { symbolId: ordersEntry.symbolId } : {}),
      maxDepth: 5,
    });
    expect(trace.steps.length).toBeGreaterThanOrEqual(2);
    expect(trace.steps[0]?.filePath).toBe(ordersEntry.filePath);
    expect(trace.sequenceDiagramMermaid.startsWith('sequenceDiagram')).toBe(true);
    for (const step of trace.steps) {
      const targetFile = index.files[step.filePath];
      if (targetFile) {
        expect(step.startLine).toBeGreaterThanOrEqual(1);
        expect(step.endLine).toBeLessThanOrEqual(targetFile.lineCount);
      }
    }
  });

  it('runs Stage 1 Pre-Scan, onboarding tour, and route trace on py-service with test suppression', async () => {
    const sample = await ingestSampleRepo('py-service');
    const indexed = await indexRepositoryEndToEnd(
      {
        type: 'INDEX_REPO',
        requestId: 'p2-py-1',
        repoId: 'sample:py-service',
        name: sample.name,
        files: sample.files,
      },
      { wasmOptions: { wasmDirPath: WASM_DIR_PATH } },
    );

    const { index, fileContents } = indexed;
    const ruleIds = new Set(index.preScanFindings.map((f) => f.ruleId));

    // py-service is synchronous Python (no async/await loops), so it triggers these 6 Stage 1 rules.
    for (const expectedRule of [
      'SEC-001',
      'SEC-003',
      'BUG-001',
      'ARCH-001',
      'ARCH-003',
      'ARCH-004',
    ]) {
      expect(ruleIds, `Expected py-service to report ${expectedRule}`).toContain(expectedRule);
    }

    // Intentional unused export in py-service.
    expect(
      index.preScanFindings.some(
        (f) => f.ruleId === 'ARCH-004' && f.message.includes('legacy_tax_rate'),
      ),
    ).toBe(true);

    // Test file findings must be suppressed.
    expect(
      index.preScanFindings.filter((f) => f.filePath === 'tests/test_auth.py'),
    ).toEqual([]);

    const tour = buildOnboardingTour(index, fileContents, { maxSteps: 8 });
    expect(tour.steps.length).toBeGreaterThanOrEqual(5);
    expect(tour.steps.length).toBeLessThanOrEqual(8);
    expect(tour.steps.every((s) => !s.filePath.startsWith('tests/'))).toBe(true);

    const trace = traceDataFlow(index, fileContents, {
      filePath: 'app/main.py',
      maxDepth: 5,
    });
    expect(trace.steps.length).toBeGreaterThanOrEqual(2);
    expect(trace.steps[0]?.filePath).toBe('app/main.py');
    expect(trace.sequenceDiagramMermaid.startsWith('sequenceDiagram')).toBe(true);
  });
});
