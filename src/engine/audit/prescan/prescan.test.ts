// @vitest-environment node
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { indexRepositoryEndToEnd, ingestSampleRepo } from '@/engine';
import type { CodeSymbol, DependencyEdge, IndexedFile, RepoIndex } from '@/types';
import {
  BUILT_IN_PRE_SCAN_RULES,
  DEFAULT_AUDIT_RULE_THRESHOLDS,
  closeAuditRuleDb,
  createDefaultAuditRuleConfig,
  deleteAuditRuleConfig,
  findDeadCodeCandidates,
  loadAuditRuleConfig,
  purgeAllAuditRuleConfigs,
  runDeterministicPreScan,
  saveAuditRuleConfig,
  validateCustomRuleRegex,
} from './index';

const WASM_DIR_PATH = path.resolve(process.cwd(), 'public', 'wasm');

function makeFile(pathStr: string, content: string, overrides: Partial<IndexedFile> = {}): IndexedFile {
  const lineCount = content === '' ? 0 : content.split(/\r?\n/).length;
  const language = pathStr.endsWith('.py')
    ? 'python'
    : pathStr.endsWith('.tsx')
      ? 'tsx'
      : pathStr.endsWith('.jsx')
        ? 'jsx'
        : pathStr.endsWith('.js')
          ? 'javascript'
          : pathStr.endsWith('.json')
            ? 'json'
            : pathStr.endsWith('.vue')
              ? 'vue'
              : 'typescript';
  return {
    path: pathStr,
    language,
    sizeBytes: Buffer.byteLength(content, 'utf8'),
    lineCount,
    sha256: `sha-${pathStr}`,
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

function makeSyntheticIndex(
  filesMap: Record<string, IndexedFile>,
  options: {
    symbols?: Record<string, CodeSymbol>;
    edges?: DependencyEdge[];
    circularCycles?: RepoIndex['circularCycles'];
  } = {},
): RepoIndex {
  let totalLines = 0;
  const languageCounts: Record<string, number> = {};
  for (const file of Object.values(filesMap)) {
    totalLines += file.lineCount;
    languageCounts[file.language] = (languageCounts[file.language] ?? 0) + 1;
  }
  return {
    repoId: 'synthetic-repo',
    name: 'synthetic-repo',
    rootFingerprint: 'fp-synthetic',
    indexedAt: 1,
    totalFiles: Object.keys(filesMap).length,
    totalLines,
    languageCounts,
    frameworksDetected: [],
    files: filesMap,
    symbols: options.symbols ?? {},
    edges: options.edges ?? [],
    circularCycles: options.circularCycles ?? [],
    subsystems: [],
    preScanFindings: [],
    externalDeps: [],
  };
}

function runOnSnippet(
  filePath: string,
  content: string,
  fileOverrides: Partial<IndexedFile> = {},
  indexOptions: {
    symbols?: Record<string, CodeSymbol>;
    edges?: DependencyEdge[];
    circularCycles?: RepoIndex['circularCycles'];
    config?: Parameters<typeof runDeterministicPreScan>[2];
  } = {},
) {
  const file = makeFile(filePath, content, fileOverrides);
  const index = makeSyntheticIndex({ [filePath]: file }, indexOptions);
  return runDeterministicPreScan(index, { [filePath]: content }, indexOptions.config);
}

afterEach(async () => {
  await purgeAllAuditRuleConfigs();
  await closeAuditRuleDb();
});

describe('ruleConfig & custom regex safety', () => {
  it('exposes metadata for all 12 built-in rules with defaults enabled', () => {
    expect(BUILT_IN_PRE_SCAN_RULES).toHaveLength(12);
    const ids = BUILT_IN_PRE_SCAN_RULES.map((r) => r.ruleId);
    expect(ids).toEqual([
      'SEC-001',
      'SEC-002',
      'SEC-003',
      'SEC-004',
      'SEC-005',
      'BUG-001',
      'BUG-002',
      'BUG-003',
      'ARCH-001',
      'ARCH-002',
      'ARCH-003',
      'ARCH-004',
    ]);
    const defaults = createDefaultAuditRuleConfig();
    expect(defaults.thresholds).toEqual(DEFAULT_AUDIT_RULE_THRESHOLDS);
    expect(defaults.thresholds).toEqual({
      maxCyclomaticComplexity: 15,
      godFileLoc: 600,
      godFileExports: 20,
    });
    for (const id of ids) {
      expect(defaults.enabledRules[id]).toBe(true);
    }
    expect(defaults.customRules).toEqual([]);
  });

  it('validates safe regexes and rejects catastrophic ReDoS / invalid patterns cleanly', () => {
    const valid = validateCustomRuleRegex('TODO\\([^)]+\\)', 'i');
    expect(valid.valid).toBe(true);

    const nestedQuantifier = validateCustomRuleRegex('(a+)+$');
    expect(nestedQuantifier.valid).toBe(false);

    const overlappingAlt = validateCustomRuleRegex('(a|aa)+$');
    expect(overlappingAlt.valid).toBe(false);

    const invalidSyntax = validateCustomRuleRegex('[unclosed');
    expect(invalidSyntax.valid).toBe(false);

    const invalidFlag = validateCustomRuleRegex('foo', 'z');
    expect(invalidFlag.valid).toBe(false);
  });
});

describe('deterministic pre-scan — all 12 built-in rules (positive + suppression)', () => {
  it('SEC-001 flags high-entropy secrets & private keys and suppresses .env.example, mocks, and tests', () => {
    const bad = runOnSnippet(
      'src/config/keys.ts',
      `const API_KEY = 'ce_signing_9f8A7d6S5g4H3j2K1m0N9p8Q7r6T5u4V';\nconst PEM = '-----BEGIN RSA PRIVATE KEY-----';\n`,
    ).filter((f) => f.ruleId === 'SEC-001');
    expect(bad.length).toBeGreaterThanOrEqual(2);
    expect(bad.every((f) => f.category === 'security' && f.severity === 'high')).toBe(true);

    const awsKey = runOnSnippet(
      'src/config/aws.ts',
      `export const awsId = 'AKIAIOSFODNN7EXAMPLE';\n`,
    ).filter((f) => f.ruleId === 'SEC-001');
    expect(awsKey.length).toBe(1);

    expect(
      runOnSnippet('.env.example', `API_KEY=ce_signing_9f8A7d6S5g4H3j2K1m0N9p8Q7r6T5u4V\n`).filter(
        (f) => f.ruleId === 'SEC-001',
      ),
    ).toHaveLength(0);
    expect(
      runOnSnippet(
        'src/__fixtures__/tokens.ts',
        `const TOKEN = 'ce_signing_9f8A7d6S5g4H3j2K1m0N9p8Q7r6T5u4V';\n`,
      ).filter((f) => f.ruleId === 'SEC-001'),
    ).toHaveLength(0);
    expect(
      runOnSnippet(
        'src/auth/jwt.test.ts',
        `const TOKEN = 'ce_signing_9f8A7d6S5g4H3j2K1m0N9p8Q7r6T5u4V';\n`,
        { isTestFile: true },
      ).filter((f) => f.ruleId === 'SEC-001'),
    ).toHaveLength(0);
    expect(
      runOnSnippet('src/config/env.ts', `const API_SECRET = 'aaaaaaaaaaaaaaaaaaaa';\n`).filter(
        (f) => f.ruleId === 'SEC-001',
      ),
    ).toHaveLength(0);
  });

  it('SEC-002 flags eval, new Function, and Python exec while suppressing literal build scripts & tests', () => {
    const jsHits = runOnSnippet(
      'src/runtime/dynamic.ts',
      `export function run(code: string) {\n  const fn = new Function('x', code);\n  return eval(code) ?? fn(1);\n}\n`,
    ).filter((f) => f.ruleId === 'SEC-002');
    expect(jsHits.length).toBe(2);

    const pyHits = runOnSnippet(
      'app/dynamic.py',
      `def run_user(code: str):\n    exec(code)\n`,
    ).filter((f) => f.ruleId === 'SEC-002');
    expect(pyHits.length).toBe(1);

    // Must not false-positive on regex.exec(...)
    const regexExec = runOnSnippet(
      'src/utils/re.ts',
      `export function match(re: RegExp, input: string) {\n  return re.exec(input);\n}\n`,
    ).filter((f) => f.ruleId === 'SEC-002');
    expect(regexExec).toHaveLength(0);

    // Suppress constant literal args in build scripts
    const buildScript = runOnSnippet(
      'scripts/codegen.ts',
      `const result = eval('1 + 2');\nconst fn = new Function('return 42');\nvoid result; void fn;\n`,
    ).filter((f) => f.ruleId === 'SEC-002');
    expect(buildScript).toHaveLength(0);

    // Suppress test files
    const testHit = runOnSnippet(
      'src/runtime/dynamic.test.ts',
      `eval(userCode);\n`,
      { isTestFile: true },
    ).filter((f) => f.ruleId === 'SEC-002');
    expect(testHit).toHaveLength(0);
  });

  it('SEC-003 flags interpolated SQL and shell exec while suppressing parameterized queries', () => {
    const sqlTs = runOnSnippet(
      'src/db/users.ts',
      `export function getUser(id: string) {\n  return \`SELECT * FROM users WHERE id = '\${id}'\`;\n}\n`,
    ).filter((f) => f.ruleId === 'SEC-003');
    expect(sqlTs).toHaveLength(1);

    const sqlPy = runOnSnippet(
      'app/db/users.py',
      `def get_user(uid: str):\n    return f"DELETE FROM users WHERE id = '{uid}'"\n`,
    ).filter((f) => f.ruleId === 'SEC-003');
    expect(sqlPy).toHaveLength(1);

    const shellTs = runOnSnippet(
      'src/ops/run.ts',
      `import { exec } from 'node:child_process';\nexport function ping(host: string) {\n  return exec(\`ping -c 1 \${host}\`);\n}\n`,
    ).filter((f) => f.ruleId === 'SEC-003');
    expect(shellTs).toHaveLength(1);
    expect(shellTs[0]?.severity).toBe('critical');

    const shellPy = runOnSnippet(
      'app/ops/run.py',
      `import os\ndef ping(host: str):\n    os.system(f"ping -c 1 {host}")\n`,
    ).filter((f) => f.ruleId === 'SEC-003');
    expect(shellPy).toHaveLength(1);

    // Parameterized queries must not trigger
    const paramTs = runOnSnippet(
      'src/db/safe.ts',
      `export function getUser(db: { query: (sql: string, args: unknown[]) => void }, id: string) {\n  return db.query('SELECT * FROM users WHERE id = $1', [id]);\n}\n`,
    ).filter((f) => f.ruleId === 'SEC-003');
    expect(paramTs).toHaveLength(0);

    const paramPy = runOnSnippet(
      'app/db/safe.py',
      `def get_user(cursor, uid: str):\n    return cursor.execute("SELECT * FROM users WHERE id = ?", (uid,))\n`,
    ).filter((f) => f.ruleId === 'SEC-003');
    expect(paramPy).toHaveLength(0);
  });

  it('SEC-004 flags unsafe HTML sinks and suppresses immediate DOMPurify.sanitize calls', () => {
    const bad = runOnSnippet(
      'src/components/HtmlCard.tsx',
      `export function HtmlCard({ html }: { html: string }) {\n  el.innerHTML = html;\n  return <div dangerouslySetInnerHTML={{ __html: html }} />;\n}\n`,
    ).filter((f) => f.ruleId === 'SEC-004');
    expect(bad).toHaveLength(2);

    const vueBad = runOnSnippet(
      'src/components/Card.vue',
      `<template><div v-html="userHtml"></div></template>\n`,
    ).filter((f) => f.ruleId === 'SEC-004');
    expect(vueBad).toHaveLength(1);

    const safe = runOnSnippet(
      'src/components/SafeCard.tsx',
      `import DOMPurify from 'dompurify';\nexport function SafeCard({ html }: { html: string }) {\n  el.innerHTML = DOMPurify.sanitize(html);\n  return <div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(html) }} />;\n}\n`,
    ).filter((f) => f.ruleId === 'SEC-004');
    expect(safe).toHaveLength(0);
  });

  it('SEC-005 flags wildcard CORS and disabled TLS verification while suppressing local dev-only guards', () => {
    const badCors = runOnSnippet(
      'src/server/cors.ts',
      `export const corsConfig = { origin: '*' };\nres.setHeader('Access-Control-Allow-Origin', '*');\n`,
    ).filter((f) => f.ruleId === 'SEC-005');
    expect(badCors.length).toBeGreaterThanOrEqual(2);

    const badTls = runOnSnippet(
      'src/server/tls.ts',
      `const agent = new https.Agent({ rejectUnauthorized: false });\nprocess.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';\nvoid agent;\n`,
    ).filter((f) => f.ruleId === 'SEC-005');
    expect(badTls).toHaveLength(2);

    const pyBad = runOnSnippet(
      'app/server/config.py',
      `app.add_middleware(CORSMiddleware, allow_origins=["*"])\nrequests.get(url, verify=False)\n`,
    ).filter((f) => f.ruleId === 'SEC-005');
    expect(pyBad).toHaveLength(2);

    const devGuarded = runOnSnippet(
      'src/server/devCors.ts',
      `if (process.env.NODE_ENV === 'development') {\n  app.use(cors({ origin: '*' }));\n}\n`,
    ).filter((f) => f.ruleId === 'SEC-005');
    expect(devGuarded).toHaveLength(0);

    const localhostTls = runOnSnippet(
      'src/server/localTls.ts',
      `const target = 'https://localhost:8443';\nconst opts = { rejectUnauthorized: false };\nvoid target; void opts;\n`,
    ).filter((f) => f.ruleId === 'SEC-005');
    expect(localhostTls).toHaveLength(0);
  });

  it('BUG-001 flags empty or comment-only catch/except:pass and suppresses feature-probe comments & tests', () => {
    const jsBad = runOnSnippet(
      'src/utils/io.ts',
      `try {\n  risky();\n} catch (err) {\n  // swallowed\n}\ntry { other(); } catch {}\n`,
    ).filter((f) => f.ruleId === 'BUG-001');
    expect(jsBad).toHaveLength(2);

    const pyBad = runOnSnippet(
      'app/io.py',
      `def load():\n    try:\n        return open("x")\n    except OSError:\n        pass\n`,
    ).filter((f) => f.ruleId === 'BUG-001');
    expect(pyBad).toHaveLength(1);

    const featureProbe = runOnSnippet(
      'src/utils/probe.ts',
      `try {\n  localStorage.getItem('k');\n} catch {\n  // feature-probe: storage unavailable\n}\n`,
    ).filter((f) => f.ruleId === 'BUG-001');
    expect(featureProbe).toHaveLength(0);

    const testFile = runOnSnippet(
      'src/utils/io.test.ts',
      `try { boom(); } catch (err) {}\n`,
      { isTestFile: true },
    ).filter((f) => f.ruleId === 'BUG-001');
    expect(testFile).toHaveLength(0);
  });

  it('BUG-002 flags unawaited async calls inside loops and suppresses void / fire-and-forget / awaited calls', () => {
    const bad = runOnSnippet(
      'src/jobs/sync.ts',
      `async function pushItem(id: string) { return id; }\nexport async function syncAll(ids: string[]) {\n  for (const id of ids) {\n    pushItem(id);\n    fetch('/api/' + id);\n  }\n}\n`,
    ).filter((f) => f.ruleId === 'BUG-002');
    expect(bad).toHaveLength(2);

    const safe = runOnSnippet(
      'src/jobs/safeSync.ts',
      `async function pushItem(id: string) { return id; }\nexport async function syncAll(ids: string[]) {\n  for (const id of ids) {\n    await pushItem(id);\n    void fetch('/api/' + id);\n    // fire-and-forget\n    pushItem(id);\n    fetch('/log/' + id).catch(() => {});\n  }\n}\n`,
    ).filter((f) => f.ruleId === 'BUG-002');
    expect(safe).toHaveLength(0);
  });

  it('BUG-003 flags loose equality (non-null), unreachable code, and switch without default', () => {
    const bad = runOnSnippet(
      'src/utils/logic.ts',
      `export function check(a: unknown, b: string) {\n  if (a == '1') {\n    return 1;\n    console.log('never');\n  }\n  switch (b) {\n    case 'x': return 2;\n  }\n  return 0;\n}\n`,
    ).filter((f) => f.ruleId === 'BUG-003');
    expect(bad.length).toBe(3);

    // Null equality and exhaustive switch comment suppressed; Python == is standard equality.
    const jsSafe = runOnSnippet(
      'src/utils/safe.ts',
      `export function check(a: unknown, b: 'x' | 'y') {\n  if (a == null || a != undefined) return 0;\n  // exhaustive\n  switch (b) {\n    case 'x': return 1;\n    case 'y': return 2;\n  }\n}\n`,
    ).filter((f) => f.ruleId === 'BUG-003');
    expect(jsSafe).toHaveLength(0);

    const pySafe = runOnSnippet(
      'app/utils/eq.py',
      `def check(a: str) -> bool:\n    return a == "ok" and a != "bad"\n`,
    ).filter((f) => f.ruleId === 'BUG-003');
    expect(pySafe).toHaveLength(0);
  });

  it('ARCH-001 flags only runtime circular cycles and ignores type-only cycles', () => {
    const fileA = makeFile('src/a.ts', `import { b } from './b';\nexport const a = () => b;\n`);
    const fileB = makeFile('src/b.ts', `import { a } from './a';\nexport const b = () => a;\n`);
    const fileC = makeFile('src/t1.ts', `import type { T2 } from './t2';\nexport type T1 = T2;\n`);
    const fileD = makeFile('src/t2.ts', `import type { T1 } from './t1';\nexport type T2 = T1;\n`);
    const index = makeSyntheticIndex(
      { 'src/a.ts': fileA, 'src/b.ts': fileB, 'src/t1.ts': fileC, 'src/t2.ts': fileD },
      {
        circularCycles: [
          { id: 'cyc-rt', paths: ['src/a.ts', 'src/b.ts', 'src/a.ts'], runtimeCycle: true },
          { id: 'cyc-type', paths: ['src/t1.ts', 'src/t2.ts', 'src/t1.ts'], runtimeCycle: false },
        ],
      },
    );
    const findings = runDeterministicPreScan(index, {
      'src/a.ts': `import { b } from './b';\nexport const a = () => b;\n`,
      'src/b.ts': `import { a } from './a';\nexport const b = () => a;\n`,
      'src/t1.ts': `import type { T2 } from './t2';\nexport type T1 = T2;\n`,
      'src/t2.ts': `import type { T1 } from './t1';\nexport type T2 = T1;\n`,
    }).filter((f) => f.ruleId === 'ARCH-001');

    expect(findings).toHaveLength(1);
    expect(findings[0]?.filePath).toBe('src/a.ts');
    expect(findings[0]?.severity).toBe('high');
    expect(findings[0]?.message).toContain('src/a.ts -> src/b.ts -> src/a.ts');
  });

  it('ARCH-002 flags god files by LOC or exports+fanOut and suppresses generated/migration files', () => {
    const bigContent = Array.from({ length: 605 }, (_, i) => `const v${i} = ${i};`).join('\n');
    expect(
      runOnSnippet('src/core/huge.ts', bigContent).filter((f) => f.ruleId === 'ARCH-002'),
    ).toHaveLength(1);

    const manyExports = Array.from({ length: 22 }, (_, i) => `e${i}`);
    expect(
      runOnSnippet('src/core/hub.ts', `export const x = 1;\n`, {
        exportNames: manyExports,
        fanOut: 9,
      }).filter((f) => f.ruleId === 'ARCH-002'),
    ).toHaveLength(1);

    // Suppressed for generated / migrations / .d.ts
    expect(
      runOnSnippet('src/generated/schema.ts', bigContent).filter((f) => f.ruleId === 'ARCH-002'),
    ).toHaveLength(0);
    expect(
      runOnSnippet('src/migrations/001_init.ts', bigContent).filter((f) => f.ruleId === 'ARCH-002'),
    ).toHaveLength(0);
    expect(
      runOnSnippet('src/types/global.d.ts', bigContent).filter((f) => f.ruleId === 'ARCH-002'),
    ).toHaveLength(0);

    // Respects custom threshold
    expect(
      runOnSnippet(
        'src/core/medium.ts',
        Array.from({ length: 120 }, (_, i) => `const v${i} = ${i};`).join('\n'),
        {},
        { config: { thresholds: { maxCyclomaticComplexity: 15, godFileLoc: 100, godFileExports: 20 } } },
      ).filter((f) => f.ruleId === 'ARCH-002'),
    ).toHaveLength(1);
  });

  it('ARCH-003 flags high cyclomatic complexity symbols and respects threshold + state-table tag', () => {
    const sym: CodeSymbol = {
      id: 'src/engine/calc.ts::compute::1',
      filePath: 'src/engine/calc.ts',
      name: 'compute',
      kind: 'function',
      signature: 'export function compute()',
      exported: true,
      startLine: 2,
      endLine: 30,
      cyclomaticComplexity: 18,
    };
    const hits = runOnSnippet(
      'src/engine/calc.ts',
      `// normal function\nexport function compute() { return 1; }\n`,
      { symbolIds: [sym.id], maxFunctionComplexity: 18 },
      { symbols: { [sym.id]: sym } },
    ).filter((f) => f.ruleId === 'ARCH-003');
    expect(hits).toHaveLength(1);
    expect(hits[0]?.symbolId).toBe(sym.id);

    const stateTable = runOnSnippet(
      'src/engine/calc.ts',
      `// state-table switch\nexport function compute() { return 1; }\n`,
      { symbolIds: [sym.id], maxFunctionComplexity: 18 },
      { symbols: { [sym.id]: sym } },
    ).filter((f) => f.ruleId === 'ARCH-003');
    expect(stateTable).toHaveLength(0);

    const raisedThreshold = runOnSnippet(
      'src/engine/calc.ts',
      `export function compute() { return 1; }\n`,
      { symbolIds: [sym.id], maxFunctionComplexity: 18 },
      {
        symbols: { [sym.id]: sym },
        config: { thresholds: { maxCyclomaticComplexity: 25, godFileLoc: 600, godFileExports: 20 } },
      },
    ).filter((f) => f.ruleId === 'ARCH-003');
    expect(raisedThreshold).toHaveLength(0);
  });

  it('ARCH-004 flags unused exports while excluding entry points, index.*, routes, package.json main/exports, and tests', () => {
    const files: Record<string, IndexedFile> = {
      'package.json': makeFile(
        'package.json',
        JSON.stringify({ main: 'src/lib.ts', exports: { '.': './src/lib.ts', './sub': './src/sub.ts' } }),
      ),
      'src/index.ts': makeFile('src/index.ts', `export const boot = 1;\n`, {
        exportNames: ['boot'],
        isEntryPoint: true,
      }),
      'src/lib.ts': makeFile('src/lib.ts', `export function publicApi() {}\n`, {
        exportNames: ['publicApi'],
      }),
      'src/sub.ts': makeFile('src/sub.ts', `export function subApi() {}\n`, {
        exportNames: ['subApi'],
      }),
      'src/routes/health.ts': makeFile('src/routes/health.ts', `export function getHealth() {}\n`, {
        exportNames: ['getHealth'],
      }),
      'src/utils/dead.ts': makeFile('src/utils/dead.ts', `export function unusedHelper() {}\n`, {
        exportNames: ['unusedHelper'],
      }),
      'src/utils/used.ts': makeFile('src/utils/used.ts', `export function usedHelper() {}\n`, {
        exportNames: ['usedHelper'],
      }),
      'src/utils/consumer.ts': makeFile(
        'src/utils/consumer.ts',
        `import { usedHelper } from './used';\nexport const run = usedHelper;\n`,
        { exportNames: ['run'], fanOut: 1 },
      ),
      'src/__tests__/dead.test.ts': makeFile(
        'src/__tests__/dead.test.ts',
        `export function testHelper() {}\n`,
        { exportNames: ['testHelper'], isTestFile: true },
      ),
    };
    const contents = {
      'package.json': JSON.stringify({
        main: 'src/lib.ts',
        exports: { '.': './src/lib.ts', './sub': './src/sub.ts' },
      }),
      'src/index.ts': `export const boot = 1;\n`,
      'src/lib.ts': `export function publicApi() {}\n`,
      'src/sub.ts': `export function subApi() {}\n`,
      'src/routes/health.ts': `export function getHealth() {}\n`,
      'src/utils/dead.ts': `export function unusedHelper() {}\n`,
      'src/utils/used.ts': `export function usedHelper() {}\n`,
      'src/utils/consumer.ts': `import { usedHelper } from './used';\nexport const run = usedHelper;\n`,
      'src/__tests__/dead.test.ts': `export function testHelper() {}\n`,
    };
    const index = makeSyntheticIndex(files, {
      edges: [
        {
          fromPath: 'src/utils/consumer.ts',
          toPath: 'src/utils/used.ts',
          importedSymbols: ['usedHelper'],
          isTypeOnly: false,
          isCircularMember: false,
        },
      ],
    });
    const findings = runDeterministicPreScan(index, contents).filter((f) => f.ruleId === 'ARCH-004');
    const flaggedFiles = findings.map((f) => f.filePath);
    expect(flaggedFiles).toContain('src/utils/dead.ts');
    expect(flaggedFiles).not.toContain('src/index.ts');
    expect(flaggedFiles).not.toContain('src/lib.ts');
    expect(flaggedFiles).not.toContain('src/sub.ts');
    expect(flaggedFiles).not.toContain('src/routes/health.ts');
    expect(flaggedFiles).not.toContain('src/utils/used.ts');
    expect(flaggedFiles).not.toContain('src/__tests__/dead.test.ts');
  });

  it('runs enabled custom regex rules safely and respects disabled built-in rules', () => {
    const config = createDefaultAuditRuleConfig();
    config.enabledRules['SEC-001'] = false;
    config.customRules = [
      {
        id: 'CUST-001',
        name: 'No console.log',
        pattern: 'console\\.log\\(',
        category: 'bug',
        severity: 'low',
        message: 'Remove console.log before production',
        enabled: true,
      },
      {
        id: 'CUST-BAD',
        name: 'ReDoS attempt',
        pattern: '(a+)+$',
        category: 'security',
        severity: 'high',
        message: 'Must never execute',
        enabled: true,
      },
    ];

    const findings = runOnSnippet(
      'src/app.ts',
      `const API_KEY = 'ce_signing_9f8A7d6S5g4H3j2K1m0N9p8Q7r6T5u4V';\nconsole.log('hi');\n`,
      {},
      { config },
    );
    expect(findings.some((f) => f.ruleId === 'SEC-001')).toBe(false);
    const customHits = findings.filter((f) => f.ruleId === 'CUST-001');
    expect(customHits).toHaveLength(1);
    expect(customHits[0]?.message).toBe('Remove console.log before production');
    expect(findings.some((f) => f.ruleId === 'CUST-BAD')).toBe(false);
  });
});

describe('deadCode explorer & real sample integration tests', () => {
  it('runs pre-scan and dead-code analyzer against real parsed mini-api', async () => {
    const sample = await ingestSampleRepo('mini-api');
    const result = await indexRepositoryEndToEnd(
      {
        type: 'INDEX_REPO',
        requestId: 'prescan-mini',
        repoId: 'mini-api',
        name: sample.name,
        files: sample.files,
      },
      { wasmOptions: { wasmDirPath: WASM_DIR_PATH } },
    );

    const findings = runDeterministicPreScan(result.index, result.fileContents);
    const ruleIdsByFile = (filePath: string) =>
      findings.filter((f) => f.filePath === filePath).map((f) => f.ruleId);

    expect(ruleIdsByFile('src/auth/jwt.ts')).toContain('SEC-001');
    expect(ruleIdsByFile('src/db/client.ts')).toContain('SEC-003');
    expect(ruleIdsByFile('src/services/pricingEngine.ts')).toContain('BUG-001');
    expect(ruleIdsByFile('src/services/pricingEngine.ts')).toContain('BUG-002');
    expect(ruleIdsByFile('src/services/pricingEngine.ts')).toContain('ARCH-003');
    expect(findings.some((f) => f.ruleId === 'ARCH-001')).toBe(true);
    expect(ruleIdsByFile('src/utils/legacy.ts')).toContain('ARCH-004');

    // Type-only cycle must not emit ARCH-001
    expect(
      findings.some(
        (f) =>
          f.ruleId === 'ARCH-001' &&
          (f.message.includes('src/types/user.ts') || f.filePath === 'src/types/user.ts'),
      ),
    ).toBe(false);

    // Test fixture file is suppressed
    expect(ruleIdsByFile('src/__tests__/jwt.test.ts')).toHaveLength(0);

    // Dead code explorer detects legacyFormatAmount (actual symbol in mini-api sample) & excludes src/index.ts and routes
    const deadCode = findDeadCodeCandidates(result.index, result.fileContents);
    expect(
      deadCode.unusedExports.some(
        (c) => c.filePath === 'src/utils/legacy.ts' && c.exportName === 'legacyFormatAmount',
      ),
    ).toBe(true);
    expect(deadCode.orphanModules.some((m) => m.filePath === 'src/utils/legacy.ts')).toBe(true);
    expect(deadCode.unusedExports.some((c) => c.filePath === 'src/index.ts')).toBe(false);
    expect(deadCode.unusedExports.some((c) => c.filePath.startsWith('src/routes/'))).toBe(false);
    expect(deadCode.orphanModules.some((m) => m.filePath === 'src/index.ts')).toBe(false);
    expect(deadCode.orphanModules.some((m) => m.filePath.startsWith('src/routes/'))).toBe(false);
  });

  it('runs pre-scan and dead-code analyzer against real parsed py-service', async () => {
    const sample = await ingestSampleRepo('py-service');
    const result = await indexRepositoryEndToEnd(
      {
        type: 'INDEX_REPO',
        requestId: 'prescan-py',
        repoId: 'py-service',
        name: sample.name,
        files: sample.files,
      },
      { wasmOptions: { wasmDirPath: WASM_DIR_PATH } },
    );

    const findings = runDeterministicPreScan(result.index, result.fileContents);
    const ruleIdsByFile = (filePath: string) =>
      findings.filter((f) => f.filePath === filePath).map((f) => f.ruleId);

    expect(ruleIdsByFile('app/auth/tokens.py')).toContain('SEC-001');
    expect(ruleIdsByFile('app/auth/tokens.py')).toContain('BUG-001');
    expect(ruleIdsByFile('app/db/queries.py')).toContain('SEC-003');
    expect(ruleIdsByFile('app/services/pricing.py')).toContain('ARCH-003');
    expect(findings.some((f) => f.ruleId === 'ARCH-001')).toBe(true);
    expect(ruleIdsByFile('app/utils/deprecated.py')).toContain('ARCH-004');

    // Python test file is suppressed
    expect(ruleIdsByFile('tests/test_auth.py')).toHaveLength(0);

    // Dead code explorer detects legacy_tax_rate (actual symbol in py-service sample) & excludes app/main.py
    const deadCode = findDeadCodeCandidates(result.index, result.fileContents);
    expect(
      deadCode.unusedExports.some(
        (c) => c.filePath === 'app/utils/deprecated.py' && c.exportName === 'legacy_tax_rate',
      ),
    ).toBe(true);
    expect(deadCode.orphanModules.some((m) => m.filePath === 'app/utils/deprecated.py')).toBe(true);
    expect(deadCode.unusedExports.some((c) => c.filePath === 'app/main.py')).toBe(false);
    expect(deadCode.orphanModules.some((m) => m.filePath === 'app/main.py')).toBe(false);
  });
});

describe('ruleStorage IndexedDB persistence', () => {
  it('saves, loads, deletes, and purges per-repo audit rule configs', async () => {
    const configA = createDefaultAuditRuleConfig();
    configA.enabledRules['BUG-003'] = false;
    configA.thresholds.maxCyclomaticComplexity = 22;
    configA.customRules.push({
      id: 'CUST-1',
      name: 'No TODO',
      pattern: 'TODO:',
      category: 'bug',
      severity: 'info',
      message: 'Resolve TODO',
      enabled: true,
    });

    await saveAuditRuleConfig('repo-a', configA);
    const configB = createDefaultAuditRuleConfig();
    configB.thresholds.godFileLoc = 400;
    await saveAuditRuleConfig('repo-b', configB);

    const loadedA = await loadAuditRuleConfig('repo-a');
    expect(loadedA).toEqual(configA);
    expect(await loadAuditRuleConfig('missing-repo')).toBeUndefined();

    await deleteAuditRuleConfig('repo-a');
    expect(await loadAuditRuleConfig('repo-a')).toBeUndefined();
    expect((await loadAuditRuleConfig('repo-b'))?.thresholds.godFileLoc).toBe(400);

    await purgeAllAuditRuleConfigs();
    expect(await loadAuditRuleConfig('repo-b')).toBeUndefined();
  });
});
