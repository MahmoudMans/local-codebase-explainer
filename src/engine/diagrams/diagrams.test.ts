import { describe, expect, it, vi } from 'vitest';
import {
  exportDiagramAsMmd,
  exportSvgMarkup,
  generateDataModelDiagram,
  generateDependencyGraphDiagram,
  generateSequenceDiagram,
  generateSystemArchitectureDiagram,
  generateValidatedDiagram,
  quoteMermaidLabel,
  rasterizeSvgToPngBlob,
  sanitizeMermaidLabel,
  sanitizeNodeId,
  stripHtmlTags,
  validateMermaidSyntax,
} from './index';
import type { LlmChatProvider, StreamChatOptions, StreamChatResult } from '@/engine/llm';
import type { CodeSymbol, DependencyEdge, IndexedFile, PreScanFinding, RepoIndex } from '@/types';
import { MODE_A_BUDGET, MODE_B_BUDGET } from '@/types';

function makeFile(overrides: Partial<IndexedFile> & { path: string }): IndexedFile {
  return {
    language: 'typescript',
    sizeBytes: 256,
    lineCount: 40,
    sha256: 'abc123',
    isTestFile: false,
    isEntryPoint: false,
    symbolIds: [],
    exportNames: [],
    importsRaw: [],
    fanIn: 0,
    fanOut: 0,
    hubScore: 0.2,
    maxFunctionComplexity: 2,
    skeletonText: '',
    ...overrides,
  };
}

function makeSymbol(overrides: Partial<CodeSymbol> & Pick<CodeSymbol, 'id' | 'filePath' | 'name' | 'kind'>): CodeSymbol {
  return {
    signature: `export ${overrides.kind} ${overrides.name}`,
    exported: true,
    startLine: 1,
    endLine: 10,
    cyclomaticComplexity: 1,
    ...overrides,
  };
}

function makeFinding(overrides: Partial<PreScanFinding> & Pick<PreScanFinding, 'id' | 'filePath'>): PreScanFinding {
  return {
    ruleId: 'SEC-001',
    category: 'security',
    severity: 'high',
    startLine: 1,
    endLine: 1,
    snippet: 'const secret = "x"',
    message: 'Test finding',
    triageStatus: 'pending',
    ...overrides,
  };
}

