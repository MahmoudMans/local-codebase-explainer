import type { DependencyEdge, IndexedFile, SubsystemCluster } from '@/types';

const SOURCE_ROOTS = new Set([
  'src',
  'app',
  'lib',
  'packages',
  'server',
  'client',
  'web',
  'pkg',
  'internal',
  'cmd',
]);

const KNOWN_LABELS: Record<string, string> = {
  root: 'Config & Root',
  routes: 'API Routes',
  api: 'API Layer',
  controllers: 'API Controllers',
  handlers: 'Request Handlers',
  middleware: 'Middleware',
  services: 'Services',
  service: 'Services',
  auth: 'Auth',
  security: 'Security',
  db: 'Database',
  database: 'Database',
  storage: 'Storage',
  models: 'Models',
  migrations: 'Migrations',
  ui: 'UI Views',
  components: 'UI Components',
  views: 'Views',
  pages: 'Pages',
  hooks: 'Hooks',
  core: 'Core Engine',
  engine: 'Core Engine',
  utils: 'Utilities',
  helpers: 'Helpers',
  common: 'Common',
  shared: 'Shared',
  types: 'Types',
  config: 'Config',
  tests: 'Tests',
  __tests__: 'Tests',
  __fixtures__: 'Test Fixtures',
  fixtures: 'Test Fixtures',
  scripts: 'Scripts',
};

function getClusterId(filePath: string): string {
  const parts = filePath.split('/').filter(Boolean);
  if (parts.length <= 1) return 'root';

  const first = parts[0]!;
  if (SOURCE_ROOTS.has(first) && parts.length >= 3) {
    return `${first}/${parts[1]!}`;
  }
  return first;
}

function getLastSegment(clusterId: string): string {
  const parts = clusterId.split('/');
  return parts[parts.length - 1] ?? clusterId;
}

function toTitleCase(value: string): string {
  return value
    .replace(/^__+|__+$/g, '')
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function inferClusterRole(
  clusterId: string,
  clusterFiles: IndexedFile[],
): SubsystemCluster['role'] {
  const segment = getLastSegment(clusterId).toLowerCase();
  const fileCount = clusterFiles.length;
  const testCount = clusterFiles.filter((f) => f.isTestFile).length;

  if (
    /^(?:__tests__|tests?|spec|e2e|__fixtures__|fixtures|__mocks__|mocks)$/.test(segment) ||
    (fileCount > 0 && testCount > fileCount / 2)
  ) {
    return 'tests';
  }

  if (
    /^(?:routes?|api|controllers?|handlers?|endpoints?|middleware|graphql|rpc|http)$/.test(
      segment,
    )
  ) {
    return 'api';
  }

  if (
    /^(?:db|database|storage|store|repository|repositories|models?|migrations?|sql|prisma|cache|persistence|queries|dao)$/.test(
      segment,
    )
  ) {
    return 'storage';
  }

  const uiExtCount = clusterFiles.filter((f) => /\.(?:tsx|jsx|css|scss)$/i.test(f.path)).length;
  if (
    /^(?:ui|components?|views?|pages?|screens?|layouts?|styles?|hooks?|frontend|web|client)$/.test(
      segment,
    ) ||
    (fileCount > 0 && uiExtCount > fileCount / 2)
  ) {
    return 'ui';
  }

  if (
    /^(?:services?|auth|security|billing|notifications?|workers?|jobs?|queues?|events?|domain)$/.test(
      segment,
    )
  ) {
    return 'service';
  }

  const configCount = clusterFiles.filter((f) =>
    /(?:json|toml|ya?ml|markdown|md|text)$/i.test(f.language),
  ).length;
  if (
    clusterId === 'root' ||
    /^(?:config|settings|env|constants|schemas?|types|manifests?)$/.test(segment) ||
    (fileCount > 0 && configCount > fileCount / 2)
  ) {
    return 'config';
  }

  if (/^(?:utils?|helpers?|common|shared|tools?|scripts?|formatters?)$/.test(segment)) {
    return 'utils';
  }

  return 'core';
}

function makeBaseLabel(clusterId: string): string {
  const segment = getLastSegment(clusterId).toLowerCase();
  return KNOWN_LABELS[segment] ?? toTitleCase(getLastSegment(clusterId));
}

/**
 * Groups repository files deterministically by top-level subsystem directory,
 * infers semantic roles, and computes internal edge counts and outbound links.
 */
export function buildSubsystemClusters(
  files: Record<string, IndexedFile>,
  edges: DependencyEdge[],
): SubsystemCluster[] {
  const clusterFilesMap = new Map<string, IndexedFile[]>();
  const clusterByFile = new Map<string, string>();

  for (const [path, file] of Object.entries(files)) {
    const clusterId = getClusterId(path);
    clusterByFile.set(path, clusterId);
    let bucket = clusterFilesMap.get(clusterId);
    if (!bucket) {
      bucket = [];
      clusterFilesMap.set(clusterId, bucket);
    }
    bucket.push(file);
  }

  const internalCounts = new Map<string, number>();
  const outboundSets = new Map<string, Set<string>>();

  for (const clusterId of clusterFilesMap.keys()) {
    internalCounts.set(clusterId, 0);
    outboundSets.set(clusterId, new Set());
  }

  for (const edge of edges) {
    if (edge.fromPath === edge.toPath) continue;
    const fromCluster = clusterByFile.get(edge.fromPath);
    const toCluster = clusterByFile.get(edge.toPath);
    if (!fromCluster || !toCluster) continue;

    if (fromCluster === toCluster) {
      internalCounts.set(fromCluster, (internalCounts.get(fromCluster) ?? 0) + 1);
    } else {
      outboundSets.get(fromCluster)?.add(toCluster);
    }
  }

  const clusterIds = Array.from(clusterFilesMap.keys()).sort();
  const baseLabelCounts = new Map<string, number>();
  for (const clusterId of clusterIds) {
    const label = makeBaseLabel(clusterId);
    baseLabelCounts.set(label, (baseLabelCounts.get(label) ?? 0) + 1);
  }

  return clusterIds.map((clusterId) => {
    const clusterFiles = clusterFilesMap.get(clusterId) ?? [];
    const baseLabel = makeBaseLabel(clusterId);
    const isDuplicateLabel = (baseLabelCounts.get(baseLabel) ?? 0) > 1;
    const prefix = clusterId.includes('/') ? clusterId.split('/')[0] : undefined;
    const label = isDuplicateLabel && prefix ? `${baseLabel} (${prefix})` : baseLabel;

    return {
      id: clusterId,
      label,
      role: inferClusterRole(clusterId, clusterFiles),
      filePaths: clusterFiles.map((f) => f.path).sort(),
      internalEdgeCount: internalCounts.get(clusterId) ?? 0,
      outboundClusterIds: Array.from(outboundSets.get(clusterId) ?? []).sort(),
    };
  });
}
