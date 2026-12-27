import type { IndexedFile, PreScanFinding, RepoIndex } from '@/types';

export interface ContextualStarter {
  id: string;
  kind: 'route' | 'cycle' | 'finding' | 'hotspot';
  label: string;
  prompt: string;
  scopePath: string;
}

const SEVERITY_RANK: Record<PreScanFinding['severity'], number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  info: 4,
};

const CATEGORY_RANK: Record<PreScanFinding['category'], number> = {
  security: 0,
  bug: 1,
  performance: 2,
  architecture: 3,
};

const ROUTE_PATH_PATTERN = /(?:^|\/)(?:routes|api|handlers|endpoints)\//i;

function getBasename(filePath: string): string {
  const parts = filePath.split('/');
  return parts[parts.length - 1] ?? filePath;
}

function pickEntryOrRouteFile(files: readonly IndexedFile[]): IndexedFile | null {
  if (files.length === 0) {
    return null;
  }
  const nonTests = files.filter((file) => !file.isTestFile);
  const pool = nonTests.length > 0 ? nonTests : files;

  const routeFiles = pool
    .filter((file) => ROUTE_PATH_PATTERN.test(file.path))
    .sort((a, b) => Number(b.isEntryPoint) - Number(a.isEntryPoint) || a.path.localeCompare(b.path));
  if (routeFiles[0]) {
    return routeFiles[0];
  }

  const entryFiles = pool
    .filter((file) => file.isEntryPoint)
    .sort((a, b) => b.fanOut - a.fanOut || a.path.localeCompare(b.path));
  if (entryFiles[0]) {
    return entryFiles[0];
  }

  const byFanOut = [...pool].sort((a, b) => b.fanOut - a.fanOut || a.path.localeCompare(b.path));
  return byFanOut[0] ?? null;
}

function pickTopFinding(findings: readonly PreScanFinding[]): PreScanFinding | null {
  if (findings.length === 0) {
    return null;
  }
  const active = findings.filter(
    (finding) => finding.userState !== 'dismissed' && finding.triageStatus !== 'false_positive',
  );
  const pool = active.length > 0 ? active : findings;

  const sorted = [...pool].sort(
    (a, b) =>
      SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
      CATEGORY_RANK[a.category] - CATEGORY_RANK[b.category] ||
      a.filePath.localeCompare(b.filePath) ||
      a.startLine - b.startLine,
  );
  return sorted[0] ?? null;
}

function pickHotspotFile(
  files: readonly IndexedFile[],
  avoidPath: string | null,
): IndexedFile | null {
  const nonTests = files.filter((file) => !file.isTestFile);
  const pool = nonTests.length > 0 ? nonTests : files;
  const preferredPool = avoidPath ? pool.filter((file) => file.path !== avoidPath) : pool;
  const candidates = preferredPool.length > 0 ? preferredPool : pool;

  const sortedByComplexity = [...candidates].sort(
    (a, b) =>
      b.maxFunctionComplexity - a.maxFunctionComplexity ||
      b.hubScore - a.hubScore ||
      a.path.localeCompare(b.path),
  );
  const topComplex = sortedByComplexity[0];
  if (topComplex && topComplex.maxFunctionComplexity >= 10) {
    return topComplex;
  }

  const sortedByHub = [...candidates].sort(
    (a, b) => b.hubScore - a.hubScore || b.fanIn - a.fanIn || a.path.localeCompare(b.path),
  );
  return sortedByHub[0] ?? null;
}

/**
 * Deterministically synthesizes 3-4 grounded starter prompts from RepoIndex metadata.
 */
export function buildContextualStarters(
  repoIndex: RepoIndex | null | undefined,
): ContextualStarter[] {
  if (!repoIndex) {
    return [];
  }

  const starters: ContextualStarter[] = [];
  const allFiles = Object.values(repoIndex.files);

  const entryFile = pickEntryOrRouteFile(allFiles);
  if (entryFile) {
    starters.push({
      id: `route:${entryFile.path}`,
      kind: 'route',
      label: `Trace ${getBasename(entryFile.path)}`,
      prompt: `Trace a request starting from ${entryFile.path} through its dependencies with verified file:line citations.`,
      scopePath: entryFile.path,
    });
  }

  const runtimeCycle = repoIndex.circularCycles.find(
    (cycle) => cycle.runtimeCycle && cycle.paths.length > 0,
  );
  if (runtimeCycle && runtimeCycle.paths[0]) {
    const primaryPath = runtimeCycle.paths[0];
    const uniqueBasenames = Array.from(new Set(runtimeCycle.paths.map(getBasename)));
    const cycleLabel = uniqueBasenames.slice(0, 3).join(' → ');
    starters.push({
      id: `cycle:${runtimeCycle.id}`,
      kind: 'cycle',
      label: `Break cycle in ${getBasename(primaryPath)}`,
      prompt: `Explain and break the runtime cycle involving ${cycleLabel} (${primaryPath}) with verified file:line citations.`,
      scopePath: primaryPath,
    });
  }

  const topFinding = pickTopFinding(repoIndex.preScanFindings);
  if (topFinding) {
    starters.push({
      id: `finding:${topFinding.id}`,
      kind: 'finding',
      label: `Audit ${topFinding.ruleId} in ${getBasename(topFinding.filePath)}`,
      prompt: `Audit ${topFinding.ruleId} in ${topFinding.filePath} (L${topFinding.startLine}-L${topFinding.endLine}) and suggest a safe read-only patch with verified file:line citations.`,
      scopePath: topFinding.filePath,
    });
  }

  const hotspotFile = pickHotspotFile(allFiles, entryFile?.path ?? null);
  if (hotspotFile) {
    const isComplex = hotspotFile.maxFunctionComplexity >= 10;
    starters.push({
      id: `hotspot:${hotspotFile.path}`,
      kind: 'hotspot',
      label: isComplex
        ? `Explain ${getBasename(hotspotFile.path)} hotspot`
        : `Map hub ${getBasename(hotspotFile.path)}`,
      prompt: isComplex
        ? `Summarize why ${hotspotFile.path} is a complexity hotspot (CC ${hotspotFile.maxFunctionComplexity}) and propose how to simplify it with verified file:line citations.`
        : `Summarize the responsibilities and callers of hub module ${hotspotFile.path} (fan-in ${hotspotFile.fanIn}) with verified file:line citations.`,
      scopePath: hotspotFile.path,
    });
  }

  return starters.slice(0, 4);
}
