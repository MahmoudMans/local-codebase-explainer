import type { CodeSymbol, IndexedFile, PreScanFinding, RepoIndex } from '@/types';
import type { HeatmapMode } from './types';

export interface TreeDirNode {
  kind: 'dir';
  name: string;
  path: string;
  fileCount: number;
  children: TreeNode[];
}

export interface TreeFileNode {
  kind: 'file';
  name: string;
  path: string;
  file: IndexedFile;
}

export type TreeNode = TreeDirNode | TreeFileNode;

export interface TreeDerivedData {
  runtimeCyclePaths: Set<string>;
  findingsCountByPath: Map<string, number>;
  symbolsByPath: Map<string, CodeSymbol[]>;
  maxComplexity: number;
  maxCoupling: number;
  maxFindings: number;
}

export interface LanguageVisualMeta {
  dotClass: string;
  shortLabel: string;
}

const LANGUAGE_META_MAP: Record<string, LanguageVisualMeta> = {
  typescript: { dotClass: 'bg-accent', shortLabel: 'TS' },
  tsx: { dotClass: 'bg-accent', shortLabel: 'TSX' },
  javascript: { dotClass: 'bg-status-repaired', shortLabel: 'JS' },
  jsx: { dotClass: 'bg-status-repaired', shortLabel: 'JSX' },
  python: { dotClass: 'bg-status-verified', shortLabel: 'PY' },
  go: { dotClass: 'bg-accent', shortLabel: 'GO' },
  rust: { dotClass: 'bg-status-repaired', shortLabel: 'RS' },
  java: { dotClass: 'bg-status-critical', shortLabel: 'JV' },
  c: { dotClass: 'bg-status-unverified', shortLabel: 'C' },
  cpp: { dotClass: 'bg-status-cycle', shortLabel: 'C++' },
  sql: { dotClass: 'bg-status-cycle', shortLabel: 'SQL' },
  json: { dotClass: 'bg-status-unverified', shortLabel: 'JSON' },
  toml: { dotClass: 'bg-status-unverified', shortLabel: 'TOML' },
  yaml: { dotClass: 'bg-status-unverified', shortLabel: 'YML' },
  markdown: { dotClass: 'bg-status-unverified', shortLabel: 'MD' },
};

export function getLanguageMeta(language: string): LanguageVisualMeta {
  return (
    LANGUAGE_META_MAP[language.toLowerCase()] ?? {
      dotClass: 'bg-status-unverified',
      shortLabel: language.slice(0, 3).toUpperCase() || 'TXT',
    }
  );
}

/**
 * Single-pass derived metrics lookup for fast (<100ms) tree rendering & heatmap switching.
 */
export function buildFileTreeData(index: RepoIndex): TreeDerivedData {
  const runtimeCyclePaths = new Set<string>();
  for (const cycle of index.circularCycles) {
    if (!cycle.runtimeCycle) {
      continue;
    }
    for (const p of cycle.paths) {
      runtimeCyclePaths.add(p);
    }
  }

  const findingsCountByPath = new Map<string, number>();
  for (const finding of index.preScanFindings as PreScanFinding[]) {
    findingsCountByPath.set(
      finding.filePath,
      (findingsCountByPath.get(finding.filePath) ?? 0) + 1,
    );
  }

  const symbolsByPath = new Map<string, CodeSymbol[]>();
  for (const sym of Object.values(index.symbols)) {
    const existing = symbolsByPath.get(sym.filePath);
    if (existing) {
      existing.push(sym);
    } else {
      symbolsByPath.set(sym.filePath, [sym]);
    }
  }

  let maxComplexity = 1;
  let maxCoupling = 1;
  for (const file of Object.values(index.files)) {
    if (file.maxFunctionComplexity > maxComplexity) {
      maxComplexity = file.maxFunctionComplexity;
    }
    const coupling = file.fanIn + file.fanOut;
    if (coupling > maxCoupling) {
      maxCoupling = coupling;
    }
  }

  let maxFindings = 1;
  for (const count of findingsCountByPath.values()) {
    if (count > maxFindings) {
      maxFindings = count;
    }
  }

  return {
    runtimeCyclePaths,
    findingsCountByPath,
    symbolsByPath,
    maxComplexity,
    maxCoupling,
    maxFindings,
  };
}

interface MutableDirNode {
  name: string;
  path: string;
  dirs: Map<string, MutableDirNode>;
  files: TreeFileNode[];
}

function finalizeDirNode(node: MutableDirNode): TreeDirNode {
  const sortedDirs = Array.from(node.dirs.values())
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(finalizeDirNode);
  const sortedFiles = [...node.files].sort((a, b) => a.name.localeCompare(b.name));
  const childFileCount =
    sortedFiles.length + sortedDirs.reduce((sum, child) => sum + child.fileCount, 0);

  return {
    kind: 'dir',
    name: node.name,
    path: node.path,
    fileCount: childFileCount,
    children: [...sortedDirs, ...sortedFiles],
  };
}

