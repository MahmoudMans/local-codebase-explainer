// @vitest-environment node
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { parseSourceWithTreeSitter } from '@/engine/wasm/loader';
import { MINI_API_SAMPLE } from '@/samples/mini-api';
import { PY_SERVICE_SAMPLE } from '@/samples/py-service';
import type { RawRepoFile, RepoIndex } from '@/types';
import { parseRepositoryFiles } from './parseRepository';
import { extractTypeScriptAst } from './tsExtractor';
import { extractPythonAst } from './pyExtractor';

const wasmOptions = { wasmDirPath: path.resolve(process.cwd(), 'public', 'wasm') };

function toRawFiles(files: Array<{ path: string; content: string }>): RawRepoFile[] {
  return files.map((file) => ({
    path: file.path,
    content: file.content,
    sizeBytes: new TextEncoder().encode(file.content).length,
  }));
}

describe('real WASM AST parser and repository pipeline', () => {
  it('parses mini-api with @/* aliases, type-only edges, externalDeps, and CC >= 15 on pricingEngine', async () => {
    const rawFiles = toRawFiles(MINI_API_SAMPLE.files);
    const result = await parseRepositoryFiles(rawFiles, { wasmOptions });

    expect(result.reparsedFiles).toBe(rawFiles.length);
    expect(result.reusedFiles).toBe(0);
    expect(result.languageCounts.typescript).toBeGreaterThanOrEqual(10);
    expect(result.languageCounts.json).toBe(2);
    expect(result.frameworksDetected).toContain('Express');

    // @/* alias resolution
    expect(result.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fromPath: 'src/index.ts',
          toPath: 'src/routes/login.ts',
          isTypeOnly: false,
        }),
        expect.objectContaining({
          fromPath: 'src/index.ts',
          toPath: 'src/routes/orders.ts',
          isTypeOnly: false,
        }),
        expect.objectContaining({
          fromPath: 'src/index.ts',
          toPath: 'src/db/client.ts',
          isTypeOnly: false,
        }),
        expect.objectContaining({
          fromPath: 'src/routes/orders.ts',
          toPath: 'src/services/pricingEngine.ts',
          isTypeOnly: false,
        }),
      ]),
    );

    // Barrel / extension resolution & type-only cycle edges (types/user.ts <-> types/session.ts)
    const userToSession = result.edges.find(
      (e) => e.fromPath === 'src/types/user.ts' && e.toPath === 'src/types/session.ts',
    );
    const sessionToUser = result.edges.find(
      (e) => e.fromPath === 'src/types/session.ts' && e.toPath === 'src/types/user.ts',
    );
    expect(userToSession).toMatchObject({
      isTypeOnly: true,
      importedSymbols: ['SessionRecord'],
    });
    expect(sessionToUser).toMatchObject({
      isTypeOnly: true,
      importedSymbols: ['UserProfile'],
    });

    // Entry point and JSDoc docstring
    expect(result.files['src/index.ts']?.isEntryPoint).toBe(true);
    expect(result.files['src/__tests__/jwt.test.ts']?.isTestFile).toBe(true);
    const findUserSymbol = Object.values(result.symbols).find(
      (s) => s.filePath === 'src/db/client.ts' && s.name === 'findUserByEmail',
    );
    expect(findUserSymbol?.docstring).toContain('SQL lookup for a user by email');

    // High cyclomatic complexity >= 15 (calculateOrderTotal in mini-api pricingEngine.ts)
    const pricingFn = Object.values(result.symbols).find(
      (s) => s.filePath === 'src/services/pricingEngine.ts' && s.name === 'calculateOrderTotal',
    );
    expect(pricingFn).toBeDefined();
    expect(pricingFn!.cyclomaticComplexity).toBe(26);
    expect(pricingFn!.cyclomaticComplexity).toBeGreaterThanOrEqual(15);
    expect(result.files['src/services/pricingEngine.ts']?.maxFunctionComplexity).toBe(26);
  });

  it('parses py-service with from app... resolution, FastAPI routes, __main__ entry point, externalDeps, and CC >= 15', async () => {
    const rawFiles = toRawFiles(PY_SERVICE_SAMPLE.files);
    const result = await parseRepositoryFiles(rawFiles, { wasmOptions });

    expect(result.frameworksDetected).toEqual(expect.arrayContaining(['FastAPI', 'Pydantic']));
    expect(result.externalDeps).toContain('fastapi');

    // Python from app... resolution
    expect(result.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fromPath: 'app/main.py',
          toPath: 'app/auth/tokens.py',
          importedSymbols: ['verify_bearer_token'],
          isTypeOnly: false,
        }),
        expect.objectContaining({
          fromPath: 'app/main.py',
          toPath: 'app/db/queries.py',
          importedSymbols: ['fetch_user_profile'],
        }),
        expect.objectContaining({
          fromPath: 'app/services/cart.py',
          toPath: 'app/services/inventory.py',
        }),
        expect.objectContaining({
          fromPath: 'app/services/inventory.py',
          toPath: 'app/services/pricing.py',
        }),
        expect.objectContaining({
          fromPath: 'app/services/pricing.py',
          toPath: 'app/services/cart.py',
        }),
      ]),
    );

    // Entry point & FastAPI routes
    expect(result.files['app/main.py']?.isEntryPoint).toBe(true);
    expect(result.files['tests/test_auth.py']?.isTestFile).toBe(true);
    const routeSymbols = Object.values(result.symbols).filter(
      (s) => s.filePath === 'app/main.py' && s.kind === 'route',
    );
    expect(routeSymbols.map((r) => r.name)).toEqual(
      expect.arrayContaining(['GET /health', 'POST /checkout']),
    );

    // High cyclomatic complexity >= 15 (compute_cart_total in py-service pricing.py)
    const pricingFn = Object.values(result.symbols).find(
      (s) => s.filePath === 'app/services/pricing.py' && s.name === 'compute_cart_total',
    );
    expect(pricingFn).toBeDefined();
    expect(pricingFn!.cyclomaticComplexity).toBe(25);
    expect(pricingFn!.cyclomaticComplexity).toBeGreaterThanOrEqual(15);
    expect(pricingFn!.docstring).toContain('high cyclomatic complexity');
  });

  it('extracts React components, classes with parentSymbolId methods, enums, routes, dynamic imports, require(), and shebangs', async () => {
    const source = `#!/usr/bin/env node
import express from 'express';
import { createRoot } from 'react-dom/client';
import { type UserId, formatName } from './helpers';
const fs = require('node:fs');

/** Greeting component */
export function HelloCard(props: { name: string }) {
  return <div className="card">{formatName(props.name)}</div>;
}

export const Badge = ({ label }: { label: string }) => <span>{label}</span>;

export enum Role {
  Admin = 'admin',
  Member = 'member',
}

export type AliasId = UserId;

export class AuthService {
  /** Verifies key */
  async verify(token: string | null): Promise<boolean> {
    const mod = await import('./dynamicMod');
    return Boolean(mod && (token ?? ''));
  }
}

const app = express();
app.get('/api/users', (_req, res) => {
  res.json([]);
});
app.listen(3000);
createRoot(document.getElementById('root')!);
void fs;
`;
    const tree = await parseSourceWithTreeSitter(source, 'tsx', wasmOptions);
    try {
      const extracted = extractTypeScriptAst('src/App.tsx', source, tree, 'tsx');
      expect(extracted.isEntryPoint).toBe(true);

      const hello = extracted.symbols.find((s) => s.name === 'HelloCard');
      expect(hello?.kind).toBe('component');
      expect(hello?.exported).toBe(true);
      expect(hello?.docstring).toBe('Greeting component');

      const badge = extracted.symbols.find((s) => s.name === 'Badge');
      expect(badge?.kind).toBe('component');

      const role = extracted.symbols.find((s) => s.name === 'Role');
      expect(role?.kind).toBe('enum');

      const alias = extracted.symbols.find((s) => s.name === 'AliasId');
      expect(alias?.kind).toBe('type');

      const cls = extracted.symbols.find((s) => s.name === 'AuthService');
      const method = extracted.symbols.find((s) => s.name === 'verify');
      expect(cls?.kind).toBe('class');
      expect(method?.kind).toBe('method');
      expect(method?.parentSymbolId).toBe(cls?.id);
      expect(method?.cyclomaticComplexity).toBe(3); // 1 + && + ??

      const route = extracted.symbols.find((s) => s.kind === 'route');
      expect(route?.name).toBe('GET /api/users');

      expect(extracted.imports.map((i) => i.specifier)).toEqual(
        expect.arrayContaining(['express', 'react-dom/client', './helpers', 'node:fs', './dynamicMod']),
      );
      const helpersImport = extracted.imports.find((i) => i.specifier === './helpers');
      expect(helpersImport?.isTypeOnly).toBe(false);
    } finally {
      tree.delete();
    }
  });

  it('extracts Python classes, decorated methods, __all__, constants, and router routes', async () => {
    const source = `"""Module doc."""
import os
from .utils import clean_text

__all__ = ["UserService", "MAX_RETRIES"]

MAX_RETRIES = 3

class UserService:
    """Handles users."""

    @staticmethod
    def normalize(value: str) -> str:
        """Trims text."""
        return clean_text(value) if value else ""

@router.post("/users")
async def create_user(name: str) -> dict[str, str]:
    return {"name": name}

def _private_helper() -> None:
    os.getcwd()
`;
    const tree = await parseSourceWithTreeSitter(source, 'python', wasmOptions);
    try {
      const extracted = extractPythonAst('app/users.py', source, tree);
      expect(extracted.exportNames).toEqual(expect.arrayContaining(['UserService', 'MAX_RETRIES']));
      expect(extracted.exportNames).not.toContain('_private_helper');

      const cls = extracted.symbols.find((s) => s.name === 'UserService');
      const method = extracted.symbols.find((s) => s.name === 'normalize');
      expect(cls?.kind).toBe('class');
      expect(cls?.exported).toBe(true);
      expect(method?.kind).toBe('method');
      expect(method?.parentSymbolId).toBe(cls?.id);
      expect(method?.docstring).toBe('Trims text.');
      expect(method?.cyclomaticComplexity).toBe(2);

      const route = extracted.symbols.find((s) => s.kind === 'route');
      expect(route?.name).toBe('POST /users');
      expect(extracted.isEntryPoint).toBe(true);

      const priv = extracted.symbols.find((s) => s.name === '_private_helper');
      expect(priv?.exported).toBe(false);

      expect(extracted.imports).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ specifier: 'os', relativeLevel: 0 }),
          expect.objectContaining({ specifier: 'utils', relativeLevel: 1, importedSymbols: ['clean_text'] }),
        ]),
      );
    } finally {
      tree.delete();
    }
  });

  it('reuses cached IndexedFile and CodeSymbol records on unchanged files without invoking WASM parser', async () => {
    const rawFiles = toRawFiles(MINI_API_SAMPLE.files);
    const first = await parseRepositoryFiles(rawFiles, { wasmOptions });

    const previousIndex: RepoIndex = {
      repoId: 'mini-api',
      name: 'mini-api',
      rootFingerprint: 'fp-1',
      indexedAt: 1,
      totalFiles: Object.keys(first.files).length,
      totalLines: 0,
      languageCounts: first.languageCounts,
      frameworksDetected: first.frameworksDetected,
      files: first.files,
      symbols: first.symbols,
      edges: first.edges,
      circularCycles: [],
      subsystems: [],
      preScanFindings: [],
      externalDeps: first.externalDeps,
    };

    const parseSpy = vi.fn(parseSourceWithTreeSitter);
    const second = await parseRepositoryFiles(rawFiles, {
      wasmOptions,
      previousIndex,
      parseSource: parseSpy,
    });

    expect(parseSpy).not.toHaveBeenCalled();
    expect(second.reusedFiles).toBe(rawFiles.length);
    expect(second.reparsedFiles).toBe(0);
    expect(second.edges).toEqual(first.edges);
    expect(second.symbols).toEqual(first.symbols);

    // Modify one file and ensure only that file is reparsed
    const modifiedFiles = rawFiles.map((f) =>
      f.path === 'src/utils/legacy.ts'
        ? { ...f, content: `${f.content}\nexport const extraFlag = true;\n`, sizeBytes: f.sizeBytes + 32 }
        : f,
    );
    const third = await parseRepositoryFiles(modifiedFiles, {
      wasmOptions,
      previousIndex,
      parseSource: parseSpy,
    });

    expect(parseSpy).toHaveBeenCalledTimes(1);
    expect(third.reparsedFiles).toBe(1);
    expect(third.reusedFiles).toBe(rawFiles.length - 1);
    expect(third.files['src/utils/legacy.ts']?.exportNames).toContain('extraFlag');
  });

  it('tracks external package imports from package.json and reports progress events', async () => {
    const files: RawRepoFile[] = [
      {
        path: 'package.json',
        content: JSON.stringify({ dependencies: { express: '^4.21.0' } }),
        sizeBytes: 50,
      },
      {
        path: 'src/server.ts',
        content: `import express from 'express';\nconst app = express();\napp.listen(8080);\n`,
        sizeBytes: 80,
      },
    ];
    const progressStages: string[] = [];
    const result = await parseRepositoryFiles(files, {
      wasmOptions,
      onProgress: (p) => progressStages.push(p.stage),
    });

    expect(result.externalDeps).toEqual(['express']);
    expect(result.files['src/server.ts']?.isEntryPoint).toBe(true);
    expect(progressStages).toEqual(expect.arrayContaining(['wasm_load', 'parsing', 'done']));
  });

  it('handles JSX, barrel re-exports, inline type-only imports, and Next.js route handlers without nested arrow noise', async () => {
    const files: RawRepoFile[] = [
      {
        path: 'src/components/Panel.jsx',
        content: `import { type Foo, type Bar } from './types';
export function Panel() {
  const inner = () => 1;
  return <section>{inner()}</section>;
}
void Foo;
void Bar;
`,
        sizeBytes: 140,
      },
      {
        path: 'src/components/types.ts',
        content: `export type Foo = string;\nexport type Bar = number;\n`,
        sizeBytes: 52,
      },
      {
        path: 'src/components/index.ts',
        content: `export { Panel } from './Panel';\nexport type { Foo } from './types';\n`,
        sizeBytes: 72,
      },
      {
        path: 'src/app/api/health/route.ts',
        content: `export async function GET(): Promise<Response> {\n  return new Response('ok');\n}\n`,
        sizeBytes: 78,
      },
    ];
    const result = await parseRepositoryFiles(files, { wasmOptions });

    const panelSymbols = Object.values(result.symbols).filter(
      (s) => s.filePath === 'src/components/Panel.jsx',
    );
    expect(panelSymbols.map((s) => `${s.kind}:${s.name}`)).toEqual(['component:Panel']);

    const panelToTypes = result.edges.find(
      (e) => e.fromPath === 'src/components/Panel.jsx' && e.toPath === 'src/components/types.ts',
    );
    expect(panelToTypes).toMatchObject({ isTypeOnly: true, importedSymbols: ['Bar', 'Foo'] });

    const barrelToTypes = result.edges.find(
      (e) => e.fromPath === 'src/components/index.ts' && e.toPath === 'src/components/types.ts',
    );
    expect(barrelToTypes).toMatchObject({ isTypeOnly: true, importedSymbols: ['Foo'] });

    const barrelToPanel = result.edges.find(
      (e) => e.fromPath === 'src/components/index.ts' && e.toPath === 'src/components/Panel.jsx',
    );
    expect(barrelToPanel).toMatchObject({ isTypeOnly: false, importedSymbols: ['Panel'] });

    const routeSym = Object.values(result.symbols).find(
      (s) => s.filePath === 'src/app/api/health/route.ts',
    );
    expect(routeSym?.kind).toBe('route');
    expect(result.files['src/app/api/health/route.ts']?.isEntryPoint).toBe(true);
  });

  it('drops stale edges and externalDeps when files are removed during incremental re-parse', async () => {
    const initialFiles: RawRepoFile[] = [
      {
        path: 'src/a.ts',
        content: `import { helper } from './b';\nexport const run = () => helper();\n`,
        sizeBytes: 64,
      },
      {
        path: 'src/b.ts',
        content: `import chalk from 'chalk';\nexport const helper = () => chalk;\n`,
        sizeBytes: 64,
      },
    ];
    const first = await parseRepositoryFiles(initialFiles, { wasmOptions });
    const previousIndex: RepoIndex = {
      repoId: 'r1',
      name: 'r1',
      rootFingerprint: 'fp',
      indexedAt: 1,
      totalFiles: 2,
      totalLines: 4,
      languageCounts: first.languageCounts,
      frameworksDetected: first.frameworksDetected,
      files: first.files,
      symbols: first.symbols,
      edges: first.edges,
      circularCycles: [],
      subsystems: [],
      preScanFindings: [],
      externalDeps: first.externalDeps,
    };

    const parseSpy = vi.fn(parseSourceWithTreeSitter);
    const second = await parseRepositoryFiles([initialFiles[0]!], {
      wasmOptions,
      previousIndex,
      unchangedShas: { 'src/a.ts': first.files['src/a.ts']!.sha256 },
      parseSource: parseSpy,
    });

    expect(parseSpy).not.toHaveBeenCalled();
    expect(second.reusedFiles).toBe(1);
    expect(second.reparsedFiles).toBe(0);
    expect(second.edges).toEqual([]);
    expect(second.externalDeps).toEqual([]);
  });

  it('preserves isTypeOnly, importedSymbols, Python relative imports, and AST-only frameworks on incremental re-sync', async () => {
    const initialFiles: RawRepoFile[] = [
      {
        path: 'src/a.ts',
        content: `import express from 'express';\nimport type { Foo } from './b';\nexport type UseFoo = Foo;\nexport const app = express();\n`,
        sizeBytes: 112,
      },
      {
        path: 'app/main.py',
        content: `from fastapi import FastAPI\nfrom . import helper\napp = FastAPI()\n`,
        sizeBytes: 66,
      },
      {
        path: 'src/other.ts',
        content: `export const v = 1;\n`,
        sizeBytes: 20,
      },
    ];
    const first = await parseRepositoryFiles(initialFiles, { wasmOptions });
    expect(first.frameworksDetected).toEqual(expect.arrayContaining(['Express', 'FastAPI']));

    const previousIndex: RepoIndex = {
      repoId: 'r2',
      name: 'r2',
      rootFingerprint: 'fp2',
      indexedAt: 1,
      totalFiles: 3,
      totalLines: 10,
      languageCounts: first.languageCounts,
      frameworksDetected: first.frameworksDetected,
      files: first.files,
      symbols: first.symbols,
      edges: first.edges,
      circularCycles: [],
      subsystems: [],
      preScanFindings: [],
      externalDeps: first.externalDeps,
    };

    const nextFiles: RawRepoFile[] = [
      initialFiles[0]!,
      initialFiles[1]!,
      {
        path: 'src/b.ts',
        content: `export interface Foo { id: string }\n`,
        sizeBytes: 36,
      },
      {
        path: 'app/helper.py',
        content: `def ping() -> str:\n    return "pong"\n`,
        sizeBytes: 38,
      },
      {
        path: 'src/other.ts',
        content: `export const v = 2;\n`,
        sizeBytes: 20,
      },
    ];

    const second = await parseRepositoryFiles(nextFiles, {
      wasmOptions,
      previousIndex,
      unchangedShas: {
        'src/a.ts': first.files['src/a.ts']!.sha256,
        'app/main.py': first.files['app/main.py']!.sha256,
      },
    });

    const aToB = second.edges.find((e) => e.fromPath === 'src/a.ts' && e.toPath === 'src/b.ts');
    expect(aToB).toMatchObject({ isTypeOnly: true, importedSymbols: ['Foo'] });

    const mainToHelper = second.edges.find(
      (e) => e.fromPath === 'app/main.py' && e.toPath === 'app/helper.py',
    );
    expect(mainToHelper).toMatchObject({ isTypeOnly: false, importedSymbols: ['helper'] });

    // AST-only frameworks from reused files remain present when another file is edited.
    expect(second.frameworksDetected).toEqual(expect.arrayContaining(['Express', 'FastAPI']));
  });
});
