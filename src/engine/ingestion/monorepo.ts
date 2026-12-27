import { getIgnoredDirectorySegment, isTestFilePath } from './filters';
import { getBasename, getDirname, normalizeRepoPath } from './paths';

export interface MonorepoPackage {
  id: string;
  name: string;
  rootPath: string;
  kind: 'node' | 'rust' | 'go' | 'python';
  manifestPath: string;
}

interface ManifestFileInput {
  path: string;
  content: string;
}

function compileSimpleWorkspaceGlob(pattern: string): RegExp {
  const cleaned = pattern.replaceAll('\\', '/').replace(/^(?:\.\/|\/)+|\/+$/g, '');
  const escaped = cleaned
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '__DOUBLE_STAR__')
    .replace(/\*/g, '[^/]*')
    .replace(/__DOUBLE_STAR__/g, '.*');
  return new RegExp(`^${escaped}$`);
}

function matchesWorkspacePatterns(dirPath: string, patterns: readonly string[]): boolean {
  let matched = false;
  for (const rawPattern of patterns) {
    const trimmed = rawPattern.trim();
    if (!trimmed) {
      continue;
    }
    const isNegated = trimmed.startsWith('!');
    const body = isNegated ? trimmed.slice(1).trim() : trimmed;
    if (!body) {
      continue;
    }
    if (compileSimpleWorkspaceGlob(body).test(dirPath)) {
      matched = !isNegated;
    }
  }
  return matched;
}

