import { describe, expect, it } from 'vitest';
import { enrichRepoGraph } from '@/engine/graph';
import { buildMiniApiFixture } from '@/engine/onboarding/testFixtures';
import type { CodeSymbol, DependencyEdge, IndexedFile, RepoIndex } from '@/types';
import {
  analyzeGitDiffImpact,
  analyzeSnapshotComparison,
  buildSampleGitDiffForRepo,
} from './diffImpactAnalyzer';

function makeLineDiff(
  filePath: string,
  fileContent: string,
  targetNeedle: string,
  replacementLine: string,
): string {
  const lines = fileContent.split('\n');
  const idx = lines.findIndex((line) => line.includes(targetNeedle));
  if (idx === -1) {
    throw new Error(`Could not find needle "${targetNeedle}" in ${filePath}`);
  }
  const lineNumber = idx + 1;
  const oldLine = lines[idx] ?? '';
  const prevLine = idx > 0 ? (lines[idx - 1] ?? '') : '';
  const nextLine = idx + 1 < lines.length ? (lines[idx + 1] ?? '') : '';
  const start = idx > 0 ? lineNumber - 1 : lineNumber;
  const count = (idx > 0 ? 1 : 0) + 1 + (idx + 1 < lines.length ? 1 : 0);

  return [
    `diff --git a/${filePath} b/${filePath}`,
    'index 1111111..2222222 100644',
    `--- a/${filePath}`,
    `+++ b/${filePath}`,
    `@@ -${start},${count} +${start},${count} @@`,
    ...(idx > 0 ? [` ${prevLine}`] : []),
    `-${oldLine}`,
    `+${replacementLine}`,
    ...(idx + 1 < lines.length ? [` ${nextLine}`] : []),
  ].join('\n');
}

