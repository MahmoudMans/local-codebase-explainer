import type { DependencyEdge, IndexedFile } from '@/types';

const FAN_IN_WEIGHT = 0.65;
const FAN_OUT_WEIGHT = 0.35;

/**
 * Computes distinct internal fan-in, fan-out, and normalized hubScore
 * (`0.65 * (fanIn / maxFanIn) + 0.35 * (fanOut / maxFanOut)`).
 * Returns a new file map without mutating input records.
 */
export function computeHubScores(
  files: Record<string, IndexedFile>,
  edges: DependencyEdge[],
): Record<string, IndexedFile> {
  const inbound = new Map<string, Set<string>>();
  const outbound = new Map<string, Set<string>>();

  for (const path of Object.keys(files)) {
    inbound.set(path, new Set());
    outbound.set(path, new Set());
  }

  for (const edge of edges) {
    if (edge.fromPath === edge.toPath) continue;
    if (!(edge.fromPath in files) || !(edge.toPath in files)) continue;

    outbound.get(edge.fromPath)?.add(edge.toPath);
    inbound.get(edge.toPath)?.add(edge.fromPath);
  }

  let maxFanIn = 0;
  let maxFanOut = 0;

  for (const path of Object.keys(files)) {
    const inCount = inbound.get(path)?.size ?? 0;
    const outCount = outbound.get(path)?.size ?? 0;
    if (inCount > maxFanIn) maxFanIn = inCount;
    if (outCount > maxFanOut) maxFanOut = outCount;
  }

  const scored: Record<string, IndexedFile> = {};
  for (const [path, file] of Object.entries(files)) {
    const fanIn = inbound.get(path)?.size ?? 0;
    const fanOut = outbound.get(path)?.size ?? 0;
    const normIn = maxFanIn > 0 ? fanIn / maxFanIn : 0;
    const normOut = maxFanOut > 0 ? fanOut / maxFanOut : 0;
    const rawScore = FAN_IN_WEIGHT * normIn + FAN_OUT_WEIGHT * normOut;
    const hubScore = Math.min(1, Math.max(0, Math.round(rawScore * 1_000_000) / 1_000_000));

    scored[path] = {
      ...file,
      fanIn,
      fanOut,
      hubScore,
    };
  }

  return scored;
}
