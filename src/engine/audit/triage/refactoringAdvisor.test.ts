import { describe, expect, it } from 'vitest';
import type {
  CodeSymbol,
  DependencyEdge,
  IndexedFile,
  PreScanFinding,
  RepoIndex,
} from '@/types';
import {
  analyzeCycleBreakers,
  analyzeGodFileSplits,
  buildRefactoringRoadmap,
} from './refactoringAdvisor';

function makeFile(path: string, overrides: Partial<IndexedFile> = {}): IndexedFile {
  return {
    path,
    language: 'typescript',
    sizeBytes: 1200,
    lineCount: 60,
    sha256: `sha-${path}`,
    isTestFile: false,
    isEntryPoint: false,
    symbolIds: [],
    exportNames: [],
    importsRaw: [],
    fanIn: 0,
    fanOut: 0,
    hubScore: 0.2,
    maxFunctionComplexity: 4,
    skeletonText: '',
    ...overrides,
  };
}

function makeSymbol(
  filePath: string,
  name: string,
  kind: CodeSymbol['kind'],
  startLine: number,
  endLine: number,
  overrides: Partial<CodeSymbol> = {},
): CodeSymbol {
  return {
    id: `${filePath}::${name}::${startLine}`,
    filePath,
    name,
    kind,
    signature: `export ${kind} ${name}`,
    exported: true,
    startLine,
    endLine,
    cyclomaticComplexity: 3,
    ...overrides,
  };
}