describe('analyzeGitDiffImpact', () => {
  it('flags exported signatureChanged on verifyToken, computes reverse BFS dependents, and ranks high risk hotspot', () => {
    const { index, fileContents } = buildMiniApiFixture();
    const jwtContent = fileContents['src/auth/jwt.ts'] ?? '';
    const diff = makeLineDiff(
      'src/auth/jwt.ts',
      jwtContent,
      'export function verifyToken',
      'export function verifyToken(raw: string, options: { strict: boolean }): TokenPayload | null {',
    );

    const report = analyzeGitDiffImpact(diff, index, fileContents);

    expect(report.changedFiles).toHaveLength(1);
    expect(report.changedFiles[0]).toMatchObject({
      path: 'src/auth/jwt.ts',
      changeType: 'modified',
      linesAdded: 1,
      linesRemoved: 1,
    });
    expect(report.changedFiles[0]?.modifiedSymbols).toEqual([
      expect.objectContaining({
        name: 'verifyToken',
        exported: true,
        signatureChanged: true,
      }),
    ]);

    // Reverse BFS from src/auth/jwt.ts:
    // hop 1: src/__tests__/jwt.test.ts, src/routes/login.ts, src/routes/orders.ts
    // hop 2: src/index.ts
    expect(report.impactedDependents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: 'src/routes/orders.ts', hop: 1 }),
        expect.objectContaining({ path: 'src/routes/login.ts', hop: 1 }),
        expect.objectContaining({ path: 'src/__tests__/jwt.test.ts', hop: 1 }),
        expect.objectContaining({ path: 'src/index.ts', hop: 2 }),
      ]),
    );
    const ordersDep = report.impactedDependents.find((d) => d.path === 'src/routes/orders.ts');
    expect(ordersDep?.reason).toMatch(/verifyToken/i);

    expect(report.riskHotspots).toEqual([
      expect.objectContaining({
        filePath: 'src/auth/jwt.ts',
        severity: 'high',
      }),
    ]);
    expect(report.riskHotspots[0]?.reason).toMatch(/3 direct/i);
    expect(report.newCircularCycles).toEqual([]);
    expect(report.manualReviewChecklist.length).toBeGreaterThanOrEqual(2);
    expect(report.manualReviewChecklist.join(' ')).toMatch(/verifyToken/i);
  });

  it('does not falsely flag signatureChanged when only a single-line function body changes', () => {
    const { index, fileContents } = buildMiniApiFixture();
    const jwtContent = fileContents['src/auth/jwt.ts'] ?? '';
    const diff = makeLineDiff(
      'src/auth/jwt.ts',
      jwtContent,
      "const parts = raw.split('.');",
      "  const parts = raw.trim().split('.');",
    );

    const report = analyzeGitDiffImpact(diff, index, fileContents);
    const verifyTokenMod = report.changedFiles[0]?.modifiedSymbols.find(
      (s) => s.name === 'verifyToken',
    );
    expect(verifyTokenMod).toBeDefined();
    expect(verifyTokenMod?.signatureChanged).toBe(false);
  });

  it('ranks hotspot severities across high, medium, and low risk files', () => {
    const { index, fileContents } = buildMiniApiFixture();
    const jwtDiff = makeLineDiff(
      'src/auth/jwt.ts',
      fileContents['src/auth/jwt.ts'] ?? '',
      'export function verifyToken',
      'export function verifyToken(raw: string, strict: boolean): TokenPayload | null {',
    );
    const pricingDiff = makeLineDiff(
      'src/services/pricingEngine.ts',
      fileContents['src/services/pricingEngine.ts'] ?? '',
      'let subtotal = 0;',
      '  let subtotal = 1;',
    );
    const legacyDiff = makeLineDiff(
      'src/utils/legacy.ts',
      fileContents['src/utils/legacy.ts'] ?? '',
      'return `$${(cents / 100).toFixed(2)}`;',
      '  return `$${((cents || 0) / 100).toFixed(2)}`;',
    );

    const report = analyzeGitDiffImpact(`${jwtDiff}\n${pricingDiff}\n${legacyDiff}`, index, fileContents);
    expect(report.riskHotspots.map((h) => [h.filePath, h.severity])).toEqual([
      ['src/auth/jwt.ts', 'high'],
      ['src/services/pricingEngine.ts', 'medium'],
      ['src/utils/legacy.ts', 'low'],
    ]);
  });

  it('detects new runtime circular cycles introduced by added imports in a git diff', () => {
    const { index, fileContents } = buildMiniApiFixture();
    // In mini-api: src/routes/orders.ts -> src/auth/jwt.ts -> src/db/client.ts
    // Adding `import { handleCreateOrder } from '@/routes/orders';` inside src/db/client.ts closes a runtime cycle!
    const diff = [
      'diff --git a/src/db/client.ts b/src/db/client.ts',
      '--- a/src/db/client.ts',
      '+++ b/src/db/client.ts',
      '@@ -1,3 +1,4 @@',
      "+import { handleCreateOrder } from '@/routes/orders';",
      ' export interface QueryResult<T> {',
      '   rows: T[];',
      '   rowCount: number;',
    ].join('\n');

    const report = analyzeGitDiffImpact(diff, index, fileContents);
    expect(report.newCircularCycles.length).toBeGreaterThanOrEqual(1);
    const runtimeNew = report.newCircularCycles.find((c) => c.runtimeCycle);
    expect(runtimeNew).toBeDefined();
    expect(runtimeNew?.paths).toContain('src/db/client.ts');
    expect(runtimeNew?.paths).toContain('src/routes/orders.ts');
    expect(report.riskHotspots[0]?.severity).toBe('high');
    expect(report.manualReviewChecklist.join(' ')).toMatch(/circular|cycle/i);
  });

  it('ignores import type additions when detecting new runtime cycles', () => {
    const { index, fileContents } = buildMiniApiFixture();
    const diff = [
      'diff --git a/src/db/client.ts b/src/db/client.ts',
      '--- a/src/db/client.ts',
      '+++ b/src/db/client.ts',
      '@@ -1,2 +1,3 @@',
      "+import type { OrderSummary } from '@/services/orderService';",
      ' export interface QueryResult<T> {',
      '   rows: T[];',
    ].join('\n');

    const report = analyzeGitDiffImpact(diff, index, fileContents);
    expect(report.newCircularCycles.filter((c) => c.runtimeCycle)).toEqual([]);
  });

  it('builds a realistic sample git diff targeting an exported hub symbol in the repo', () => {
    const { index, fileContents } = buildMiniApiFixture();
    const sampleDiff = buildSampleGitDiffForRepo(index, fileContents);
    expect(sampleDiff).toContain('diff --git a/');

    const report = analyzeGitDiffImpact(sampleDiff, index, fileContents);
    expect(report.changedFiles.length).toBe(1);
    expect(report.changedFiles[0]?.modifiedSymbols.some((s) => s.exported && s.signatureChanged)).toBe(true);
    expect(report.impactedDependents.length).toBeGreaterThan(0);
    expect(report.riskHotspots[0]?.severity).toBe('high');
  });
});