function parsePnpmWorkspaceYaml(content: string): string[] {
  const patterns: string[] = [];
  let inPackages = false;

  for (const rawLine of content.split(/\r?\n/)) {
    const withoutComment = rawLine.replace(/\s+#.*$/, '').trimEnd();
    const trimmed = withoutComment.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }

    if (/^packages\s*:/.test(trimmed)) {
      inPackages = true;
      continue;
    }

    if (inPackages) {
      if (!/^\s*-\s+/.test(withoutComment)) {
        if (/^[a-zA-Z0-9_-]+\s*:/.test(trimmed)) {
          inPackages = false;
        }
        continue;
      }

      const item = trimmed
        .slice(1)
        .trim()
        .replace(/^['"]|['"]$/g, '');
      if (item) {
        patterns.push(item);
      }
    }
  }

  return patterns;
}

function safeParseJsonObject(content: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(content);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

function parsePackageJsonWorkspaces(content: string): string[] {
  const obj = safeParseJsonObject(content);
  if (!obj) {
    return [];
  }

  const workspaces = obj.workspaces;
  if (Array.isArray(workspaces)) {
    return workspaces.filter((item): item is string => typeof item === 'string');
  }
  if (workspaces && typeof workspaces === 'object' && 'packages' in workspaces) {
    const nested = (workspaces as { packages?: unknown }).packages;
    if (Array.isArray(nested)) {
      return nested.filter((item): item is string => typeof item === 'string');
    }
  }
  return [];
}

function parseTomlStringArray(sectionText: string, key: string): string[] {
  const match = new RegExp(`^\\s*${key}\\s*=\\s*\\[([\\s\\S]*?)\\]`, 'm').exec(sectionText);
  if (!match?.[1]) {
    return [];
  }

  const cleaned = match[1].replace(/#[^\n]*/g, '');
  const values: string[] = [];
  const itemRe = /["']([^"']+)["']/g;
  let itemMatch: RegExpExecArray | null;
  while ((itemMatch = itemRe.exec(cleaned)) !== null) {
    const val = itemMatch[1]?.trim();
    if (val) {
      values.push(val);
    }
  }
  return values;
}

function parseTomlSection(content: string, sectionHeader: string): string | null {
  const headerRe = new RegExp(`^\\s*\\[${sectionHeader}\\]\\s*$`, 'm');
  const startMatch = headerRe.exec(content);
  if (!startMatch) {
    return null;
  }
  const rest = content.slice(startMatch.index + startMatch[0].length);
  const nextHeader = /^\s*\[[^\]]+\]\s*$/m.exec(rest);
  return nextHeader ? rest.slice(0, nextHeader.index) : rest;
}

function parseTomlPackageName(content: string, fallback: string): string {
  const section = parseTomlSection(content, 'package') ?? parseTomlSection(content, 'project');
  if (!section) {
    return fallback;
  }
  const match = /^\s*name\s*=\s*["']([^"']+)["']/m.exec(section);
  return match?.[1]?.trim() || fallback;
}

function parseGoWorkUses(content: string): string[] {
  const dirs: string[] = [];
  const blockRe = /^\s*use\s*\(([\s\S]*?)\)/gm;
  let blockMatch: RegExpExecArray | null;
  while ((blockMatch = blockRe.exec(content)) !== null) {
    for (const line of (blockMatch[1] ?? '').split(/\r?\n/)) {
      const cleaned = line.replace(/\/\/.*$/, '').trim().replace(/^["']|["']$/g, '');
      if (cleaned) {
        dirs.push(cleaned.replace(/^\.\//, '').replace(/\/+$/, ''));
      }
    }
  }

  const singleRe = /^\s*use\s+(?!\()([^\s]+?)(?:\s*\/\/.*)?$/gm;
  let singleMatch: RegExpExecArray | null;
  while ((singleMatch = singleRe.exec(content)) !== null) {
    const val = singleMatch[1]?.trim().replace(/^["']|["']$/g, '');
    if (val) {
      dirs.push(val.replace(/^\.\//, '').replace(/\/+$/, ''));
    }
  }
  return dirs;
}

function parseGoModuleName(content: string, fallback: string): string {
  const match = /^\s*module\s+([^\s]+)/m.exec(content);
  return match?.[1]?.trim() || fallback;
}

/**
 * Detects workspace packages across Node (`pnpm-workspace.yaml`, `package.json` workspaces),
 * Rust (`Cargo.toml` `[workspace]`), Go (`go.work` / multi-module `go.mod`), and Python
 * (nested `pyproject.toml` or sibling `__init__.py` package roots).
 */
export function detectMonorepoPackages(files: readonly ManifestFileInput[]): MonorepoPackage[] {
  const byPath = new Map<string, string>();
  for (const file of files) {
    try {
      const normalized = normalizeRepoPath(file.path);
      if (!getIgnoredDirectorySegment(normalized)) {
        byPath.set(normalized, file.content);
      }
    } catch {
      // Skip invalid paths during manifest inspection.
    }
  }

  const found = new Map<string, MonorepoPackage>();

  // 1. Node workspaces: pnpm-workspace.yaml or root package.json
  const pnpmWorkspace = byPath.get('pnpm-workspace.yaml');
  const rootPackageJson = byPath.get('package.json');
  const nodePatterns = pnpmWorkspace
    ? parsePnpmWorkspaceYaml(pnpmWorkspace)
    : rootPackageJson
      ? parsePackageJsonWorkspaces(rootPackageJson)
      : [];

  if (nodePatterns.length > 0) {
    for (const [path, content] of byPath) {
      if (getBasename(path) !== 'package.json' || path === 'package.json') {
        continue;
      }
      const dir = getDirname(path);
      if (dir && matchesWorkspacePatterns(dir, nodePatterns)) {
        const pkgJson = safeParseJsonObject(content);
        const name = typeof pkgJson?.name === 'string' && pkgJson.name.trim()
          ? pkgJson.name.trim()
          : getBasename(dir);
        found.set(`node:${dir}`, {
          id: dir,
          name,
          rootPath: dir,
          kind: 'node',
          manifestPath: path,
        });
      }
    }
  }

  // 2. Rust workspaces: root Cargo.toml [workspace] members/exclude
  const rootCargo = byPath.get('Cargo.toml');
  if (rootCargo) {
    const wsSection = parseTomlSection(rootCargo, 'workspace');
    if (wsSection) {
      const members = parseTomlStringArray(wsSection, 'members');
      const excludes = parseTomlStringArray(wsSection, 'exclude').map((p) => `!${p}`);
      const patterns = [...members, ...excludes];
      if (members.length > 0) {
        for (const [path, content] of byPath) {
          if (getBasename(path) !== 'Cargo.toml' || path === 'Cargo.toml') {
            continue;
          }
          const dir = getDirname(path);
          if (dir && matchesWorkspacePatterns(dir, patterns)) {
            found.set(`rust:${dir}`, {
              id: dir,
              name: parseTomlPackageName(content, getBasename(dir)),
              rootPath: dir,
              kind: 'rust',
              manifestPath: path,
            });
          }
        }
      }
    }
  }

  // 3. Go multi-module workspaces: go.work or multiple go.mod files
  const goWork = byPath.get('go.work');
  const goWorkUses = goWork ? new Set(parseGoWorkUses(goWork)) : null;
  const goMods: Array<{ path: string; dir: string; content: string }> = [];
  for (const [path, content] of byPath) {
    if (getBasename(path) === 'go.mod') {
      goMods.push({ path, dir: getDirname(path), content });
    }
  }
  const hasSubGoMods = goMods.some((mod) => mod.dir.length > 0);
  if (goWorkUses || goMods.length > 1 || hasSubGoMods) {
    for (const mod of goMods) {
      const key = mod.dir || '.';
      if (goWorkUses && goWorkUses.size > 0 && !goWorkUses.has(key)) {
        continue;
      }
      found.set(`go:${key}`, {
        id: key,
        name: parseGoModuleName(mod.content, mod.dir ? getBasename(mod.dir) : 'root'),
        rootPath: mod.dir,
        kind: 'go',
        manifestPath: mod.path,
      });
    }
  }

  // 4. Python subpackages: sub-pyproject.toml manifests or sibling __init__.py package roots
  const pySubManifests: Array<{ path: string; dir: string; content: string }> = [];
  for (const [path, content] of byPath) {
    if (getBasename(path) === 'pyproject.toml' && path !== 'pyproject.toml') {
      pySubManifests.push({ path, dir: getDirname(path), content });
    }
  }

  if (pySubManifests.length > 0) {
    for (const manifest of pySubManifests) {
      found.set(`python:${manifest.dir}`, {
        id: manifest.dir,
        name: parseTomlPackageName(manifest.content, getBasename(manifest.dir)),
        rootPath: manifest.dir,
        kind: 'python',
        manifestPath: manifest.path,
      });
    }
  } else {
    const initDirs = new Set<string>();
    for (const path of byPath.keys()) {
      if (getBasename(path) === '__init__.py' && !isTestFilePath(path)) {
        const dir = getDirname(path);
        if (dir) {
          initDirs.add(dir);
        }
      }
    }

    const rootInitDirs = Array.from(initDirs).filter((dir) => {
      let parent = getDirname(dir);
      while (parent) {
        if (initDirs.has(parent)) {
          return false;
        }
        parent = getDirname(parent);
      }
      return true;
    });

    if (rootInitDirs.length >= 2) {
      for (const dir of rootInitDirs) {
        found.set(`python:${dir}`, {
          id: dir,
          name: getBasename(dir),
          rootPath: dir,
          kind: 'python',
          manifestPath: `${dir}/__init__.py`,
        });
      }
    }
  }

  return Array.from(found.values()).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
