import { describe, expect, it } from 'vitest';
import type { CodeSymbol, IndexedFile } from '@/types';
import { RepoSearchIndex, generateSearchTokens } from './index';

function makeFile(overrides: Partial<IndexedFile> & { path: string }): IndexedFile {
  return {
    language: 'typescript',
    sizeBytes: 200,
    lineCount: 40,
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

function makeSymbol(overrides: Partial<CodeSymbol> & { id: string; filePath: string; name: string }): CodeSymbol {
  return {
    kind: 'function',
    signature: `function ${overrides.name}()`,
    exported: true,
    startLine: 1,
    endLine: 10,
    cyclomaticComplexity: 1,
    ...overrides,
  };
}

describe('generateSearchTokens', () => {
  it('splits camelCase, PascalCase, snake_case, and emits trigrams', () => {
    const tokens = generateSearchTokens('verifyToken calculate_discount_tier parseJWTHeader');

    expect(tokens).toContain('verify');
    expect(tokens).toContain('token');
    expect(tokens).toContain('calculate');
    expect(tokens).toContain('discount');
    expect(tokens).toContain('tier');
    expect(tokens).toContain('jwt');
    // Trigrams for partial matching
    expect(tokens).toContain('ver');
    expect(tokens).toContain('ify');
    expect(tokens).toContain('tok');
    expect(tokens).toContain('isc');
  });
});

describe('RepoSearchIndex (Orama)', () => {
  function seedIndex() {
    const idx = new RepoSearchIndex();
    const jwtFile = makeFile({
      path: 'src/auth/jwt.ts',
      language: 'typescript',
      symbolIds: ['src/auth/jwt.ts::verifyToken::10', 'src/auth/jwt.ts::signToken::25'],
      exportNames: ['verifyToken', 'signToken'],
      skeletonText: 'export function verifyToken(raw: string): JwtPayload | null',
    });
    const jwtSymbols: CodeSymbol[] = [
      makeSymbol({
        id: 'src/auth/jwt.ts::verifyToken::10',
        filePath: 'src/auth/jwt.ts',
        name: 'verifyToken',
        kind: 'function',
        signature: 'export function verifyToken(raw: string): JwtPayload | null',
        docstring: 'Verifies signed JWT tokens against configured secret.',
        startLine: 10,
        endLine: 22,
      }),
      makeSymbol({
        id: 'src/auth/jwt.ts::signToken::25',
        filePath: 'src/auth/jwt.ts',
        name: 'signToken',
        kind: 'function',
        signature: 'export function signToken(payload: object): string',
        startLine: 25,
        endLine: 36,
      }),
    ];

    const pricingFile = makeFile({
      path: 'src/services/pricingEngine.ts',
      language: 'typescript',
      symbolIds: ['src/services/pricingEngine.ts::calculateDiscountTier::5'],
      exportNames: ['calculateDiscountTier'],
      skeletonText: 'export function calculateDiscountTier(amount: number, tier: string): number',
    });
    const pricingSymbols: CodeSymbol[] = [
      makeSymbol({
        id: 'src/services/pricingEngine.ts::calculateDiscountTier::5',
        filePath: 'src/services/pricingEngine.ts',
        name: 'calculateDiscountTier',
        kind: 'function',
        signature: 'export function calculateDiscountTier(amount: number, tier: string): number',
        startLine: 5,
        endLine: 45,
      }),
    ];

    const pyFile = makeFile({
      path: 'app/auth/tokens.py',
      language: 'python',
      symbolIds: ['app/auth/tokens.py::decode_auth_token::12'],
      exportNames: ['decode_auth_token'],
      skeletonText: 'def decode_auth_token(token: str) -> dict:',
    });
    const pySymbols: CodeSymbol[] = [
      makeSymbol({
        id: 'app/auth/tokens.py::decode_auth_token::12',
        filePath: 'app/auth/tokens.py',
        name: 'decode_auth_token',
        kind: 'function',
        signature: 'def decode_auth_token(token: str) -> dict',
        startLine: 12,
        endLine: 20,
      }),
    ];

    idx.upsertFile(jwtFile, jwtSymbols);
    idx.upsertFile(pricingFile, pricingSymbols);
    idx.upsertFile(pyFile, pySymbols);

    return { idx, jwtFile, jwtSymbols, pricingFile, pricingSymbols, pyFile, pySymbols };
  }

  it('matches partial camelCase and snake_case queries for symbols and files', () => {
    const { idx } = seedIndex();

    const verifyMatches = idx.searchSymbols({ query: 'verify' });
    expect(verifyMatches[0]?.symbolId).toBe('src/auth/jwt.ts::verifyToken::10');
    expect(verifyMatches[0]?.startLine).toBe(10);
    expect(verifyMatches[0]?.endLine).toBe(22);

    const tokenMatches = idx.searchSymbols({ query: 'Token' });
    expect(tokenMatches.map((m) => m.name)).toContain('verifyToken');
    expect(tokenMatches.map((m) => m.name)).toContain('signToken');
    expect(tokenMatches.map((m) => m.name)).toContain('decode_auth_token');

    const discountMatches = idx.searchSymbols({ query: 'Discount' });
    expect(discountMatches[0]?.name).toBe('calculateDiscountTier');

    const fileMatches = idx.searchFiles({ query: 'Discount' });
    expect(fileMatches[0]?.path).toBe('src/services/pricingEngine.ts');
  });

  it('filters symbols by kind, language, and limit', () => {
    const { idx } = seedIndex();

    const pyOnly = idx.searchSymbols({ query: 'token', language: 'python' });
    expect(pyOnly.map((m) => m.filePath)).toEqual(['app/auth/tokens.py']);

    const limited = idx.searchSymbols({ query: 'token', limit: 1 });
    expect(limited).toHaveLength(1);

    const classOnly = idx.searchSymbols({ query: 'token', kind: 'class' });
    expect(classOnly).toEqual([]);
  });

  it('supports incremental upsertFile replacing stale docs and removeFile deleting docs', () => {
    const { idx, jwtFile } = seedIndex();

    const updatedJwtFile = {
      ...jwtFile,
      symbolIds: ['src/auth/jwt.ts::validateJwtSession::14'],
      exportNames: ['validateJwtSession'],
      skeletonText: 'export function validateJwtSession(raw: string): boolean',
    };
    const updatedSymbols: CodeSymbol[] = [
      makeSymbol({
        id: 'src/auth/jwt.ts::validateJwtSession::14',
        filePath: 'src/auth/jwt.ts',
        name: 'validateJwtSession',
        kind: 'function',
        signature: 'export function validateJwtSession(raw: string): boolean',
        startLine: 14,
        endLine: 30,
      }),
    ];

    idx.upsertFile(updatedJwtFile, updatedSymbols);

    expect(idx.searchSymbols({ query: 'verifyToken' })).toEqual([]);
    expect(idx.searchSymbols({ query: 'validateJwtSession' })[0]?.name).toBe(
      'validateJwtSession',
    );

    idx.removeFile('src/services/pricingEngine.ts');
    expect(idx.searchSymbols({ query: 'Discount' })).toEqual([]);
    expect(idx.searchFiles({ query: 'Discount' })).toEqual([]);
  });

  it('round-trips through exportSnapshot / fromSnapshot preserving search and incremental updates', () => {
    const { idx } = seedIndex();

    const rawSnapshot = idx.exportSnapshot();
    const cloned = JSON.parse(JSON.stringify(rawSnapshot));
    const restored = RepoSearchIndex.fromSnapshot(cloned);

    expect(restored.searchSymbols({ query: 'verify' })[0]?.name).toBe('verifyToken');
    expect(restored.searchFiles({ query: 'pricingEngine' })[0]?.path).toBe(
      'src/services/pricingEngine.ts',
    );

    // Incremental removal works after deserialization too
    restored.removeFile('src/auth/jwt.ts');
    expect(restored.searchSymbols({ query: 'verifyToken' })).toEqual([]);
    expect(restored.searchSymbols({ query: 'decode_auth_token' })).toHaveLength(1);
  });

  it('supports substring trigram matches, empty queries, indexRepository, and getStats', () => {
    const { jwtFile, jwtSymbols, pricingFile, pricingSymbols } = seedIndex();
    const bulk = new RepoSearchIndex();

    const files = {
      [jwtFile.path]: jwtFile,
      [pricingFile.path]: pricingFile,
    };
    const symbols = Object.fromEntries([...jwtSymbols, ...pricingSymbols].map((s) => [s.id, s]));

    bulk.indexRepository(files, symbols);
    expect(bulk.getStats()).toEqual({ fileCount: 2, docCount: 5 });

    const partialMatches = bulk.searchSymbols({ query: 'ount' });
    expect(partialMatches.map((m) => m.name)).toContain('calculateDiscountTier');

    const allSymbols = bulk.searchSymbols({ query: '', limit: 10 });
    expect(allSymbols).toHaveLength(3);

    const allFiles = bulk.searchFiles({ query: '', limit: 10 });
    expect(allFiles).toHaveLength(2);
  });
});
