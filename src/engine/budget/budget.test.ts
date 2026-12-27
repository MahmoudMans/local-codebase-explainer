import { describe, expect, it } from 'vitest';
import { MODE_A_BUDGET, MODE_B_BUDGET, type IndexedFile, type RepoIndex } from '@/types';
import {
  BudgetExceededError,
  TokenBudgetTracker,
  buildCompressedRepoMap,
  estimateTokens,
  getBudgetProfile,
} from '@/engine/budget';

function makeFile(overrides: Partial<IndexedFile> & { path: string }): IndexedFile {
  return {
    language: 'typescript',
    sizeBytes: 200,
    lineCount: 20,
    sha256: 'abc',
    isTestFile: false,
    isEntryPoint: false,
    symbolIds: [],
    exportNames: [],
    importsRaw: [],
    fanIn: 0,
    fanOut: 0,
    hubScore: 0,
    maxFunctionComplexity: 1,
    skeletonText: `export const ${overrides.path.split('/').pop()?.replace(/\W+/g, '_') ?? 'mod'}`,
    ...overrides,
  };
}

function makeIndex(files: IndexedFile[]): RepoIndex {
  const fileMap: Record<string, IndexedFile> = {};
  for (const file of files) {
    fileMap[file.path] = file;
  }
  return {
    repoId: 'test-repo',
    name: 'test-repo',
    rootFingerprint: 'fp-1',
    indexedAt: 0,
    totalFiles: files.length,
    totalLines: files.reduce((acc, f) => acc + f.lineCount, 0),
    languageCounts: { typescript: files.length },
    frameworksDetected: [],
    files: fileMap,
    symbols: {},
    edges: [],
    circularCycles: [],
    subsystems: [],
    preScanFindings: [],
    externalDeps: [],
  };
}

describe('estimateTokens', () => {
  it('returns 0 for empty string and scales deterministically for text', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('a')).toBe(1);
    expect(estimateTokens('abcd')).toBe(1);
    expect(estimateTokens('abcde')).toBe(2);
    const sample = 'src/auth/jwt.ts (fanIn=6): export verifyToken(raw)';
    expect(estimateTokens(sample)).toBe(estimateTokens(sample));
    expect(estimateTokens(sample.repeat(2))).toBeGreaterThan(estimateTokens(sample));
  });
});

describe('getBudgetProfile', () => {
  it('returns Mode A budget for ollama and Mode B budget for webllm/replay without mutating constants', () => {
    const modeA = getBudgetProfile('ollama');
    const modeB = getBudgetProfile('webllm');
    const replay = getBudgetProfile('replay');

    expect(modeA).toEqual(MODE_A_BUDGET);
    expect(modeA).not.toBe(MODE_A_BUDGET);
    expect(modeB).toEqual(MODE_B_BUDGET);
    expect(modeB).not.toBe(MODE_B_BUDGET);
    expect(replay).toEqual(MODE_B_BUDGET);
  });

  it('applies defined overrides only', () => {
    const custom = getBudgetProfile('webllm', {
      repoMapMaxTokens: 500,
      maxSteps: undefined,
    });
    expect(custom.repoMapMaxTokens).toBe(500);
    expect(custom.maxSteps).toBe(MODE_B_BUDGET.maxSteps);
    expect(MODE_B_BUDGET.repoMapMaxTokens).toBe(800);
  });
});

describe('TokenBudgetTracker', () => {
  it('tracks cumulative tokens, steps, remaining tokens, and approaching-ceiling ratio', () => {
    const tracker = new TokenBudgetTracker(
      getBudgetProfile('webllm', { maxSteps: 5, maxEvidenceTokens: 100 }),
    );

    expect(tracker.spentTokens).toBe(0);
    expect(tracker.stepsUsed).toBe(0);
    expect(tracker.remainingTokens).toBe(100);
    expect(tracker.isApproachingCeiling()).toBe(false);

    const step1 = tracker.recordStep(50, 'get_repo_map');
    expect(step1).toEqual({
      step: 1,
      tokensSpent: 50,
      remainingTokens: 50,
      approachingCeiling: false,
    });

    const step2 = tracker.recordStep(35, 'read_file_lines');
    expect(step2.approachingCeiling).toBe(true);
    expect(tracker.isApproachingCeiling()).toBe(true);
    expect(tracker.isApproachingCeiling(0.9)).toBe(false);
    expect(tracker.history).toHaveLength(2);
    expect(tracker.remainingSteps).toBe(3);
  });

  it('enforces hard caps on both token ceiling and max steps without mutating state', () => {
    const tokenTracker = new TokenBudgetTracker(
      getBudgetProfile('webllm', { maxSteps: 5, maxEvidenceTokens: 100 }),
    );
    tokenTracker.recordStep(80, 'step1');
    expect(tokenTracker.canAfford(21)).toBe(false);
    expect(() => tokenTracker.recordStep(21, 'overflow')).toThrow(BudgetExceededError);
    expect(tokenTracker.spentTokens).toBe(80);
    expect(tokenTracker.stepsUsed).toBe(1);

    const stepTracker = new TokenBudgetTracker(
      getBudgetProfile('webllm', { maxSteps: 2, maxEvidenceTokens: 1000 }),
    );
    stepTracker.recordStep(10, 's1');
    stepTracker.recordStep(10, 's2');
    expect(stepTracker.isExhausted()).toBe(true);
    expect(() => stepTracker.recordStep(1, 's3')).toThrow(BudgetExceededError);
    expect(stepTracker.stepsUsed).toBe(2);
  });

  it('rejects negative or non-finite token increments and supports reset', () => {
    const tracker = new TokenBudgetTracker(MODE_B_BUDGET);
    expect(() => tracker.recordStep(-1)).toThrow(RangeError);
    expect(() => tracker.recordStep(Number.NaN)).toThrow(RangeError);
    tracker.recordText('abcd'.repeat(10), 'read');
    expect(tracker.spentTokens).toBe(10);
    tracker.reset();
    expect(tracker.spentTokens).toBe(0);
    expect(tracker.stepsUsed).toBe(0);
    expect(tracker.history).toHaveLength(0);
  });
});