function createSyntheticRepoIndex(): RepoIndex {
  const files: Record<string, IndexedFile> = {
    'src/index.ts': makeFile({
      path: 'src/index.ts',
      isEntryPoint: true,
      importsRaw: ['express', './routes/orders', './db/client'],
      fanIn: 0,
      fanOut: 2,
      hubScore: 0.6,
      symbolIds: ['src/index.ts::startServer::1'],
    }),
    'src/routes/orders.ts': makeFile({
      path: 'src/routes/orders.ts',
      importsRaw: ['@/services/orderService', '@/db/client'],
      fanIn: 1,
      fanOut: 2,
      hubScore: 0.7,
      symbolIds: ['src/routes/orders.ts::createOrderRoute::1'],
    }),
    'src/services/orderService.ts': makeFile({
      path: 'src/services/orderService.ts',
      importsRaw: ['./billingService', '@/types/user', '@/db/client'],
      fanIn: 2,
      fanOut: 3,
      hubScore: 0.9,
      symbolIds: ['src/services/orderService.ts::OrderEntity::1'],
    }),
    'src/services/billingService.ts': makeFile({
      path: 'src/services/billingService.ts',
      importsRaw: ['./notificationService'],
      fanIn: 1,
      fanOut: 1,
      hubScore: 0.5,
      symbolIds: ['src/services/billingService.ts::InvoiceModel::1'],
    }),
    'src/services/notificationService.ts': makeFile({
      path: 'src/services/notificationService.ts',
      importsRaw: ['./orderService'],
      fanIn: 1,
      fanOut: 1,
      hubScore: 0.5,
    }),
    'src/db/client.ts': makeFile({
      path: 'src/db/client.ts',
      importsRaw: ['pg'],
      fanIn: 3,
      fanOut: 0,
      hubScore: 0.95,
      symbolIds: ['src/db/client.ts::users::1'],
    }),
    'src/types/user.ts': makeFile({
      path: 'src/types/user.ts',
      importsRaw: ['./session'],
      fanIn: 2,
      fanOut: 1,
      hubScore: 0.4,
      symbolIds: ['src/types/user.ts::UserProfile::1', 'src/types/user.ts::UserRole::10'],
    }),
    'src/types/session.ts': makeFile({
      path: 'src/types/session.ts',
      importsRaw: ['./user'],
      fanIn: 1,
      fanOut: 1,
      hubScore: 0.35,
      symbolIds: ['src/types/session.ts::SessionRecord::1', 'src/types/session.ts::SessionId::10'],
    }),
    'src/core/weird(file)[v1].ts': makeFile({
      path: 'src/core/weird(file)[v1].ts',
      importsRaw: [],
      fanIn: 0,
      fanOut: 0,
      hubScore: 0.1,
      symbolIds: ['src/core/weird(file)[v1].ts::ConfigStruct::1'],
    }),
  };

  const symbols: Record<string, CodeSymbol> = {
    'src/index.ts::startServer::1': makeSymbol({
      id: 'src/index.ts::startServer::1',
      filePath: 'src/index.ts',
      name: 'startServer',
      kind: 'function',
      signature: 'export async function startServer(port: number)',
    }),
    'src/routes/orders.ts::createOrderRoute::1': makeSymbol({
      id: 'src/routes/orders.ts::createOrderRoute::1',
      filePath: 'src/routes/orders.ts',
      name: 'POST /orders',
      kind: 'route',
      signature: 'POST /orders -> handleCreateOrder(req, res)',
    }),
    'src/services/orderService.ts::OrderEntity::1': makeSymbol({
      id: 'src/services/orderService.ts::OrderEntity::1',
      filePath: 'src/services/orderService.ts',
      name: 'OrderEntity',
      kind: 'class',
      signature: 'export class OrderEntity extends UserProfile { id: string; user: UserProfile }',
    }),
    'src/services/billingService.ts::InvoiceModel::1': makeSymbol({
      id: 'src/services/billingService.ts::InvoiceModel::1',
      filePath: 'src/services/billingService.ts',
      name: 'InvoiceModel',
      kind: 'interface',
      signature: 'export interface InvoiceModel { order: OrderEntity; amountCents: number }',
    }),
    'src/db/client.ts::users::1': makeSymbol({
      id: 'src/db/client.ts::users::1',
      filePath: 'src/db/client.ts',
      name: 'users',
      kind: 'table',
      signature: 'CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT)',
    }),
    'src/types/user.ts::UserProfile::1': makeSymbol({
      id: 'src/types/user.ts::UserProfile::1',
      filePath: 'src/types/user.ts',
      name: 'UserProfile',
      kind: 'interface',
      signature: 'export interface UserProfile { id: string; role: UserRole; session?: SessionRecord }',
    }),
    'src/types/user.ts::UserRole::10': makeSymbol({
      id: 'src/types/user.ts::UserRole::10',
      filePath: 'src/types/user.ts',
      name: 'UserRole',
      kind: 'enum',
      signature: 'export enum UserRole { Admin, Member }',
    }),
    'src/types/session.ts::SessionRecord::1': makeSymbol({
      id: 'src/types/session.ts::SessionRecord::1',
      filePath: 'src/types/session.ts',
      name: 'SessionRecord',
      kind: 'interface',
      signature: 'export interface SessionRecord { id: SessionId; user: UserProfile }',
    }),
    'src/types/session.ts::SessionId::10': makeSymbol({
      id: 'src/types/session.ts::SessionId::10',
      filePath: 'src/types/session.ts',
      name: 'SessionId',
      kind: 'type',
      signature: 'export type SessionId = string',
    }),
    'src/core/weird(file)[v1].ts::ConfigStruct::1': makeSymbol({
      id: 'src/core/weird(file)[v1].ts::ConfigStruct::1',
      filePath: 'src/core/weird(file)[v1].ts',
      name: 'ConfigStruct',
      kind: 'struct',
      signature: 'struct ConfigStruct { host: String }',
    }),
  };

  const edges: DependencyEdge[] = [
    { fromPath: 'src/index.ts', toPath: 'src/routes/orders.ts', importedSymbols: ['handleCreateOrder'], isTypeOnly: false, isCircularMember: false },
    { fromPath: 'src/index.ts', toPath: 'src/db/client.ts', importedSymbols: ['connectDb'], isTypeOnly: false, isCircularMember: false },
    { fromPath: 'src/routes/orders.ts', toPath: 'src/services/orderService.ts', importedSymbols: ['placeOrder'], isTypeOnly: false, isCircularMember: false },
    { fromPath: 'src/routes/orders.ts', toPath: 'src/db/client.ts', importedSymbols: ['saveOrder'], isTypeOnly: false, isCircularMember: false },
    { fromPath: 'src/services/orderService.ts', toPath: 'src/services/billingService.ts', importedSymbols: ['charge'], isTypeOnly: false, isCircularMember: true },
    { fromPath: 'src/services/billingService.ts', toPath: 'src/services/notificationService.ts', importedSymbols: ['notify'], isTypeOnly: false, isCircularMember: true },
    { fromPath: 'src/services/notificationService.ts', toPath: 'src/services/orderService.ts', importedSymbols: ['attachReceipt'], isTypeOnly: false, isCircularMember: true },
    { fromPath: 'src/services/orderService.ts', toPath: 'src/db/client.ts', importedSymbols: ['audit'], isTypeOnly: false, isCircularMember: false },
    { fromPath: 'src/services/orderService.ts', toPath: 'src/types/user.ts', importedSymbols: ['UserProfile'], isTypeOnly: true, isCircularMember: false },
    { fromPath: 'src/types/user.ts', toPath: 'src/types/session.ts', importedSymbols: ['SessionRecord'], isTypeOnly: true, isCircularMember: true },
    { fromPath: 'src/types/session.ts', toPath: 'src/types/user.ts', importedSymbols: ['UserProfile'], isTypeOnly: true, isCircularMember: true },
  ];

  return {
    repoId: 'synth-api',
    name: 'synth-api',
    rootFingerprint: 'fp-synth',
    indexedAt: 1700000000000,
    totalFiles: Object.keys(files).length,
    totalLines: 360,
    languageCounts: { typescript: 9 },
    frameworksDetected: ['Express'],
    files,
    symbols,
    edges,
    circularCycles: [
      {
        id: 'cycle-rt',
        paths: [
          'src/services/orderService.ts',
          'src/services/billingService.ts',
          'src/services/notificationService.ts',
          'src/services/orderService.ts',
        ],
        runtimeCycle: true,
      },
      {
        id: 'cycle-type',
        paths: ['src/types/user.ts', 'src/types/session.ts', 'src/types/user.ts'],
        runtimeCycle: false,
      },
    ],
    subsystems: [
      {
        id: 'src',
        label: 'Core Engine',
        role: 'core',
        filePaths: ['src/index.ts'],
        internalEdgeCount: 0,
        outboundClusterIds: ['src/routes', 'src/db'],
      },
      {
        id: 'src/routes',
        label: 'API Routes (beta)',
        role: 'api',
        filePaths: ['src/routes/orders.ts'],
        internalEdgeCount: 0,
        outboundClusterIds: ['src/services', 'src/db'],
      },
      {
        id: 'src/services',
        label: 'Services <img src=x onerror=alert(1)>',
        role: 'service',
        filePaths: [
          'src/services/orderService.ts',
          'src/services/billingService.ts',
          'src/services/notificationService.ts',
        ],
        internalEdgeCount: 3,
        outboundClusterIds: ['src/db', 'src/types'],
      },
      {
        id: 'src/db',
        label: 'Database',
        role: 'storage',
        filePaths: ['src/db/client.ts'],
        internalEdgeCount: 0,
        outboundClusterIds: [],
      },
      {
        id: 'src/types',
        label: 'Types [v1]',
        role: 'config',
        filePaths: ['src/types/user.ts', 'src/types/session.ts'],
        internalEdgeCount: 2,
        outboundClusterIds: [],
      },
    ],
    preScanFindings: [
      makeFinding({ id: 'f1', filePath: 'src/services/orderService.ts', ruleId: 'ARCH-001' }),
      makeFinding({ id: 'f2', filePath: 'src/db/client.ts', ruleId: 'SEC-003' }),
    ],
    externalDeps: ['express', 'pg'],
  };
}

