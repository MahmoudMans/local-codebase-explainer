import { describe, expect, it } from 'vitest';
import type { DependencyEdge, IndexedFile } from '@/types';
import {
  buildSubsystemClusters,
  computeForwardDependencies,
  computeHubScores,
  computeOnboardingRank,
  computeReverseBlastRadius,
  detectCircularCycles,
  enrichRepoGraph,
} from './index';

function makeFile(overrides: Partial<IndexedFile> & { path: string }): IndexedFile {
  return {
    language: 'typescript',
    sizeBytes: 100,
    lineCount: 10,
    sha256: `sha-${overrides.path}`,
    isTestFile: false,
    isEntryPoint: false,
    symbolIds: [],
    exportNames: [],
    importsRaw: [],
    fanIn: 0,
    fanOut: 0,
    hubScore: 0,
    maxFunctionComplexity: 1,
    skeletonText: '',
    ...overrides,
  };
}

function makeEdge(
  fromPath: string,
  toPath: string,
  overrides: Partial<DependencyEdge> = {},
): DependencyEdge {
  return {
    fromPath,
    toPath,
    importedSymbols: ['sym'],
    isTypeOnly: false,
    isCircularMember: false,
    ...overrides,
  };
}

describe('detectCircularCycles (Tarjan SCC)', () => {
  it('detects a 3-node runtime cycle in canonical closed-loop order and flags edges', () => {
    const files = ['src/services/order.ts', 'src/services/billing.ts', 'src/services/notify.ts'];
    const edges = [
      makeEdge('src/services/order.ts', 'src/services/billing.ts'),
      makeEdge('src/services/billing.ts', 'src/services/notify.ts'),
      makeEdge('src/services/notify.ts', 'src/services/order.ts'),
    ];

    const { circularCycles, edgesWithCircularFlag } = detectCircularCycles(files, edges);

    expect(circularCycles).toHaveLength(1);
    expect(circularCycles[0]?.runtimeCycle).toBe(true);
    expect(circularCycles[0]?.paths).toEqual([
      'src/services/billing.ts',
      'src/services/notify.ts',
      'src/services/order.ts',
      'src/services/billing.ts',
    ]);
    expect(edgesWithCircularFlag.every((e) => e.isCircularMember)).toBe(true);
    // Input edges must not be mutated
    expect(edges.every((e) => !e.isCircularMember)).toBe(true);
  });

  it('separates type-only cycles from runtime cycles', () => {
    const files = ['src/types/user.ts', 'src/types/session.ts', 'src/index.ts'];
    const edges = [
      makeEdge('src/types/user.ts', 'src/types/session.ts', { isTypeOnly: true }),
      makeEdge('src/types/session.ts', 'src/types/user.ts', { isTypeOnly: true }),
      makeEdge('src/index.ts', 'src/types/user.ts', { isTypeOnly: false }),
    ];

    const { circularCycles, edgesWithCircularFlag } = detectCircularCycles(files, edges);

    expect(circularCycles).toHaveLength(1);
    expect(circularCycles[0]?.runtimeCycle).toBe(false);
    expect(circularCycles[0]?.paths).toEqual([
      'src/types/session.ts',
      'src/types/user.ts',
      'src/types/session.ts',
    ]);

    const bridge = edgesWithCircularFlag.find((e) => e.fromPath === 'src/index.ts');
    expect(bridge?.isCircularMember).toBe(false);
    expect(
      edgesWithCircularFlag
        .filter((e) => e.isTypeOnly)
        .every((e) => e.isCircularMember),
    ).toBe(true);
  });

  it('classifies a mixed cycle that only closes via type-only edge as runtimeCycle: false', () => {
    const files = ['a.ts', 'b.ts'];
    const edges = [
      makeEdge('a.ts', 'b.ts', { isTypeOnly: false }),
      makeEdge('b.ts', 'a.ts', { isTypeOnly: true }),
    ];

    const { circularCycles, edgesWithCircularFlag } = detectCircularCycles(files, edges);

    expect(circularCycles).toHaveLength(1);
    expect(circularCycles[0]?.runtimeCycle).toBe(false);
    expect(circularCycles[0]?.paths).toEqual(['b.ts', 'a.ts', 'b.ts']);
    expect(edgesWithCircularFlag.every((e) => e.isCircularMember)).toBe(true);
  });

  it('detects disjoint SCCs and self-loops deterministically', () => {
    const files = ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'self.ts', 'leaf.ts'];
    const edges = [
      makeEdge('a.ts', 'b.ts'),
      makeEdge('b.ts', 'a.ts'),
      makeEdge('b.ts', 'c.ts'),
      makeEdge('c.ts', 'd.ts', { isTypeOnly: true }),
      makeEdge('d.ts', 'c.ts'),
      makeEdge('self.ts', 'self.ts'),
      makeEdge('d.ts', 'leaf.ts'),
    ];

    const { circularCycles, edgesWithCircularFlag } = detectCircularCycles(files, edges);

    expect(circularCycles).toHaveLength(3);
    const runtimeCycles = circularCycles.filter((c) => c.runtimeCycle);
    const typeCycles = circularCycles.filter((c) => !c.runtimeCycle);

    expect(runtimeCycles.map((c) => c.paths)).toEqual([
      ['a.ts', 'b.ts', 'a.ts'],
      ['self.ts', 'self.ts'],
    ]);
    expect(typeCycles.map((c) => c.paths)).toEqual([['c.ts', 'd.ts', 'c.ts']]);

    expect(
      edgesWithCircularFlag.find((e) => e.fromPath === 'b.ts' && e.toPath === 'c.ts')
        ?.isCircularMember,
    ).toBe(false);
    expect(
      edgesWithCircularFlag.find((e) => e.fromPath === 'd.ts' && e.toPath === 'leaf.ts')
        ?.isCircularMember,
    ).toBe(false);
    expect(
      edgesWithCircularFlag.find((e) => e.fromPath === 'self.ts' && e.toPath === 'self.ts')
        ?.isCircularMember,
    ).toBe(true);
  });

  it('returns empty cycles and clears stale flags for acyclic graphs', () => {
    const files = ['a.ts', 'b.ts', 'c.ts'];
    const edges = [
      makeEdge('a.ts', 'b.ts', { isCircularMember: true }),
      makeEdge('b.ts', 'c.ts', { isCircularMember: true }),
    ];

    const { circularCycles, edgesWithCircularFlag } = detectCircularCycles(files, edges);

    expect(circularCycles).toEqual([]);
    expect(edgesWithCircularFlag.every((e) => !e.isCircularMember)).toBe(true);
  });

  it('emits type-only cycle inside a combined SCC that also contains a runtime cycle', () => {
    const files = ['a.ts', 'b.ts', 'c.ts'];
    const edges = [
      makeEdge('a.ts', 'b.ts', { isTypeOnly: false }),
      makeEdge('b.ts', 'a.ts', { isTypeOnly: false }),
      makeEdge('b.ts', 'c.ts', { isTypeOnly: false }),
      makeEdge('c.ts', 'b.ts', { isTypeOnly: true }),
    ];

    const { circularCycles } = detectCircularCycles(files, edges);

    expect(circularCycles.filter((c) => c.runtimeCycle).map((c) => c.paths)).toEqual([
      ['a.ts', 'b.ts', 'a.ts'],
    ]);
    expect(circularCycles.filter((c) => !c.runtimeCycle).map((c) => c.paths)).toEqual([
      ['c.ts', 'b.ts', 'c.ts'],
    ]);
  });
});

