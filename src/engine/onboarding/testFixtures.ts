import { enrichRepoGraph } from '@/engine/graph';
import { MINI_API_SAMPLE } from '@/samples/mini-api';
import type {
  CodeSymbol,
  DependencyEdge,
  IndexedFile,
  PreScanFinding,
  RepoIndex,
} from '@/types';

function lineOf(content: string, needle: string): number {
  const lines = content.split('\n');
  const idx = lines.findIndex((line) => line.includes(needle));
  if (idx === -1) {
    throw new Error(`Needle not found in fixture content: ${needle}`);
  }
  return idx + 1;
}

function findBlockEnd(content: string, startLine: number): number {
  const lines = content.split('\n');
  let depth = 0;
  let seenOpen = false;
  for (let i = startLine - 1; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    for (const ch of line) {
      if (ch === '{') {
        depth += 1;
        seenOpen = true;
      } else if (ch === '}') {
        depth -= 1;
      }
    }
    if (seenOpen && depth <= 0) {
      return i + 1;
    }
  }
  return Math.min(lines.length, startLine + 4);
}

function makeSymbol(
  fileContents: Record<string, string>,
  filePath: string,
  name: string,
  kind: CodeSymbol['kind'],
  needle: string,
  signature: string,
  options: {
    exported?: boolean;
    complexity?: number;
    docstring?: string;
    endLine?: number;
  } = {},
): CodeSymbol {
  const content = fileContents[filePath] ?? '';
  const startLine = lineOf(content, needle);
  const endLine = options.endLine ?? findBlockEnd(content, startLine);
  return {
    id: `${filePath}::${name}::${startLine}`,
    filePath,
    name,
    kind,
    signature,
    ...(options.docstring ? { docstring: options.docstring } : {}),
    exported: options.exported ?? true,
    startLine,
    endLine,
    cyclomaticComplexity: options.complexity ?? 1,
  };
}

export interface SampleFixtureBundle {
  index: RepoIndex;
  fileContents: Record<string, string>;
}

/**
 * Builds a deterministic RepoIndex grounded in the real MINI_API_SAMPLE files
 * and processed through the real graph enrichment pipeline (Tarjan, HubScore,
 * Subsystem clustering).
 */
