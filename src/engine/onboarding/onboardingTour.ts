import { computeOnboardingRank } from '@/engine/graph';
import type { CodeSymbol, IndexedFile, RepoIndex, SubsystemCluster } from '@/types';

export type OnboardingStepRole =
  | 'entry'
  | 'api'
  | 'service'
  | 'storage'
  | 'core'
  | 'ui'
  | 'config'
  | 'utils'
  | 'hub';

export interface OnboardingStep {
  stepNumber: number;
  filePath: string;
  title: string;
  whyItMatters: string;
  role: OnboardingStepRole;
  score: number;
  keySymbols: CodeSymbol[];
  fanIn: number;
  fanOut: number;
  reasons: string[];
  lineCount: number;
  isEntryPoint: boolean;
}

export interface RepoGlossaryEntry {
  id: string;
  term: string;
  kind: CodeSymbol['kind'];
  definition: string;
  filePath: string;
  startLine: number;
  endLine: number;
  signature: string;
  exported: boolean;
}

export interface OnboardingTourOptions {
  maxSteps?: number;
}

export interface OnboardingTour {
  repoName: string;
  steps: OnboardingStep[];
  glossary: RepoGlossaryEntry[];
  excludedTestCount: number;
}

const FIXTURE_PATH_PATTERN =
  /(?:^|\/)(?:__fixtures__|fixtures|__mocks__|mocks)(?:\/|$)|\.(?:fixture|mock)\.[^/]+$/i;

const GLOSSARY_KINDS = new Set<CodeSymbol['kind']>([
  'interface',
  'class',
  'struct',
  'enum',
  'table',
  'route',
  'type',
  'component',
  'function',
  'method',
]);

const SYMBOL_KIND_PRIORITY: Record<CodeSymbol['kind'], number> = {
  route: 0,
  class: 1,
  function: 2,
  component: 3,
  method: 4,
  interface: 5,
  struct: 6,
  enum: 7,
  table: 8,
  type: 9,
};

function isFixturePath(filePath: string): boolean {
  return FIXTURE_PATH_PATTERN.test(filePath);
}

function getBasename(filePath: string): string {
  const parts = filePath.split('/');
  return parts[parts.length - 1] ?? filePath;
}

