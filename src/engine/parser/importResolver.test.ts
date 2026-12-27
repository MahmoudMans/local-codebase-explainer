import { describe, expect, it } from 'vitest';
import {
  buildImportResolverContext,
  resolveFileImports,
} from './importResolver';
import type { ExtractedImport } from './types';

describe('importResolver', () => {
  it('resolves tsconfig @/* aliases, JSONC comments, extensions, and barrel index files', () => {
    const files = [
      {
        path: 'package.json',
        content: JSON.stringify({ dependencies: { express: '^4.21.0', '@scope/sdk': '^1.0.0' } }),
        sizeBytes: 60,
      },
      {
        path: 'tsconfig.json',
        content: `{
          // comment
          "compilerOptions": {
            "baseUrl": ".",
            "paths": { "@/*": ["src/*",], },
          },
        }`,
        sizeBytes: 120,
      },
      { path: 'src/index.ts', content: '', sizeBytes: 0 },
      { path: 'src/utils/index.ts', content: '', sizeBytes: 0 },
      { path: 'src/auth/jwt.ts', content: '', sizeBytes: 0 },
      { path: 'src/types/session.ts', content: '', sizeBytes: 0 },
    ];

    const ctx = buildImportResolverContext(files);
    const imports: ExtractedImport[] = [
      { specifier: '@/auth/jwt', importedSymbols: ['signToken'], isTypeOnly: false, isDynamic: false, line: 1 },
      { specifier: './utils', importedSymbols: ['fmt'], isTypeOnly: false, isDynamic: false, line: 2 },
      { specifier: './types/session.js', importedSymbols: ['Session'], isTypeOnly: true, isDynamic: false, line: 3 },
      { specifier: 'express', importedSymbols: ['default'], isTypeOnly: false, isDynamic: false, line: 4 },
      { specifier: 'node:crypto', importedSymbols: ['createHash'], isTypeOnly: false, isDynamic: false, line: 5 },
      { specifier: '@scope/sdk/client', importedSymbols: ['Client'], isTypeOnly: false, isDynamic: false, line: 6 },
      { specifier: 'fs', importedSymbols: ['readFileSync'], isTypeOnly: false, isDynamic: false, line: 7 },
    ];

    const resolved = resolveFileImports('src/index.ts', 'typescript', imports, ctx);
    expect(resolved.edges).toEqual([
      {
        fromPath: 'src/index.ts',
        toPath: 'src/auth/jwt.ts',
        importedSymbols: ['signToken'],
        isTypeOnly: false,
        isCircularMember: false,
      },
      {
        fromPath: 'src/index.ts',
        toPath: 'src/types/session.ts',
        importedSymbols: ['Session'],
        isTypeOnly: true,
        isCircularMember: false,
      },
      {
        fromPath: 'src/index.ts',
        toPath: 'src/utils/index.ts',
        importedSymbols: ['fmt'],
        isTypeOnly: false,
        isCircularMember: false,
      },
    ]);
    expect(resolved.externalDeps).toEqual(['@scope/sdk', 'express', 'fs', 'node:crypto']);
  });

  it('merges duplicate edges preserving runtime over type-only and deduplicating symbols', () => {
    const files = [
      { path: 'src/a.ts', content: '', sizeBytes: 0 },
      { path: 'src/b.ts', content: '', sizeBytes: 0 },
    ];
    const ctx = buildImportResolverContext(files);
    const resolved = resolveFileImports(
      'src/a.ts',
      'typescript',
      [
        { specifier: './b', importedSymbols: ['TypeOnly'], isTypeOnly: true, isDynamic: false, line: 1 },
        { specifier: './b', importedSymbols: ['runFn', 'TypeOnly'], isTypeOnly: false, isDynamic: false, line: 2 },
      ],
      ctx,
    );
    expect(resolved.edges).toEqual([
      {
        fromPath: 'src/a.ts',
        toPath: 'src/b.ts',
        importedSymbols: ['TypeOnly', 'runFn'],
        isTypeOnly: false,
        isCircularMember: false,
      },
    ]);
  });

  it('resolves Python absolute, source_root, relative, and __init__.py package imports while classifying stdlib/deps', () => {
    const files = [
      {
        path: 'pyproject.toml',
        content: `[project]\ndependencies = ["fastapi>=0.115.0"]\n[tool.svc]\nsource_root = "app"\n`,
        sizeBytes: 80,
      },
      { path: 'app/__init__.py', content: '', sizeBytes: 0 },
      { path: 'app/main.py', content: '', sizeBytes: 0 },
      { path: 'app/db/__init__.py', content: '', sizeBytes: 0 },
      { path: 'app/db/queries.py', content: '', sizeBytes: 0 },
      { path: 'app/services/cart.py', content: '', sizeBytes: 0 },
      { path: 'app/services/pricing.py', content: '', sizeBytes: 0 },
    ];

    const ctx = buildImportResolverContext(files);
    const resolved = resolveFileImports(
      'app/services/cart.py',
      'python',
      [
        { specifier: 'app.db.queries', importedSymbols: ['fetch_user'], isTypeOnly: false, isDynamic: false, line: 1, relativeLevel: 0 },
        { specifier: 'db', importedSymbols: [], isTypeOnly: false, isDynamic: false, line: 2, relativeLevel: 0 },
        { specifier: 'pricing', importedSymbols: ['compute'], isTypeOnly: false, isDynamic: false, line: 3, relativeLevel: 1 },
        { specifier: 'fastapi', importedSymbols: ['FastAPI'], isTypeOnly: false, isDynamic: false, line: 4, relativeLevel: 0 },
        { specifier: 'pathlib', importedSymbols: ['Path'], isTypeOnly: false, isDynamic: false, line: 5, relativeLevel: 0 },
      ],
      ctx,
    );
    expect(resolved.edges).toEqual([
      {
        fromPath: 'app/services/cart.py',
        toPath: 'app/db/__init__.py',
        importedSymbols: [],
        isTypeOnly: false,
        isCircularMember: false,
      },
      {
        fromPath: 'app/services/cart.py',
        toPath: 'app/db/queries.py',
        importedSymbols: ['fetch_user'],
        isTypeOnly: false,
        isCircularMember: false,
      },
      {
        fromPath: 'app/services/cart.py',
        toPath: 'app/services/pricing.py',
        importedSymbols: ['compute'],
        isTypeOnly: false,
        isCircularMember: false,
      },
    ]);
    expect(resolved.externalDeps).toEqual(['fastapi', 'pathlib']);
  });

  it('prefers Python submodule files over package __init__.py for from-imports', () => {
    const files = [
      { path: 'app/__init__.py', content: '', sizeBytes: 0 },
      { path: 'app/db/__init__.py', content: '', sizeBytes: 0 },
      { path: 'app/db/queries.py', content: '', sizeBytes: 0 },
      { path: 'app/utils.py', content: '', sizeBytes: 0 },
      { path: 'app/main.py', content: '', sizeBytes: 0 },
    ];
    const ctx = buildImportResolverContext(files);
    const resolved = resolveFileImports(
      'app/main.py',
      'python',
      [
        { specifier: '', importedSymbols: ['utils'], isTypeOnly: false, isDynamic: false, line: 1, relativeLevel: 1 },
        { specifier: 'app.db', importedSymbols: ['queries'], isTypeOnly: false, isDynamic: false, line: 2, relativeLevel: 0 },
      ],
      ctx,
    );
    expect(resolved.edges.map((e) => e.toPath)).toEqual(['app/db/queries.py', 'app/utils.py']);
  });
});
