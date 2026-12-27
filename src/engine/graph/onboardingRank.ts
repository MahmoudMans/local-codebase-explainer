import type { DependencyEdge, IndexedFile } from '@/types';

export interface OnboardingRankEntry {
  path: string;
  score: number;
  reasons: string[];
  fanIn: number;
  fanOut: number;
  isEntryPoint: boolean;
}

const FIXTURE_PATH_PATTERN =
  /(?:^|\/)(?:__fixtures__|fixtures|__mocks__|mocks)(?:\/|$)|\.(?:fixture|mock)\.[^/]+$/i;

const DAMPING_FACTOR = 0.85;
const MAX_ITERATIONS = 30;
const CONVERGENCE_EPSILON = 1e-7;

function isFixtureFile(path: string): boolean {
  return FIXTURE_PATH_PATTERN.test(path);
}

/**
 * Simplified entry-point-seeded PageRank over runtime dependency edges,
 * excluding test and fixture files, blended with hub centrality to produce
 * a deterministic 5–8 file onboarding reading sequence.
 */
export function computeOnboardingRank(
  files: Record<string, IndexedFile>,
  edges: DependencyEdge[],
  limit = 8,
): OnboardingRankEntry[] {
  if (limit <= 0) return [];

  const eligiblePaths = Object.keys(files)
    .filter((path) => {
      const file = files[path];
      if (!file) return false;
      return !file.isTestFile && !isFixtureFile(path);
    })
    .sort();

  const nodeCount = eligiblePaths.length;
  if (nodeCount === 0) return [];

  const eligibleSet = new Set(eligiblePaths);
  const outgoing = new Map<string, string[]>();
  const outgoingSets = new Map<string, Set<string>>();

  for (const path of eligiblePaths) {
    outgoingSets.set(path, new Set());
  }

  for (const edge of edges) {
    if (edge.isTypeOnly) continue;
    if (edge.fromPath === edge.toPath) continue;
    if (!eligibleSet.has(edge.fromPath) || !eligibleSet.has(edge.toPath)) continue;
    outgoingSets.get(edge.fromPath)?.add(edge.toPath);
  }

  for (const [path, targets] of outgoingSets) {
    outgoing.set(path, Array.from(targets).sort());
  }

  const entryPoints = eligiblePaths.filter((path) => files[path]?.isEntryPoint === true);
  const personalization = new Map<string, number>();

  if (entryPoints.length > 0) {
    const seedWeight = 1 / entryPoints.length;
    for (const path of eligiblePaths) {
      personalization.set(path, files[path]?.isEntryPoint ? seedWeight : 0);
    }
  } else {
    const uniformWeight = 1 / nodeCount;
    for (const path of eligiblePaths) {
      personalization.set(path, uniformWeight);
    }
  }

  let ranks = new Map<string, number>();
  for (const path of eligiblePaths) {
    ranks.set(path, personalization.get(path) ?? 0);
  }

  for (let iter = 0; iter < MAX_ITERATIONS; iter += 1) {
    const nextRanks = new Map<string, number>();
    let danglingMass = 0;

    for (const path of eligiblePaths) {
      nextRanks.set(path, (1 - DAMPING_FACTOR) * (personalization.get(path) ?? 0));
      const targets = outgoing.get(path) ?? [];
      if (targets.length === 0) {
        danglingMass += ranks.get(path) ?? 0;
      }
    }

    for (const path of eligiblePaths) {
      const pWeight = personalization.get(path) ?? 0;
      if (danglingMass > 0 && pWeight > 0) {
        nextRanks.set(
          path,
          (nextRanks.get(path) ?? 0) + DAMPING_FACTOR * danglingMass * pWeight,
        );
      }

      const targets = outgoing.get(path) ?? [];
      if (targets.length === 0) continue;

      const contribution = (DAMPING_FACTOR * (ranks.get(path) ?? 0)) / targets.length;
      for (const target of targets) {
        nextRanks.set(target, (nextRanks.get(target) ?? 0) + contribution);
      }
    }

    let delta = 0;
    for (const path of eligiblePaths) {
      delta += Math.abs((nextRanks.get(path) ?? 0) - (ranks.get(path) ?? 0));
    }
    ranks = nextRanks;
    if (delta < CONVERGENCE_EPSILON) break;
  }

  let maxRank = 0;
  for (const value of ranks.values()) {
    if (value > maxRank) maxRank = value;
  }

  const entries: OnboardingRankEntry[] = eligiblePaths.map((path) => {
    const file = files[path]!;
    const rawPageRank = ranks.get(path) ?? 0;
    const normPageRank = maxRank > 0 ? rawPageRank / maxRank : 0;
    const hubScore = Math.min(1, Math.max(0, file.hubScore));
    const entryBoost = file.isEntryPoint ? 1 : 0;

    const rawScore = 0.55 * normPageRank + 0.35 * hubScore + 0.1 * entryBoost;
    const score = Math.min(1, Math.max(0, Math.round(rawScore * 1_000_000) / 1_000_000));

    const reasons: string[] = [];
    if (file.isEntryPoint) {
      reasons.push('Entry point');
    }
    if (file.fanIn >= 2 || hubScore >= 0.7) {
      reasons.push(`High fan-in hub (${file.fanIn} dependents)`);
    } else if (file.fanIn === 1) {
      reasons.push('Imported by 1 module');
    }
    if (!file.isEntryPoint && normPageRank >= 0.5) {
      reasons.push('Reachable from entry points');
    }
    if (file.fanOut >= 3) {
      reasons.push(`Coordinates ${file.fanOut} internal modules`);
    }
    if (file.maxFunctionComplexity >= 15) {
      reasons.push(`High complexity (CC=${file.maxFunctionComplexity})`);
    }
    if (reasons.length === 0) {
      reasons.push('Core repository file');
    }

    return {
      path,
      score,
      reasons,
      fanIn: file.fanIn,
      fanOut: file.fanOut,
      isEntryPoint: file.isEntryPoint,
    };
  });

  entries.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.isEntryPoint !== b.isEntryPoint) return a.isEntryPoint ? -1 : 1;
    if (b.fanIn !== a.fanIn) return b.fanIn - a.fanIn;
    return a.path.localeCompare(b.path);
  });

  return entries.slice(0, limit);
}
