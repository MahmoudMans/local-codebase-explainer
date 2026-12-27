import { describe, expect, it, vi } from 'vitest';
import {
  MODE_A_BUDGET,
  MODE_B_BUDGET,
  type CodeSymbol,
  type DependencyEdge,
  type IndexedFile,
  type PreScanFinding,
  type RepoIndex,
} from '@/types';
import { ReadOnlyToolExecutor } from '@/engine/tools';
import type { LlmChatProvider, StreamChatOptions, StreamChatResult } from '@/engine/llm';
import {
  gatherCallerContext,
  rankAuditCandidates,
  runMultiStageAuditTriage,
} from './triagePipeline';

function makeFile(
  path: string,
  overrides: Partial<IndexedFile> = {},
): IndexedFile {
  return {
    path,
    language: 'typescript',
    sizeBytes: 400,
    lineCount: 40,
    sha256: `sha-${path}`,
    isTestFile: false,
    isEntryPoint: false,
    symbolIds: [],
    exportNames: [],
    importsRaw: [],
    fanIn: 0,
    fanOut: 0,
    hubScore: 0.1,
    maxFunctionComplexity: 4,
    skeletonText: '',
    ...overrides,
  };
}

function makeSymbol(
  filePath: string,
  name: string,
  startLine: number,
  endLine: number,
  overrides: Partial<CodeSymbol> = {},
): CodeSymbol {
  return {
    id: `${filePath}::${name}::${startLine}`,
    filePath,
    name,
    kind: 'function',
    signature: `export function ${name}(input: string)`,
    exported: true,
    startLine,
    endLine,
    cyclomaticComplexity: 4,
    ...overrides,
  };
}

function makeFinding(
  id: string,
  overrides: Partial<PreScanFinding> = {},
): PreScanFinding {
  return {
    id,
    ruleId: 'SEC-003',
    category: 'security',
    severity: 'high',
    filePath: 'src/db/client.ts',
    startLine: 10,
    endLine: 12,
    snippet: 'const sql = `SELECT * FROM users WHERE email = ${email}`;',
    message: 'String-interpolated SQL query',
    triageStatus: 'pending',
    ...overrides,
  };
}

function buildFixture(): { index: RepoIndex; fileContents: Record<string, string> } {
  const dbLines = [
    'export interface QueryResult<T> {',
    '  rows: T[];',
    '}',
    '',
    'export async function findUserByEmail(email: string): Promise<QueryResult<string>> {',
    '  const sql = `SELECT id FROM users WHERE email = "${email}"`;',
    '  void sql;',
    '  return { rows: [] };',
    '}',
    '',
    'export async function runDynamicEval(expr: string): Promise<unknown> {',
    '  return eval(expr);',
    '}',
    '',
    'export async function safeHelper(): Promise<number> {',
    '  try {',
    '    return 1;',
    '  } catch {',
    '    return 0;',
    '  }',
    '}',
  ];
  const loginLines = [
    "import { findUserByEmail } from './db/client';",
    'export async function handleLogin(email: string) {',
    '  return findUserByEmail(email);',
    '}',
  ];
  const testLines = [
    "import { findUserByEmail } from './db/client';",
    'export async function testLookup() {',
    "  return findUserByEmail('fixture@example.com');",
    '}',
  ];

  const fileContents: Record<string, string> = {
    'src/db/client.ts': dbLines.join('\n'),
    'src/routes/login.ts': loginLines.join('\n'),
    'src/utils/helper.ts': 'export const ok = true;\n',
    'src/__tests__/client.test.ts': testLines.join('\n'),
  };

  const symFindUser = makeSymbol('src/db/client.ts', 'findUserByEmail', 5, 9);
  const symDynamicEval = makeSymbol('src/db/client.ts', 'runDynamicEval', 11, 13);
  const symLogin = makeSymbol('src/routes/login.ts', 'handleLogin', 2, 4);

  const edges: DependencyEdge[] = [
    {
      fromPath: 'src/routes/login.ts',
      toPath: 'src/db/client.ts',
      importedSymbols: ['findUserByEmail'],
      isTypeOnly: false,
      isCircularMember: false,
    },
    {
      fromPath: 'src/__tests__/client.test.ts',
      toPath: 'src/db/client.ts',
      importedSymbols: ['findUserByEmail'],
      isTypeOnly: false,
      isCircularMember: false,
    },
  ];

  const index: RepoIndex = {
    repoId: 'mini-api-triage',
    name: 'mini-api',
    rootFingerprint: 'fp-1',
    indexedAt: 1000,
    totalFiles: 4,
    totalLines: dbLines.length + loginLines.length + 1 + testLines.length,
    languageCounts: { typescript: 4 },
    frameworksDetected: [],
    files: {
      'src/db/client.ts': makeFile('src/db/client.ts', {
        lineCount: dbLines.length,
        fanIn: 5,
        fanOut: 0,
        hubScore: 0.9,
        symbolIds: [symFindUser.id, symDynamicEval.id],
        exportNames: ['findUserByEmail', 'runDynamicEval', 'safeHelper'],
      }),
      'src/routes/login.ts': makeFile('src/routes/login.ts', {
        lineCount: loginLines.length,
        fanIn: 1,
        fanOut: 1,
        hubScore: 0.35,
        isEntryPoint: true,
        symbolIds: [symLogin.id],
        exportNames: ['handleLogin'],
      }),
      'src/utils/helper.ts': makeFile('src/utils/helper.ts', {
        lineCount: 1,
        fanIn: 0,
        fanOut: 0,
        hubScore: 0.05,
        exportNames: ['ok'],
      }),
      'src/__tests__/client.test.ts': makeFile('src/__tests__/client.test.ts', {
        lineCount: testLines.length,
        isTestFile: true,
        fanIn: 0,
        fanOut: 1,
        hubScore: 0.05,
      }),
    },
    symbols: {
      [symFindUser.id]: symFindUser,
      [symDynamicEval.id]: symDynamicEval,
      [symLogin.id]: symLogin,
    },
    edges,
    circularCycles: [],
    subsystems: [],
    preScanFindings: [],
    externalDeps: [],
  };

  return { index, fileContents };
}

