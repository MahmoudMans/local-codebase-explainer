import { describe, expect, it } from 'vitest';
import { getSampleRepo } from '@/samples';
import { detectMonorepoPackages } from './monorepo';

describe('detectMonorepoPackages', () => {
  it('returns empty list for single-package sample repos', () => {
    const miniApi = getSampleRepo('mini-api');
    const pyService = getSampleRepo('py-service');
    if (!miniApi || !pyService) {
      throw new Error('sample repos missing');
    }
    expect(detectMonorepoPackages(miniApi.files)).toEqual([]);
    expect(detectMonorepoPackages(pyService.files)).toEqual([]);
  });

  it('detects pnpm-workspace.yaml packages and respects exclusions', () => {
    const packages = detectMonorepoPackages([
      {
        path: 'pnpm-workspace.yaml',
        content: `packages:\n  - 'packages/*'\n  - "apps/*"\n  - '!packages/legacy'\n`,
      },
      { path: 'packages/core/package.json', content: '{"name":"@acme/core"}' },
      { path: 'packages/legacy/package.json', content: '{"name":"@acme/legacy"}' },
      { path: 'apps/web/package.json', content: '{"name":"@acme/web"}' },
    ]);

    expect(packages).toEqual([
      {
        id: 'apps/web',
        name: '@acme/web',
        rootPath: 'apps/web',
        kind: 'node',
        manifestPath: 'apps/web/package.json',
      },
      {
        id: 'packages/core',
        name: '@acme/core',
        rootPath: 'packages/core',
        kind: 'node',
        manifestPath: 'packages/core/package.json',
      },
    ]);
  });

  it('detects package.json workspaces in both array and object forms', () => {
    const arrayPkgs = detectMonorepoPackages([
      { path: 'package.json', content: JSON.stringify({ workspaces: ['libs/*'] }) },
      { path: 'libs/math/package.json', content: JSON.stringify({ name: 'math-lib' }) },
      { path: 'libs/http/package.json', content: JSON.stringify({ name: 'http-lib' }) },
    ]);
    expect(arrayPkgs.map((p) => p.name)).toEqual(['http-lib', 'math-lib']);

    const objectPkgs = detectMonorepoPackages([
      {
        path: 'package.json',
        content: JSON.stringify({ workspaces: { packages: ['services/*'] } }),
      },
      { path: 'services/api/package.json', content: JSON.stringify({ name: 'svc-api' }) },
    ]);
    expect(objectPkgs).toEqual([
      {
        id: 'services/api',
        name: 'svc-api',
        rootPath: 'services/api',
        kind: 'node',
        manifestPath: 'services/api/package.json',
      },
    ]);
  });

  it('detects Cargo.toml workspace members and excludes', () => {
    const packages = detectMonorepoPackages([
      {
        path: 'Cargo.toml',
        content: `[workspace]\nmembers = [\n  "crates/core",\n  "crates/*", # glob\n]\nexclude = ["crates/old"]\n`,
      },
      {
        path: 'crates/core/Cargo.toml',
        content: `[package]\nname = "acme-core"\nversion = "0.1.0"\n`,
      },
      {
        path: 'crates/cli/Cargo.toml',
        content: `[package]\nname = "acme-cli"\nversion = "0.1.0"\n`,
      },
      {
        path: 'crates/old/Cargo.toml',
        content: `[package]\nname = "acme-old"\nversion = "0.1.0"\n`,
      },
    ]);

    expect(packages).toEqual([
      {
        id: 'crates/cli',
        name: 'acme-cli',
        rootPath: 'crates/cli',
        kind: 'rust',
        manifestPath: 'crates/cli/Cargo.toml',
      },
      {
        id: 'crates/core',
        name: 'acme-core',
        rootPath: 'crates/core',
        kind: 'rust',
        manifestPath: 'crates/core/Cargo.toml',
      },
    ]);
  });

  it('detects Go multi-module workspaces via go.mod and go.work', () => {
    const packages = detectMonorepoPackages([
      { path: 'go.work', content: 'go 1.23\n\nuse (\n  ./services/auth\n  ./services/orders\n)\n' },
      { path: 'services/auth/go.mod', content: 'module example.com/acme/auth\n\ngo 1.23\n' },
      { path: 'services/orders/go.mod', content: 'module example.com/acme/orders\n\ngo 1.23\n' },
    ]);

    expect(packages).toEqual([
      {
        id: 'services/auth',
        name: 'example.com/acme/auth',
        rootPath: 'services/auth',
        kind: 'go',
        manifestPath: 'services/auth/go.mod',
      },
      {
        id: 'services/orders',
        name: 'example.com/acme/orders',
        rootPath: 'services/orders',
        kind: 'go',
        manifestPath: 'services/orders/go.mod',
      },
    ]);

    const singleUse = detectMonorepoPackages([
      { path: 'go.work', content: 'go 1.23\n\nuse ./services/auth // single directive\n' },
      { path: 'services/auth/go.mod', content: 'module example.com/acme/auth\n' },
      { path: 'services/unused/go.mod', content: 'module example.com/acme/unused\n' },
    ]);
    expect(singleUse.map((p) => p.id)).toEqual(['services/auth']);
  });

  it('detects Python subpackages via sub-pyproject.toml and sibling __init__.py roots', () => {
    const byManifest = detectMonorepoPackages([
      {
        path: 'services/auth/pyproject.toml',
        content: '[project]\nname = "auth-svc"\n',
      },
      {
        path: 'services/billing/pyproject.toml',
        content: '[project]\nname = "billing-svc"\n',
      },
    ]);
    expect(byManifest.map((p) => ({ id: p.id, name: p.name, kind: p.kind }))).toEqual([
      { id: 'services/auth', name: 'auth-svc', kind: 'python' },
      { id: 'services/billing', name: 'billing-svc', kind: 'python' },
    ]);

    const byInit = detectMonorepoPackages([
      { path: 'services/api/__init__.py', content: '' },
      { path: 'services/api/routes/__init__.py', content: '' },
      { path: 'services/worker/__init__.py', content: '' },
    ]);
    expect(byInit.map((p) => ({ id: p.id, name: p.name, kind: p.kind }))).toEqual([
      { id: 'services/api', name: 'api', kind: 'python' },
      { id: 'services/worker', name: 'worker', kind: 'python' },
    ]);
  });
});