describe('computeHubScores', () => {
  it('computes exact 0.65 * normFanIn + 0.35 * normFanOut excluding external and duplicate edges', () => {
    const files: Record<string, IndexedFile> = {
      'hub.ts': makeFile({ path: 'hub.ts' }),
      'a.ts': makeFile({ path: 'a.ts' }),
      'b.ts': makeFile({ path: 'b.ts' }),
      'c.ts': makeFile({ path: 'c.ts' }),
    };
    const edges = [
      makeEdge('a.ts', 'hub.ts'),
      makeEdge('a.ts', 'hub.ts', { isTypeOnly: true }), // duplicate pair
      makeEdge('b.ts', 'hub.ts'),
      makeEdge('c.ts', 'hub.ts'),
      makeEdge('a.ts', 'b.ts'),
      makeEdge('a.ts', 'c.ts'),
      makeEdge('a.ts', 'external-pkg'), // external ignored
      makeEdge('hub.ts', 'hub.ts'), // self-loop ignored
    ];

    const scored = computeHubScores(files, edges);

    // maxFanIn = 3 (hub.ts), maxFanOut = 3 (a.ts)
    expect(scored['hub.ts']?.fanIn).toBe(3);
    expect(scored['hub.ts']?.fanOut).toBe(0);
    expect(scored['hub.ts']?.hubScore).toBeCloseTo(0.65, 6);

    expect(scored['a.ts']?.fanIn).toBe(0);
    expect(scored['a.ts']?.fanOut).toBe(3);
    expect(scored['a.ts']?.hubScore).toBeCloseTo(0.35, 6);

    expect(scored['b.ts']?.fanIn).toBe(1);
    expect(scored['b.ts']?.fanOut).toBe(1);
    expect(scored['b.ts']?.hubScore).toBeCloseTo(0.65 * (1 / 3) + 0.35 * (1 / 3), 5);

    // Original files unchanged
    expect(files['hub.ts']?.fanIn).toBe(0);
    expect(files['hub.ts']?.hubScore).toBe(0);
  });

  it('returns hubScore 0 when there are no edges', () => {
    const files: Record<string, IndexedFile> = {
      'only.ts': makeFile({ path: 'only.ts' }),
    };

    const scored = computeHubScores(files, []);

    expect(scored['only.ts']?.fanIn).toBe(0);
    expect(scored['only.ts']?.fanOut).toBe(0);
    expect(scored['only.ts']?.hubScore).toBe(0);
  });
});

