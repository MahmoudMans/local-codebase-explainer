const WINDOWS_DRIVE_RE = /^[a-zA-Z]:(?:[\\/]|$)/;

const KNOWN_SOURCE_ROOTS = new Set([
  'src',
  'app',
  'lib',
  'packages',
  'apps',
  'tests',
  'test',
  '__tests__',
  'cmd',
  'internal',
  'pkg',
  'docs',
  'scripts',
  'public',
  'components',
  'pages',
  'api',
  'server',
  'client',
]);

const ROOT_MANIFEST_NAMES = new Set([
  'package.json',
  'pyproject.toml',
  'Cargo.toml',
  'go.mod',
  'go.work',
  'tsconfig.json',
  'jsconfig.json',
  'pnpm-workspace.yaml',
  '.gitignore',
  'README.md',
]);

/**
 * Normalizes a repository-relative path to POSIX format.
 * Strips leading `./`, collapses duplicate slashes, resolves `.`,
 * and strictly rejects null bytes, absolute leading `/`, Windows drive letters, and `..` traversal.
 */
export function normalizeRepoPath(raw: string): string {
  if (raw.includes('\0')) {
    throw new Error(`Invalid repository path (contains null byte): "${raw}"`);
  }

  const trimmed = raw.trim();
  if (WINDOWS_DRIVE_RE.test(trimmed)) {
    throw new Error(`Invalid repository path (Windows drive/absolute path): "${raw}"`);
  }

  const posix = trimmed.replaceAll('\\', '/').replace(/\/+/g, '/');
  if (posix.startsWith('/')) {
    throw new Error(`Invalid repository path (absolute path rejected): "${raw}"`);
  }

  const withoutLeading = posix.replace(/^(?:\.\/)+/, '');
  const withoutTrailing = withoutLeading.replace(/\/+$/, '');

  const segments = withoutTrailing.split('/').filter((segment) => segment.length > 0 && segment !== '.');

  for (const segment of segments) {
    if (segment === '..') {
      throw new Error(`Invalid repository path (path traversal rejected): "${raw}"`);
    }
  }

  if (segments.length === 0) {
    throw new Error(`Invalid repository path (empty path): "${raw}"`);
  }

  return segments.join('/');
}

/**
 * Safely returns the common wrapping root directory prefix (without trailing slash)
 * shared by all normalized paths, or `null` if paths should not be unwrapped.
 */
export function detectCommonRootFolder(paths: readonly string[]): string | null {
  if (paths.length === 0) {
    return null;
  }

  let candidateRoot: string | null = null;
  let hasRootManifest = false;

  for (const path of paths) {
    const slashIndex = path.indexOf('/');
    if (slashIndex <= 0) {
      return null;
    }

    const top = path.slice(0, slashIndex);
    if (candidateRoot === null) {
      candidateRoot = top;
    } else if (candidateRoot !== top) {
      return null;
    }

    const remainder = path.slice(slashIndex + 1);
    if (!remainder.includes('/') && ROOT_MANIFEST_NAMES.has(remainder)) {
      hasRootManifest = true;
    }
  }

  if (candidateRoot === null) {
    return null;
  }

  if (KNOWN_SOURCE_ROOTS.has(candidateRoot) && !hasRootManifest) {
    return null;
  }

  return candidateRoot;
}

/**
 * Strips a single wrapping root folder shared by all normalized paths
 * (common in GitHub/GitLab ZIP archives) while preserving bare source directories.
 */
export function stripCommonRootFolder(paths: readonly string[]): string[] {
  const root = detectCommonRootFolder(paths);
  if (!root) {
    return [...paths];
  }

  const prefix = `${root}/`;
  return paths.map((path) => (path.startsWith(prefix) ? path.slice(prefix.length) : path));
}

export function getDirname(path: string): string {
  const slashIndex = path.lastIndexOf('/');
  return slashIndex === -1 ? '' : path.slice(0, slashIndex);
}

export function getBasename(path: string): string {
  const slashIndex = path.lastIndexOf('/');
  return slashIndex === -1 ? path : path.slice(slashIndex + 1);
}

export function getExtension(path: string): string {
  const base = getBasename(path);
  const dotIndex = base.lastIndexOf('.');
  return dotIndex <= 0 ? '' : base.slice(dotIndex).toLowerCase();
}