function makeMockProvider(
  responder: (options: StreamChatOptions, callIndex: number) => Promise<StreamChatResult> | StreamChatResult,
): LlmChatProvider {
  let callIndex = 0;
  return {
    mode: 'ollama',
    chat: vi.fn(async (options: StreamChatOptions) => {
      const current = callIndex;
      callIndex += 1;
      return responder(options, current);
    }),
  };
}

function okChat(content: string): StreamChatResult {
  return { content, durationMs: 12, aborted: false };
}

describe('rankAuditCandidates', () => {
  it('ranks by severity weight first, then fanIn and hubScore, without mutating input', () => {
    const { index } = buildFixture();
    const findings: PreScanFinding[] = [
      makeFinding('low-hub', { severity: 'low', filePath: 'src/db/client.ts' }),
      makeFinding('high-leaf', { severity: 'high', filePath: 'src/utils/helper.ts' }),
      makeFinding('crit-leaf', { severity: 'critical', filePath: 'src/utils/helper.ts' }),
      makeFinding('high-hub', { severity: 'high', filePath: 'src/db/client.ts' }),
      makeFinding('med-hub', { severity: 'medium', filePath: 'src/db/client.ts' }),
      makeFinding('info-leaf', { severity: 'info', filePath: 'src/utils/helper.ts' }),
    ];
    const originalIds = findings.map((f) => f.id);

    const ranked = rankAuditCandidates(findings, index, 4);

    expect(ranked.map((f) => f.id)).toEqual(['crit-leaf', 'high-hub', 'high-leaf', 'med-hub']);
    expect(findings.map((f) => f.id)).toEqual(originalIds);
  });

  it('caps candidate batches to MODE_A_BUDGET (25) and MODE_B_BUDGET (8)', () => {
    const { index } = buildFixture();
    const many = Array.from({ length: 40 }, (_, i) => makeFinding(`f-${i}`));

    expect(rankAuditCandidates(many, index, MODE_A_BUDGET.auditBatchSize)).toHaveLength(25);
    expect(rankAuditCandidates(many, index, MODE_B_BUDGET.auditBatchSize)).toHaveLength(8);
    expect(rankAuditCandidates(many, index, 0)).toEqual([]);
  });
});

describe('gatherCallerContext', () => {
  it('extracts enclosing symbol, bounded numbered context, 1-hop callers, usages, and isTestFile', async () => {
    const { index, fileContents } = buildFixture();
    const toolExecutor = new ReadOnlyToolExecutor({ index, fileContents });
    const finding = makeFinding('sql-1', {
      filePath: 'src/db/client.ts',
      startLine: 6,
      endLine: 6,
      snippet: 'const sql = `SELECT id FROM users WHERE email = "${email}"`;',
    });

    const ctx = await gatherCallerContext(finding, index, fileContents, toolExecutor);

    expect(ctx.enclosingSymbol?.name).toBe('findUserByEmail');
    expect(ctx.isTestFile).toBe(false);
    expect(ctx.fanIn).toBe(5);
    expect(ctx.codeContext).toContain('6|');
    expect(ctx.codeContext).toContain('SELECT id FROM users');
    expect(ctx.callers).toContain('src/routes/login.ts');
    expect(ctx.symbolUsages.some((u) => u.filePath === 'src/routes/login.ts')).toBe(true);
  });

  it('tags findings inside test files with isTestFile=true', async () => {
    const { index, fileContents } = buildFixture();
    const toolExecutor = new ReadOnlyToolExecutor({ index, fileContents });
    const finding = makeFinding('test-1', {
      filePath: 'src/__tests__/client.test.ts',
      startLine: 3,
      endLine: 3,
    });

    const ctx = await gatherCallerContext(finding, index, fileContents, toolExecutor);
    expect(ctx.isTestFile).toBe(true);
  });
});

