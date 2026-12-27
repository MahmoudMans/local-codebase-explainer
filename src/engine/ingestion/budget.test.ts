import { describe, expect, it } from 'vitest';
import { getSampleRepo } from '@/samples';
import type { RawRepoFile } from '@/types';
import { estimateIndexBudget, filterRepoFiles } from './budget';

function toRawFiles(items: ReadonlyArray<{ path: string; content: string }>): RawRepoFile[] {
  const enc = new TextEncoder();
  return items.map((item) => ({
    path: item.path,
    content: item.content,
    sizeBytes: enc.encode(item.content).byteLength,
  }));
}

describe('estimateIndexBudget and filterRepoFiles', () => {
  it('reacts dynamically to skipTests, skipGenerated, and maxFileSizeKb', () => {
    const miniApi = getSampleRepo('mini-api');
    if (!miniApi) {
      throw new Error('mini-api sample missing');
    }
    const files = toRawFiles([
      ...miniApi.files,
      { path: 'src/generated/client.ts', content: '// @generated\nexport const g = 1;\n' },
      { path: 'src/big.ts', content: 'export const line = "hello world";\n'.repeat(120) },
      { path: 'node_modules/express/index.js', content: 'module.exports = {};' },
      { path: 'package-lock.json', content: '{}' },
      { path: 'src/components/View.test.tsx', content: 'export const View = () => <div />;\n' },
    ]);

    const all = estimateIndexBudget(files, {
      skipTests: false,
      skipGenerated: false,
      maxFileSizeKb: 512,
    });
    expect(all.totalFiles).toBe(files.length);
    expect(all.skippedDirs).toContain('node_modules');
    expect(all.wasmGrammarsNeeded).toContain('tsx');
    expect(all.wasmGrammarsNeeded).toContain('typescript');
    expect(all.largestFiles[0]?.path).toBe('src/big.ts');
    expect(all.estimatedLoc).toBeGreaterThan(0);
    expect(all.estimatedParseTimeMs).toBeGreaterThan(0);

    const filtered = estimateIndexBudget(files, {
      skipTests: true,
      skipGenerated: true,
      maxFileSizeKb: 2,
    });
    expect(filtered.includedFiles).toBeLessThan(all.includedFiles);
    expect(filtered.skippedFiles).toBeGreaterThan(all.skippedFiles);
    expect(filtered.estimatedLoc).toBeLessThan(all.estimatedLoc);
    expect(filtered.estimatedParseTimeMs).toBeLessThan(all.estimatedParseTimeMs);
    expect(filtered.wasmGrammarsNeeded).not.toContain('tsx');
    expect(filtered.largestFiles.some((f) => f.path === 'src/big.ts')).toBe(false);

    const { skipped } = filterRepoFiles(files, {
      skipTests: true,
      skipGenerated: true,
      maxFileSizeKb: 2,
    });
    expect(skipped.find((s) => s.path === 'src/generated/client.ts')?.reason).toBe('generated');
    expect(skipped.find((s) => s.path === 'src/big.ts')?.reason).toBe('too_large');
    expect(skipped.find((s) => s.path === 'src/__tests__/jwt.test.ts')?.reason).toBe('test_file');
    expect(skipped.find((s) => s.path === 'package-lock.json')?.reason).toBe('lockfile');
  });

  it('scopes budget to selectedPackages while keeping full monorepoPackages list', () => {
    const files = toRawFiles([
      { path: 'pnpm-workspace.yaml', content: 'packages:\n  - packages/*\n' },
      { path: 'packages/web/package.json', content: '{"name":"web"}' },
      { path: 'packages/web/src/App.tsx', content: 'export const App = () => null;\n' },
      { path: 'packages/api/package.json', content: '{"name":"api"}' },
      { path: 'packages/api/src/index.ts', content: 'export const ok = true;\n' },
    ]);

    const est = estimateIndexBudget(files, { selectedPackages: ['packages/api'] });
    expect(est.monorepoPackages.map((p) => p.id)).toEqual(['packages/api', 'packages/web']);
    expect(est.wasmGrammarsNeeded).toEqual(['typescript']);
    expect(est.largestFiles.every((f) => f.path.startsWith('packages/api/'))).toBe(true);
    expect(est.includedFiles).toBe(2);
  });

  it('returns zero parse time when no files are included', () => {
    const files = toRawFiles([{ path: 'node_modules/a/index.js', content: 'export default 1;' }]);
    const est = estimateIndexBudget(files);
    expect(est.includedFiles).toBe(0);
    expect(est.skippedFiles).toBe(1);
    expect(est.estimatedParseTimeMs).toBe(0);
    expect(est.wasmGrammarsNeeded).toEqual([]);
  });
});
