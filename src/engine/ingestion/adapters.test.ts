import { strToU8, zipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
import {
  ingestDirectoryHandle,
  ingestSampleRepo,
  ingestSnippet,
  ingestZipArchive,
  type ReadOnlyDirectoryHandle,
  type ReadOnlyFileHandle,
} from './adapters';

function makeMockFile(name: string, content: string | Uint8Array, lastModified = 100): ReadOnlyFileHandle {
  const bytes = typeof content === 'string' ? strToU8(content) : content;
  return {
    kind: 'file',
    name,
    getFile: async () =>
      ({
        size: bytes.byteLength,
        lastModified,
        arrayBuffer: async () =>
          bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
      }) as File,
  };
}

function makeMockDir(
  name: string,
  entries: Array<ReadOnlyDirectoryHandle | ReadOnlyFileHandle>,
): ReadOnlyDirectoryHandle & { valuesSpy: ReturnType<typeof vi.fn> } {
  const valuesSpy = vi.fn(async function* () {
    for (const entry of entries) {
      yield entry;
    }
  });
  return {
    kind: 'directory',
    name,
    values: valuesSpy,
    valuesSpy,
  };
}

describe('ingestion adapters', () => {
  it('walks a mocked read-only FileSystemDirectoryHandle and skips ignored dirs before descending', async () => {
    const nodeModulesDir = makeMockDir('node_modules', [
      makeMockFile('index.js', 'module.exports = 1;'),
    ]);
    const srcDir = makeMockDir('src', [
      makeMockFile('index.ts', 'export const hello = "world";\n'),
      makeMockFile('ignored.log', 'debug noise\n'),
      makeMockFile('bin.dat', new Uint8Array([0x01, 0x00, 0x02])),
    ]);
    const rootDir = makeMockDir('demo-repo', [
      makeMockFile('.gitignore', '*.log\n'),
      makeMockFile('package-lock.json', '{}'),
      makeMockFile('README.md', '# Demo\n'),
      nodeModulesDir,
      srcDir,
    ]);

    const result = await ingestDirectoryHandle(rootDir);
    expect(result.name).toBe('demo-repo');
    expect(nodeModulesDir.valuesSpy).not.toHaveBeenCalled();
    expect(result.files.map((f) => f.path).sort()).toEqual(['README.md', 'src/index.ts']);
    expect(result.skippedDirs).toContain('node_modules');
    expect(result.skippedFiles.find((s) => s.path === 'src/ignored.log')?.reason).toBe('gitignore');
    expect(result.skippedFiles.find((s) => s.path === 'src/bin.dat')?.reason).toBe('binary');
    expect(result.skippedFiles.find((s) => s.path === 'package-lock.json')?.reason).toBe(
      'lockfile',
    );
    expect(result.rootFingerprint).toMatch(/^[a-f0-9]{64}$/);
  });

  it('extracts real fflate ZIP archives, strips common root, skips noise/traversal/oversized pre-decompression', async () => {
    const oversized = strToU8(`export const huge = "${'x'.repeat(4000)}";\n`);
    const zipBytes = zipSync({
      'my-repo-main/.gitignore': strToU8('*.tmp\n'),
      'my-repo-main/package.json': strToU8('{"name":"zip-repo"}\n'),
      'my-repo-main/src/index.ts': strToU8('export const ok = 1;\n'),
      'my-repo-main/src/scratch.tmp': strToU8('temp\n'),
      'my-repo-main/src/oversized.ts': oversized,
      'my-repo-main/app/main.py': strToU8('print("hi")\n'),
      'my-repo-main/node_modules/pkg/index.js': strToU8('module.exports = {};\n'),
      'my-repo-main/assets/logo.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]),
      'my-repo-main/src/null.txt': new Uint8Array([0x41, 0x00, 0x42]),
      'my-repo-main/package-lock.json': strToU8('{}'),
      '../evil.ts': strToU8('export const bad = true;\n'),
      '/etc/passwd': strToU8('root:x:0:0::/root:/bin/sh\n'),
    });

    const result = await ingestZipArchive(zipBytes, 'my-repo-main.zip', {
      maxFileSizeKb: 2,
    });

    expect(result.name).toBe('my-repo-main');
    expect(result.files.map((f) => f.path).sort()).toEqual([
      'app/main.py',
      'package.json',
      'src/index.ts',
    ]);
    expect(result.skippedDirs).toContain('node_modules');
    expect(result.skippedFiles.find((s) => s.path === 'src/oversized.ts')?.reason).toBe(
      'too_large',
    );
    expect(result.skippedFiles.find((s) => s.path === 'assets/logo.png')?.reason).toBe('binary');
    expect(result.skippedFiles.find((s) => s.path === 'src/null.txt')?.reason).toBe('binary');
    expect(result.skippedFiles.find((s) => s.path === 'src/scratch.tmp')?.reason).toBe('gitignore');
    expect(result.skippedFiles.find((s) => s.path === '../evil.ts')?.reason).toBe('unsafe_path');
    expect(result.skippedFiles.find((s) => s.path === '/etc/passwd')?.reason).toBe('unsafe_path');
    expect(result.budget.wasmGrammarsNeeded).toEqual(['python', 'typescript']);
  });

  it('skips ignored dirs and oversized entries in pre-decompression filter before counting against cap', async () => {
    const zipBytes = zipSync({
      'repo/src/ok.ts': strToU8('export const ok = true;\n'),
      'repo/node_modules/bad/index.js': strToU8('module.exports = 1;\n'.repeat(10)),
      'repo/src/huge.ts': strToU8('x'.repeat(4000)),
    });
    const result = await ingestZipArchive(zipBytes, 'repo.zip', {
      maxFileSizeKb: 2,
      maxTotalUncompressedBytes: 100,
    });
    expect(result.files.map((f) => f.path)).toEqual(['src/ok.ts']);
    expect(result.skippedDirs).toEqual(['node_modules']);
    expect(result.skippedFiles.map((s) => ({ path: s.path, reason: s.reason }))).toEqual([
      { path: 'node_modules/bad/index.js', reason: 'ignored_dir' },
      { path: 'src/huge.ts', reason: 'too_large' },
    ]);
  });

  it('rejects ZIP archives exceeding maxTotalUncompressedBytes (zip-bomb guard)', async () => {
    const zipBytes = zipSync({
      'repo/a.ts': strToU8('a'.repeat(5000)),
      'repo/b.ts': strToU8('b'.repeat(5000)),
    });

    await expect(
      ingestZipArchive(zipBytes, 'bomb.zip', { maxTotalUncompressedBytes: 6000 }),
    ).rejects.toThrow(/uncompressed|zip.?bomb|limit/i);
  });

  it('ingests snippets and rejects binary snippet content', async () => {
    const result = await ingestSnippet('export function add(a: number, b: number) { return a + b; }\n');
    expect(result.files).toHaveLength(1);
    expect(result.files[0]?.path).toBe('snippet.ts');
    expect(result.repoId).toMatch(/^snippet-/);

    const custom = await ingestSnippet('def hello(): pass\n', 'src/hello.py');
    expect(custom.files[0]?.path).toBe('src/hello.py');
    expect(custom.budget.wasmGrammarsNeeded).toEqual(['python']);

    await expect(ingestSnippet('bad\0binary', 'bad.ts')).rejects.toThrow(/binary/i);
  });

  it('ingests built-in sample repos mini-api and py-service and respects filter options', async () => {
    const miniApi = await ingestSampleRepo('mini-api');
    expect(miniApi.repoId).toBe('sample:mini-api');
    expect(miniApi.files.length).toBe(15);

    const miniApiNoTests = await ingestSampleRepo('mini-api', { skipTests: true });
    expect(miniApiNoTests.files.length).toBe(14);
    expect(miniApiNoTests.files.some((f) => f.path === 'src/__tests__/jwt.test.ts')).toBe(false);

    const pyService = await ingestSampleRepo('py-service');
    expect(pyService.repoId).toBe('sample:py-service');
    expect(pyService.files.length).toBe(10);
    expect(pyService.budget.wasmGrammarsNeeded).toEqual(['python']);

    await expect(ingestSampleRepo('non-existent')).rejects.toThrow(/unknown sample/i);
  });
});
