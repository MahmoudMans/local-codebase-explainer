import type { CircularCycle, DependencyEdge, IndexedFile, SubsystemCluster } from '@/types';
import { buildSubsystemClusters } from './clustering';
import { computeHubScores } from './hubScoring';
import { computeOnboardingRank, type OnboardingRankEntry } from './onboardingRank';
import { detectCircularCycles } from './tarjan';

export { detectCircularCycles } from './tarjan';
export { computeHubScores } from './hubScoring';
export { computeOnboardingRank, type OnboardingRankEntry } from './onboardingRank';
export {
  computeReverseBlastRadius,
  computeForwardDependencies,
  type ReverseBlastRadiusResult,
  type ForwardDependenciesOptions,
  type ForwardDependenciesResult,
} from './traversal';
export { buildSubsystemClusters } from './clustering';

export interface EnrichedRepoGraph {
  files: Record<string, IndexedFile>;
  edges: DependencyEdge[];
  circularCycles: CircularCycle[];
  subsystems: SubsystemCluster[];
  onboardingRank: OnboardingRankEntry[];
}

/**
 * Convenience pipeline running Tarjan SCC cycle detection, fan-in/fan-out hub
 * scoring, deterministic subsystem clustering, and entry-point PageRank.
 */
export function enrichRepoGraph(
  files: Record<string, IndexedFile>,
  edges: DependencyEdge[],
): EnrichedRepoGraph {
  const { circularCycles, edgesWithCircularFlag } = detectCircularCycles(
    Object.keys(files),
    edges,
  );
  const scoredFiles = computeHubScores(files, edgesWithCircularFlag);
  const subsystems = buildSubsystemClusters(scoredFiles, edgesWithCircularFlag);
  const onboardingRank = computeOnboardingRank(scoredFiles, edgesWithCircularFlag);

  return {
    files: scoredFiles,
    edges: edgesWithCircularFlag,
    circularCycles,
    subsystems,
    onboardingRank,
  };
}
