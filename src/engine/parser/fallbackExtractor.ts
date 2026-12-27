import type { FileExtractionResult, ManifestMetadata } from './types';

const JS_FRAMEWORK_MAP: Record<string, string> = {
  react: 'React',
  vite: 'Vite',
  express: 'Express',
  fastify: 'Fastify',
  next: 'Next.js',
  zustand: 'Zustand',
  vitest: 'Vitest',
  vue: 'Vue',
  svelte: 'Svelte',
  tailwindcss: 'Tailwind CSS',
  koa: 'Koa',
  hono: 'Hono',
  '@nestjs/core': 'NestJS',
  prisma: 'Prisma',
  'drizzle-orm': 'Drizzle',
};

const PY_FRAMEWORK_MAP: Record<string, string> = {
  fastapi: 'FastAPI',
  flask: 'Flask',
  django: 'Django',
  pydantic: 'Pydantic',
  sqlalchemy: 'SQLAlchemy',
  pytest: 'Pytest',
  starlette: 'Starlette',
  celery: 'Celery',
  uvicorn: 'Uvicorn',
};

/**
 * Removes JSONC line/block comments and trailing commas using a string-aware scan
 * so URLs like "https://example.com//x" inside quoted strings remain intact.
 */
export function stripJsonCommentsAndTrailingCommas(raw: string): string {
  let withoutComments = '';
  let i = 0;
  let inString = false;
  let escaped = false;

  while (i < raw.length) {
    const ch = raw[i] ?? '';
    const next = raw[i + 1] ?? '';

    if (inString) {
      withoutComments += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      withoutComments += ch;
      i += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < raw.length && raw[i] !== '\n') {
        i += 1;
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) {
        i += 1;
      }
      i += 2;
      continue;
    }

    withoutComments += ch;
    i += 1;
  }

  // Strip trailing commas before '}' or ']' outside string literals.
  let cleaned = '';
  inString = false;
  escaped = false;
  for (let j = 0; j < withoutComments.length; j += 1) {
    const ch = withoutComments[j] ?? '';
    if (inString) {
      cleaned += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }
    if (ch === ',') {
      let k = j + 1;
      while (k < withoutComments.length && /\s/.test(withoutComments[k] ?? '')) {
        k += 1;
      }
      const lookahead = withoutComments[k];
      if (lookahead === '}' || lookahead === ']') {
        continue;
      }
    }
    cleaned += ch;
  }
  return cleaned;
}

function parseJsonSafe(raw: string): Record<string, unknown> | null {
  try {
    const stripped = stripJsonCommentsAndTrailingCommas(raw);
    const parsed: unknown = JSON.parse(stripped);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    return null;
  }
  return null;
}

function normalizePythonPackageName(rawEntry: string): string | null {
  const trimmed = rawEntry.trim();
  const match = /^([A-Za-z0-9_.-]+)/.exec(trimmed);
  const name = match?.[1];
  return name ? name.toLowerCase().replace(/-/g, '_') : null;
}

