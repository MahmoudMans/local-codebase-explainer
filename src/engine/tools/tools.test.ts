import { describe, expect, it, vi } from 'vitest';
import {
  MODE_B_BUDGET,
  type CodeSymbol,
  type DependencyEdge,
  type IndexedFile,
  type PreScanFinding,
  type RepoIndex,
} from '@/types';
import { ReadOnlyToolExecutor, ToolValidationError, globToRegExp } from '@/engine/tools';

function buildFixture() {
  const fileContents: Record<string, string> = {
    'src/index.ts': [
      "import { handleLogin } from './routes/login';",
      "import { getOrder } from './routes/orders';",
      'export function start() {',
      '  return { handleLogin, getOrder };',
      '}',
    ].join('\n'),
    'src/routes/login.ts': [
      "import { verifyToken } from '../auth/jwt';",
      "import type { User } from '../types/user';",
      'export function handleLogin(raw: string): User | null {',
      '  const ok = verifyToken(raw);',
      '  if (!ok) return null;',
      '  return { id: ok };',
      '}',
    ].join('\n'),
    'src/routes/orders.ts': [
      "import { requireAuth } from '../middleware/requireAuth';",
      'export function getOrder(token: string) {',
      '  return requireAuth(token);',
      '}',
    ].join('\n'),
    'src/middleware/requireAuth.ts': [
      "import { verifyToken } from '../auth/jwt';",
      'export function requireAuth(token: string) {',
      '  const user = verifyToken(token);',
      '  return user;',
      '}',
    ].join('\n'),
    'src/auth/jwt.ts': [
      "import { query } from '../db/client';",
      '',
      '/** Verify an incoming JWT string against the database session store. */',
      'export function verifyToken(raw: string) {',
      '  if (!raw) return null;',
      '  return query(raw);',
      '}',
      '',
      'export function signToken(payload: string) {',
      '  return payload;',
      '}',
    ].join('\n'),
    'src/db/client.ts': [
      'export function query(sql: string) {',
      '  return sql;',
      '}',
    ].join('\n'),
    'src/types/user.ts': 'export interface User { id: string }\n',
    'src/__tests__/jwt.test.ts': [
      "import { verifyToken } from '../auth/jwt';",
      'export function testVerify() {',
      '  return verifyToken("tok");',
      '}',
    ].join('\n'),
    'src/long.ts': Array.from({ length: 120 }, (_, i) => `export const line${i + 1} = ${i + 1};`).join(
      '\n',
    ),
  };

  const makeIndexed = (
    path: string,
    overrides: Partial<IndexedFile> = {},
  ): IndexedFile => {
    const content = fileContents[path] ?? '';
    return {
      path,
      language: 'typescript',
      sizeBytes: content.length,
      lineCount: content.split('\n').length,
      sha256: `sha-${path}`,
      isTestFile: path.includes('__tests__'),
      isEntryPoint: path === 'src/index.ts',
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
  };

  const symbols: Record<string, CodeSymbol> = {
    'src/auth/jwt.ts::verifyToken::4': {
      id: 'src/auth/jwt.ts::verifyToken::4',
      filePath: 'src/auth/jwt.ts',
      name: 'verifyToken',
      kind: 'function',
      signature: 'export function verifyToken(raw: string)',
      docstring: 'Verify an incoming JWT string against the database session store.',
      exported: true,
      startLine: 4,
      endLine: 7,
      cyclomaticComplexity: 2,
    },
    'src/auth/jwt.ts::signToken::9': {
      id: 'src/auth/jwt.ts::signToken::9',
      filePath: 'src/auth/jwt.ts',
      name: 'signToken',
      kind: 'function',
      signature: 'export function signToken(payload: string)',
      exported: true,
      startLine: 9,
      endLine: 11,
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
      endLine: 1,
      cyclomaticComplexity: 1,
    },
    'src/db/client.ts::query::1': {
      id: 'src/db/client.ts::query::1',
      filePath: 'src/db/client.ts',
      name: 'query',
      kind: 'function',
      signature: 'export function query(sql: string)',
      exported: true,
      startLine: 1,
      endLine: 3,
      cyclomaticComplexity: 1,
    },
  };

  const edges: DependencyEdge[] = [
    {
      fromPath: 'src/index.ts',
      toPath: 'src/routes/login.ts',
      importedSymbols: ['handleLogin'],
      isTypeOnly: false,
      isCircularMember: false,
    },
    {
      fromPath: 'src/index.ts',
      toPath: 'src/routes/orders.ts',
      importedSymbols: ['getOrder'],
      isTypeOnly: false,
      isCircularMember: false,
    },
    {
      fromPath: 'src/routes/login.ts',
      toPath: 'src/auth/jwt.ts',
      importedSymbols: ['verifyToken'],
      isTypeOnly: false,
      isCircularMember: false,
    },
    {
      fromPath: 'src/routes/login.ts',
      toPath: 'src/types/user.ts',
      importedSymbols: ['User'],
      isTypeOnly: true,
      isCircularMember: false,
    },
    {
      fromPath: 'src/routes/orders.ts',
      toPath: 'src/middleware/requireAuth.ts',
      importedSymbols: ['requireAuth'],
      isTypeOnly: false,
      isCircularMember: false,
    },
    {
      fromPath: 'src/middleware/requireAuth.ts',
      toPath: 'src/auth/jwt.ts',
      importedSymbols: ['verifyToken'],
      isTypeOnly: false,
      isCircularMember: false,
    },
    {
      fromPath: 'src/auth/jwt.ts',
      toPath: 'src/db/client.ts',
      importedSymbols: ['query'],
      isTypeOnly: false,
      isCircularMember: false,
    },
  ];

  const preScanFindings: PreScanFinding[] = [
    {
      id: 'f1',
      ruleId: 'SEC-001',
      category: 'security',
      severity: 'critical',
      filePath: 'src/auth/jwt.ts',
      startLine: 4,
      endLine: 4,
      snippet: 'secret',
      message: 'Hardcoded secret',
      triageStatus: 'pending',
    },
    {
      id: 'f2',
      ruleId: 'BUG-001',
      category: 'bug',
      severity: 'medium',
      filePath: 'src/auth/jwt.ts',
      startLine: 6,
      endLine: 6,
      snippet: 'catch {}',
      message: 'Empty catch',
      triageStatus: 'pending',
    },
    {
      id: 'f3',
      ruleId: 'ARCH-004',
      category: 'architecture',
      severity: 'info',
      filePath: 'src/db/client.ts',
      startLine: 1,
      endLine: 1,
      snippet: 'unused',
      message: 'Unused export',
      triageStatus: 'pending',
    },
    {
      id: 'f4',
      ruleId: 'SEC-003',
      category: 'security',
      severity: 'high',
      filePath: 'src/db/client.ts',
      startLine: 2,
      endLine: 2,
      snippet: 'sql',
      message: 'SQL interpolation',
      triageStatus: 'pending',
    },
  ];

  const files: Record<string, IndexedFile> = {
    'src/index.ts': makeIndexed('src/index.ts', {
      fanOut: 2,
      hubScore: 0.25,
      skeletonText: 'export start()',
    }),
    'src/routes/login.ts': makeIndexed('src/routes/login.ts', {
      fanIn: 1,
      fanOut: 2,
      hubScore: 0.4,
      skeletonText: 'export handleLogin(raw)',
    }),
    'src/routes/orders.ts': makeIndexed('src/routes/orders.ts', {
      fanIn: 1,
      fanOut: 1,
      hubScore: 0.3,
      skeletonText: 'export getOrder(token)',
    }),
    'src/middleware/requireAuth.ts': makeIndexed('src/middleware/requireAuth.ts', {
      fanIn: 1,
      fanOut: 1,
      hubScore: 0.3,
      skeletonText: 'export requireAuth(token)',
    }),
    'src/auth/jwt.ts': makeIndexed('src/auth/jwt.ts', {
      fanIn: 2,
      fanOut: 1,
      hubScore: 0.75,
      importsRaw: ['../db/client'],
      symbolIds: ['src/auth/jwt.ts::verifyToken::4', 'src/auth/jwt.ts::signToken::9'],
      exportNames: ['verifyToken', 'signToken'],
      skeletonText: 'export verifyToken(raw), signToken(payload)',
    }),
    'src/db/client.ts': makeIndexed('src/db/client.ts', {
      fanIn: 1,
      fanOut: 0,
      hubScore: 0.5,
      symbolIds: ['src/db/client.ts::query::1'],
      skeletonText: 'export query(sql)',
    }),
    'src/types/user.ts': makeIndexed('src/types/user.ts', {
      fanIn: 1,
      fanOut: 0,
      hubScore: 0.15,
      symbolIds: ['src/types/user.ts::User::1'],
      skeletonText: 'export interface User',
    }),
    'src/__tests__/jwt.test.ts': makeIndexed('src/__tests__/jwt.test.ts', {
      skeletonText: 'export testVerify()',
    }),
    'src/long.ts': makeIndexed('src/long.ts', {
      skeletonText: 'export const line1..line120',
    }),
  };

  const index: RepoIndex = {
    repoId: 'fixture',
    name: 'fixture',
    rootFingerprint: 'fp',
    indexedAt: 0,
    totalFiles: Object.keys(files).length,
    totalLines: 160,
    languageCounts: { typescript: Object.keys(files).length },
    frameworksDetected: [],
    files,
    symbols,
    edges,
    circularCycles: [],
    subsystems: [],
    preScanFindings,
    externalDeps: [],
  };

  return { index, fileContents };
}

describe('ReadOnlyToolExecutor', () => {
  it('validates arguments against TOOL_JSON_SCHEMAS and returns timing metadata', async () => {
    const { index, fileContents } = buildFixture();
    const executor = new ReadOnlyToolExecutor({ index, fileContents });

    await expect(
      executor.executeTool(
        'read_file_lines',
        { filePath: 'src/auth/jwt.ts', startLine: 1 } as never,
      ),
    ).rejects.toThrow(ToolValidationError);

    await expect(
      executor.executeTool(
        'get_repo_map',
        { unknownKey: true } as never,
      ),
    ).rejects.toThrow(ToolValidationError);

    await expect(
      executor.executeTool(
        'get_prescan_findings',
        { minSeverity: 'extreme' } as never,
      ),
    ).rejects.toThrow(ToolValidationError);

    const res = await executor.executeTool('get_repo_map', { scopePath: 'src/auth/' });
    expect(res.tool).toBe('get_repo_map');
    expect(res.durationMs).toBeGreaterThanOrEqual(0);
    expect(res.output.includedFiles).toBe(1);
  });

  it('executes get_repo_map bounded by budget.repoMapMaxTokens', async () => {
    const { index, fileContents } = buildFixture();
    const executor = new ReadOnlyToolExecutor({
      index,
      fileContents,
      budget: { ...MODE_B_BUDGET, repoMapMaxTokens: 20 },
    });

    const { output } = await executor.executeTool('get_repo_map', { maxTokens: 5000 });
    expect(output.omittedFiles).toBeGreaterThan(0);
    expect(output.mapText).toContain('lower-ranked files omitted');
  });

  it('lists directory tree entries respecting path, depth, and includeTests', async () => {
    const { index, fileContents } = buildFixture();
    const executor = new ReadOnlyToolExecutor({ index, fileContents });

    const shallow = await executor.executeTool('list_directory_tree', {
      path: 'src/',
      depth: 1,
      includeTests: false,
    });
    expect(shallow.output.entries.some((e) => e.path === 'src/auth' && e.type === 'directory')).toBe(
      true,
    );
    expect(shallow.output.entries.some((e) => e.path === 'src/index.ts' && e.type === 'file')).toBe(
      true,
    );
    expect(shallow.output.entries.some((e) => e.path === 'src/auth/jwt.ts')).toBe(false);
    expect(shallow.output.entries.some((e) => e.path.includes('__tests__'))).toBe(false);

    const deepWithTests = await executor.executeTool('list_directory_tree', {
      path: 'src/',
      depth: 3,
      includeTests: true,
    });
    expect(deepWithTests.output.entries.some((e) => e.path === 'src/__tests__/jwt.test.ts')).toBe(
      true,
    );
  });

  it('supports search_symbols fallback scoring and searchSymbolsDelegate', async () => {
    const { index, fileContents } = buildFixture();
    const executor = new ReadOnlyToolExecutor({ index, fileContents });

    const fallback = await executor.executeTool('search_symbols', {
      query: 'database session',
      kind: 'function',
      language: 'typescript',
      limit: 5,
    });
    expect(fallback.output.matches.map((m) => m.name)).toContain('verifyToken');
    expect(fallback.output.matches.every((m) => m.kind === 'function')).toBe(true);

    const delegate = vi.fn().mockResolvedValue([
      {
        symbolId: 'custom::1',
        filePath: 'src/auth/jwt.ts',
        name: 'customSym',
        kind: 'function',
        signature: 'fn customSym()',
        startLine: 1,
        endLine: 2,
      },
    ]);
    const withDelegate = new ReadOnlyToolExecutor({
      index,
      fileContents,
      searchSymbolsDelegate: delegate,
    });
    const delegated = await withDelegate.executeTool('search_symbols', { query: 'custom' });
    expect(delegate).toHaveBeenCalledOnce();
    expect(delegated.output.matches[0]?.name).toBe('customSym');
  });

  it('runs grep_code with literal/regex matching, glob filter, context lines, truncation, and ReDoS rejection', async () => {
    const { index, fileContents } = buildFixture();
    const executor = new ReadOnlyToolExecutor({ index, fileContents });

    const literal = await executor.executeTool('grep_code', {
      pattern: 'verifyToken',
      glob: 'src/auth/**/*.ts',
      maxHits: 10,
    });
    expect(literal.output.truncated).toBe(false);
    expect(literal.output.hits).toHaveLength(1);
    expect(literal.output.hits[0]?.line).toBe(4);
    expect(literal.output.hits[0]?.contextBefore).toHaveLength(2);
    expect(literal.output.hits[0]?.contextAfter).toHaveLength(2);

    const truncated = await executor.executeTool('grep_code', {
      pattern: 'verifyToken',
      maxHits: 2,
    });
    expect(truncated.output.hits).toHaveLength(2);
    expect(truncated.output.truncated).toBe(true);

    const regex = await executor.executeTool('grep_code', {
      pattern: 'export\\s+function\\s+\\w+Token',
      isRegex: true,
    });
    expect(regex.output.hits.map((h) => h.line)).toEqual([4, 9]);

    await expect(
      executor.executeTool('grep_code', { pattern: '(a+)+$', isRegex: true }),
    ).rejects.toThrow(/unsafe|redos|nested/i);

    await expect(
      executor.executeTool('grep_code', { pattern: '([a-z]+)*b', isRegex: true }),
    ).rejects.toThrow(/unsafe|redos|nested/i);

    await expect(
      executor.executeTool('grep_code', { pattern: 'a'.repeat(201), isRegex: true }),
    ).rejects.toThrow(/length|too long/i);

    await expect(
      executor.executeTool('grep_code', { pattern: '(a|aa)+$', isRegex: true }),
    ).rejects.toThrow(/unsafe|redos/i);
  });

  it('reads file skeletons and throws clearly when missing', async () => {
    const { index, fileContents } = buildFixture();
    const executor = new ReadOnlyToolExecutor({ index, fileContents });

    const { output } = await executor.executeTool('read_file_skeleton', {
      filePath: 'src/auth/jwt.ts',
    });
    expect(output).toEqual({
      filePath: 'src/auth/jwt.ts',
      lineCount: 11,
      importsRaw: ['../db/client'],
      skeletonText: 'export verifyToken(raw), signToken(payload)',
      fanIn: 2,
      fanOut: 1,
    });

    await expect(
      executor.executeTool('read_file_skeleton', { filePath: 'src/nope.ts' }),
    ).rejects.toThrow(/not found/i);
  });

  it('reads bounded numbered lines matching Blueprint format and caps at budget.maxLinesPerRead', async () => {
    const { index, fileContents } = buildFixture();
    const executor = new ReadOnlyToolExecutor({
      index,
      fileContents,
      budget: MODE_B_BUDGET,
    });

    const slice = await executor.executeTool('read_file_lines', {
      filePath: 'src/auth/jwt.ts',
      startLine: 1,
      endLine: 4,
    });
    expect(slice.output.truncated).toBe(false);
    expect(slice.output.numberedText).toBe(
      [
        "1| import { query } from '../db/client';",
        '2|',
        '3| /** Verify an incoming JWT string against the database session store. */',
        '4| export function verifyToken(raw: string) {',
      ].join('\n'),
    );

    const capped = await executor.executeTool('read_file_lines', {
      filePath: 'src/long.ts',
      startLine: 1,
      endLine: 120,
    });
    expect(capped.output.truncated).toBe(true);
    expect(capped.output.endLine).toBe(MODE_B_BUDGET.maxLinesPerRead);
    expect(capped.output.numberedText.split('\n')).toHaveLength(MODE_B_BUDGET.maxLinesPerRead);
  });

  it('computes forward dependencies respecting includeTypeOnly and reverse BFS dependents', async () => {
    const { index, fileContents } = buildFixture();
    const executor = new ReadOnlyToolExecutor({ index, fileContents });

    const depsNoType = await executor.executeTool('get_dependencies', {
      filePath: 'src/routes/login.ts',
      depth: 2,
      includeTypeOnly: false,
    });
    expect(depsNoType.output.nodes).not.toContain('src/types/user.ts');
    expect(depsNoType.output.nodes).toContain('src/auth/jwt.ts');
    expect(depsNoType.output.nodes).toContain('src/db/client.ts');

    const depsWithType = await executor.executeTool('get_dependencies', {
      filePath: 'src/routes/login.ts',
      depth: 1,
      includeTypeOnly: true,
    });
    expect(depsWithType.output.nodes).toContain('src/types/user.ts');

    const dependents = await executor.executeTool('get_dependents', {
      filePath: 'src/auth/jwt.ts',
      depth: 3,
    });
    expect(dependents.output.direct).toEqual([
      'src/middleware/requireAuth.ts',
      'src/routes/login.ts',
    ]);
    expect(dependents.output.transitive).toEqual([
      { path: 'src/index.ts', hop: 2 },
      { path: 'src/routes/orders.ts', hop: 2 },
    ]);
    expect(dependents.output.totalImpacted).toBe(4);
  });

  it('finds AST definitions and cross-file word-boundary usages respecting scopePath and limit', async () => {
    const { index, fileContents } = buildFixture();
    const executor = new ReadOnlyToolExecutor({ index, fileContents });

    const refs = await executor.executeTool('find_references', {
      symbolName: 'verifyToken',
      limit: 10,
    });
    expect(refs.output.definitions).toHaveLength(1);
    expect(refs.output.definitions[0]?.id).toBe('src/auth/jwt.ts::verifyToken::4');
    // Should exclude definition line 4 in src/auth/jwt.ts and include cross-file usages
    expect(refs.output.usages.some((u) => u.filePath === 'src/middleware/requireAuth.ts')).toBe(
      true,
    );
    expect(refs.output.usages.some((u) => u.filePath === 'src/routes/login.ts')).toBe(true);
    expect(
      refs.output.usages.some((u) => u.filePath === 'src/auth/jwt.ts' && u.line === 4),
    ).toBe(false);

    const scoped = await executor.executeTool('find_references', {
      symbolName: 'verifyToken',
      scopePath: 'src/middleware/',
      limit: 1,
    });
    expect(scoped.output.definitions).toHaveLength(0);
    expect(scoped.output.usages).toHaveLength(1);
    expect(scoped.output.usages[0]?.filePath).toBe('src/middleware/requireAuth.ts');
  });

  it('filters and ranks prescan findings by filePath, category, and minSeverity', async () => {
    const { index, fileContents } = buildFixture();
    const executor = new ReadOnlyToolExecutor({ index, fileContents });

    const highPlus = await executor.executeTool('get_prescan_findings', {
      minSeverity: 'high',
    });
    expect(highPlus.output.findings.map((f) => f.id)).toEqual(['f1', 'f4']);

    const authBugs = await executor.executeTool('get_prescan_findings', {
      filePath: 'src/auth/jwt.ts',
      category: 'bug',
      minSeverity: 'medium',
    });
    expect(authBugs.output.findings.map((f) => f.id)).toEqual(['f2']);
  });

  it('rejects absolute leading /, Windows drive letters, null bytes, and .. in tool paths and collapses repeated **/ in globs', async () => {
    const { index, fileContents } = buildFixture();
    const executor = new ReadOnlyToolExecutor({ index, fileContents });

    for (const unsafePath of [
      '/etc/passwd',
      '/src/auth/jwt.ts',
      '/',
      'C:\\Windows\\win.ini',
      'c:/repo/src/auth/jwt.ts',
      'src/auth/jwt.ts\0.txt',
      '../secret.ts',
      'src/../auth/jwt.ts',
    ]) {
      await expect(
        executor.executeTool('read_file_skeleton', { filePath: unsafePath }),
      ).rejects.toThrow();
    }

    await expect(executor.executeTool('get_repo_map', { scopePath: '/src' })).rejects.toThrow();
    await expect(
      executor.executeTool('list_directory_tree', { path: '/' }),
    ).rejects.toThrow();
    await expect(
      executor.executeTool('find_references', { symbolName: 'verifyToken', scopePath: 'C:\\src' }),
    ).rejects.toThrow();

    const collapsed = globToRegExp('src/**/**/**/*.ts');
    expect(collapsed.source).toBe('^src\\/(?:[^/]+\\/)*[^/]*\\.ts$');
    expect(collapsed.test('src/auth/jwt.ts')).toBe(true);
    expect(collapsed.test('src/a/b/c/d.ts')).toBe(true);
    expect(collapsed.test('other/auth/jwt.ts')).toBe(false);
  });
});