function makeMockProvider(
  mode: 'ollama' | 'webllm' | 'replay',
  responses: Array<string | Error>,
): { provider: LlmChatProvider; calls: StreamChatOptions[] } {
  const calls: StreamChatOptions[] = [];
  let idx = 0;
  const provider: LlmChatProvider = {
    mode,
    async chat(options: StreamChatOptions): Promise<StreamChatResult> {
      calls.push(options);
      const next = responses[idx] ?? responses[responses.length - 1] ?? '';
      idx += 1;
      if (next instanceof Error) {
        throw next;
      }
      return {
        content: next,
        durationMs: 12,
        aborted: false,
      };
    },
  };
  return { provider, calls };
}

describe('Mermaid strict sanitization helpers', () => {
  it('generates alphanumeric-only collision-free node IDs prefixed safely', () => {
    const idA = sanitizeNodeId('src/a/index.ts');
    const idB = sanitizeNodeId('src/b/index.ts');
    const idWeird = sanitizeNodeId('src/core/weird(file)[v1]:<x>.ts');
    const idReserved = sanitizeNodeId('end');

    expect(idA).toMatch(/^n_[a-z0-9_]+$/);
    expect(idB).toMatch(/^n_[a-z0-9_]+$/);
    expect(idWeird).toMatch(/^n_[a-z0-9_]+$/);
    expect(idReserved).toMatch(/^n_[a-z0-9_]+$/);
    expect(idA).not.toBe(idB);
    expect(idReserved).not.toBe('end');
  });

  it('strips HTML tags, angle brackets, and quotes labels safely', () => {
    expect(stripHtmlTags('Hello <script>alert(1)</script> <b>World</b> < >')).toBe(
      'Hello alert(1) World',
    );
    expect(sanitizeMermaidLabel('API (v1/v2): [orders] "beta" <em>live</em>')).toBe(
      "API (v1/v2): [orders] 'beta' live",
    );
    const quoted = quoteMermaidLabel('path/to/file (a): [b]');
    expect(quoted.startsWith('"')).toBe(true);
    expect(quoted.endsWith('"')).toBe(true);
    expect(quoted).not.toContain('<');
    expect(quoted).not.toContain('>');
  });
});

