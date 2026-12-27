import { afterEach, describe, expect, it } from 'vitest';
import type { CodeSymbol, PreScanFinding, RepoIndex } from '@/types';
import {
  applyTriageToFindings,
  buildFindingTriageKey,
  closeTriageDb,
  deleteFindingTriage,
  loadRepoTriageEntries,
  purgeAllTriageEntries,
  saveFindingTriage,
} from './triageStorage';

function makeIndex(symbols: Record<string, CodeSymbol> = {}): RepoIndex {
  return {
    repoId: 'repo-alpha',
    name: 'alpha',
    rootFingerprint: 'fp-alpha',
    indexedAt: 1000,
    totalFiles: 1,
    totalLines: 120,
    languageCounts: { typescript: 1 },
    frameworksDetected: [],
    files: {},
    symbols,
    edges: [],
    circularCycles: [],
    subsystems: [],
    preScanFindings: [],
    externalDeps: [],
  };
}

function makeFinding(overrides: Partial<PreScanFinding> = {}): PreScanFinding {
  return {
    id: 'finding-1',
    ruleId: 'SEC-003',
    category: 'security',
    severity: 'high',
    filePath: 'src/db/client.ts',
    startLine: 10,
    endLine: 12,
    snippet: 'const sql = `SELECT * FROM users WHERE email = ${email}`;',
    message: 'Interpolated SQL',
    triageStatus: 'pending',
    ...overrides,
  };
}

afterEach(async () => {
  await purgeAllTriageEntries();
  await closeTriageDb();
});