export function filterAndBuildTree(
  index: RepoIndex,
  data: TreeDerivedData,
  rawQuery: string,
): { nodes: TreeNode[]; matchedFileCount: number; allDirPaths: string[] } {
  const query = rawQuery.trim().toLowerCase();
  const root: MutableDirNode = { name: '', path: '', dirs: new Map(), files: [] };
  const allDirPaths: string[] = [];
  const seenDirs = new Set<string>();
  let matchedFileCount = 0;

  for (const file of Object.values(index.files)) {
    if (query) {
      const pathMatch = file.path.toLowerCase().includes(query);
      const symbolMatch =
        !pathMatch &&
        (data.symbolsByPath.get(file.path) ?? []).some((sym) =>
          sym.name.toLowerCase().includes(query),
        );
      if (!pathMatch && !symbolMatch) {
        continue;
      }
    }

    matchedFileCount += 1;
    const segments = file.path.split('/').filter(Boolean);
    const fileName = segments.pop();
    if (!fileName) {
      continue;
    }

    let cursor = root;
    let accumulatedPath = '';
    for (const seg of segments) {
      accumulatedPath = accumulatedPath ? `${accumulatedPath}/${seg}` : seg;
      let nextDir = cursor.dirs.get(seg);
      if (!nextDir) {
        nextDir = { name: seg, path: accumulatedPath, dirs: new Map(), files: [] };
        cursor.dirs.set(seg, nextDir);
        if (!seenDirs.has(accumulatedPath)) {
          seenDirs.add(accumulatedPath);
          allDirPaths.push(accumulatedPath);
        }
      }
      cursor = nextDir;
    }

    cursor.files.push({
      kind: 'file',
      name: fileName,
      path: file.path,
      file,
    });
  }

  return {
    nodes: finalizeDirNode(root).children,
    matchedFileCount,
    allDirPaths,
  };
}

export interface HeatmapBadgeInfo {
  label: string;
  intensityPercent: number;
  barClass: string;
  badgeClass: string;
}

export function getHeatmapBadge(
  file: IndexedFile,
  mode: HeatmapMode,
  data: TreeDerivedData,
): HeatmapBadgeInfo | null {
  if (mode === 'none') {
    return null;
  }

  if (mode === 'complexity') {
    const cc = file.maxFunctionComplexity;
    const pct = Math.min(100, Math.round((cc / data.maxComplexity) * 100));
    const isHigh = cc >= 15;
    const isMed = cc >= 8;
    return {
      label: `CC ${cc}`,
      intensityPercent: pct,
      barClass: isHigh ? 'bg-status-critical' : isMed ? 'bg-status-repaired' : 'bg-status-verified',
      badgeClass: isHigh
        ? 'border-status-critical/40 bg-status-critical/10 text-status-critical'
        : isMed
          ? 'border-status-repaired/40 bg-status-repaired/10 text-status-repaired'
          : 'border-border-subtle bg-bg-elevated text-ink-secondary',
    };
  }

  if (mode === 'coupling') {
    const total = file.fanIn + file.fanOut;
    const pct = Math.min(100, Math.round((total / data.maxCoupling) * 100));
    const isHigh = file.hubScore >= 0.6 || total >= 6;
    const isMed = file.hubScore >= 0.3 || total >= 3;
    return {
      label: `F:${file.fanIn}/${file.fanOut}`,
      intensityPercent: pct,
      barClass: isHigh ? 'bg-status-repaired' : isMed ? 'bg-accent' : 'bg-status-unverified',
      badgeClass: isHigh
        ? 'border-status-repaired/40 bg-status-repaired/10 text-status-repaired'
        : isMed
          ? 'border-accent/40 bg-accent/10 text-accent'
          : 'border-border-subtle bg-bg-elevated text-ink-secondary',
    };
  }

  const count = data.findingsCountByPath.get(file.path) ?? 0;
  if (count === 0) {
    return null;
  }
  const pct = Math.min(100, Math.round((count / data.maxFindings) * 100));
  return {
    label: count === 1 ? '1 issue' : `${count} issues`,
    intensityPercent: pct,
    barClass: 'bg-status-critical',
    badgeClass: 'border-status-critical/40 bg-status-critical/10 text-status-critical',
  };
}

export function buildFileTooltip(
  file: IndexedFile,
  status: {
    inRuntimeCycle: boolean;
    isHub: boolean;
    findingCount: number;
  },
): string {
  const parts = [
    file.path,
    `${file.lineCount} ${file.lineCount === 1 ? 'line' : 'lines'}`,
    `${file.symbolIds.length} ${file.symbolIds.length === 1 ? 'symbol' : 'symbols'}`,
  ];
  if (status.inRuntimeCycle) {
    parts.push('Runtime circular import cycle');
  }
  if (status.isHub) {
    parts.push(`Hub module (score ${file.hubScore.toFixed(2)})`);
  }
  if (status.findingCount > 0) {
    parts.push(
      `${status.findingCount} pre-scan ${status.findingCount === 1 ? 'finding' : 'findings'}`,
    );
  }
  return parts.join(' · ');
}