describe('runMultiStageAuditTriage', () => {
  it('separates confirmed, needs_review, and false_positive, deduplicates overlaps, and verifies citations', async () => {
    const { index, fileContents } = buildFixture();
    const toolExecutor = new ReadOnlyToolExecutor({ index, fileContents });

    const findings: PreScanFinding[] = [
      makeFinding('sql-a', {
        ruleId: 'SEC-003',
        severity: 'critical',
        filePath: 'src/db/client.ts',
        startLine: 5,
        endLine: 7,
      }),
      makeFinding('sql-b-overlap', {
        ruleId: 'SEC-003',
        severity: 'high',
        filePath: 'src/db/client.ts',
        startLine: 6,
        endLine: 8,
      }),
      makeFinding('eval-1', {
        ruleId: 'SEC-002',
        severity: 'high',
        filePath: 'src/db/client.ts',
        startLine: 11,
        endLine: 13,
        snippet: 'return eval(expr);',
      }),
      makeFinding('test-fp', {
        ruleId: 'SEC-001',
        severity: 'medium',
        filePath: 'src/__tests__/client.test.ts',
        startLine: 2,
        endLine: 4,
        snippet: "return findUserByEmail('fixture@example.com');",
      }),
    ];

    const provider = makeMockProvider((opts) => {
      const prompt = opts.messages.map((m) => m.content).join('\n');
      if (prompt.includes('sql-a')) {
        return okChat(
          JSON.stringify({
            status: 'confirmed',
            confidence: 0.92,
            explanation:
              'Unparameterized SQL in `findUserByEmail` at `src/db/client.ts:L5-L9` receives caller email.',
            suggestedPatchDiff:
              '--- a/src/db/client.ts\n+++ b/src/db/client.ts\n@@ -5,3 +5,3 @@\n-  const sql = `SELECT id FROM users WHERE email = "${email}"`;\n+  const sql = "SELECT id FROM users WHERE email = $1";\n',
          }),
        );
      }
      if (prompt.includes('sql-b-overlap')) {
        return okChat(
          JSON.stringify({
            status: 'needs_review',
            confidence: 0.65,
            explanation: 'Overlapping SQL risk at `src/db/client.ts:L6-L8`.',
          }),
        );
      }
      if (prompt.includes('eval-1')) {
        return okChat(
          JSON.stringify({
            status: 'confirmed',
            confidence: 0.85,
            // Deliberately cites a non-existent file so Stage 3 grounding downgrades to needs_review!
            explanation: 'Risky eval reachable from `src/nonexistent/ghost.ts:L99-L101`.',
          }),
        );
      }
      return okChat(
        JSON.stringify({
          status: 'false_positive',
          confidence: 0.95,
          explanation: 'Test fixture file `src/__tests__/client.test.ts:L2-L4` only uses dummy data.',
        }),
      );
    });

    const progressStages: string[] = [];
    const result = await runMultiStageAuditTriage({
      findings,
      index,
      fileContents,
      toolExecutor,
      llmProvider: provider,
      model: 'qwen2.5-coder:7b',
      mode: 'ollama',
      onProgress: (event) => progressStages.push(event.stage),
    });

    expect(result.summary.confirmed).toBe(1);
    expect(result.summary.needsReview).toBe(1);
    expect(result.summary.falsePositive).toBe(1);
    expect(result.summary.deduplicatedCount).toBe(1);
    expect(result.summary.aborted).toBe(false);
    expect(result.summary.unverifiedCitations).toBeGreaterThanOrEqual(1);
    expect(progressStages).toContain('stage2_triage');
    expect(progressStages).toContain('stage3_verify');

    const sqlFinding = result.findings.find((f) => f.ruleId === 'SEC-003');
    expect(sqlFinding?.triageStatus).toBe('confirmed');
    expect(sqlFinding?.suggestedPatchDiff).toContain('--- a/src/db/client.ts');

    const evalFinding = result.findings.find((f) => f.id === 'eval-1');
    expect(evalFinding?.triageStatus).toBe('needs_review');
    expect(result.metadataByFindingId['eval-1']?.groundingUnverified).toBeGreaterThan(0);

    const fpFinding = result.findings.find((f) => f.id === 'test-fp');
    expect(fpFinding?.triageStatus).toBe('false_positive');
  });

  it('repairs a single malformed JSON response and falls back to needs_review on second failure', async () => {
    const { index, fileContents } = buildFixture();
    const toolExecutor = new ReadOnlyToolExecutor({ index, fileContents });
    const findings = [makeFinding('f-repair', { filePath: 'src/db/client.ts', startLine: 5, endLine: 7 })];

    const provider = makeMockProvider((_opts, callIndex) => {
      if (callIndex === 0) {
        return okChat('not valid json at all');
      }
      return okChat(
        '```json\n{"status":"confirmed","confidence":0.88,"explanation":"Verified at `src/db/client.ts:L5-L9`."}\n```',
      );
    });

    const result = await runMultiStageAuditTriage({
      findings,
      index,
      fileContents,
      toolExecutor,
      llmProvider: provider,
      model: 'qwen2.5-coder:3b',
      mode: 'ollama',
    });

    expect(provider.chat).toHaveBeenCalledTimes(2);
    expect(result.findings[0]?.triageStatus).toBe('confirmed');
  });

  it('respects Mode B batch cap (8) when running in webllm mode', async () => {
    const { index, fileContents } = buildFixture();
    const toolExecutor = new ReadOnlyToolExecutor({ index, fileContents });
    const findings = Array.from({ length: 12 }, (_, i) =>
      makeFinding(`b-${i}`, {
        ruleId: `RULE-${i}`,
        filePath: 'src/db/client.ts',
        startLine: (i % 15) + 1,
        endLine: (i % 15) + 1,
      }),
    );

    const provider = makeMockProvider(() =>
      okChat(
        JSON.stringify({
          status: 'needs_review',
          confidence: 0.7,
          explanation: 'Checked `src/db/client.ts:L1-L2`.',
        }),
      ),
    );

    const result = await runMultiStageAuditTriage({
      findings,
      index,
      fileContents,
      toolExecutor,
      llmProvider: provider,
      model: 'qwen2.5-coder:1.5b',
      mode: 'webllm',
    });

    expect(provider.chat).toHaveBeenCalledTimes(MODE_B_BUDGET.auditBatchSize);
    expect(result.summary.triagedCount).toBe(8);
    expect(result.summary.pending).toBe(4);
    expect(result.findings).toHaveLength(12);
  });

  it('aborts promptly on AbortSignal while preserving already completed triage results', async () => {
    const { index, fileContents } = buildFixture();
    const toolExecutor = new ReadOnlyToolExecutor({ index, fileContents });
    const controller = new AbortController();

    const findings = [
      makeFinding('first', {
        ruleId: 'SEC-003',
        severity: 'critical',
        filePath: 'src/db/client.ts',
        startLine: 5,
        endLine: 7,
      }),
      makeFinding('second', {
        ruleId: 'SEC-002',
        severity: 'high',
        filePath: 'src/db/client.ts',
        startLine: 11,
        endLine: 13,
      }),
      makeFinding('third', {
        ruleId: 'BUG-001',
        severity: 'medium',
        filePath: 'src/db/client.ts',
        startLine: 15,
        endLine: 18,
      }),
    ];

    const provider = makeMockProvider((_opts, callIndex) => {
      if (callIndex === 0) {
        controller.abort();
        return okChat(
          JSON.stringify({
            status: 'confirmed',
            confidence: 0.9,
            explanation: 'Confirmed at `src/db/client.ts:L5-L9`.',
          }),
        );
      }
      return { content: '', durationMs: 1, aborted: true };
    });

    const result = await runMultiStageAuditTriage({
      findings,
      index,
      fileContents,
      toolExecutor,
      llmProvider: provider,
      model: 'qwen2.5-coder:7b',
      mode: 'ollama',
      signal: controller.signal,
    });

    expect(provider.chat).toHaveBeenCalledTimes(1);
    expect(result.summary.aborted).toBe(true);
    expect(result.summary.triagedCount).toBe(1);
    expect(result.findings.find((f) => f.id === 'first')?.triageStatus).toBe('confirmed');
    expect(result.findings.find((f) => f.id === 'second')?.triageStatus).toBe('pending');
    expect(result.findings.find((f) => f.id === 'third')?.triageStatus).toBe('pending');
  });
});
