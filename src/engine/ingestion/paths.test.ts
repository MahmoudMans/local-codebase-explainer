import { describe, expect, it } from 'vitest';
import { normalizeRepoPath, stripCommonRootFolder } from './paths';

describe('normalizeRepoPath', () => {
  it('normalizes separators, leading ./, duplicate slashes, and interior dots', () => {
    expect(normalizeRepoPath('./src/auth/jwt.ts')).toBe('src/auth/jwt.ts');
    expect(normalizeRepoPath('././src/./index.ts')).toBe('src/index.ts');
    expect(normalizeRepoPath('src//routes///login.ts')).toBe('src/routes/login.ts');
    expect(normalizeRepoPath('src\\auth\\jwt.ts')).toBe('src/auth/jwt.ts');
    expect(normalizeRepoPath('src/utils/')).toBe('src/utils');
  });

  it('rejects parent directory traversal segments', () => {
    expect(() => normalizeRepoPath('../secret.txt')).toThrow(/traversal|\.\./i);
    expect(() => normalizeRepoPath('src/../etc/passwd')).toThrow(/traversal|\.\./i);
    expect(() => normalizeRepoPath('a/b/..')).toThrow(/traversal|\.\./i);
    expect(() => normalizeRepoPath('src\\..\\secret.ts')).toThrow(/traversal|\.\./i);
  });

  it('rejects absolute leading /, Windows drive letters, null bytes, and empty paths', () => {
    expect(() => normalizeRepoPath('/etc/passwd')).toThrow(/absolute/i);
    expect(() => normalizeRepoPath('/src/index.ts')).toThrow(/absolute/i);
    expect(() => normalizeRepoPath('\\\\server\\share\\file.ts')).toThrow(/absolute/i);
    expect(() => normalizeRepoPath('/')).toThrow(/absolute/i);
    expect(() => normalizeRepoPath('C:\\Windows\\System32\\cmd.exe')).toThrow(/drive|absolute/i);
    expect(() => normalizeRepoPath('c:/repo/src/index.ts')).toThrow(/drive|absolute/i);
    expect(() => normalizeRepoPath('src/file\0.ts')).toThrow(/null/i);
    expect(() => normalizeRepoPath('')).toThrow(/empty/i);
    expect(() => normalizeRepoPath('./')).toThrow(/empty/i);
  });
});

describe('stripCommonRootFolder', () => {
  it('strips a single wrapping archive root folder', () => {
    const input = [
      'my-repo-main/package.json',
      'my-repo-main/src/index.ts',
      'my-repo-main/src/auth/jwt.ts',
    ];
    expect(stripCommonRootFolder(input)).toEqual([
      'package.json',
      'src/index.ts',
      'src/auth/jwt.ts',
    ]);
  });

  it('strips a wrapping folder named like a source dir when it directly contains a root manifest', () => {
    const input = ['app/package.json', 'app/src/index.ts'];
    expect(stripCommonRootFolder(input)).toEqual(['package.json', 'src/index.ts']);
  });

  it('preserves standard source directory prefixes when no root manifest is inside', () => {
    const tsInput = ['src/index.ts', 'src/utils/helper.ts'];
    expect(stripCommonRootFolder(tsInput)).toEqual(['src/index.ts', 'src/utils/helper.ts']);

    const pyInput = ['app/main.py', 'app/db/queries.py'];
    expect(stripCommonRootFolder(pyInput)).toEqual(['app/main.py', 'app/db/queries.py']);
  });

  it('preserves paths when entries sit at root or span multiple top-level folders', () => {
    expect(stripCommonRootFolder(['package.json', 'src/index.ts'])).toEqual([
      'package.json',
      'src/index.ts',
    ]);
    expect(stripCommonRootFolder(['README.md'])).toEqual(['README.md']);
    expect(stripCommonRootFolder([])).toEqual([]);
  });
});