function buildMiniApiRefactorFixture(): {
  index: RepoIndex;
  fileContents: Record<string, string>;
} {
  const fileContents: Record<string, string> = {
    'src/routes/orders.ts': [
      "import { formatReceipt, calculateOrderTotal } from '../services/pricing';",
      "import type { OrderDraft } from '../services/pricing';",
      'export function handleCreateOrder(draft: OrderDraft) {',
      '  return formatReceipt(calculateOrderTotal(draft));',
      '}',
    ].join('\n'),
    'src/services/pricing.ts': [
      "import { normalizeCurrency, applyTax } from '../services/billing';",
      'export interface OrderDraft { amount: number; currency: string; }',
      'export function calculateOrderTotal(draft: OrderDraft) {',
      '  return applyTax(normalizeCurrency(draft.amount, draft.currency));',
      '}',
      'export function formatReceipt(total: number) { return String(total); }',
    ].join('\n'),
    'src/services/billing.ts': [
      "import { OrderDraft } from '../routes/orders';",
      'export interface InvoiceRecord { total: number; }',
      'export function normalizeCurrency(amount: number, _currency: string) { return amount; }',
      'export function applyTax(amount: number) { return amount * 1.08; }',
      'export function buildInvoice(draft: OrderDraft): InvoiceRecord { return { total: draft.amount }; }',
    ].join('\n'),
    'src/services/godService.ts': '// oversized god service\n'.repeat(650),
    'src/entry/server.ts': "import { handleCreateOrder } from '../routes/orders';\nvoid handleCreateOrder;\n",
  };

  const godSymbols: CodeSymbol[] = [
    makeSymbol('src/services/godService.ts', 'UserProfile', 'interface', 1, 10),
    makeSymbol('src/services/godService.ts', 'UserRole', 'type', 12, 15),
    makeSymbol('src/services/godService.ts', 'authLogin', 'function', 20, 40, {
      cyclomaticComplexity: 18,
    }),
    makeSymbol('src/services/godService.ts', 'authLogout', 'function', 45, 60),
    makeSymbol('src/services/godService.ts', 'authVerifyToken', 'function', 65, 95),
    makeSymbol('src/services/godService.ts', 'orderCreate', 'function', 100, 140),
    makeSymbol('src/services/godService.ts', 'orderCancel', 'function', 145, 180),
    makeSymbol('src/services/godService.ts', 'orderList', 'function', 185, 220),
  ];

  const pricingSymbols: CodeSymbol[] = [
    makeSymbol('src/services/pricing.ts', 'OrderDraft', 'interface', 2, 2),
    makeSymbol('src/services/pricing.ts', 'calculateOrderTotal', 'function', 3, 5),
    makeSymbol('src/services/pricing.ts', 'formatReceipt', 'function', 6, 6),
  ];
  const billingSymbols: CodeSymbol[] = [
    makeSymbol('src/services/billing.ts', 'InvoiceRecord', 'interface', 2, 2),
    makeSymbol('src/services/billing.ts', 'normalizeCurrency', 'function', 3, 3),
    makeSymbol('src/services/billing.ts', 'applyTax', 'function', 4, 4),
    makeSymbol('src/services/billing.ts', 'buildInvoice', 'function', 5, 5),
  ];
  const orderSymbols: CodeSymbol[] = [
    makeSymbol('src/routes/orders.ts', 'handleCreateOrder', 'function', 3, 5),
  ];

  const symbols: Record<string, CodeSymbol> = {};
  for (const sym of [...godSymbols, ...pricingSymbols, ...billingSymbols, ...orderSymbols]) {
    symbols[sym.id] = sym;
  }

  const edges: DependencyEdge[] = [
    {
      fromPath: 'src/routes/orders.ts',
      toPath: 'src/services/pricing.ts',
      importedSymbols: ['formatReceipt', 'calculateOrderTotal', 'OrderDraft'],
      isTypeOnly: false,
      isCircularMember: true,
    },
    {
      fromPath: 'src/services/pricing.ts',
      toPath: 'src/services/billing.ts',
      importedSymbols: ['normalizeCurrency', 'applyTax'],
      isTypeOnly: false,
      isCircularMember: true,
    },
    {
      fromPath: 'src/services/billing.ts',
      toPath: 'src/routes/orders.ts',
      importedSymbols: ['OrderDraft'],
      isTypeOnly: false,
      isCircularMember: true,
    },
    {
      fromPath: 'src/entry/server.ts',
      toPath: 'src/routes/orders.ts',
      importedSymbols: ['handleCreateOrder'],
      isTypeOnly: false,
      isCircularMember: false,
    },
    {
      fromPath: 'src/entry/server.ts',
      toPath: 'src/services/godService.ts',
      importedSymbols: ['authLogin', 'orderCreate'],
      isTypeOnly: false,
      isCircularMember: false,
    },
  ];

  const index: RepoIndex = {
    repoId: 'mini-api-refactor',
    name: 'mini-api',
    rootFingerprint: 'fp-ref',
    indexedAt: 1000,
    totalFiles: 5,
    totalLines: 670,
    languageCounts: { typescript: 5 },
    frameworksDetected: ['Express'],
    files: {
      'src/routes/orders.ts': makeFile('src/routes/orders.ts', {
        fanIn: 2,
        fanOut: 1,
        hubScore: 0.55,
        symbolIds: orderSymbols.map((s) => s.id),
        exportNames: ['handleCreateOrder'],
      }),
      'src/services/pricing.ts': makeFile('src/services/pricing.ts', {
        fanIn: 1,
        fanOut: 1,
        hubScore: 0.45,
        symbolIds: pricingSymbols.map((s) => s.id),
        exportNames: ['OrderDraft', 'calculateOrderTotal', 'formatReceipt'],
      }),
      'src/services/billing.ts': makeFile('src/services/billing.ts', {
        fanIn: 1,
        fanOut: 1,
        hubScore: 0.4,
        symbolIds: billingSymbols.map((s) => s.id),
        exportNames: ['InvoiceRecord', 'normalizeCurrency', 'applyTax', 'buildInvoice'],
      }),
      'src/services/godService.ts': makeFile('src/services/godService.ts', {
        lineCount: 650,
        fanIn: 6,
        fanOut: 7,
        hubScore: 0.92,
        maxFunctionComplexity: 18,
        symbolIds: godSymbols.map((s) => s.id),
        exportNames: godSymbols.map((s) => s.name),
      }),
      'src/entry/server.ts': makeFile('src/entry/server.ts', {
        isEntryPoint: true,
        fanIn: 0,
        fanOut: 2,
        hubScore: 0.25,
      }),
    },
    symbols,
    edges,
    circularCycles: [
      {
        id: 'cyc-runtime-1',
        paths: [
          'src/routes/orders.ts',
          'src/services/pricing.ts',
          'src/services/billing.ts',
          'src/routes/orders.ts',
        ],
        runtimeCycle: true,
      },
      {
        id: 'cyc-type-only',
        paths: ['src/routes/orders.ts', 'src/services/pricing.ts', 'src/routes/orders.ts'],
        runtimeCycle: false,
      },
    ],
    subsystems: [],
    preScanFindings: [],
    externalDeps: [],
  };

  return { index, fileContents };
}

