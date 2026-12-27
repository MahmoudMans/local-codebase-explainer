// @vitest-environment node
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  RepoSearchIndex,
  createPhase1Pipeline,
  indexRepositoryEndToEnd,
  ingestSampleRepo,
  verifyExplanationGrounding,
} from '@/engine';
import {
  closeRepoCacheDb,
  loadRepoByFingerprint,
  loadRepoCache,
  purgeAllRepoCaches,
  saveRepoCache,
} from '@/storage';
import type {
  AnalysisIndexResultEvent,
  AnalysisProgressEvent,
  AnalysisToolResultEvent,
  AnalysisWorkerResponse,
  PreScanFinding,
  RawRepoFile,
  ToolInputMap,
  ToolName,
  ToolOutputMap,
} from '@/types';
import { createAnalysisWorkerRuntime } from '@/workers/workerRuntime';

const WASM_DIR_PATH = path.resolve(process.cwd(), 'public', 'wasm');

function hasSameCycleNodes(cyclePaths: string[], expectedUnique: string[]): boolean {
  if (cyclePaths.length !== expectedUnique.length + 1) {
    return false;
  }
  if (cyclePaths[0] !== cyclePaths[cyclePaths.length - 1]) {
    return false;
  }
  const unique = [...new Set(cyclePaths.slice(0, -1))].sort();
  return JSON.stringify(unique) === JSON.stringify([...expectedUnique].sort());
}

function createRuntimeHarness() {
  const responses: AnalysisWorkerResponse[] = [];
  const runtime = createAnalysisWorkerRuntime(
    createPhase1Pipeline({ wasmOptions: { wasmDirPath: WASM_DIR_PATH } }),
    (response) => {
      responses.push(response);
    },
  );

  async function runTool<T extends ToolName>(
    requestId: string,
    repoId: string,
    tool: T,
    args: ToolInputMap[T],
  ): Promise<AnalysisToolResultEvent<T>> {
    const before = responses.length;
    await runtime.handleMessage({
      type: 'RUN_TOOL',
      requestId,
      repoId,
      tool,
      args,
    });
    const slice = responses.slice(before);
    const result = slice.find(
      (event): event is AnalysisToolResultEvent<T> =>
        event.type === 'TOOL_RESULT' && event.requestId === requestId,
    );
    if (!result) {
      throw new Error(`Expected TOOL_RESULT for ${tool}, got: ${JSON.stringify(slice)}`);
    }
    return result;
  }

  return { responses, runtime, runTool };
}

afterEach(async () => {
  await purgeAllRepoCaches();
  await closeRepoCacheDb();
});

