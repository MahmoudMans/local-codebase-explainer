import { describe, expect, it } from 'vitest';
import { parseUnifiedGitDiff } from './gitDiffParser';

describe('parseUnifiedGitDiff', () => {
  it('returns an empty array for empty or whitespace-only input', () => {
    expect(parseUnifiedGitDiff('')).toEqual([]);
    expect(parseUnifiedGitDiff('   \n\t\n  ')).toEqual([]);
  });

  it('parses multi-file diffs with modified, added, deleted, and renamed files', () => {
    const rawDiff = [
      'diff --git a/src/auth/jwt.ts b/src/auth/jwt.ts',
      'index 1111111..2222222 100644',
      '--- a/src/auth/jwt.ts',
      '+++ b/src/auth/jwt.ts',
      '@@ -127,4 +127,4 @@ export function signToken',
      ' ',
      '-export function verifyToken(raw: string): TokenPayload | null {',
      '+export function verifyToken(raw: string, opts?: { strict?: boolean }): TokenPayload | null {',
      '   const parts = raw.split(\'.\');',
      '   if (parts.length !== 3) {',
      'diff --git a/src/utils/newHelper.ts b/src/utils/newHelper.ts',
      'new file mode 100644',
      'index 0000000..3333333',
      '--- /dev/null',
      '+++ b/src/utils/newHelper.ts',
      '@@ -0,0 +1,3 @@',
      '+export function greet(name: string): string {',
      '+  return `hello ${name}`;',
      '+}',
      'diff --git a/src/utils/legacy.ts b/src/utils/legacy.ts',
      'deleted file mode 100644',
      'index 4444444..0000000',
      '--- a/src/utils/legacy.ts',
      '+++ /dev/null',
      '@@ -1,3 +0,0 @@',
      '-export function legacyFormatAmount(cents: number): string {',
      '-  return `$${(cents / 100).toFixed(2)}`;',
      '-}',
      'diff --git a/src/old/path.ts b/src/new/path.ts',
      'similarity index 92%',
      'rename from src/old/path.ts',
      'rename to src/new/path.ts',
      'index 5555555..6666666 100644',
      '--- a/src/old/path.ts',
      '+++ b/src/new/path.ts',
      '@@ -1,2 +1,3 @@',
      ' export const VERSION = 1;',
      '+export const LABEL = "v1";',
      ' ',
    ].join('\n');

    const files = parseUnifiedGitDiff(rawDiff);
    expect(files).toHaveLength(4);

    expect(files[0]).toMatchObject({
      path: 'src/auth/jwt.ts',
      oldPath: 'src/auth/jwt.ts',
      newPath: 'src/auth/jwt.ts',
      changeType: 'modified',
      isBinary: false,
      linesAdded: 1,
      linesRemoved: 1,
      oldLineSpans: [{ startLine: 128, endLine: 128 }],
      newLineSpans: [{ startLine: 128, endLine: 128 }],
    });
    expect(files[0]?.addedLineTexts).toEqual([
      'export function verifyToken(raw: string, opts?: { strict?: boolean }): TokenPayload | null {',
    ]);
    expect(files[0]?.removedLineTexts).toEqual([
      'export function verifyToken(raw: string): TokenPayload | null {',
    ]);

    expect(files[1]).toMatchObject({
      path: 'src/utils/newHelper.ts',
      changeType: 'added',
      linesAdded: 3,
      linesRemoved: 0,
      newLineSpans: [{ startLine: 1, endLine: 3 }],
      oldLineSpans: [],
    });

    expect(files[2]).toMatchObject({
      path: 'src/utils/legacy.ts',
      changeType: 'deleted',
      linesAdded: 0,
      linesRemoved: 3,
      oldLineSpans: [{ startLine: 1, endLine: 3 }],
      newLineSpans: [],
    });

    expect(files[3]).toMatchObject({
      path: 'src/new/path.ts',
      oldPath: 'src/old/path.ts',
      newPath: 'src/new/path.ts',
      changeType: 'renamed',
      linesAdded: 1,
      linesRemoved: 0,
    });
  });

  it('handles binary file notices and CRLF line endings without crashing', () => {
    const rawDiff = [
      'diff --git a/assets/logo.png b/assets/logo.png',
      'index 1111111..2222222 100644',
      'Binary files a/assets/logo.png and b/assets/logo.png differ',
      'diff --git a/src/app.ts b/src/app.ts',
      '--- a/src/app.ts',
      '+++ b/src/app.ts',
      '@@ -1 +1,2 @@',
      ' export const a = 1;',
      '+export const b = 2;',
      '\\ No newline at end of file',
    ].join('\r\n');

    const files = parseUnifiedGitDiff(rawDiff);
    expect(files).toHaveLength(2);
    expect(files[0]).toMatchObject({
      path: 'assets/logo.png',
      changeType: 'modified',
      isBinary: true,
      linesAdded: 0,
      linesRemoved: 0,
      hunks: [],
    });
    expect(files[1]).toMatchObject({
      path: 'src/app.ts',
      changeType: 'modified',
      isBinary: false,
      linesAdded: 1,
      linesRemoved: 0,
      newLineSpans: [{ startLine: 2, endLine: 2 }],
    });
  });

  it('tracks accurate original-file coordinates across multiple hunks', () => {
    const rawDiff = [
      'diff --git a/src/service.ts b/src/service.ts',
      '--- a/src/service.ts',
      '+++ b/src/service.ts',
      '@@ -2,2 +2,5 @@',
      ' export function alpha() {',
      '+  const extra1 = 1;',
      '+  const extra2 = 2;',
      '+  const extra3 = 3;',
      '   return 1;',
      '@@ -20,3 +23,3 @@',
      ' export function beta() {',
      '-  return 2;',
      '+  return 3;',
      ' }',
    ].join('\n');

    const files = parseUnifiedGitDiff(rawDiff);
    expect(files).toHaveLength(1);
    const hunks = files[0]?.hunks ?? [];
    expect(hunks).toHaveLength(2);
    expect(hunks[0]?.addedLines.map((l) => l.lineNumber)).toEqual([3, 4, 5]);
    expect(hunks[1]?.removedLines).toEqual([{ lineNumber: 21, text: '  return 2;' }]);
    expect(hunks[1]?.addedLines).toMatchObject([{ lineNumber: 24, oldAnchorLine: 22, text: '  return 3;' }]);
  });

  it('handles quoted paths with spaces and plain unified diffs without diff --git header', () => {
    const rawDiff = [
      '--- "a/src/my file.ts"',
      '+++ "b/src/my file.ts"',
      '@@ -5,1 +5,1 @@',
      '-export const x = 1;',
      '+export const x = 2;',
    ].join('\n');

    const files = parseUnifiedGitDiff(rawDiff);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({
      path: 'src/my file.ts',
      changeType: 'modified',
      linesAdded: 1,
      linesRemoved: 1,
    });
  });
});