function humanizeFileName(filePath: string): string {
  const base = getBasename(filePath).replace(/\.[^.]+$/, '');
  const spaced = base
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim();
  if (!spaced) return getBasename(filePath);
  return spaced
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function inferRole(
  file: IndexedFile,
  clusterByPath: ReadonlyMap<string, SubsystemCluster>,
): OnboardingStepRole {
  if (file.isEntryPoint) return 'entry';
  const cluster = clusterByPath.get(file.path);
  if (cluster && cluster.role !== 'tests') {
    return cluster.role;
  }
  const lower = file.path.toLowerCase();
  if (/(?:^|\/)(?:routes?|api|controllers?|handlers?|endpoints?)(?:\/|$)/.test(lower)) {
    return 'api';
  }
  if (/(?:^|\/)(?:db|database|storage|store|repo|queries|prisma|sql|migrations)(?:\/|$)/.test(lower)) {
    return 'storage';
  }
  if (/(?:^|\/)(?:services?|domain|workflows?)(?:\/|$)/.test(lower)) {
    return 'service';
  }
  if (/(?:^|\/)(?:components?|views?|pages?|ui)(?:\/|$)/.test(lower)) {
    return 'ui';
  }
  if (/(?:^|\/)(?:utils?|helpers?|lib|common)(?:\/|$)/.test(lower)) {
    return 'utils';
  }
  if (/(?:^|\/)(?:config|settings)(?:\/|$)|\.(?:json|toml|yaml|yml)$/.test(lower)) {
    return 'config';
  }
  if (file.hubScore >= 0.65 || file.fanIn >= 3) {
    return 'hub';
  }
  return 'core';
}

function buildStepTitle(filePath: string, role: OnboardingStepRole): string {
  const base = getBasename(filePath);
  if (role === 'entry') {
    return `${base} (Entry Point)`;
  }
  const humanized = humanizeFileName(filePath);
  return humanized.toLowerCase() === base.replace(/\.[^.]+$/, '').toLowerCase()
    ? base
    : `${humanized} (${base})`;
}

function sortKeySymbols(symbols: readonly CodeSymbol[]): CodeSymbol[] {
  return [...symbols].sort((a, b) => {
    if (a.exported !== b.exported) return a.exported ? -1 : 1;
    if (b.cyclomaticComplexity !== a.cyclomaticComplexity) {
      return b.cyclomaticComplexity - a.cyclomaticComplexity;
    }
    const prioDiff = SYMBOL_KIND_PRIORITY[a.kind] - SYMBOL_KIND_PRIORITY[b.kind];
    if (prioDiff !== 0) return prioDiff;
    return a.startLine - b.startLine || a.name.localeCompare(b.name);
  });
}

function buildWhyItMatters(
  file: IndexedFile,
  role: OnboardingStepRole,
  reasons: readonly string[],
  keySymbols: readonly CodeSymbol[],
  subsystemLabel?: string,
): string {
  const parts: string[] = [];
  if (file.isEntryPoint) {
    parts.push('Serves as a primary execution entry point where requests or startup flow begin.');
  } else if (role === 'storage') {
    parts.push(
      `Acts as a data/storage boundary imported by ${file.fanIn} internal module${file.fanIn === 1 ? '' : 's'}.`,
    );
  } else if (file.fanIn >= 3 || file.hubScore >= 0.65) {
    parts.push(
      `High-centrality hub relied on by ${file.fanIn} dependent${file.fanIn === 1 ? '' : 's'} (fanOut=${file.fanOut}).`,
    );
  } else if (reasons.length > 0) {
    parts.push(`${reasons.join(' · ')}.`);
  } else {
    parts.push(`Key ${role} module connecting ${file.fanOut} downstream dependenc${file.fanOut === 1 ? 'y' : 'ies'}.`);
  }

  if (subsystemLabel) {
    parts.push(`Part of the ${subsystemLabel} subsystem.`);
  }

  const exportedNames = keySymbols
    .filter((s) => s.exported)
    .slice(0, 3)
    .map((s) => s.name);
  if (exportedNames.length > 0) {
    parts.push(`Watch ${exportedNames.join(', ')}.`);
  }

  if (file.maxFunctionComplexity >= 15) {
    parts.push(`Contains high-complexity logic (max CC=${file.maxFunctionComplexity}).`);
  }

  return parts.join(' ');
}

function cleanDocText(raw: string): string {
  const cleaned = raw
    .replace(/\/\*\*|\*\/|^\s*\* ?/gm, '')
    .replace(/^"""|"""$|^'''|'''$/g, '')
    .replace(/^\s*\/\/\s?/gm, '')
    .replace(/^\s*#\s?/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  const firstSentence = cleaned.match(/^[^.!?]+[.!?]/);
  const snippet = firstSentence ? firstSentence[0].trim() : cleaned;
  return snippet.length > 180 ? `${snippet.slice(0, 177).trimEnd()}...` : snippet;
}

function extractLeadingComment(
  content: string | undefined,
  startLine: number,
): string {
  if (!content || startLine <= 1) return '';
  const lines = content.split('\n');
  const idx = startLine - 2;
  if (idx < 0) return '';

  const collected: string[] = [];
  let inBlock = false;
  for (let i = idx; i >= Math.max(0, idx - 8); i -= 1) {
    const raw = lines[i] ?? '';
    const trimmed = raw.trim();
    if (!trimmed) {
      if (collected.length > 0) break;
      continue;
    }
    if (trimmed.endsWith('*/')) {
      inBlock = true;
      collected.unshift(trimmed);
      if (trimmed.startsWith('/*')) break;
      continue;
    }
    if (inBlock) {
      collected.unshift(trimmed);
      if (trimmed.startsWith('/*')) break;
      continue;
    }
    if (trimmed.startsWith('//') || trimmed.startsWith('#')) {
      collected.unshift(trimmed);
      continue;
    }
    break;
  }

  return cleanDocText(collected.join('\n'));
}

function clampLineBounds(
  startLine: number,
  endLine: number,
  maxLine: number,
): { startLine: number; endLine: number } {
  const safeMax = Math.max(1, maxLine);
  const start = Math.max(1, Math.min(safeMax, Math.floor(startLine)));
  const end = Math.max(start, Math.min(safeMax, Math.floor(endLine)));
  return { startLine: start, endLine: end };
}

function buildGlossaryDefinition(
  symbol: CodeSymbol,
  fileContent: string | undefined,
): string {
  if (symbol.docstring) {
    const cleaned = cleanDocText(symbol.docstring);
    if (cleaned) return cleaned;
  }

  const leading = extractLeadingComment(fileContent, symbol.startLine);
  if (leading) return leading;

  const compactSig = symbol.signature.replace(/\s+/g, ' ').trim();
  const kindLabel = symbol.kind === 'route' ? 'HTTP route' : symbol.kind;
  const visibility = symbol.exported ? 'Exported' : 'Internal';
  if (compactSig) {
    const trimmedSig = compactSig.length > 100 ? `${compactSig.slice(0, 97)}...` : compactSig;
    return `${visibility} ${kindLabel} in ${symbol.filePath}: ${trimmedSig}`;
  }
  return `${visibility} ${kindLabel} declared in ${symbol.filePath}.`;
}

/**
 * Generates a ranked 5–8 file onboarding reading playlist (seeded from entry
 * points and hub centrality, excluding tests/fixtures) paired with a searchable
 * repository glossary grounded in verified file:line bounds.
 */
export function buildOnboardingTour(
  index: RepoIndex,
  fileContents: Record<string, string>,
  options: OnboardingTourOptions = {},
): OnboardingTour {
  const maxSteps =
    options.maxSteps === undefined ? 8 : Math.max(0, Math.floor(options.maxSteps));

  const excludedTestCount = Object.values(index.files).filter((file) => file.isTestFile).length;

  const clusterByPath = new Map<string, SubsystemCluster>();
  for (const cluster of index.subsystems) {
    for (const filePath of cluster.filePaths) {
      clusterByPath.set(filePath, cluster);
    }
  }

  const symbolsByPath = new Map<string, CodeSymbol[]>();
  for (const sym of Object.values(index.symbols)) {
    const list = symbolsByPath.get(sym.filePath);
    if (list) {
      list.push(sym);
    } else {
      symbolsByPath.set(sym.filePath, [sym]);
    }
  }

  const ranked = computeOnboardingRank(index.files, index.edges, maxSteps);
  const steps: OnboardingStep[] = [];

  for (let i = 0; i < ranked.length; i += 1) {
    const entry = ranked[i];
    if (!entry) continue;
    const file = index.files[entry.path];
    if (!file) continue;

    const role = inferRole(file, clusterByPath);
    const keySymbols = sortKeySymbols(symbolsByPath.get(file.path) ?? []).slice(0, 8);
    const cluster = clusterByPath.get(file.path);

    steps.push({
      stepNumber: i + 1,
      filePath: file.path,
      title: buildStepTitle(file.path, role),
      whyItMatters: buildWhyItMatters(file, role, entry.reasons, keySymbols, cluster?.label),
      role,
      score: entry.score,
      keySymbols,
      fanIn: entry.fanIn,
      fanOut: entry.fanOut,
      reasons: entry.reasons,
      lineCount: file.lineCount,
      isEntryPoint: file.isEntryPoint,
    });
  }

  const seenGlossary = new Set<string>();
  const glossary: RepoGlossaryEntry[] = [];

  for (const sym of Object.values(index.symbols)) {
    if (!sym.exported || !GLOSSARY_KINDS.has(sym.kind)) continue;
    const file = index.files[sym.filePath];
    if (!file || file.isTestFile || isFixturePath(file.path)) continue;

    const content = fileContents[file.path];
    const lineLimit = file.lineCount > 0 ? file.lineCount : (content?.split('\n').length ?? 1);
    const bounds = clampLineBounds(sym.startLine, sym.endLine, lineLimit);
    const dedupKey = `${sym.filePath}::${sym.name}::${bounds.startLine}`;
    if (seenGlossary.has(dedupKey)) continue;
    seenGlossary.add(dedupKey);

    glossary.push({
      id: dedupKey,
      term: sym.name,
      kind: sym.kind,
      definition: buildGlossaryDefinition(sym, content),
      filePath: sym.filePath,
      startLine: bounds.startLine,
      endLine: bounds.endLine,
      signature: sym.signature,
      exported: sym.exported,
    });
  }

  glossary.sort((a, b) => {
    const termCmp = a.term.toLowerCase().localeCompare(b.term.toLowerCase());
    if (termCmp !== 0) return termCmp;
    const pathCmp = a.filePath.localeCompare(b.filePath);
    if (pathCmp !== 0) return pathCmp;
    return a.startLine - b.startLine;
  });

  return {
    repoName: index.name,
    steps,
    glossary,
    excludedTestCount,
  };
}
