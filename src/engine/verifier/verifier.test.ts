import { describe, expect, it } from 'vitest';
import type { CodeSymbol, IndexedFile, RepoIndex } from '@/types';
import {
  buildCitationRepairFeedback,
  verifyExplanationGrounding,
} from '@/engine/verifier';

function makeIndex(): RepoIndex {
  const makeFile = (path: string, lineCount: number): IndexedFile => ({
    path,
    language: 'typescript',
    sizeBytes: lineCount * 20,
    lineCount,
    sha256: `sha-${path}`,
    isTestFile: false,
    isEntryPoint: path === 'src/index.ts',
    symbolIds: [],
    exportNames: [],
    importsRaw: [],
    fanIn: 0,
    fanOut: 0,
    hubScore: 0,
    maxFunctionComplexity: 1,
    skeletonText: '',
  });

  const symbols: Record<string, CodeSymbol> = {
    'src/auth/jwt.ts::verifyToken::40': {
      id: 'src/auth/jwt.ts::verifyToken::40',
      filePath: 'src/auth/jwt.ts',
      name: 'verifyToken',
      kind: 'function',
      signature: 'export function verifyToken(raw: string)',
      exported: true,
      startLine: 40,
      endLine: 44,
      cyclomaticComplexity: 2,
    },
    'src/auth/jwt.ts::signToken::50': {
      id: 'src/auth/jwt.ts::signToken::50',
      filePath: 'src/auth/jwt.ts',
      name: 'signToken',
      kind: 'function',
      signature: 'export function signToken(payload: string)',
      exported: true,
      startLine: 50,
      endLine: 56,
      cyclomaticComplexity: 1,
    },
    'src/db/client.ts::query::10': {
      id: 'src/db/client.ts::query::10',
      filePath: 'src/db/client.ts',
      name: 'query',
      kind: 'function',
      signature: 'export function query(sql: string)',
      exported: true,
      startLine: 10,
      endLine: 20,
      cyclomaticComplexity: 1,
    },
  };

  return {
    repoId: 'verify-repo',
    name: 'verify-repo',
    rootFingerprint: 'fp',
    indexedAt: 0,
    totalFiles: 4,
    totalLines: 170,
    languageCounts: { typescript: 4 },
    frameworksDetected: [],
    files: {
      'src/auth/jwt.ts': makeFile('src/auth/jwt.ts', 60),
      'src/db/client.ts': makeFile('src/db/client.ts', 30),
      'src/index.ts': makeFile('src/index.ts', 40),
      'src/routes/index.ts': makeFile('src/routes/index.ts', 40),
    },
    symbols,
    edges: [],
    circularCycles: [],
    subsystems: [],
    preScanFindings: [],
    externalDeps: [],
  };
}

describe('verifyExplanationGrounding', () => {
  it('marks valid file, line-range, and matching symbol citations as verified', () => {
    const draft = [
      'Authentication starts in `verifyToken` (`src/auth/jwt.ts:L40-L44`) and delegates to [src/db/client.ts:L12].',
      'Token creation stays in `signToken` at `src/auth/jwt.ts:L51-L53`.',
    ].join('\n');

    const summary = verifyExplanationGrounding(draft, makeIndex());
    expect(summary.total).toBe(3);
    expect(summary.verified).toBe(3);
    expect(summary.repaired).toBe(0);
    expect(summary.unverified).toBe(0);
    expect(summary.citations.every((c) => c.status === 'verified')).toBe(true);
    expect(buildCitationRepairFeedback(summary)).toBeNull();
  });

  it('auto-repairs unique basename paths and records originalFilePath and reason', () => {
    const draft = 'Check `jwt.ts:L40-L44` for token verification.';
    const summary = verifyExplanationGrounding(draft, makeIndex());

    expect(summary.total).toBe(1);
    expect(summary.repaired).toBe(1);
    expect(summary.citations[0]).toMatchObject({
      filePath: 'src/auth/jwt.ts',
      originalFilePath: 'jwt.ts',
      startLine: 40,
      endLine: 44,
      status: 'repaired',
    });
    expect(summary.citations[0]?.reason).toMatch(/basename/i);
  });

  it('marks ambiguous basenames and missing files as unverified', () => {
    const draft = 'Entry is `index.ts:L1-L5` and helper is `src/missing.ts:L3`.';
    const summary = verifyExplanationGrounding(draft, makeIndex());

    expect(summary.total).toBe(2);
    expect(summary.unverified).toBe(2);
    expect(summary.citations[0]?.reason).toMatch(/ambiguous/i);
    expect(summary.citations[1]?.reason).toMatch(/not found/i);
  });

  it('repairs shifted or out-of-range lines when referenced symbol is unambiguous in that file', () => {
    const draft = [
      'Shifted range: `verifyToken` (`src/auth/jwt.ts:L10-L15`).',
      'Out of range: `signToken` (`src/auth/jwt.ts:L90-L95`).',
    ].join('\n');

    const summary = verifyExplanationGrounding(draft, makeIndex());
    expect(summary.total).toBe(2);
    expect(summary.repaired).toBe(2);
    expect(summary.citations[0]).toMatchObject({
      filePath: 'src/auth/jwt.ts',
      startLine: 40,
      endLine: 44,
      symbolName: 'verifyToken',
      status: 'repaired',
    });
    expect(summary.citations[1]).toMatchObject({
      filePath: 'src/auth/jwt.ts',
      startLine: 50,
      endLine: 56,
      symbolName: 'signToken',
      status: 'repaired',
    });
  });

  it('marks out-of-range lines without symbol and symbol mismatches as unverified', () => {
    const draft = [
      'Bad lines: `src/db/client.ts:L100-L120`.',
      'Inverted lines: `src/db/client.ts:L20-L10`.',
      'Missing symbol: `nonExistentFn` (`src/auth/jwt.ts:L40-L44`).',
    ].join('\n');

    const summary = verifyExplanationGrounding(draft, makeIndex());
    expect(summary.total).toBe(3);
    expect(summary.unverified).toBe(3);
    expect(summary.citations[0]?.reason).toMatch(/line/i);
    expect(summary.citations[1]?.reason).toMatch(/line|range/i);
    expect(summary.citations[2]?.reason).toMatch(/symbol/i);

    const feedback = buildCitationRepairFeedback(summary);
    expect(feedback).not.toBeNull();
    expect(feedback).toContain('src/db/client.ts:L100-L120');
    expect(feedback).toContain('nonExistentFn');
  });

  it('returns accurate health strip totals across mixed verified, repaired, and unverified citations', () => {
    const draft = [
      'OK: `src/auth/jwt.ts:L40-L44`.',
      'Repaired: `client.ts:L10-L15`.',
      'Bad: `src/ghost.ts:L1-L2`.',
    ].join('\n');

    const summary = verifyExplanationGrounding(draft, makeIndex());
    expect(summary.total).toBe(3);
    expect(summary.verified).toBe(1);
    expect(summary.repaired).toBe(1);
    expect(summary.unverified).toBe(1);
    expect(buildCitationRepairFeedback(summary)).toContain('src/ghost.ts:L1-L2');
  });
});