export function buildMiniApiFixture(): SampleFixtureBundle {
  const fileContents: Record<string, string> = {};
  const rawFiles: Record<string, IndexedFile> = {};

  for (const file of MINI_API_SAMPLE.files) {
    fileContents[file.path] = file.content;
    const isTs = file.path.endsWith('.ts');
    const isTest = file.path.includes('__tests__');
    rawFiles[file.path] = {
      path: file.path,
      language: isTs ? 'typescript' : 'json',
      sizeBytes: file.content.length,
      lineCount: file.content.split('\n').length,
      sha256: `sha-${file.path}`,
      isTestFile: isTest,
      isEntryPoint: file.path === 'src/index.ts',
      symbolIds: [],
      exportNames: [],
      importsRaw: [],
      fanIn: 0,
      fanOut: 0,
      hubScore: 0,
      maxFunctionComplexity: 1,
      skeletonText: '',
    };
  }

  const symbolList: CodeSymbol[] = [
    makeSymbol(fileContents, 'src/index.ts', 'RouteEntry', 'interface', 'export interface RouteEntry', 'export interface RouteEntry', {
      docstring: 'Describes a registered HTTP route handler.',
    }),
    makeSymbol(fileContents, 'src/index.ts', 'POST /api/login', 'route', "path: '/api/login'", "POST /api/login -> handleLogin", {
      endLine: lineOf(fileContents['src/index.ts'] ?? '', "path: '/api/login'"),
    }),
    makeSymbol(fileContents, 'src/index.ts', 'startServer', 'function', 'export async function startServer', 'export async function startServer(port = 3000)', {
      complexity: 2,
      docstring: 'Boots the database pool and initializes API routes.',
    }),
    makeSymbol(fileContents, 'src/db/client.ts', 'QueryResult', 'interface', 'export interface QueryResult', 'export interface QueryResult<T>', {
      docstring: 'Generic SQL query result wrapper.',
    }),
    makeSymbol(fileContents, 'src/db/client.ts', 'connectDatabase', 'function', 'export async function connectDatabase', 'export async function connectDatabase(): Promise<boolean>', {
      complexity: 1,
    }),
    makeSymbol(fileContents, 'src/db/client.ts', 'findUserByEmail', 'function', 'export async function findUserByEmail', 'export async function findUserByEmail(email: string)', {
      complexity: 2,
      docstring: 'Executes a SQL lookup for a user by email.',
    }),
    makeSymbol(fileContents, 'src/db/client.ts', 'saveAuditEvent', 'function', 'export async function saveAuditEvent', 'export async function saveAuditEvent(topic: string, payload: string)', {
      complexity: 1,
    }),
    makeSymbol(fileContents, 'src/db/client.ts', 'fetchOrderRecord', 'function', 'export async function fetchOrderRecord', 'export async function fetchOrderRecord(orderId: string)', {
      complexity: 2,
    }),
    makeSymbol(fileContents, 'src/auth/jwt.ts', 'TokenPayload', 'interface', 'export interface TokenPayload', 'export interface TokenPayload', {
      docstring: 'Decoded JWT claims payload.',
    }),
    makeSymbol(fileContents, 'src/auth/jwt.ts', 'signToken', 'function', 'export function signToken', 'export function signToken(payload: TokenPayload): string', {
      complexity: 2,
    }),
    makeSymbol(fileContents, 'src/auth/jwt.ts', 'verifyToken', 'function', 'export function verifyToken', 'export function verifyToken(raw: string): TokenPayload | null', {
      complexity: 4,
    }),
    makeSymbol(fileContents, 'src/auth/jwt.ts', 'createSession', 'function', 'export async function createSession', 'export async function createSession(email: string)', {
      complexity: 4,
      docstring: 'Authenticates an email lookup and mints a session token.',
    }),
    makeSymbol(fileContents, 'src/routes/login.ts', 'handleLogin', 'function', 'export async function handleLogin', 'export async function handleLogin(body)', {
      complexity: 4,
      docstring: 'Validates credentials and returns a signed bearer token.',
    }),
    makeSymbol(fileContents, 'src/routes/orders.ts', 'handleCreateOrder', 'function', 'export async function handleCreateOrder', 'export async function handleCreateOrder(body)', {
      complexity: 4,
      docstring: 'Verifies token, prices order, charges invoice, and persists record.',
    }),
    makeSymbol(fileContents, 'src/services/orderService.ts', 'OrderSummary', 'interface', 'export interface OrderSummary', 'export interface OrderSummary'),
    makeSymbol(fileContents, 'src/services/orderService.ts', 'placeOrder', 'function', 'export async function placeOrder', 'export async function placeOrder(userId, totalCents)', {
      complexity: 2,
    }),
    makeSymbol(fileContents, 'src/services/orderService.ts', 'attachOrderToProfile', 'function', 'export function attachOrderToProfile', 'export function attachOrderToProfile(profile, sessionId)', {
      complexity: 1,
    }),
    makeSymbol(fileContents, 'src/services/billingService.ts', 'InvoiceRecord', 'interface', 'export interface InvoiceRecord', 'export interface InvoiceRecord'),
    makeSymbol(fileContents, 'src/services/billingService.ts', 'chargeInvoice', 'function', 'export async function chargeInvoice', 'export async function chargeInvoice(orderId, userId, amountCents)', {
      complexity: 2,
    }),
    makeSymbol(fileContents, 'src/services/billingService.ts', 'isSessionBillable', 'function', 'export function isSessionBillable', 'export function isSessionBillable(session)', {
      complexity: 2,
    }),
    makeSymbol(fileContents, 'src/services/notificationService.ts', 'ReceiptNotice', 'interface', 'export interface ReceiptNotice', 'export interface ReceiptNotice'),
    makeSymbol(fileContents, 'src/services/notificationService.ts', 'sendOrderReceipt', 'function', 'export async function sendOrderReceipt', 'export async function sendOrderReceipt(orderId, userId, invoiceId)', {
      complexity: 2,
    }),
    makeSymbol(fileContents, 'src/types/user.ts', 'UserProfile', 'interface', 'export interface UserProfile', 'export interface UserProfile'),
    makeSymbol(fileContents, 'src/types/session.ts', 'SessionRecord', 'interface', 'export interface SessionRecord', 'export interface SessionRecord'),
    makeSymbol(fileContents, 'src/services/pricingEngine.ts', 'PricingLineItem', 'interface', 'export interface PricingLineItem', 'export interface PricingLineItem'),
    makeSymbol(fileContents, 'src/services/pricingEngine.ts', 'PricingInput', 'interface', 'export interface PricingInput', 'export interface PricingInput'),
    makeSymbol(fileContents, 'src/services/pricingEngine.ts', 'calculateOrderTotal', 'function', 'export async function calculateOrderTotal', 'export async function calculateOrderTotal(input: PricingInput)', {
      complexity: 19,
      docstring: 'Calculates order total across pricing rules.',
    }),
    makeSymbol(fileContents, 'src/services/pricingEngine.ts', 'recordMetric', 'function', 'async function recordMetric', 'async function recordMetric(name: string, value: number)', {
      exported: false,
      complexity: 1,
    }),
    makeSymbol(fileContents, 'src/utils/legacy.ts', 'legacyFormatAmount', 'function', 'export function legacyFormatAmount', 'export function legacyFormatAmount(cents: number)', {
      complexity: 1,
    }),
    makeSymbol(fileContents, 'src/__tests__/jwt.test.ts', 'runJwtFixtureCheck', 'function', 'export function runJwtFixtureCheck', 'export function runJwtFixtureCheck(): boolean', {
      complexity: 2,
    }),
  ];

  const symbols: Record<string, CodeSymbol> = {};
  for (const sym of symbolList) {
    symbols[sym.id] = sym;
    const file = rawFiles[sym.filePath];
    if (file) {
      file.symbolIds.push(sym.id);
      if (sym.exported) {
        file.exportNames.push(sym.name);
      }
      if (sym.cyclomaticComplexity > file.maxFunctionComplexity) {
        file.maxFunctionComplexity = sym.cyclomaticComplexity;
      }
    }
  }

  const rawEdges: DependencyEdge[] = [
    { fromPath: 'src/index.ts', toPath: 'src/routes/login.ts', importedSymbols: ['handleLogin'], isTypeOnly: false, isCircularMember: false },
    { fromPath: 'src/index.ts', toPath: 'src/routes/orders.ts', importedSymbols: ['handleCreateOrder'], isTypeOnly: false, isCircularMember: false },
    { fromPath: 'src/index.ts', toPath: 'src/db/client.ts', importedSymbols: ['connectDatabase'], isTypeOnly: false, isCircularMember: false },
    { fromPath: 'src/auth/jwt.ts', toPath: 'src/db/client.ts', importedSymbols: ['findUserByEmail'], isTypeOnly: false, isCircularMember: false },
    { fromPath: 'src/auth/jwt.ts', toPath: 'src/types/session.ts', importedSymbols: ['SessionRecord'], isTypeOnly: true, isCircularMember: false },
    { fromPath: 'src/routes/login.ts', toPath: 'src/auth/jwt.ts', importedSymbols: ['createSession'], isTypeOnly: false, isCircularMember: false },
    { fromPath: 'src/routes/login.ts', toPath: 'src/db/client.ts', importedSymbols: ['saveAuditEvent'], isTypeOnly: false, isCircularMember: false },
    { fromPath: 'src/routes/orders.ts', toPath: 'src/auth/jwt.ts', importedSymbols: ['verifyToken'], isTypeOnly: false, isCircularMember: false },
    { fromPath: 'src/routes/orders.ts', toPath: 'src/db/client.ts', importedSymbols: ['fetchOrderRecord'], isTypeOnly: false, isCircularMember: false },
    { fromPath: 'src/routes/orders.ts', toPath: 'src/services/orderService.ts', importedSymbols: ['placeOrder'], isTypeOnly: false, isCircularMember: false },
    { fromPath: 'src/routes/orders.ts', toPath: 'src/services/pricingEngine.ts', importedSymbols: ['calculateOrderTotal', 'PricingInput'], isTypeOnly: false, isCircularMember: false },
    { fromPath: 'src/services/orderService.ts', toPath: 'src/db/client.ts', importedSymbols: ['saveAuditEvent'], isTypeOnly: false, isCircularMember: false },
    { fromPath: 'src/services/orderService.ts', toPath: 'src/types/user.ts', importedSymbols: ['UserProfile'], isTypeOnly: true, isCircularMember: false },
    { fromPath: 'src/services/orderService.ts', toPath: 'src/services/billingService.ts', importedSymbols: ['chargeInvoice'], isTypeOnly: false, isCircularMember: false },
    { fromPath: 'src/services/billingService.ts', toPath: 'src/db/client.ts', importedSymbols: ['saveAuditEvent'], isTypeOnly: false, isCircularMember: false },
    { fromPath: 'src/services/billingService.ts', toPath: 'src/types/session.ts', importedSymbols: ['SessionRecord'], isTypeOnly: true, isCircularMember: false },
    { fromPath: 'src/services/billingService.ts', toPath: 'src/services/notificationService.ts', importedSymbols: ['sendOrderReceipt'], isTypeOnly: false, isCircularMember: false },
    { fromPath: 'src/services/notificationService.ts', toPath: 'src/services/orderService.ts', importedSymbols: ['attachOrderToProfile'], isTypeOnly: false, isCircularMember: false },
    { fromPath: 'src/services/notificationService.ts', toPath: 'src/types/user.ts', importedSymbols: ['UserProfile'], isTypeOnly: true, isCircularMember: false },
    { fromPath: 'src/types/user.ts', toPath: 'src/types/session.ts', importedSymbols: ['SessionRecord'], isTypeOnly: true, isCircularMember: false },
    { fromPath: 'src/types/session.ts', toPath: 'src/types/user.ts', importedSymbols: ['UserProfile'], isTypeOnly: true, isCircularMember: false },
    { fromPath: 'src/__tests__/jwt.test.ts', toPath: 'src/auth/jwt.ts', importedSymbols: ['signToken', 'verifyToken'], isTypeOnly: false, isCircularMember: false },
  ];

  const enriched = enrichRepoGraph(rawFiles, rawEdges);

  const preScanFindings: PreScanFinding[] = [
    {
      id: 'f-sec-003',
      ruleId: 'SEC-003',
      category: 'security',
      severity: 'high',
      filePath: 'src/db/client.ts',
      startLine: lineOf(fileContents['src/db/client.ts'] ?? '', 'SELECT id, email FROM users'),
      endLine: lineOf(fileContents['src/db/client.ts'] ?? '', 'SELECT id, email FROM users'),
      snippet: 'const sql = `SELECT id, email FROM users ...`',
      message: 'Interpolated SQL query detected.',
      triageStatus: 'pending',
    },
    {
      id: 'f-sec-001',
      ruleId: 'SEC-001',
      category: 'security',
      severity: 'high',
      filePath: 'src/auth/jwt.ts',
      startLine: lineOf(fileContents['src/auth/jwt.ts'] ?? '', 'FALLBACK_SIGNING_SECRET'),
      endLine: lineOf(fileContents['src/auth/jwt.ts'] ?? '', 'FALLBACK_SIGNING_SECRET'),
      snippet: "const FALLBACK_SIGNING_SECRET = '...'",
      message: 'Hardcoded high-entropy secret literal.',
      triageStatus: 'pending',
    },
    {
      id: 'f-arch-003',
      ruleId: 'ARCH-003',
      category: 'architecture',
      severity: 'medium',
      filePath: 'src/services/pricingEngine.ts',
      startLine: lineOf(fileContents['src/services/pricingEngine.ts'] ?? '', 'calculateOrderTotal'),
      endLine: lineOf(fileContents['src/services/pricingEngine.ts'] ?? '', 'calculateOrderTotal'),
      snippet: 'export async function calculateOrderTotal',
      message: 'High cyclomatic complexity (CC=19).',
      triageStatus: 'pending',
    },
  ];

  const totalLines = Object.values(enriched.files).reduce((sum, f) => sum + f.lineCount, 0);

  return {
    index: {
      repoId: 'repo-mini-api',
      name: 'mini-api',
      rootFingerprint: 'fp-mini-api-v1',
      indexedAt: 1_700_000_000_000,
      totalFiles: Object.keys(enriched.files).length,
      totalLines,
      languageCounts: { typescript: 13, json: 2 },
      frameworksDetected: ['Express'],
      files: enriched.files,
      symbols,
      edges: enriched.edges,
      circularCycles: enriched.circularCycles,
      subsystems: enriched.subsystems,
      preScanFindings,
      externalDeps: ['express'],
    },
    fileContents,
  };
}