describe('computeOnboardingRank', () => {
  it('excludes test and fixture files and ranks entry points and hubs ahead of orphan utils', () => {
    const rawFiles: Record<string, IndexedFile> = {
      'src/index.ts': makeFile({ path: 'src/index.ts', isEntryPoint: true }),
      'src/routes/orders.ts': makeFile({ path: 'src/routes/orders.ts', isEntryPoint: true }),
      'src/services/orderService.ts': makeFile({ path: 'src/services/orderService.ts' }),
      'src/db/client.ts': makeFile({ path: 'src/db/client.ts' }),
      'src/auth/jwt.ts': makeFile({ path: 'src/auth/jwt.ts' }),
      'src/utils/legacy.ts': makeFile({ path: 'src/utils/legacy.ts' }),
      'src/__tests__/jwt.test.ts': makeFile({ path: 'src/__tests__/jwt.test.ts', isTestFile: true }),
      'src/__fixtures__/sample.ts': makeFile({ path: 'src/__fixtures__/sample.ts' }),
    };
    const edges = [
      makeEdge('src/index.ts', 'src/routes/orders.ts'),
      makeEdge('src/index.ts', 'src/auth/jwt.ts'),
      makeEdge('src/routes/orders.ts', 'src/services/orderService.ts'),
      makeEdge('src/routes/orders.ts', 'src/auth/jwt.ts'),
      makeEdge('src/services/orderService.ts', 'src/db/client.ts'),
      makeEdge('src/auth/jwt.ts', 'src/db/client.ts'),
      makeEdge('src/__tests__/jwt.test.ts', 'src/auth/jwt.ts'),
    ];

    const files = computeHubScores(rawFiles, edges);
    const rank = computeOnboardingRank(files, edges, 8);
    const rankedPaths = rank.map((entry) => entry.path);

    expect(rankedPaths).not.toContain('src/__tests__/jwt.test.ts');
    expect(rankedPaths).not.toContain('src/__fixtures__/sample.ts');
    expect(rank.length).toBeLessThanOrEqual(8);
    expect(rankedPaths.slice(0, 4)).toContain('src/index.ts');
    expect(rankedPaths.slice(0, 4)).toContain('src/db/client.ts');
    expect(rankedPaths[rankedPaths.length - 1]).toBe('src/utils/legacy.ts');
    expect(rank[0]?.reasons.length).toBeGreaterThan(0);
    expect(rank.find((r) => r.path === 'src/index.ts')?.reasons).toContain('Entry point');
  });

  it('respects the limit parameter', () => {
    const files: Record<string, IndexedFile> = {
      'a.ts': makeFile({ path: 'a.ts', isEntryPoint: true }),
      'b.ts': makeFile({ path: 'b.ts' }),
      'c.ts': makeFile({ path: 'c.ts' }),
    };
    const edges = [makeEdge('a.ts', 'b.ts'), makeEdge('b.ts', 'c.ts')];

    expect(computeOnboardingRank(computeHubScores(files, edges), edges, 2)).toHaveLength(2);
    expect(computeOnboardingRank(files, edges, 0)).toEqual([]);
  });
});