describe('triageStorage', () => {
  it('generates stable keys using (ruleId, filePath, symbolName) across shifted line numbers', () => {
    const oldSym: CodeSymbol = {
      id: 'src/db/client.ts::findUserByEmail::10',
      filePath: 'src/db/client.ts',
      name: 'findUserByEmail',
      kind: 'function',
      signature: 'function findUserByEmail(email: string)',
      exported: true,
      startLine: 10,
      endLine: 15,
      cyclomaticComplexity: 2,
    };
    const newSym: CodeSymbol = {
      ...oldSym,
      id: 'src/db/client.ts::findUserByEmail::42',
      startLine: 42,
      endLine: 47,
    };

    const oldFinding = makeFinding({
      id: 'old-id',
      symbolId: oldSym.id,
      startLine: 12,
      endLine: 12,
    });
    const shiftedFinding = makeFinding({
      id: 'new-id-after-resync',
      symbolId: newSym.id,
      startLine: 44,
      endLine: 44,
      snippet: 'const sql = `SELECT id FROM users WHERE email = ${email}`;',
    });

    const keyOld = buildFindingTriageKey(oldFinding, makeIndex({ [oldSym.id]: oldSym }));
    const keyShifted = buildFindingTriageKey(shiftedFinding, makeIndex({ [newSym.id]: newSym }));

    expect(keyOld).toBe(keyShifted);
    expect(keyOld).toContain('SEC-003');
    expect(keyOld).toContain('src/db/client.ts');
    expect(keyOld).toContain('findUserByEmail');
  });

  it('falls back to normalized snippet hash when no symbol is linked, surviving line shifts', () => {
    const index = makeIndex();
    const f1 = makeFinding({ startLine: 8, endLine: 8, snippet: '  eval(  userInput );  ' });
    const f2 = makeFinding({
      id: 'shifted',
      startLine: 55,
      endLine: 55,
      snippet: 'eval( userInput );',
    });
    const different = makeFinding({ snippet: 'eval(otherInput);' });

    expect(buildFindingTriageKey(f1, index)).toBe(buildFindingTriageKey(f2, index));
    expect(buildFindingTriageKey(f1, index)).not.toBe(buildFindingTriageKey(different, index));
  });

  it('persists, reloads, applies across shifted re-sync, deletes, and purges triage entries in IndexedDB', async () => {
    const oldSym: CodeSymbol = {
      id: 'src/db/client.ts::findUserByEmail::10',
      filePath: 'src/db/client.ts',
      name: 'findUserByEmail',
      kind: 'function',
      signature: 'function findUserByEmail(email: string)',
      exported: true,
      startLine: 10,
      endLine: 15,
      cyclomaticComplexity: 2,
    };
    const oldIndex = makeIndex({ [oldSym.id]: oldSym });
    const oldFinding = makeFinding({ symbolId: oldSym.id, startLine: 11, endLine: 12 });
    const key = buildFindingTriageKey(oldFinding, oldIndex);

    await saveFindingTriage({
      key,
      repoId: 'repo-alpha',
      ruleId: oldFinding.ruleId,
      filePath: oldFinding.filePath,
      decision: 'false_positive',
      note: 'Email is strictly validated against allowlist upstream.',
    });
    await saveFindingTriage({
      key: 'SEC-001::src/other.ts::snip:abc',
      repoId: 'repo-beta',
      ruleId: 'SEC-001',
      filePath: 'src/other.ts',
      decision: 'confirmed',
    });

    // Reopen DB connection to verify persistence
    await closeTriageDb();

    const alphaEntries = await loadRepoTriageEntries('repo-alpha');
    expect(alphaEntries).toHaveLength(1);
    expect(alphaEntries[0]?.decision).toBe('false_positive');
    expect(alphaEntries[0]?.note).toContain('allowlist');

    // Simulate incremental folder re-sync shifting line numbers
    const newSym: CodeSymbol = {
      ...oldSym,
      id: 'src/db/client.ts::findUserByEmail::28',
      startLine: 28,
      endLine: 34,
    };
    const newIndex = makeIndex({ [newSym.id]: newSym });
    const resyncedFinding = makeFinding({
      id: 'resynced-finding-99',
      symbolId: newSym.id,
      startLine: 30,
      endLine: 31,
    });

    const applied = applyTriageToFindings([resyncedFinding], newIndex, alphaEntries);
    expect(applied[0]?.triageStatus).toBe('false_positive');
    expect(applied[0]?.userState).toBe('dismissed');

    await deleteFindingTriage('repo-alpha', key);
    expect(await loadRepoTriageEntries('repo-alpha')).toHaveLength(0);
    expect(await loadRepoTriageEntries('repo-beta')).toHaveLength(1);

    await purgeAllTriageEntries();
    expect(await loadRepoTriageEntries('repo-beta')).toHaveLength(0);
  });

  it('maps confirmed, reviewed, and deferred decisions cleanly without clobbering LLM triage on reviewed/deferred', () => {
    const index = makeIndex();
    const fConfirm = makeFinding({ id: 'a', snippet: 'a()' });
    const fReview = makeFinding({ id: 'b', snippet: 'b()', triageStatus: 'needs_review' });
    const fDefer = makeFinding({ id: 'c', snippet: 'c()', triageStatus: 'confirmed' });

    const updated = applyTriageToFindings([fConfirm, fReview, fDefer], index, [
      {
        key: buildFindingTriageKey(fConfirm, index),
        repoId: 'repo-alpha',
        ruleId: fConfirm.ruleId,
        filePath: fConfirm.filePath,
        decision: 'confirmed',
        updatedAt: 10,
      },
      {
        key: buildFindingTriageKey(fReview, index),
        repoId: 'repo-alpha',
        ruleId: fReview.ruleId,
        filePath: fReview.filePath,
        decision: 'reviewed',
        updatedAt: 11,
      },
      {
        key: buildFindingTriageKey(fDefer, index),
        repoId: 'repo-alpha',
        ruleId: fDefer.ruleId,
        filePath: fDefer.filePath,
        decision: 'deferred',
        updatedAt: 12,
      },
    ]);

    expect(updated[0]?.triageStatus).toBe('confirmed');
    expect(updated[0]?.userState).toBe('reviewed');
    expect(updated[1]?.triageStatus).toBe('needs_review');
    expect(updated[1]?.userState).toBe('reviewed');
    expect(updated[2]?.triageStatus).toBe('confirmed');
    expect(updated[2]?.userState).toBe('open');
  });
});