describe('AST diagram generators', () => {
  it('generates System Architecture flowchart TD with subsystems, externalDeps, and sanitized nodeBindings', () => {
    const index = createSyntheticRepoIndex();
    const artifact = generateSystemArchitectureDiagram(index);

    expect(artifact.kind).toBe('system_architecture');
    expect(artifact.validationStatus).toBe('ast_fallback');
    expect(artifact.repairAttempts).toBe(0);
    expect(artifact.mermaidSource.startsWith('flowchart TD')).toBe(true);
    expect(artifact.mermaidSource).not.toContain('<img');
    expect(artifact.mermaidSource).not.toContain('onerror=');
    expect(artifact.mermaidSource).toContain('express');
    expect(artifact.mermaidSource).toContain('pg');

    const bindings = Object.values(artifact.nodeBindings);
    const servicesBinding = bindings.find((b) => b.role === 'service');
    expect(servicesBinding).toBeDefined();
    expect(servicesBinding?.filePaths).toHaveLength(3);
    expect(servicesBinding?.findingCount).toBe(1);
    expect(servicesBinding?.fanIn).toBe(1);
    expect(servicesBinding?.fanOut).toBe(2);

    const dbBinding = bindings.find((b) => b.role === 'storage');
    expect(dbBinding).toBeDefined();
    expect(dbBinding?.findingCount).toBe(1);
    expect(dbBinding?.fanIn).toBe(3);
    expect(artifact.mermaidSource).toContain('[(');
  });

  it('generates Module Dependency flowchart LR highlighting runtime vs type cycles and respecting hideTypeOnly', () => {
    const index = createSyntheticRepoIndex();
    const full = generateDependencyGraphDiagram(index, { hideTypeOnly: false });

    expect(full.kind).toBe('dependency_graph');
    expect(full.mermaidSource.startsWith('flowchart LR')).toBe(true);
    expect(full.mermaidSource).toContain('classDef cycleNode');
    expect(full.mermaidSource).toContain('classDef typeCycleNode');
    expect(full.mermaidSource).toContain('orderService.ts');
    expect(full.mermaidSource).toContain('session.ts');

    const fullBindings = Object.values(full.nodeBindings);
    expect(fullBindings.find((b) => b.filePaths[0] === 'src/services/orderService.ts')?.role).toBe('cycle');
    expect(fullBindings.find((b) => b.filePaths[0] === 'src/types/session.ts')?.role).toBe('type-cycle');

    const runtimeOnly = generateDependencyGraphDiagram(index, { hideTypeOnly: true });
    expect(runtimeOnly.mermaidSource).toContain('orderService.ts');
    expect(runtimeOnly.mermaidSource).toContain('classDef cycleNode');
    expect(runtimeOnly.mermaidSource).not.toContain('session.ts');
    expect(runtimeOnly.mermaidSource).not.toContain('types/user.ts');
  });

  it('supports N-hop focus subgraph isolator (1–3 hops and direction) without losing cycle highlights', () => {
    const index = createSyntheticRepoIndex();

    const oneHopDown = generateDependencyGraphDiagram(index, {
      focusPath: 'src/routes/orders.ts',
      hops: 1,
      direction: 'downstream',
    });
    const downFiles = Object.values(oneHopDown.nodeBindings).flatMap((b) => b.filePaths);
    expect(downFiles).toContain('src/routes/orders.ts');
    expect(downFiles).toContain('src/services/orderService.ts');
    expect(downFiles).toContain('src/db/client.ts');
    expect(downFiles).not.toContain('src/index.ts');
    expect(downFiles).not.toContain('src/services/billingService.ts');

    const oneHopUp = generateDependencyGraphDiagram(index, {
      focusPath: 'src/services/orderService.ts',
      hops: 1,
      direction: 'upstream',
    });
    const upFiles = Object.values(oneHopUp.nodeBindings).flatMap((b) => b.filePaths);
    expect(upFiles).toContain('src/services/orderService.ts');
    expect(upFiles).toContain('src/routes/orders.ts');
    expect(upFiles).toContain('src/services/notificationService.ts');
    expect(upFiles).not.toContain('src/db/client.ts');

    const twoHopsBoth = generateDependencyGraphDiagram(index, {
      focusPath: 'src/services/orderService.ts',
      hops: 2,
      direction: 'both',
      hideTypeOnly: true,
    });
    const twoHopFiles = Object.values(twoHopsBoth.nodeBindings).flatMap((b) => b.filePaths);
    expect(twoHopFiles).toContain('src/services/billingService.ts');
    expect(twoHopFiles).toContain('src/services/notificationService.ts');
    expect(twoHopFiles).toContain('src/index.ts');
    // Runtime cycle remains highlighted inside focused neighborhood
    expect(twoHopsBoth.mermaidSource).toContain('cycleNode');
  });

  it('styles blastRadiusPaths distinctly inside dependency graph', () => {
    const index = createSyntheticRepoIndex();
    const blastSet = new Set(['src/routes/orders.ts', 'src/index.ts']);
    const artifact = generateDependencyGraphDiagram(index, {
      blastRadiusPaths: blastSet,
    });

    expect(artifact.mermaidSource).toContain('classDef blastNode');
    expect(artifact.mermaidSource).toContain('[BLAST]');
    const ordersBinding = Object.values(artifact.nodeBindings).find(
      (b) => b.filePaths[0] === 'src/routes/orders.ts',
    );
    expect(ordersBinding?.role).toBe('blast-radius');
  });

  it('generates Sequence diagram tracing entry route to internal modules and storage without unmatched activations', () => {
    const index = createSyntheticRepoIndex();
    const artifact = generateSequenceDiagram(index, {
      entryFilePath: 'src/routes/orders.ts',
      maxSteps: 12,
    });

    expect(artifact.kind).toBe('sequence');
    expect(artifact.mermaidSource.startsWith('sequenceDiagram')).toBe(true);
    expect(artifact.mermaidSource).toContain('actor p_caller as Caller');
    expect(artifact.mermaidSource).not.toMatch(/^\s*(?:actor|participant)\s+\S+\s+as\s+"/m);
    expect(artifact.mermaidSource).toContain('orders.ts');
    expect(artifact.mermaidSource).toContain('orderService.ts');
    expect(artifact.mermaidSource).toContain('client.ts');
    expect(artifact.mermaidSource).not.toMatch(/->>\+/);
    expect(Object.keys(artifact.nodeBindings).length).toBeGreaterThanOrEqual(3);
  });

  it('generates Data / Type Model classDiagram with interface/type/class/struct/enum/table symbols and relationships', () => {
    const index = createSyntheticRepoIndex();
    const artifact = generateDataModelDiagram(index);

    expect(artifact.kind).toBe('data_model');
    expect(artifact.mermaidSource.startsWith('classDiagram')).toBe(true);
    expect(artifact.mermaidSource).toContain('<<interface>>');
    expect(artifact.mermaidSource).toContain('<<enumeration>>');
    expect(artifact.mermaidSource).toContain('<<struct>>');
    expect(artifact.mermaidSource).toContain('<<table>>');
    expect(artifact.mermaidSource).toContain('<<type>>');
    expect(artifact.mermaidSource).toContain('UserProfile');
    expect(artifact.mermaidSource).toContain('OrderEntity');
    // Relationship inferred from extends/uses
    expect(artifact.mermaidSource).toMatch(/(-->|--\|>|\.\.>)/);

    const bindings = Object.values(artifact.nodeBindings);
    expect(bindings.some((b) => b.label === 'UserProfile' && b.role === 'interface')).toBe(true);
    expect(bindings.some((b) => b.label === 'users' && b.role === 'table')).toBe(true);
  });

  it('produces guaranteed-parseable Mermaid syntax across all 4 generators via real mermaid.parse', async () => {
    const index = createSyntheticRepoIndex();
    const artifacts = [
      generateSystemArchitectureDiagram(index),
      generateDependencyGraphDiagram(index, { hideTypeOnly: false }),
      generateDependencyGraphDiagram(index, {
        hideTypeOnly: true,
        focusPath: 'src/services/orderService.ts',
        hops: 2,
        direction: 'both',
        blastRadiusPaths: new Set(['src/routes/orders.ts']),
      }),
      generateSequenceDiagram(index, { entryFilePath: 'src/routes/orders.ts' }),
      generateDataModelDiagram(index),
    ];

    for (const artifact of artifacts) {
      const check = await validateMermaidSyntax(artifact.mermaidSource);
      expect(check, `Expected valid Mermaid for ${artifact.kind}:\n${artifact.mermaidSource}`).toEqual({
        valid: true,
      });
    }
  });
});

describe('Mermaid validation and self-repair loop', () => {
  it('extracts errorLine and errorMessage from parser failures', async () => {
    const ok = await validateMermaidSyntax('flowchart TD\n  a["A"] --> b["B"]', async () => ({
      diagramType: 'flowchart-v2',
    }));
    expect(ok).toEqual({ valid: true });

    const fail = await validateMermaidSyntax('flowchart TD\n  a[bad(paren)] --> b', async () => {
      const err = new Error('Parse error on line 2:\nExpecting SQE, got PS');
      throw err;
    });
    expect(fail.valid).toBe(false);
    if (!fail.valid) {
      expect(fail.errorLine).toBe(2);
      expect(fail.errorMessage).toContain('Parse error on line 2');
    }

    const empty = await validateMermaidSyntax('   ');
    expect(empty.valid).toBe(false);
  });

  it('returns llm_valid when Attempt 0 passes validation', async () => {
    const index = createSyntheticRepoIndex();
    const { provider, calls } = makeMockProvider('ollama', [
      '```mermaid\nflowchart TD\n  n1["API"] --> n2["DB"]\n```',
    ]);
    const parseFn = vi.fn(async () => ({ diagramType: 'flowchart-v2' }));

    const result = await generateValidatedDiagram({
      index,
      kind: 'system_architecture',
      mode: 'ollama',
      llmProvider: provider,
      model: 'qwen2.5-coder:7b',
      mermaidParseFn: parseFn,
    });

    expect(result.validationStatus).toBe('llm_valid');
    expect(result.repairAttempts).toBe(0);
    expect(result.mermaidSource).toBe('flowchart TD\n  n1["API"] --> n2["DB"]');
    expect(calls).toHaveLength(1);
    expect(Object.keys(result.nodeBindings).length).toBeGreaterThan(0);
  });

  it('repairs syntax errors on attempt 2 sending only broken draft and parser error line', async () => {
    const index = createSyntheticRepoIndex();
    const broken1 = 'flowchart TD\n  a[bad(1)] --> b';
    const broken2 = 'flowchart TD\n  a[still(2)] --> b';
    const fixed = 'flowchart TD\n  a["fixed"] --> b["ok"]';

    const { provider, calls } = makeMockProvider('ollama', [broken1, broken2, fixed]);
    const parseFn = vi.fn(async (src: string) => {
      if (src.includes('bad(1)')) {
        throw new Error('Parse error on line 2: unexpected paren (1)');
      }
      if (src.includes('still(2)')) {
        throw new Error('Parse error on line 2: unexpected paren (2)');
      }
      return { diagramType: 'flowchart-v2' };
    });

    const result = await generateValidatedDiagram({
      index,
      kind: 'system_architecture',
      mode: 'ollama',
      llmProvider: provider,
      model: 'qwen2.5-coder:7b',
      mermaidParseFn: parseFn,
    });

    expect(result.validationStatus).toBe('llm_repaired');
    expect(result.repairAttempts).toBe(2);
    expect(result.mermaidSource).toBe(fixed);
    expect(calls).toHaveLength(3);

    const repairPrompt1 = calls[1]?.messages.map((m) => m.content).join('\n') ?? '';
    expect(repairPrompt1).toContain(broken1);
    expect(repairPrompt1).toContain('line 2');
    expect(repairPrompt1).toContain('unexpected paren (1)');
    expect(repairPrompt1).not.toContain('src/services/orderService.ts');
  });

  it('falls back to AST diagram after 3 failed repair retries in Mode A (ollama)', async () => {
    const index = createSyntheticRepoIndex();
    const { provider, calls } = makeMockProvider('ollama', [
      'flowchart TD\n  broken0',
      'flowchart TD\n  broken1',
      'flowchart TD\n  broken2',
      'flowchart TD\n  broken3',
    ]);
    const parseFn = vi.fn(async () => {
      throw new Error('Parse error on line 2: invalid arrow');
    });

    const result = await generateValidatedDiagram({
      index,
      kind: 'system_architecture',
      mode: 'ollama',
      llmProvider: provider,
      model: 'qwen2.5-coder:7b',
      mermaidParseFn: parseFn,
    });

    expect(result.validationStatus).toBe('ast_fallback');
    expect(result.repairAttempts).toBe(MODE_A_BUDGET.diagramRepairRetries);
    expect(calls).toHaveLength(1 + MODE_A_BUDGET.diagramRepairRetries);
    expect(result.mermaidSource.startsWith('flowchart TD')).toBe(true);
    expect(result.mermaidSource).not.toContain('broken');
  });

  it('falls back to AST diagram after 2 failed repair retries in Mode B (webllm)', async () => {
    const index = createSyntheticRepoIndex();
    const { provider, calls } = makeMockProvider('webllm', [
      'flowchart TD\n  broken0',
      'flowchart TD\n  broken1',
      'flowchart TD\n  broken2',
    ]);
    const parseFn = vi.fn(async () => {
      throw new Error('Parse error on line 2: bad syntax');
    });

    const result = await generateValidatedDiagram({
      index,
      kind: 'system_architecture',
      mode: 'webllm',
      llmProvider: provider,
      model: 'Qwen2.5-Coder-1.5B',
      mermaidParseFn: parseFn,
    });

    expect(result.validationStatus).toBe('ast_fallback');
    expect(result.repairAttempts).toBe(MODE_B_BUDGET.diagramRepairRetries);
    expect(calls).toHaveLength(1 + MODE_B_BUDGET.diagramRepairRetries);
  });

  it('returns immediate AST fallback without calling LLM in replay mode or when unconfigured', async () => {
    const index = createSyntheticRepoIndex();
    const { provider, calls } = makeMockProvider('replay', ['flowchart TD\n  x --> y']);

    const replayResult = await generateValidatedDiagram({
      index,
      kind: 'dependency_graph',
      mode: 'replay',
      llmProvider: provider,
      model: 'ignored',
    });
    expect(replayResult.validationStatus).toBe('ast_fallback');
    expect(replayResult.repairAttempts).toBe(0);
    expect(calls).toHaveLength(0);

    const noProviderResult = await generateValidatedDiagram({
      index,
      kind: 'data_model',
      mode: 'ollama',
    });
    expect(noProviderResult.validationStatus).toBe('ast_fallback');
    expect(noProviderResult.repairAttempts).toBe(0);
  });
});

describe('Diagram exporters', () => {
  it('exports clean .mmd source and standalone watermark-free SVG with xmlns', () => {
    const index = createSyntheticRepoIndex();
    const artifact = generateSystemArchitectureDiagram(index);
    const mmd = exportDiagramAsMmd(artifact);
    expect(mmd).toContain('flowchart TD');
    expect(mmd).not.toContain('```');
    expect(mmd.endsWith('\n')).toBe(true);

    const dirtySvg =
      '<svg width="400" height="200" viewBox="0 0 400 200"><script>alert(1)</script><iframe src="https://evil.example"></iframe><object data="x"></object><embed src="y"/><a href="vbscript:msgbox(1)">bad</a><a xlink:href="data:text/html,&lt;script&gt;alert(1)&lt;/script&gt;">bad2</a><g onclick="evil()"><rect width="10" height="10"/></g></svg>';
    const cleanSvg = exportSvgMarkup(dirtySvg);
    expect(cleanSvg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(cleanSvg).not.toContain('<script');
    expect(cleanSvg).not.toContain('<iframe');
    expect(cleanSvg).not.toContain('<object');
    expect(cleanSvg).not.toContain('<embed');
    expect(cleanSvg.toLowerCase()).not.toContain('vbscript:');
    expect(cleanSvg.toLowerCase()).not.toContain('data:text/html');
    expect(cleanSvg).not.toContain('onclick');
    expect(cleanSvg.toLowerCase()).not.toContain('watermark');
  });

  it('rasterizes standalone SVG to PNG Blob using scale factor', async () => {
    const originalCreateObjectUrl = URL.createObjectURL;
    const originalRevokeObjectUrl = URL.revokeObjectURL;
    const originalImage = globalThis.Image;
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    const originalToBlob = HTMLCanvasElement.prototype.toBlob;

    URL.createObjectURL = vi.fn(() => 'blob:mock-svg');
    URL.revokeObjectURL = vi.fn();

    class MockImage {
      onload: (() => void) | null = null;
      onerror: ((err: unknown) => void) | null = null;
      naturalWidth = 300;
      naturalHeight = 150;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    globalThis.Image = MockImage as unknown as typeof Image;

    const fillRect = vi.fn();
    const drawImage = vi.fn();
    const scale = vi.fn();
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
      fillStyle: '',
      fillRect,
      drawImage,
      scale,
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext;

    HTMLCanvasElement.prototype.toBlob = vi.fn(function (callback: BlobCallback, type?: string) {
      callback(new Blob(['png-bytes'], { type: type ?? 'image/png' }));
    });

    try {
      const blob = await rasterizeSvgToPngBlob(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 150"></svg>',
        2,
      );
      expect(blob.type).toBe('image/png');
      expect(scale).toHaveBeenCalledWith(2, 2);
      expect(drawImage).toHaveBeenCalled();
    } finally {
      URL.createObjectURL = originalCreateObjectUrl;
      URL.revokeObjectURL = originalRevokeObjectUrl;
      globalThis.Image = originalImage;
      HTMLCanvasElement.prototype.getContext = originalGetContext;
      HTMLCanvasElement.prototype.toBlob = originalToBlob;
    }
  });
});