function parsePyProjectToml(content: string): {
  topKeys: string[];
  deps: string[];
  frameworks: string[];
  sourceRoots: string[];
} {
  const topKeys: string[] = [];
  const deps = new Set<string>();
  const sourceRoots = new Set<string>();

  const lines = content.split(/\r?\n/);
  let currentSection = '';
  let inDepsArray = false;
  let inWhereArray = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }

    const sectionMatch = /^\[([^\]]+)\]$/.exec(trimmed);
    if (sectionMatch?.[1]) {
      currentSection = sectionMatch[1].trim();
      const rootSection = currentSection.split('.')[0] ?? currentSection;
      if (!topKeys.includes(rootSection)) {
        topKeys.push(rootSection);
      }
      inDepsArray = false;
      inWhereArray = false;
      continue;
    }

    if (inDepsArray) {
      const quoted = trimmed.matchAll(/["']([^"']+)["']/g);
      for (const m of quoted) {
        const pkg = m[1] ? normalizePythonPackageName(m[1]) : null;
        if (pkg) deps.add(pkg);
      }
      if (trimmed.includes(']')) {
        inDepsArray = false;
      }
      continue;
    }

    if (inWhereArray) {
      const quoted = trimmed.matchAll(/["']([^"']+)["']/g);
      for (const m of quoted) {
        if (m[1]) sourceRoots.add(m[1].replace(/^\.\//, '').replace(/\/+$/, ''));
      }
      if (trimmed.includes(']')) {
        inWhereArray = false;
      }
      continue;
    }

    if (
      (currentSection === 'project' && /^dependencies\s*=/.test(trimmed)) ||
      (currentSection === 'project.optional-dependencies' && trimmed.includes('='))
    ) {
      const quoted = trimmed.matchAll(/["']([^"']+)["']/g);
      for (const m of quoted) {
        const pkg = m[1] ? normalizePythonPackageName(m[1]) : null;
        if (pkg) deps.add(pkg);
      }
      if (trimmed.includes('[') && !trimmed.includes(']')) {
        inDepsArray = true;
      }
      continue;
    }

    if (currentSection === 'tool.poetry.dependencies') {
      const keyMatch = /^([A-Za-z0-9_.-]+)\s*=/.exec(trimmed);
      if (keyMatch?.[1] && keyMatch[1].toLowerCase() !== 'python') {
        const pkg = normalizePythonPackageName(keyMatch[1]);
        if (pkg) deps.add(pkg);
      }
      continue;
    }

    const sourceRootMatch = /^(?:source_root|src_dir)\s*=\s*["']([^"']+)["']/.exec(trimmed);
    if (sourceRootMatch?.[1]) {
      sourceRoots.add(sourceRootMatch[1].replace(/^\.\//, '').replace(/\/+$/, ''));
      continue;
    }

    if (
      (currentSection === 'tool.setuptools.packages.find' ||
        currentSection === 'tool.hatch.build.targets.wheel') &&
      /^(?:where|packages)\s*=/.test(trimmed)
    ) {
      const quoted = trimmed.matchAll(/["']([^"']+)["']/g);
      for (const m of quoted) {
        if (m[1]) sourceRoots.add(m[1].replace(/^\.\//, '').replace(/\/+$/, ''));
      }
      if (trimmed.includes('[') && !trimmed.includes(']')) {
        inWhereArray = true;
      }
    }
  }

  const frameworks = new Set<string>();
  for (const dep of deps) {
    const label = PY_FRAMEWORK_MAP[dep];
    if (label) frameworks.add(label);
  }

  return {
    topKeys,
    deps: [...deps].sort(),
    frameworks: [...frameworks].sort(),
    sourceRoots: [...sourceRoots].sort(),
  };
}

function emptyResult(language: string): FileExtractionResult {
  return {
    language,
    symbols: [],
    exportNames: [],
    imports: [],
    importsRaw: [],
    isEntryPoint: false,
    skeletonText: '',
    maxFunctionComplexity: 0,
    frameworksDetected: [],
    declaredDependencies: [],
  };
}

function extractMarkdown(content: string): FileExtractionResult {
  const result = emptyResult('markdown');
  const lines = content.split(/\r?\n/);
  const headingLines: string[] = [];
  let inFence = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      continue;
    }
    const headingMatch = /^(#{1,6})\s+(.+?)\s*#*$/.exec(trimmed);
    if (headingMatch?.[1] && headingMatch[2]) {
      result.exportNames.push(headingMatch[2]);
      headingLines.push(`${headingMatch[1]} ${headingMatch[2]}`);
    }
  }

  result.skeletonText = headingLines.slice(0, 40).join('\n');
  return result;
}

function extractPackageJson(parsed: Record<string, unknown>): FileExtractionResult {
  const result = emptyResult('json');
  const keys = Object.keys(parsed);
  result.exportNames = keys;

  const deps = new Set<string>();
  for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
    const bucket = parsed[field];
    if (bucket && typeof bucket === 'object' && !Array.isArray(bucket)) {
      for (const depName of Object.keys(bucket as Record<string, unknown>)) {
        deps.add(depName);
      }
    }
  }

  const frameworks = new Set<string>();
  for (const dep of deps) {
    const label = JS_FRAMEWORK_MAP[dep];
    if (label) frameworks.add(label);
  }

  const packageEntries: string[] = [];
  if (typeof parsed.main === 'string') {
    packageEntries.push(parsed.main);
  }
  if (typeof parsed.module === 'string') {
    packageEntries.push(parsed.module);
  }

  result.declaredDependencies = [...deps].sort();
  result.frameworksDetected = [...frameworks].sort();
  if (packageEntries.length > 0) {
    result.manifestInfo = { packageEntries };
  }

  const summaryParts: string[] = [];
  if (typeof parsed.name === 'string') {
    summaryParts.push(`name: ${parsed.name}`);
  }
  summaryParts.push(`keys: ${keys.join(', ')}`);
  if (result.declaredDependencies.length > 0) {
    summaryParts.push(`deps: ${result.declaredDependencies.slice(0, 20).join(', ')}`);
  }
  result.skeletonText = summaryParts.join('\n');
  return result;
}

function extractTsConfigJson(parsed: Record<string, unknown>): ManifestMetadata {
  const compilerOptions =
    parsed.compilerOptions && typeof parsed.compilerOptions === 'object'
      ? (parsed.compilerOptions as Record<string, unknown>)
      : null;

  const baseUrl =
    compilerOptions && typeof compilerOptions.baseUrl === 'string'
      ? compilerOptions.baseUrl
      : undefined;

  const paths: Record<string, string[]> = {};
  if (
    compilerOptions?.paths &&
    typeof compilerOptions.paths === 'object' &&
    !Array.isArray(compilerOptions.paths)
  ) {
    for (const [aliasKey, targets] of Object.entries(
      compilerOptions.paths as Record<string, unknown>,
    )) {
      if (Array.isArray(targets)) {
        paths[aliasKey] = targets.filter((t): t is string => typeof t === 'string');
      }
    }
  }

  return {
    tsConfig: {
      ...(baseUrl !== undefined ? { baseUrl } : {}),
      paths,
    },
  };
}

function extractJson(filePath: string, content: string): FileExtractionResult {
  const parsed = parseJsonSafe(content);
  if (!parsed) {
    return emptyResult('json');
  }

  const baseName = (filePath.split('/').pop() ?? filePath).toLowerCase();
  if (baseName === 'package.json') {
    return extractPackageJson(parsed);
  }

  const result = emptyResult('json');
  const keys = Object.keys(parsed);
  result.exportNames = keys;
  result.skeletonText = keys.length > 0 ? `keys: ${keys.slice(0, 40).join(', ')}` : '';

  if (/^(ts|js)config(\..+)?\.json$/.test(baseName)) {
    result.manifestInfo = extractTsConfigJson(parsed);
  }

  return result;
}

function extractYaml(content: string): FileExtractionResult {
  const result = emptyResult('yaml');
  const keys: string[] = [];
  for (const line of content.split(/\r?\n/)) {
    if (!line || /^\s/.test(line) || line.trim().startsWith('#')) {
      continue;
    }
    const match = /^([A-Za-z0-9_.-]+)\s*:/.exec(line);
    if (match?.[1] && !keys.includes(match[1])) {
      keys.push(match[1]);
    }
  }
  result.exportNames = keys;
  result.skeletonText = keys.length > 0 ? `keys: ${keys.slice(0, 40).join(', ')}` : '';
  return result;
}

function extractToml(filePath: string, content: string): FileExtractionResult {
  const baseName = (filePath.split('/').pop() ?? filePath).toLowerCase();
  if (baseName === 'pyproject.toml') {
    const pyMeta = parsePyProjectToml(content);
    const result = emptyResult('toml');
    result.exportNames = pyMeta.topKeys;
    result.declaredDependencies = pyMeta.deps;
    result.frameworksDetected = pyMeta.frameworks;
    result.manifestInfo = { pythonSourceRoots: pyMeta.sourceRoots };
    const summary: string[] = [];
    if (pyMeta.topKeys.length > 0) summary.push(`sections: ${pyMeta.topKeys.join(', ')}`);
    if (pyMeta.deps.length > 0) summary.push(`deps: ${pyMeta.deps.join(', ')}`);
    result.skeletonText = summary.join('\n');
    return result;
  }

  const result = emptyResult('toml');
  const sections: string[] = [];
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    const sectionMatch = /^\[([^\]]+)\]$/.exec(trimmed);
    if (sectionMatch?.[1]) {
      const root = sectionMatch[1].split('.')[0]?.trim();
      if (root && !sections.includes(root)) sections.push(root);
    }
  }
  result.exportNames = sections;
  result.skeletonText = sections.length > 0 ? `sections: ${sections.slice(0, 40).join(', ')}` : '';
  return result;
}