describe('analyzeSnapshotComparison', () => {
  it('computes added/removed/modified symbols, fanIn/fanOut shifts, and new runtime cycles', () => {
    const { index: beforeIndex, fileContents: beforeContents } = buildMiniApiFixture();

    // Clone and evolve "after" snapshot:
    // 1. Modify verifyToken signature in src/auth/jwt.ts
    // 2. Add new file src/services/auditHelper.ts with an exported symbol
    // 3. Remove src/utils/legacy.ts
    // 4. Add runtime edge src/db/client.ts -> src/routes/orders.ts (creates new runtime cycle)
    const afterContents: Record<string, string> = { ...beforeContents };
    delete afterContents['src/utils/legacy.ts'];
    afterContents['src/auth/jwt.ts'] = (beforeContents['src/auth/jwt.ts'] ?? '').replace(
      'export function verifyToken(raw: string): TokenPayload | null {',
      'export function verifyToken(raw: string, audience?: string): TokenPayload | null {',
    );
    afterContents['src/services/auditHelper.ts'] =
      'export function formatAuditTag(scope: string): string {\n  return `[${scope}]`;\n}\n';

    const rawAfterFiles: Record<string, IndexedFile> = {};
    for (const [p, f] of Object.entries(beforeIndex.files)) {
      if (p === 'src/utils/legacy.ts') continue;
      rawAfterFiles[p] = {
        ...f,
        sha256: p === 'src/auth/jwt.ts' ? 'sha-after-jwt' : f.sha256,
        lineCount: (afterContents[p] ?? '').split('\n').length,
        symbolIds: [...f.symbolIds],
        exportNames: [...f.exportNames],
        importsRaw: [...f.importsRaw],
      };
    }
    rawAfterFiles['src/services/auditHelper.ts'] = {
      path: 'src/services/auditHelper.ts',
      language: 'typescript',
      sizeBytes: afterContents['src/services/auditHelper.ts'].length,
      lineCount: 4,
      sha256: 'sha-audit-helper',
      isTestFile: false,
      isEntryPoint: false,
      symbolIds: ['src/services/auditHelper.ts::formatAuditTag::1'],
      exportNames: ['formatAuditTag'],
      importsRaw: [],
      fanIn: 0,
      fanOut: 0,
      hubScore: 0,
      maxFunctionComplexity: 1,
      skeletonText: 'export function formatAuditTag(scope: string): string',
    };

    const afterSymbols: Record<string, CodeSymbol> = {};
    for (const [id, sym] of Object.entries(beforeIndex.symbols)) {
      if (sym.filePath === 'src/utils/legacy.ts') continue;
      if (sym.name === 'verifyToken') {
        afterSymbols[id] = {
          ...sym,
          signature: 'export function verifyToken(raw: string, audience?: string): TokenPayload | null',
          cyclomaticComplexity: sym.cyclomaticComplexity + 2,
        };
      } else {
        afterSymbols[id] = { ...sym };
      }
    }
    afterSymbols['src/services/auditHelper.ts::formatAuditTag::1'] = {
      id: 'src/services/auditHelper.ts::formatAuditTag::1',
      filePath: 'src/services/auditHelper.ts',
      name: 'formatAuditTag',
      kind: 'function',
      signature: 'export function formatAuditTag(scope: string): string',
      exported: true,
      startLine: 1,
      endLine: 3,
      cyclomaticComplexity: 1,
    };

    const afterEdges: DependencyEdge[] = [
      ...beforeIndex.edges,
      {
        fromPath: 'src/db/client.ts',
        toPath: 'src/routes/orders.ts',
        importedSymbols: ['handleCreateOrder'],
        isTypeOnly: false,
        isCircularMember: false,
      },
      // Also add a disjoint new runtime cycle (auditHelper <-> pricingEngine)
      // so Tarjan SCC count strictly increases by +1 even while db/client <-> orders
      // merges into the existing service cycle.
      {
        fromPath: 'src/services/auditHelper.ts',
        toPath: 'src/services/pricingEngine.ts',
        importedSymbols: ['calculateOrderTotal'],
        isTypeOnly: false,
        isCircularMember: false,
      },
      {
        fromPath: 'src/services/pricingEngine.ts',
        toPath: 'src/services/auditHelper.ts',
        importedSymbols: ['formatAuditTag'],
        isTypeOnly: false,
        isCircularMember: false,
      },
    ];
    const enrichedAfter = enrichRepoGraph(rawAfterFiles, afterEdges);

    const afterIndex: RepoIndex = {
      ...beforeIndex,
      repoId: 'repo-mini-api-after',
      rootFingerprint: 'fp-mini-api-v2',
      totalFiles: Object.keys(enrichedAfter.files).length,
      totalLines: Object.values(enrichedAfter.files).reduce((sum, f) => sum + f.lineCount, 0),
      files: enrichedAfter.files,
      symbols: afterSymbols,
      edges: enrichedAfter.edges,
      circularCycles: enrichedAfter.circularCycles,
      subsystems: enrichedAfter.subsystems,
    };

    const comparison = analyzeSnapshotComparison(
      beforeIndex,
      afterIndex,
      beforeContents,
      afterContents,
    );

    expect(comparison.summary).toMatchObject({
      filesAdded: 1,
      filesDeleted: 1,
    });
    expect(comparison.summary.filesModified).toBeGreaterThanOrEqual(1);
    expect(comparison.summary.netCycleDelta).toBeGreaterThanOrEqual(1);

    expect(comparison.addedSymbols.map((s) => s.name)).toContain('formatAuditTag');
    expect(comparison.removedSymbols.map((s) => s.name)).toContain('legacyFormatAmount');
    expect(comparison.modifiedSymbols).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'verifyToken',
          exported: true,
          signatureChanged: true,
          complexityDelta: 2,
        }),
      ]),
    );

    expect(comparison.fanInOutShifts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          filePath: 'src/routes/orders.ts',
          fanInDelta: 1,
        }),
        expect.objectContaining({
          filePath: 'src/db/client.ts',
          fanOutDelta: 1,
        }),
      ]),
    );

    expect(comparison.report.newCircularCycles.some((c) => c.runtimeCycle)).toBe(true);
    expect(comparison.report.impactedDependents.some((d) => d.path === 'src/routes/orders.ts')).toBe(true);
  });
});