describe('computeReverseBlastRadius & computeForwardDependencies', () => {
  const edges = [
    makeEdge('src/routes/login.ts', 'src/auth/jwt.ts'),
    makeEdge('src/middleware/requireAuth.ts', 'src/auth/jwt.ts'),
    makeEdge('src/routes/profile.ts', 'src/middleware/requireAuth.ts'),
    makeEdge('src/routes/billing.ts', 'src/middleware/requireAuth.ts'),
    makeEdge('src/app.ts', 'src/routes/profile.ts'),
    makeEdge('src/app.ts', 'src/routes/login.ts'), // direct hop 2 path exists too
    makeEdge('src/auth/jwt.ts', 'src/types/session.ts', { isTypeOnly: true }),
    makeEdge('src/auth/jwt.ts', 'src/db/client.ts', { isTypeOnly: false }),
    makeEdge('src/db/client.ts', 'src/db/pool.ts', { isTypeOnly: false }),
  ];

  it('computes shortest-hop reverse blast radius matching Blueprint get_dependents semantics', () => {
    const result = computeReverseBlastRadius('src/auth/jwt.ts', edges, 3);

    expect(result.direct).toEqual([
      'src/middleware/requireAuth.ts',
      'src/routes/login.ts',
    ]);
    // src/app.ts reaches jwt via login.ts in 2 hops (NOT 3 via profile.ts)
    expect(result.transitive).toEqual([
      { path: 'src/app.ts', hop: 2 },
      { path: 'src/routes/billing.ts', hop: 2 },
      { path: 'src/routes/profile.ts', hop: 2 },
    ]);
    expect(result.totalImpacted).toBe(5);
  });

  it('bounds reverse blast radius to maxDepth and ignores target self in cycles', () => {
    const cyclicEdges = [
      makeEdge('a.ts', 'b.ts'),
      makeEdge('b.ts', 'c.ts'),
      makeEdge('c.ts', 'a.ts'),
    ];
    const hop1 = computeReverseBlastRadius('a.ts', cyclicEdges, 1);
    expect(hop1).toEqual({
      direct: ['c.ts'],
      transitive: [],
      totalImpacted: 1,
    });

    const hop3 = computeReverseBlastRadius('a.ts', cyclicEdges, 3);
    expect(hop3).toEqual({
      direct: ['c.ts'],
      transitive: [{ path: 'b.ts', hop: 2 }],
      totalImpacted: 2,
    });
  });

  it('computes forward dependencies respecting includeTypeOnly and depth', () => {
    const runtimeOnly = computeForwardDependencies('src/auth/jwt.ts', edges, {
      depth: 2,
      includeTypeOnly: false,
    });
    expect(runtimeOnly.nodes).toEqual([
      'src/auth/jwt.ts',
      'src/db/client.ts',
      'src/db/pool.ts',
    ]);
    expect(runtimeOnly.edges.every((e) => !e.isTypeOnly)).toBe(true);
    expect(runtimeOnly.edges).toHaveLength(2);

    const withTypesDepth1 = computeForwardDependencies('src/auth/jwt.ts', edges, {
      depth: 1,
      includeTypeOnly: true,
    });
    expect(withTypesDepth1.nodes).toEqual([
      'src/auth/jwt.ts',
      'src/db/client.ts',
      'src/types/session.ts',
    ]);
    expect(withTypesDepth1.edges).toHaveLength(2);
  });
});