describe('buildCompressedRepoMap', () => {
  it('ranks files using 0.5*hubScore + 0.3*lexicalQueryOverlap + 0.2*entryPointBoost', () => {
    const hub = makeFile({
      path: 'src/db/client.ts',
      hubScore: 0.9,
      fanIn: 9,
      skeletonText: 'export pool, query()',
    });
    const entry = makeFile({
      path: 'src/index.ts',
      hubScore: 0.1,
      isEntryPoint: true,
      fanIn: 0,
      skeletonText: 'export startServer()',
    });
    const auth = makeFile({
      path: 'src/auth/jwt.ts',
      hubScore: 0.5,
      fanIn: 6,
      exportNames: ['verifyToken', 'signToken'],
      skeletonText: 'export verifyToken(raw), signToken(payload)',
    });

    const index = makeIndex([hub, entry, auth]);

    // Without query: hub=0.45, auth=0.25, entry=0.25 (tie broken by fanIn: auth fanIn=6 > entry fanIn=0)
    const noQuery = buildCompressedRepoMap(index);
    expect(noQuery.includedFiles).toBe(3);
    expect(noQuery.omittedFiles).toBe(0);
    expect(noQuery.mapText.split('\n')).toEqual([
      'src/db/client.ts (fanIn=9): export pool, query()',
      'src/auth/jwt.ts (fanIn=6): export verifyToken(raw), signToken(payload)',
      'src/index.ts (fanIn=0): export startServer()',
    ]);

    // With query "verifyToken": auth=0.25 + 0.3 = 0.55 > hub=0.45 > entry=0.25
    const withQuery = buildCompressedRepoMap(index, { query: 'verifyToken' });
    expect(withQuery.mapText.split('\n')[0]).toBe(
      'src/auth/jwt.ts (fanIn=6): export verifyToken(raw), signToken(payload)',
    );
  });

  it('filters by scopePath and excludes test files unless includeTests is true', () => {
    const files = [
      makeFile({ path: 'src/auth/jwt.ts', hubScore: 0.8, fanIn: 4, skeletonText: 'export verify()' }),
      makeFile({
        path: 'src/auth/__tests__/jwt.test.ts',
        hubScore: 0.9,
        isTestFile: true,
        skeletonText: 'test verify',
      }),
      makeFile({ path: 'src2/other.ts', hubScore: 1, skeletonText: 'export other()' }),
    ];
    const index = makeIndex(files);

    const scoped = buildCompressedRepoMap(index, { scopePath: 'src/' });
    expect(scoped.includedFiles).toBe(1);
    expect(scoped.omittedFiles).toBe(0);
    expect(scoped.mapText).toBe('src/auth/jwt.ts (fanIn=4): export verify()');

    const withTests = buildCompressedRepoMap(index, { scopePath: 'src', includeTests: true });
    expect(withTests.includedFiles).toBe(2);
    expect(withTests.mapText).toContain('src/auth/__tests__/jwt.test.ts');
    expect(withTests.mapText).not.toContain('src2/other.ts');
  });

  it('stops cleanly at maxTokens and appends the exact Blueprint omission footer', () => {
    const files = Array.from({ length: 6 }, (_, i) =>
      makeFile({
        path: `src/mod${i}.ts`,
        hubScore: 1 - i * 0.1,
        fanIn: 6 - i,
        skeletonText: `export function handler${i}(req: Request, res: Response): Promise<void>`,
      }),
    );
    const index = makeIndex(files);

    const modeBMap = buildCompressedRepoMap(index, { maxTokens: 60 });
    expect(modeBMap.includedFiles).toBeGreaterThan(0);
    expect(modeBMap.includedFiles).toBeLessThan(6);
    expect(modeBMap.omittedFiles).toBe(6 - modeBMap.includedFiles);
    expect(estimateTokens(modeBMap.mapText)).toBeLessThanOrEqual(60);
    expect(
      modeBMap.mapText.endsWith(
        `... (+${modeBMap.omittedFiles} lower-ranked files omitted — narrow scope or call search_symbols)`,
      ),
    ).toBe(true);
  });

  it('returns empty output when no files match scope', () => {
    const result = buildCompressedRepoMap(makeIndex([makeFile({ path: 'src/a.ts' })]), {
      scopePath: 'nonexistent/',
    });
    expect(result).toEqual({ mapText: '', includedFiles: 0, omittedFiles: 0 });
  });
});