const GENERIC_DECL_PATTERNS = [
  /^\s*(?:pub\s+)?(?:async\s+)?(?:fn|func|def)\s+[A-Za-z0-9_.*()[\],:\s->]+/,
  /^\s*(?:export\s+)?(?:class|struct|interface|enum|trait|type)\s+[A-Za-z0-9_]+/,
  /^\s*CREATE\s+(?:TABLE|VIEW|FUNCTION|INDEX)\s+[A-Za-z0-9_."`]+/i,
];

function extractGenericText(filePath: string, content: string, language: string): FileExtractionResult {
  const result = emptyResult(language);
  const lines = content.split(/\r?\n/);
  const declLines: string[] = [];

  for (const line of lines) {
    if (declLines.length >= 40) break;
    if (GENERIC_DECL_PATTERNS.some((pattern) => pattern.test(line))) {
      declLines.push(line.trim());
    }
  }

  if (declLines.length > 0) {
    result.skeletonText = declLines.join('\n');
  } else {
    result.skeletonText = lines
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .slice(0, 12)
      .join('\n');
  }

  const baseName = (filePath.split('/').pop() ?? filePath).toLowerCase();
  if (
    /^(main|server|app)\.[a-z0-9]+$/.test(baseName) ||
    /\bfunc\s+main\s*\(|\bfn\s+main\s*\(|\bint\s+main\s*\(|\bpublic\s+static\s+void\s+main\b/.test(
      content,
    )
  ) {
    result.isEntryPoint = true;
  }

  return result;
}

export function extractFallbackFile(
  filePath: string,
  content: string,
  language: string,
): FileExtractionResult {
  if (language === 'markdown') {
    return extractMarkdown(content);
  }
  if (language === 'json') {
    return extractJson(filePath, content);
  }
  if (language === 'yaml') {
    return extractYaml(content);
  }
  if (language === 'toml') {
    return extractToml(filePath, content);
  }
  return extractGenericText(filePath, content, language);
}
