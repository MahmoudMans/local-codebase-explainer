import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import type { CodeSymbol } from '@/types';
import { loadLanguageExtension } from './languageExtension';
import {
  extractSelectionRange,
  findEnclosingSymbol,
  getSelectionRequestPayload,
} from './selectionHelpers';

const SAMPLE_SYMBOLS: CodeSymbol[] = [
  {
    id: 'src/auth/jwt.ts::TokenService::1',
    filePath: 'src/auth/jwt.ts',
    name: 'TokenService',
    kind: 'class',
    signature: 'export class TokenService',
    exported: true,
    startLine: 1,
    endLine: 40,
    cyclomaticComplexity: 1,
  },
  {
    id: 'src/auth/jwt.ts::verifyToken::5',
    filePath: 'src/auth/jwt.ts',
    name: 'verifyToken',
    kind: 'method',
    signature: 'verifyToken(raw: string): Claims | null',
    exported: false,
    startLine: 5,
    endLine: 18,
    cyclomaticComplexity: 6,
    parentSymbolId: 'src/auth/jwt.ts::TokenService::1',
  },
  {
    id: 'src/auth/jwt.ts::decodeHeader::20',
    filePath: 'src/auth/jwt.ts',
    name: 'decodeHeader',
    kind: 'method',
    signature: 'decodeHeader(raw: string): Header',
    exported: false,
    startLine: 20,
    endLine: 35,
    cyclomaticComplexity: 3,
    parentSymbolId: 'src/auth/jwt.ts::TokenService::1',
  },
  {
    id: 'src/auth/jwt.ts::formatError::42',
    filePath: 'src/auth/jwt.ts',
    name: 'formatError',
    kind: 'function',
    signature: 'export function formatError(err: unknown): string',
    exported: true,
    startLine: 42,
    endLine: 48,
    cyclomaticComplexity: 2,
  },
];

describe('findEnclosingSymbol', () => {
  it('returns the innermost symbol containing a line range', () => {
    const match = findEnclosingSymbol(SAMPLE_SYMBOLS, 8, 12);
    expect(match?.id).toBe('src/auth/jwt.ts::verifyToken::5');
  });

  it('returns the parent class when selection spans across multiple methods', () => {
    const match = findEnclosingSymbol(SAMPLE_SYMBOLS, 6, 25);
    expect(match?.id).toBe('src/auth/jwt.ts::TokenService::1');
  });

  it('falls back to the smallest overlapping symbol on partial overlap', () => {
    const match = findEnclosingSymbol(SAMPLE_SYMBOLS, 40, 41);
    expect(match?.id).toBe('src/auth/jwt.ts::TokenService::1');
  });

  it('returns undefined when no symbol overlaps the range', () => {
    const match = findEnclosingSymbol(SAMPLE_SYMBOLS, 50, 60);
    expect(match).toBeUndefined();
  });

  it('returns undefined for an empty symbol list', () => {
    expect(findEnclosingSymbol([], 1, 5)).toBeUndefined();
  });
});

describe('extractSelectionRange', () => {
  const docText = [
    'line 1 import',
    'line 2 export function verify() {',
    'line 3   const ok = true;',
    'line 4   return ok;',
    'line 5 }',
  ].join('\n');

  it('returns null when the selection is empty', () => {
    const state = EditorState.create({
      doc: docText,
      selection: { anchor: 5, head: 5 },
    });
    expect(extractSelectionRange(state)).toBeNull();
  });

  it('extracts exact 1-based startLine, endLine, and selectedText via doc.lineAt', () => {
    const baseState = EditorState.create({ doc: docText });
    const from = baseState.doc.line(2).from;
    const to = baseState.doc.line(4).to;
    const state = EditorState.create({
      doc: docText,
      selection: { anchor: from, head: to },
    });

    const extracted = extractSelectionRange(state);
    expect(extracted).toEqual({
      from,
      to,
      startLine: 2,
      endLine: 4,
      selectedText: 'line 2 export function verify() {\nline 3   const ok = true;\nline 4   return ok;',
    });
  });

  it('handles backward selections cleanly', () => {
    const baseState = EditorState.create({ doc: docText });
    const from = baseState.doc.line(3).from + 2;
    const to = baseState.doc.line(3).to;
    const state = EditorState.create({
      doc: docText,
      selection: { anchor: to, head: from },
    });

    const extracted = extractSelectionRange(state);
    expect(extracted?.startLine).toBe(3);
    expect(extracted?.endLine).toBe(3);
    expect(extracted?.selectedText).toBe('ne 3   const ok = true;');
  });
});

describe('getSelectionRequestPayload', () => {
  it('builds a CodeSelectionRequest with enclosingSymbol metadata', () => {
    const request = getSelectionRequestPayload(
      'check_security',
      'src/auth/jwt.ts',
      {
        startLine: 7,
        endLine: 11,
        selectedText: 'return decode(raw, secret);',
      },
      SAMPLE_SYMBOLS,
    );

    expect(request).toEqual({
      action: 'check_security',
      filePath: 'src/auth/jwt.ts',
      startLine: 7,
      endLine: 11,
      selectedText: 'return decode(raw, secret);',
      enclosingSymbol: SAMPLE_SYMBOLS[1],
    });
  });

  it('omits enclosingSymbol when selection is outside any symbol', () => {
    const request = getSelectionRequestPayload(
      'explain_line_by_line',
      'src/auth/jwt.ts',
      {
        startLine: 55,
        endLine: 56,
        selectedText: '// trailing comment',
      },
      SAMPLE_SYMBOLS,
    );

    expect(request.enclosingSymbol).toBeUndefined();
    expect('enclosingSymbol' in request).toBe(false);
  });
});

describe('loadLanguageExtension', () => {
  it('lazy-loads JavaScript/TypeScript grammar for TS, TSX, JS, and JSX', async () => {
    for (const lang of ['typescript', 'tsx', 'javascript', 'jsx']) {
      const ext = await loadLanguageExtension(lang);
      expect(Array.isArray(ext)).toBe(false);
      expect(ext).toBeTruthy();
    }
  });

  it('lazy-loads Python grammar for python language or .py extension', async () => {
    const extByLang = await loadLanguageExtension('python');
    expect(Array.isArray(extByLang)).toBe(false);
    expect(extByLang).toBeTruthy();

    const extByPath = await loadLanguageExtension('text', 'app/main.py');
    expect(Array.isArray(extByPath)).toBe(false);
    expect(extByPath).toBeTruthy();
  });

  it('returns an empty extension array for unsupported languages', async () => {
    expect(await loadLanguageExtension('markdown', 'README.md')).toEqual([]);
    expect(await loadLanguageExtension('text', 'notes.txt')).toEqual([]);
    expect(await loadLanguageExtension('yaml', 'config.yml')).toEqual([]);
  });
});