describe('refactoringAdvisor', () => {
  it('breaks runtime circular cycles by picking the weakest edge, citing exact symbols, and emitting unified patch preview', () => {
    const { index, fileContents } = buildMiniApiRefactorFixture();

    const advice = analyzeCycleBreakers(index, fileContents);

    // Only runtimeCycle === true should be included
    expect(advice).toHaveLength(1);
    const first = advice[0];
    expect(first?.cycleId).toBe('cyc-runtime-1');
    expect(first?.cyclePaths).toEqual([
      'src/routes/orders.ts',
      'src/services/pricing.ts',
      'src/services/billing.ts',
      'src/routes/orders.ts',
    ]);
    // Weakest edge is pricing -> billing (2 symbols, fanIn 1) or billing -> orders (1 symbol, fanIn 2)
    expect(first?.weakestEdge.fromPath).toBe('src/services/billing.ts');
    expect(first?.weakestEdge.toPath).toBe('src/routes/orders.ts');
    expect(first?.extractedSymbols).toContain('OrderDraft');
    expect(first?.neutralModulePath).toMatch(/shared|contracts|types/i);
    expect(first?.suggestedPatchDiff).toContain('--- a/');
    expect(first?.suggestedPatchDiff).toContain('+++ b/');
    expect(first?.suggestedPatchDiff).toContain('@@ ');
    expect(first?.blastRadius).toBeGreaterThanOrEqual(1);
    // fromPath is src/services/billing.ts, neutral module is src/shared/orders-contracts.ts -> ../shared/orders-contracts
    expect(first?.suggestedPatchDiff).toContain("from '../shared/orders-contracts'");
    expect(first?.suggestedPatchDiff).not.toContain("from './src/");
  });

  it('computes ./shared/... relative import path when cycle files share the same directory', () => {
    const index: RepoIndex = {
      repoId: 'same-dir-cycle',
      name: 'same-dir',
      rootFingerprint: 'fp-same',
      indexedAt: 1000,
      totalFiles: 2,
      totalLines: 40,
      languageCounts: { typescript: 2 },
      frameworksDetected: [],
      files: {
        'src/services/a.ts': makeFile('src/services/a.ts', { fanIn: 1, fanOut: 1 }),
        'src/services/b.ts': makeFile('src/services/b.ts', { fanIn: 1, fanOut: 1 }),
      },
      symbols: {
        'src/services/b.ts::SharedType::1': makeSymbol('src/services/b.ts', 'SharedType', 'interface', 1, 1),
      },
      edges: [
        { fromPath: 'src/services/a.ts', toPath: 'src/services/b.ts', importedSymbols: ['SharedType'], isTypeOnly: false, isCircularMember: true },
        { fromPath: 'src/services/b.ts', toPath: 'src/services/a.ts', importedSymbols: ['helperA'], isTypeOnly: false, isCircularMember: true },
      ],
      circularCycles: [
        { id: 'c-same', paths: ['src/services/a.ts', 'src/services/b.ts', 'src/services/a.ts'], runtimeCycle: true },
      ],
      subsystems: [],
      preScanFindings: [],
      externalDeps: [],
    };

    const [advice] = analyzeCycleBreakers(index, {
      'src/services/a.ts': "import { SharedType } from './b';",
      'src/services/b.ts': "import { helperA } from './a';",
    });

    expect(advice?.neutralModulePath).toBe('src/services/shared/b-contracts.ts');
    expect(advice?.suggestedPatchDiff).toContain("from './shared/b-contracts'");
    expect(advice?.suggestedPatchDiff).not.toContain("from './src/services/shared/");
  });

  it('detects god files and clusters exported symbols into cohesive module splits citing exact symbol names', () => {
    const { index } = buildMiniApiRefactorFixture();

    const splits = analyzeGodFileSplits(index);

    expect(splits).toHaveLength(1);
    const god = splits[0];
    expect(god?.filePath).toBe('src/services/godService.ts');
    expect(god?.lineCount).toBe(650);
    expect(god?.reasons.length).toBeGreaterThan(0);
    expect(god?.proposedModules.length).toBeGreaterThanOrEqual(2);

    const allClusteredSymbols = god?.proposedModules.flatMap((m) => m.symbols) ?? [];
    expect(allClusteredSymbols).toContain('UserProfile');
    expect(allClusteredSymbols).toContain('authLogin');
    expect(allClusteredSymbols).toContain('orderCreate');
  });

  it('builds a prioritized roadmap across quick_win, targeted_split, and structural ranked by hub centrality and blast radius', () => {
    const { index, fileContents } = buildMiniApiRefactorFixture();
    const findings: PreScanFinding[] = [
      {
        id: 'bug-leaf',
        ruleId: 'BUG-001',
        category: 'bug',
        severity: 'medium',
        filePath: 'src/services/billing.ts',
        startLine: 3,
        endLine: 3,
        snippet: 'catch {}',
        message: 'Empty catch block',
        triageStatus: 'pending',
      },
      {
        id: 'sec-hub',
        ruleId: 'SEC-003',
        category: 'security',
        severity: 'high',
        filePath: 'src/services/godService.ts',
        startLine: 25,
        endLine: 26,
        snippet: 'SELECT ...',
        message: 'SQL interpolation on hub service',
        triageStatus: 'confirmed',
      },
      {
        id: 'dismissed-item',
        ruleId: 'BUG-003',
        category: 'bug',
        severity: 'low',
        filePath: 'src/services/billing.ts',
        startLine: 4,
        endLine: 4,
        snippet: 'x == y',
        message: 'Loose equality',
        triageStatus: 'false_positive',
        userState: 'dismissed',
      },
      {
        id: 'arch-cc',
        ruleId: 'ARCH-003',
        category: 'architecture',
        severity: 'medium',
        filePath: 'src/services/godService.ts',
        startLine: 20,
        endLine: 40,
        snippet: 'function authLogin()',
        message: 'High cyclomatic complexity (CC=18)',
        triageStatus: 'pending',
      },
    ];

    const roadmap = buildRefactoringRoadmap(index, findings, fileContents);

    expect(roadmap.some((item) => item.id.includes('dismissed-item'))).toBe(false);
    const tiers = roadmap.map((item) => item.tier);
    expect(tiers).toContain('quick_win');
    expect(tiers).toContain('targeted_split');
    expect(tiers).toContain('structural');

    // Quick wins ordered first, then targeted_split, then structural
    const firstSplitIdx = tiers.indexOf('targeted_split');
    const firstStructuralIdx = tiers.indexOf('structural');
    const lastQuickWinIdx = tiers.lastIndexOf('quick_win');
    expect(lastQuickWinIdx).toBeLessThan(firstSplitIdx);
    expect(firstSplitIdx).toBeLessThan(firstStructuralIdx);

    // Higher hub centrality & severity quick win ranks first
    const quickWins = roadmap.filter((item) => item.tier === 'quick_win');
    expect(quickWins[0]?.filePaths).toContain('src/services/godService.ts');
  });
});