describe('buildSubsystemClusters & enrichRepoGraph', () => {
  it('groups files by top-level directory, infers semantic roles, internal edges, and outbound links', () => {
    const files: Record<string, IndexedFile> = {
      'src/routes/orders.ts': makeFile({ path: 'src/routes/orders.ts', isEntryPoint: true }),
      'src/routes/login.ts': makeFile({ path: 'src/routes/login.ts', isEntryPoint: true }),
      'src/services/orderService.ts': makeFile({ path: 'src/services/orderService.ts' }),
      'src/services/billingService.ts': makeFile({ path: 'src/services/billingService.ts' }),
      'src/auth/jwt.ts': makeFile({ path: 'src/auth/jwt.ts' }),
      'src/db/client.ts': makeFile({ path: 'src/db/client.ts' }),
      'src/utils/format.ts': makeFile({ path: 'src/utils/format.ts' }),
      'src/__tests__/jwt.test.ts': makeFile({ path: 'src/__tests__/jwt.test.ts', isTestFile: true }),
      'package.json': makeFile({ path: 'package.json', language: 'json' }),
    };
    const edges = [
      makeEdge('src/routes/orders.ts', 'src/services/orderService.ts'),
      makeEdge('src/routes/login.ts', 'src/auth/jwt.ts'),
      makeEdge('src/services/orderService.ts', 'src/services/billingService.ts'),
      makeEdge('src/services/billingService.ts', 'src/services/orderService.ts'),
      makeEdge('src/services/orderService.ts', 'src/db/client.ts'),
      makeEdge('src/auth/jwt.ts', 'src/db/client.ts'),
      makeEdge('src/__tests__/jwt.test.ts', 'src/auth/jwt.ts'),
    ];

    const enriched = enrichRepoGraph(files, edges);
    const byId = new Map(enriched.subsystems.map((c) => [c.id, c]));

    expect(byId.get('src/routes')?.role).toBe('api');
    expect(byId.get('src/services')?.role).toBe('service');
    expect(byId.get('src/services')?.internalEdgeCount).toBe(2);
    expect(byId.get('src/services')?.outboundClusterIds).toEqual(['src/db']);
    expect(byId.get('src/db')?.role).toBe('storage');
    expect(byId.get('src/utils')?.role).toBe('utils');
    expect(byId.get('src/__tests__')?.role).toBe('tests');
    expect(byId.get('root')?.role).toBe('config');

    expect(enriched.circularCycles).toHaveLength(1);
    expect(enriched.files['src/db/client.ts']?.fanIn).toBe(2);
    expect(enriched.onboardingRank.length).toBeGreaterThan(0);
    expect(enriched.onboardingRank.some((entry) => entry.isEntryPoint)).toBe(true);
  });

  it('disambiguates duplicate labels, infers ui/core roles, and handles app/services', () => {
    const files: Record<string, IndexedFile> = {
      'src/services/order.ts': makeFile({ path: 'src/services/order.ts' }),
      'app/services/pricing.py': makeFile({ path: 'app/services/pricing.py', language: 'python' }),
      'src/components/Button.tsx': makeFile({ path: 'src/components/Button.tsx', language: 'tsx' }),
      'src/engine/runtime.ts': makeFile({ path: 'src/engine/runtime.ts' }),
      'src/index.ts': makeFile({ path: 'src/index.ts', isEntryPoint: true }),
    };

    const clusters = buildSubsystemClusters(files, []);
    const byId = new Map(clusters.map((c) => [c.id, c]));

    expect(byId.get('src/services')?.label).toBe('Services (src)');
    expect(byId.get('app/services')?.label).toBe('Services (app)');
    expect(byId.get('app/services')?.role).toBe('service');
    expect(byId.get('src/components')?.role).toBe('ui');
    expect(byId.get('src/engine')?.role).toBe('core');
    expect(byId.get('src')?.role).toBe('core');
  });

  it('does not emit a duplicate type-only cycle for a redundant parallel type import inside a runtime SCC', () => {
    const files = ['a.ts', 'b.ts'];
    const edges = [
      makeEdge('a.ts', 'b.ts', { isTypeOnly: false }),
      makeEdge('b.ts', 'a.ts', { isTypeOnly: false }),
      makeEdge('a.ts', 'b.ts', { isTypeOnly: true }),
    ];

    const { circularCycles, edgesWithCircularFlag } = detectCircularCycles(files, edges);
    expect(circularCycles).toHaveLength(1);
    expect(circularCycles[0]?.runtimeCycle).toBe(true);
    expect(edgesWithCircularFlag.filter((e) => !e.isTypeOnly).every((e) => e.isCircularMember)).toBe(true);
    expect(edgesWithCircularFlag.find((e) => e.isTypeOnly)?.isCircularMember).toBe(false);
  });

  it('handles zero depth/limit and empty graphs cleanly', () => {
    expect(computeReverseBlastRadius('a.ts', [makeEdge('b.ts', 'a.ts')], 0)).toEqual({
      direct: [],
      transitive: [],
      totalImpacted: 0,
    });
    expect(computeForwardDependencies('a.ts', [makeEdge('a.ts', 'b.ts')], { depth: 0 })).toEqual({
      nodes: ['a.ts'],
      edges: [],
    });
    expect(enrichRepoGraph({}, [])).toEqual({
      files: {},
      edges: [],
      circularCycles: [],
      subsystems: [],
      onboardingRank: [],
    });
  });
});