describe('Phase 1 integrated pipeline (real WASM + worker runtime)', () => {
  it('indexes mini-api end-to-end, detects runtime & type cycles, and serves all 10 tools', async () => {
    const sample = await ingestSampleRepo('mini-api');
    const { responses, runtime, runTool } = createRuntimeHarness();

    await runtime.handleMessage({
      type: 'INDEX_REPO',
      requestId: 'req-mini-1',
      repoId: 'mini-api',
      name: sample.name,
      files: sample.files,
    });

    const progressStages = responses
      .filter((r): r is AnalysisProgressEvent => r.type === 'PROGRESS')
      .map((r) => r.stage);

    for (const stage of [
      'filtering',
      'wasm_load',
      'parsing',
      'graph',
      'prescan',
      'search_index',
      'done',
    ] as const) {
      expect(progressStages).toContain(stage);
    }
    expect(progressStages[0]).toBe('filtering');
    expect(progressStages[progressStages.length - 1]).toBe('done');
    expect(progressStages.indexOf('graph')).toBeGreaterThan(progressStages.indexOf('parsing'));
    expect(progressStages.indexOf('search_index')).toBeGreaterThan(progressStages.indexOf('graph'));

    const indexEvent = responses.find(
      (r): r is AnalysisIndexResultEvent => r.type === 'INDEX_RESULT',
    );
    expect(indexEvent).toBeDefined();
    const index = indexEvent!.index;

    expect(index.totalFiles).toBe(sample.files.length);
    expect(indexEvent!.reparsedFiles).toBe(sample.files.length);
    expect(indexEvent!.reusedFiles).toBe(0);

    // @/* path alias resolution verified on src/index.ts.
    const indexImports = index.edges
      .filter((edge) => edge.fromPath === 'src/index.ts')
      .map((edge) => edge.toPath)
      .sort();
    expect(indexImports).toEqual([
      'src/db/client.ts',
      'src/routes/login.ts',
      'src/routes/orders.ts',
    ]);

    // Exact 3-file runtime cycle and 2-file type-only cycle.
    const runtimeCycle = index.circularCycles.find(
      (cycle) =>
        cycle.runtimeCycle &&
        hasSameCycleNodes(cycle.paths, [
          'src/services/orderService.ts',
          'src/services/billingService.ts',
          'src/services/notificationService.ts',
        ]),
    );
    expect(runtimeCycle).toBeDefined();

    const typeOnlyCycle = index.circularCycles.find(
      (cycle) =>
        !cycle.runtimeCycle &&
        hasSameCycleNodes(cycle.paths, ['src/types/user.ts', 'src/types/session.ts']),
    );
    expect(typeOnlyCycle).toBeDefined();

    // Central DB hub has highest fanIn and hubScore (fanIn === maxFanIn, fanOut === 0 -> 0.65).
    const dbClient = index.files['src/db/client.ts'];
    expect(dbClient).toBeDefined();
    expect(dbClient!.fanIn).toBeGreaterThanOrEqual(5);
    expect(dbClient!.hubScore).toBeCloseTo(0.65, 2);
    const topHub = Object.values(index.files).sort((a, b) => b.hubScore - a.hubScore)[0];
    expect(topHub?.path).toBe('src/db/client.ts');

    // High cyclomatic complexity on calculateOrderTotal.
    const pricingSymbol = Object.values(index.symbols).find(
      (sym) =>
        sym.filePath === 'src/services/pricingEngine.ts' && sym.name === 'calculateOrderTotal',
    );
    expect(pricingSymbol).toBeDefined();
    expect(pricingSymbol!.cyclomaticComplexity).toBeGreaterThanOrEqual(15);

    // Subsystem clusters populated.
    expect(index.subsystems.length).toBeGreaterThanOrEqual(3);
    expect(
      index.subsystems.some((cluster) => cluster.filePaths.includes('src/services/orderService.ts')),
    ).toBe(true);

    // Verify all 10 RUN_TOOL contracts return grounded outputs.
    const repoMap = await runTool('t-1', 'mini-api', 'get_repo_map', { maxTokens: 1500 });
    expect(repoMap.output.includedFiles).toBeGreaterThan(0);
    expect(repoMap.output.mapText).toContain('src/db/client.ts');

    const tree = await runTool('t-2', 'mini-api', 'list_directory_tree', {
      path: 'src',
      depth: 2,
      includeTests: false,
    });
    expect(tree.output.entries.some((e) => e.path === 'src/index.ts')).toBe(true);
    expect(tree.output.entries.some((e) => e.path.includes('__tests__'))).toBe(false);

    const search = await runTool('t-3', 'mini-api', 'search_symbols', {
      query: 'calculateOrder',
      limit: 5,
    });
    expect(
      search.output.matches.some((match) => match.name === 'calculateOrderTotal'),
    ).toBe(true);

    const grep = await runTool('t-4', 'mini-api', 'grep_code', {
      pattern: 'SELECT id, email',
      glob: 'src/**/*.ts',
    });
    expect(grep.output.hits.some((hit) => hit.filePath === 'src/db/client.ts')).toBe(true);

    const skeleton = await runTool('t-5', 'mini-api', 'read_file_skeleton', {
      filePath: 'src/routes/orders.ts',
    });
    expect(skeleton.output.fanIn).toBeGreaterThanOrEqual(1);
    expect(skeleton.output.fanOut).toBeGreaterThanOrEqual(4);
    expect(skeleton.output.skeletonText).toContain('handleCreateOrder');

    const lines = await runTool('t-6', 'mini-api', 'read_file_lines', {
      filePath: 'src/db/client.ts',
      startLine: 1,
      endLine: 10,
    });
    expect(lines.output.numberedText).toContain('1| export interface QueryResult<T> {');
    expect(lines.output.truncated).toBe(false);

    const deps = await runTool('t-7', 'mini-api', 'get_dependencies', {
      filePath: 'src/services/orderService.ts',
      depth: 1,
      includeTypeOnly: false,
    });
    expect(deps.output.nodes).toContain('src/services/billingService.ts');
    expect(deps.output.nodes).not.toContain('src/types/user.ts');

    const dependents = await runTool('t-8', 'mini-api', 'get_dependents', {
      filePath: 'src/db/client.ts',
      depth: 3,
    });
    expect(dependents.output.direct).toContain('src/index.ts');
    expect(dependents.output.direct).toContain('src/auth/jwt.ts');
    expect(dependents.output.totalImpacted).toBeGreaterThanOrEqual(5);

    const refs = await runTool('t-9', 'mini-api', 'find_references', {
      symbolName: 'findUserByEmail',
    });
    expect(refs.output.definitions.some((d) => d.filePath === 'src/db/client.ts')).toBe(true);
    expect(refs.output.usages.some((u) => u.filePath === 'src/auth/jwt.ts')).toBe(true);

    const findings = await runTool('t-10', 'mini-api', 'get_prescan_findings', {});
    const prescanList = (findings.output as ToolOutputMap['get_prescan_findings']).findings;
    expect(prescanList.length).toBeGreaterThan(0);
    const prescanRules = new Set(prescanList.map((f) => f.ruleId));
    expect(prescanRules).toContain('SEC-001');
    expect(prescanRules).toContain('ARCH-001');
    expect(prescanList.filter((f) => f.filePath === 'src/__tests__/jwt.test.ts')).toEqual([]);
  });

  it('indexes py-service end-to-end with imports, cycle, FastAPI routes, and high CC', async () => {
    const sample = await ingestSampleRepo('py-service');
    const result = await indexRepositoryEndToEnd(
      {
        type: 'INDEX_REPO',
        requestId: 'req-py-1',
        repoId: 'py-service',
        name: sample.name,
        files: sample.files,
      },
      { wasmOptions: { wasmDirPath: WASM_DIR_PATH } },
    );

    const { index } = result;
    expect(index.externalDeps).toContain('fastapi');

    const mainImports = index.edges
      .filter((edge) => edge.fromPath === 'app/main.py')
      .map((edge) => edge.toPath)
      .sort();
    expect(mainImports).toEqual([
      'app/auth/tokens.py',
      'app/db/queries.py',
      'app/services/cart.py',
    ]);

    const mainFile = index.files['app/main.py'];
    expect(mainFile?.isEntryPoint).toBe(true);

    const routes = Object.values(index.symbols).filter(
      (sym) => sym.filePath === 'app/main.py' && sym.kind === 'route',
    );
    expect(routes.length).toBeGreaterThanOrEqual(2);
    expect(routes.some((r) => r.signature.includes('/health'))).toBe(true);
    expect(routes.some((r) => r.signature.includes('/checkout'))).toBe(true);

    const pyCycle = index.circularCycles.find(
      (cycle) =>
        cycle.runtimeCycle &&
        hasSameCycleNodes(cycle.paths, [
          'app/services/cart.py',
          'app/services/inventory.py',
          'app/services/pricing.py',
        ]),
    );
    expect(pyCycle).toBeDefined();

    const computeCartTotal = Object.values(index.symbols).find(
      (sym) => sym.filePath === 'app/services/pricing.py' && sym.name === 'compute_cart_total',
    );
    expect(computeCartTotal).toBeDefined();
    expect(computeCartTotal!.cyclomaticComplexity).toBeGreaterThanOrEqual(15);

    expect(result.onboardingRank.length).toBeGreaterThan(0);
    expect(result.onboardingRank.some((entry) => entry.path === 'app/main.py')).toBe(true);
  });

  it('performs incremental SHA-256 re-sync reusing unchanged files and updating search/edges', async () => {
    const sample = await ingestSampleRepo('mini-api');
    const { responses, runtime, runTool } = createRuntimeHarness();

    await runtime.handleMessage({
      type: 'INDEX_REPO',
      requestId: 'inc-1',
      repoId: 'mini-api',
      name: sample.name,
      files: sample.files,
    });

    const firstEvent = responses.find(
      (r): r is AnalysisIndexResultEvent => r.type === 'INDEX_RESULT' && r.requestId === 'inc-1',
    )!;

    const seededFindings: PreScanFinding[] = [
      {
        id: 'f-keep',
        ruleId: 'SEC-001',
        category: 'security',
        severity: 'high',
        filePath: 'src/auth/jwt.ts',
        startLine: 5,
        endLine: 5,
        snippet: 'const FALLBACK_SIGNING_SECRET = ...',
        message: 'Hardcoded secret',
        triageStatus: 'pending',
      },
      {
        id: 'f-drop',
        ruleId: 'ARCH-004',
        category: 'architecture',
        severity: 'low',
        filePath: 'src/utils/legacy.ts',
        startLine: 4,
        endLine: 6,
        snippet: 'export function legacyFormatAmount',
        message: 'Unused export',
        triageStatus: 'pending',
      },
    ];
    const previousIndexWithFindings = {
      ...firstEvent.index,
      preScanFindings: seededFindings,
    };

    const modifiedFiles: RawRepoFile[] = sample.files.map((file) => {
      if (file.path !== 'src/utils/legacy.ts') {
        return file;
      }
      const nextContent = `import { saveAuditEvent } from '@/db/client';

export async function modernFormatAmount(cents: number): Promise<string> {
  await saveAuditEvent('format.amount', String(cents));
  return \`$\${(cents / 100).toFixed(2)}\`;
}
`;
      return {
        ...file,
        content: nextContent,
        sizeBytes: Buffer.byteLength(nextContent, 'utf8'),
      };
    });

    await runtime.handleMessage({
      type: 'INDEX_REPO',
      requestId: 'inc-2',
      repoId: 'mini-api',
      name: sample.name,
      files: modifiedFiles,
      previousIndex: previousIndexWithFindings,
    });

    const secondEvent = responses.find(
      (r): r is AnalysisIndexResultEvent => r.type === 'INDEX_RESULT' && r.requestId === 'inc-2',
    )!;
    expect(secondEvent.reparsedFiles).toBe(1);
    expect(secondEvent.reusedFiles).toBe(sample.files.length - 1);

    // Stage 1 pre-scan re-runs across the updated graph: jwt.ts SEC-001 remains,
    // while legacyFormatAmount's ARCH-004 finding is cleared after legacy.ts changes.
    expect(
      secondEvent.index.preScanFindings.some(
        (f) => f.ruleId === 'SEC-001' && f.filePath === 'src/auth/jwt.ts',
      ),
    ).toBe(true);
    expect(
      secondEvent.index.preScanFindings.some(
        (f) => f.ruleId === 'ARCH-004' && f.message.includes('legacyFormatAmount'),
      ),
    ).toBe(false);

    // New edge reflected in graph and tool output.
    const deps = await runTool('inc-deps', 'mini-api', 'get_dependencies', {
      filePath: 'src/utils/legacy.ts',
      depth: 1,
    });
    expect(deps.output.nodes).toContain('src/db/client.ts');

    // Orama search updated with new symbol and old symbol removed.
    const newSearch = await runTool('inc-search-new', 'mini-api', 'search_symbols', {
      query: 'modernFormatAmount',
    });
    expect(newSearch.output.matches.some((m) => m.name === 'modernFormatAmount')).toBe(true);

    const oldSearch = await runTool('inc-search-old', 'mini-api', 'search_symbols', {
      query: 'legacyFormatAmount',
    });
    expect(oldSearch.output.matches.some((m) => m.name === 'legacyFormatAmount')).toBe(false);
  });

  it('persists RepoIndex and Orama snapshot through IndexedDB cache round-trip and purge', async () => {
    const sample = await ingestSampleRepo('mini-api');
    const result = await indexRepositoryEndToEnd(
      {
        type: 'INDEX_REPO',
        requestId: 'cache-1',
        repoId: 'mini-api',
        name: sample.name,
        files: sample.files,
      },
      { wasmOptions: { wasmDirPath: WASM_DIR_PATH } },
    );

    const snapshot = result.searchIndex.exportSnapshot();
    await saveRepoCache({
      index: result.index,
      fileContents: result.fileContents,
      oramaSnapshot: snapshot,
    });

    const loaded = await loadRepoCache('mini-api');
    expect(loaded).toBeDefined();
    expect(loaded!.index.totalFiles).toBe(result.index.totalFiles);
    expect(loaded!.fileContents['src/db/client.ts']).toContain('findUserByEmail');

    const byFingerprint = await loadRepoByFingerprint(result.index.rootFingerprint);
    expect(byFingerprint?.repoId).toBe('mini-api');

    const restoredSearch = RepoSearchIndex.fromSnapshot(
      loaded!.oramaSnapshot as ReturnType<RepoSearchIndex['exportSnapshot']>,
    );
    const restoredHits = restoredSearch.searchSymbols({ query: 'chargeInvoice' });
    expect(restoredHits.some((hit) => hit.name === 'chargeInvoice')).toBe(true);

    await purgeAllRepoCaches();
    expect(await loadRepoCache('mini-api')).toBeUndefined();
    expect(await loadRepoByFingerprint(result.index.rootFingerprint)).toBeUndefined();
  });

  it('verifies grounded, auto-repaired, and unverified citations against real mini-api RepoIndex', async () => {
    const sample = await ingestSampleRepo('mini-api');
    const result = await indexRepositoryEndToEnd(
      {
        type: 'INDEX_REPO',
        requestId: 'verify-1',
        repoId: 'mini-api',
        name: sample.name,
        files: sample.files,
      },
      { wasmOptions: { wasmDirPath: WASM_DIR_PATH } },
    );

    const calcSymbol = Object.values(result.index.symbols).find(
      (sym) => sym.filePath === 'src/services/pricingEngine.ts' && sym.name === 'calculateOrderTotal',
    )!;
    const findUserSymbol = Object.values(result.index.symbols).find(
      (sym) => sym.filePath === 'src/db/client.ts' && sym.name === 'findUserByEmail',
    )!;

    const answer = [
      `Database email lookups live in \`src/db/client.ts:L${findUserSymbol.startLine}-L${findUserSymbol.endLine}\` via \`findUserByEmail\`.`,
      `Pricing complexity concentrates in \`pricingEngine.ts:L${calcSymbol.startLine}-L${calcSymbol.endLine}\` via \`calculateOrderTotal\`.`,
      `There is no validator in \`src/missing/phantom.ts:L10-L20\`.`,
    ].join(' ');

    const health = verifyExplanationGrounding(answer, result.index);
    expect(health.total).toBe(3);
    expect(health.verified).toBe(1);
    expect(health.repaired).toBe(1);
    expect(health.unverified).toBe(1);

    const repaired = health.citations.find((c) => c.status === 'repaired');
    expect(repaired?.filePath).toBe('src/services/pricingEngine.ts');
    expect(repaired?.originalFilePath).toBe('pricingEngine.ts');

    const unverified = health.citations.find((c) => c.status === 'unverified');
    expect(unverified?.filePath).toBe('src/missing/phantom.ts');
  });

  it('returns INDEX_NOT_READY when RUN_TOOL is called before indexing', async () => {
    const { responses, runtime } = createRuntimeHarness();
    await runtime.handleMessage({
      type: 'RUN_TOOL',
      requestId: 'not-ready-1',
      repoId: 'unknown-repo',
      tool: 'get_repo_map',
      args: {},
    });

    expect(responses).toHaveLength(1);
    expect(responses[0]).toMatchObject({
      type: 'ERROR',
      requestId: 'not-ready-1',
      code: 'INDEX_NOT_READY',
    });
  });

  it('bounds worker repo cache (LRU) and does not retain ephemeral snapshot:* repos', async () => {
    const sample = await ingestSampleRepo('mini-api');
    const { responses, runtime } = createRuntimeHarness();

    // Ephemeral snapshot repo should index cleanly, then not stay cached for RUN_TOOL
    await runtime.handleMessage({
      type: 'INDEX_REPO',
      requestId: 'snap-1',
      repoId: 'snapshot:before:123',
      name: 'before',
      files: sample.files.slice(0, 2),
    });
    expect(responses.some((r) => r.requestId === 'snap-1' && r.type === 'INDEX_RESULT')).toBe(true);

    responses.length = 0;
    await runtime.handleMessage({
      type: 'RUN_TOOL',
      requestId: 'snap-tool-1',
      repoId: 'snapshot:before:123',
      tool: 'get_repo_map',
      args: {},
    });
    expect(responses[0]).toMatchObject({
      type: 'ERROR',
      requestId: 'snap-tool-1',
      code: 'INDEX_NOT_READY',
    });

    // Indexing 4 distinct regular repos should evict the oldest (repo-1) under LRU cap of 3
    for (const id of ['repo-1', 'repo-2', 'repo-3', 'repo-4']) {
      responses.length = 0;
      await runtime.handleMessage({
        type: 'INDEX_REPO',
        requestId: `idx-${id}`,
        repoId: id,
        name: id,
        files: sample.files.slice(0, 2),
      });
      expect(responses.some((r) => r.requestId === `idx-${id}` && r.type === 'INDEX_RESULT')).toBe(
        true,
      );
    }

    // Oldest repo-1 should be evicted
    responses.length = 0;
    await runtime.handleMessage({
      type: 'RUN_TOOL',
      requestId: 'evicted-1',
      repoId: 'repo-1',
      tool: 'get_repo_map',
      args: {},
    });
    expect(responses[0]).toMatchObject({
      type: 'ERROR',
      requestId: 'evicted-1',
      code: 'INDEX_NOT_READY',
    });

    // Most recent repo-4 must still be cached and queryable
    responses.length = 0;
    await runtime.handleMessage({
      type: 'RUN_TOOL',
      requestId: 'active-4',
      repoId: 'repo-4',
      tool: 'get_repo_map',
      args: {},
    });
    expect(responses[0]).toMatchObject({
      type: 'TOOL_RESULT',
      requestId: 'active-4',
    });
  });

  it('honors per-request filterOptions.maxFileSizeKb above 512 KB in AnalysisIndexRequest', async () => {
    const largeContent = [
      ...Array.from(
        { length: 12_500 },
        (_, i) => `// documentation line ${String(i).padStart(5, '0')} describing module details`,
      ),
      'export const bigFileMarker = 42;',
    ].join('\n');
    const smallContent = 'export const smallValue = 1;\n';
    const files = [
      {
        path: 'src/large.ts',
        content: largeContent,
        sizeBytes: new TextEncoder().encode(largeContent).byteLength,
      },
      {
        path: 'src/small.ts',
        content: smallContent,
        sizeBytes: new TextEncoder().encode(smallContent).byteLength,
      },
    ];

    const defaultRes = await indexRepositoryEndToEnd(
      {
        type: 'INDEX_REPO',
        requestId: 'size-default',
        repoId: 'size-test-default',
        name: 'size-test',
        files,
      },
      { wasmOptions: { wasmDirPath: WASM_DIR_PATH } },
    );
    expect(defaultRes.index.files['src/large.ts']).toBeUndefined();
    expect(defaultRes.index.files['src/small.ts']).toBeDefined();

    const expandedRes = await indexRepositoryEndToEnd(
      {
        type: 'INDEX_REPO',
        requestId: 'size-expanded',
        repoId: 'size-test-expanded',
        name: 'size-test',
        files,
        filterOptions: { maxFileSizeKb: 1024 },
      },
      { wasmOptions: { wasmDirPath: WASM_DIR_PATH } },
    );
    expect(expandedRes.index.files['src/large.ts']).toBeDefined();
    expect(expandedRes.index.files['src/small.ts']).toBeDefined();
  });
});
