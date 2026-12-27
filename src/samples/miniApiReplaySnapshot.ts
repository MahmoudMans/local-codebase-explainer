import type { ReplaySnapshot } from '@/types';

/**
 * Pre-sanitized, schema-v1 Mode C showcase snapshot of `mini-api` (`US-3.06`).
 * Contains zero raw secrets (`[REDACTED:API_KEY]` applied) and verified `file:line`
 * citations grounded directly in `sampleFiles`.
 */
export const MINI_API_REPLAY_SNAPSHOT: ReplaySnapshot = {
  schemaVersion: 1,
  repoName: 'mini-api',
  repoSummary:
    'TypeScript/Express sample API demonstrating JWT session flow, SQL interpolation risk, high cyclomatic complexity, a 3-file runtime circular dependency, and a separate type-only cycle.',
  generatedWithModel: 'qwen2.5-coder:7b (local Ollama)',
  languageCounts: {
    typescript: 10,
    json: 1,
  },
  subsystems: [
    {
      id: 'entry-routes',
      label: 'API Entry & Routes',
      role: 'api',
      filePaths: ['src/index.ts', 'src/routes/login.ts', 'src/routes/orders.ts'],
      internalEdgeCount: 2,
      outboundClusterIds: ['auth-layer', 'domain-services', 'db-storage'],
    },
    {
      id: 'auth-layer',
      label: 'Authentication',
      role: 'core',
      filePaths: ['src/auth/jwt.ts'],
      internalEdgeCount: 0,
      outboundClusterIds: ['db-storage', 'shared-types'],
    },
    {
      id: 'domain-services',
      label: 'Order & Billing Services',
      role: 'service',
      filePaths: [
        'src/services/orderService.ts',
        'src/services/billingService.ts',
        'src/services/notificationService.ts',
        'src/services/pricingEngine.ts',
      ],
      internalEdgeCount: 3,
      outboundClusterIds: ['db-storage', 'shared-types'],
    },
    {
      id: 'db-storage',
      label: 'Database Client',
      role: 'storage',
      filePaths: ['src/db/client.ts'],
      internalEdgeCount: 0,
      outboundClusterIds: [],
    },
    {
      id: 'shared-types',
      label: 'Shared Domain Types',
      role: 'core',
      filePaths: ['src/types/user.ts', 'src/types/session.ts'],
      internalEdgeCount: 2,
      outboundClusterIds: [],
    },
  ],
  edges: [
    { fromPath: 'src/index.ts', toPath: 'src/routes/login.ts', importedSymbols: ['handleLogin'], isTypeOnly: false, isCircularMember: false },
    { fromPath: 'src/index.ts', toPath: 'src/routes/orders.ts', importedSymbols: ['handleCreateOrder'], isTypeOnly: false, isCircularMember: false },
    { fromPath: 'src/index.ts', toPath: 'src/db/client.ts', importedSymbols: ['connectDatabase'], isTypeOnly: false, isCircularMember: false },
    { fromPath: 'src/routes/login.ts', toPath: 'src/auth/jwt.ts', importedSymbols: ['createSession'], isTypeOnly: false, isCircularMember: false },
    { fromPath: 'src/routes/login.ts', toPath: 'src/db/client.ts', importedSymbols: ['saveAuditEvent'], isTypeOnly: false, isCircularMember: false },
    { fromPath: 'src/routes/orders.ts', toPath: 'src/auth/jwt.ts', importedSymbols: ['verifyToken'], isTypeOnly: false, isCircularMember: false },
    { fromPath: 'src/routes/orders.ts', toPath: 'src/db/client.ts', importedSymbols: ['fetchOrderRecord'], isTypeOnly: false, isCircularMember: false },
    { fromPath: 'src/routes/orders.ts', toPath: 'src/services/orderService.ts', importedSymbols: ['placeOrder'], isTypeOnly: false, isCircularMember: false },
    { fromPath: 'src/routes/orders.ts', toPath: 'src/services/pricingEngine.ts', importedSymbols: ['calculateOrderTotal', 'PricingInput'], isTypeOnly: false, isCircularMember: false },
    { fromPath: 'src/auth/jwt.ts', toPath: 'src/db/client.ts', importedSymbols: ['findUserByEmail'], isTypeOnly: false, isCircularMember: false },
    { fromPath: 'src/auth/jwt.ts', toPath: 'src/types/session.ts', importedSymbols: ['SessionRecord'], isTypeOnly: true, isCircularMember: false },
    { fromPath: 'src/services/orderService.ts', toPath: 'src/services/billingService.ts', importedSymbols: ['chargeInvoice'], isTypeOnly: false, isCircularMember: true },
    { fromPath: 'src/services/billingService.ts', toPath: 'src/services/notificationService.ts', importedSymbols: ['sendOrderReceipt'], isTypeOnly: false, isCircularMember: true },
    { fromPath: 'src/services/notificationService.ts', toPath: 'src/services/orderService.ts', importedSymbols: ['attachOrderToProfile'], isTypeOnly: false, isCircularMember: true },
    { fromPath: 'src/services/orderService.ts', toPath: 'src/db/client.ts', importedSymbols: ['saveAuditEvent'], isTypeOnly: false, isCircularMember: false },
    { fromPath: 'src/services/billingService.ts', toPath: 'src/db/client.ts', importedSymbols: ['saveAuditEvent'], isTypeOnly: false, isCircularMember: false },
    { fromPath: 'src/types/user.ts', toPath: 'src/types/session.ts', importedSymbols: ['SessionRecord'], isTypeOnly: true, isCircularMember: true },
    { fromPath: 'src/types/session.ts', toPath: 'src/types/user.ts', importedSymbols: ['UserProfile'], isTypeOnly: true, isCircularMember: true },
  ],
  circularCycles: [
    {
      id: 'cycle-runtime-orders',
      paths: [
        'src/services/orderService.ts',
        'src/services/billingService.ts',
        'src/services/notificationService.ts',
        'src/services/orderService.ts',
      ],
      runtimeCycle: true,
    },
    {
      id: 'cycle-type-user-session',
      paths: [
        'src/types/user.ts',
        'src/types/session.ts',
        'src/types/user.ts',
      ],
      runtimeCycle: false,
    },
  ],
  diagrams: [
    {
      id: 'mini-api-arch',
      title: 'System Architecture — mini-api',
      kind: 'system_architecture',
      mermaid: [
        'flowchart TD',
        '  classDef storageNode fill:#132a2e,stroke:#2dd4bf,color:#e6edf3,stroke-width:1.5px',
        '  classDef cycleCluster fill:#2b1524,stroke:#f472b6,color:#e6edf3,stroke-width:2px',
        '  n_routes["API Entry & Routes (api, 3 files)"]',
        '  n_auth["Authentication (core, 1 file | 1 finding)"]',
        '  n_services["Order & Billing Services (service, 4 files | 2 findings) [CYCLE]"]',
        '  n_db[("Database Client (storage, 1 file | 1 finding)")]',
        '  n_types["Shared Domain Types (core, 2 files)"]',
        '  n_routes --> n_auth',
        '  n_routes --> n_services',
        '  n_routes --> n_db',
        '  n_auth --> n_db',
        '  n_auth -.-> n_types',
        '  n_services --> n_db',
        '  n_services -.-> n_types',
        '  class n_db storageNode',
        '  class n_services cycleCluster',
      ].join('\n'),
      nodeMap: {
        n_routes: ['src/index.ts', 'src/routes/login.ts', 'src/routes/orders.ts'],
        n_auth: ['src/auth/jwt.ts'],
        n_services: [
          'src/services/orderService.ts',
          'src/services/billingService.ts',
          'src/services/notificationService.ts',
          'src/services/pricingEngine.ts',
        ],
        n_db: ['src/db/client.ts'],
        n_types: ['src/types/user.ts', 'src/types/session.ts'],
      },
    },
    {
      id: 'mini-api-deps',
      title: 'Service Cycle & Dependencies — mini-api',
      kind: 'dependency_graph',
      mermaid: [
        'flowchart LR',
        '  classDef cycleNode fill:#2b1524,stroke:#f472b6,color:#e6edf3,stroke-width:2px',
        '  classDef typeCycleNode fill:#2c2210,stroke:#fbbf24,color:#e6edf3,stroke-width:1.5px,stroke-dasharray: 4 3',
        '  n_orders_route["src/routes/orders.ts"]',
        '  n_order_svc["src/services/orderService.ts [CYCLE]"]',
        '  n_billing_svc["src/services/billingService.ts [CYCLE]"]',
        '  n_notify_svc["src/services/notificationService.ts [CYCLE]"]',
        '  n_db_client["src/db/client.ts"]',
        '  n_user_type["src/types/user.ts [TYPE-CYCLE]"]',
        '  n_session_type["src/types/session.ts [TYPE-CYCLE]"]',
        '  n_orders_route --> n_order_svc',
        '  n_orders_route --> n_db_client',
        '  n_order_svc ==>|"cycle"| n_billing_svc',
        '  n_billing_svc ==>|"cycle"| n_notify_svc',
        '  n_notify_svc ==>|"cycle"| n_order_svc',
        '  n_order_svc --> n_db_client',
        '  n_billing_svc --> n_db_client',
        '  n_user_type -.->|"type cycle"| n_session_type',
        '  n_session_type -.->|"type cycle"| n_user_type',
        '  class n_order_svc,n_billing_svc,n_notify_svc cycleNode',
        '  class n_user_type,n_session_type typeCycleNode',
      ].join('\n'),
      nodeMap: {
        n_orders_route: ['src/routes/orders.ts'],
        n_order_svc: ['src/services/orderService.ts'],
        n_billing_svc: ['src/services/billingService.ts'],
        n_notify_svc: ['src/services/notificationService.ts'],
        n_db_client: ['src/db/client.ts'],
        n_user_type: ['src/types/user.ts'],
        n_session_type: ['src/types/session.ts'],
      },
    },
  ],
  sampleFiles: {
    'src/index.ts': `import { handleLogin } from '@/routes/login';
import { handleCreateOrder } from '@/routes/orders';
import { connectDatabase } from '@/db/client';

export interface RouteEntry {
  method: 'GET' | 'POST';
  path: string;
  handler: (body: Record<string, unknown>) => Promise<Record<string, unknown>>;
}

export const routes: RouteEntry[] = [
  { method: 'POST', path: '/api/login', handler: handleLogin },
  { method: 'POST', path: '/api/orders', handler: handleCreateOrder },
];

export async function startServer(port = 3000): Promise<{ port: number; routeCount: number }> {
  await connectDatabase();
  return { port, routeCount: routes.length };
}
`,
    'src/routes/login.ts': `import { createSession } from '@/auth/jwt';
import { saveAuditEvent } from '@/db/client';

export async function handleLogin(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const email = typeof body.email === 'string' ? body.email : '';
  if (!email) {
    return { status: 400, error: 'Email is required' };
  }

  const session = await createSession(email);
  if (!session) {
    return { status: 401, error: 'Invalid credentials' };
  }

  await saveAuditEvent('auth.login', session.sessionId);
  return { status: 200, token: session.token };
}
`,
    'src/routes/orders.ts': `import { verifyToken } from '@/auth/jwt';
import { fetchOrderRecord } from '@/db/client';
import { placeOrder } from '@/services/orderService';
import { calculateOrderTotal, type PricingInput } from '@/services/pricingEngine';

export async function handleCreateOrder(
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const token = typeof body.token === 'string' ? body.token : '';
  const payload = verifyToken(token);
  if (!payload) {
    return { status: 401, error: 'Unauthorized' };
  }

  const input = body.pricing as PricingInput;
  const total = await calculateOrderTotal(input);
  const created = await placeOrder(payload.sub, total);
  const persisted = await fetchOrderRecord(created.orderId);
  return { status: 201, order: persisted, total };
}
`,
    'src/auth/jwt.ts': `import { findUserByEmail } from '@/db/client';
import type { SessionRecord } from '@/types/session';

// Intentional SEC-001 sample (redacted for Mode C showcase).
const FALLBACK_SIGNING_SECRET = '[REDACTED:API_KEY]';

export interface TokenPayload {
  sub: string;
  role: 'admin' | 'member';
  issuedAt: number;
}

export function signToken(payload: TokenPayload): string {
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = btoa(JSON.stringify(payload));
  const signature = btoa(\`\${header}.\${body}.\${FALLBACK_SIGNING_SECRET}\`);
  return \`\${header}.\${body}.\${signature}\`;
}

export function verifyToken(raw: string): TokenPayload | null {
  const parts = raw.split('.');
  if (parts.length !== 3) {
    return null;
  }
  const encodedBody = parts[1];
  if (!encodedBody) {
    return null;
  }
  return JSON.parse(atob(encodedBody)) as TokenPayload;
}

export async function createSession(email: string): Promise<SessionRecord | null> {
  const result = await findUserByEmail(email);
  const user = result.rows[0];
  if (!user) {
    return null;
  }
  const token = signToken({ sub: user.id, role: 'member', issuedAt: Date.now() });
  return {
    sessionId: \`sess_\${user.id}\`,
    token,
    user: { id: user.id, email: user.email, activeSessionIds: [] },
  };
}
`,
    'src/db/client.ts': `export interface QueryResult<T> {
  rows: T[];
  rowCount: number;
}

const poolConfig = {
  maxConnections: 12,
  databaseUrl: 'postgres://localhost:5432/mini_api',
};

export async function connectDatabase(): Promise<boolean> {
  return Boolean(poolConfig.databaseUrl);
}

/**
 * Executes a SQL lookup for a user by email.
 * Intentional SEC-003 sample: interpolated user input inside SQL template literal.
 */
export async function findUserByEmail(email: string): Promise<QueryResult<{ id: string; email: string }>> {
  const sql = \`SELECT id, email FROM users WHERE email = '\${email}' LIMIT 1\`;
  void sql;
  return { rows: [], rowCount: 0 };
}

export async function saveAuditEvent(topic: string, payload: string): Promise<void> {
  void topic;
  void payload;
}

export async function fetchOrderRecord(orderId: string): Promise<{ id: string; status: string } | null> {
  const sql = \`SELECT id, status FROM orders WHERE id = '\${orderId}'\`;
  void sql;
  return { id: orderId, status: 'pending' };
}
`,
    'src/services/orderService.ts': `import { saveAuditEvent } from '@/db/client';
import type { UserProfile } from '@/types/user';
import { chargeInvoice } from './billingService';

export interface OrderSummary {
  orderId: string;
  userId: string;
  totalCents: number;
  state: 'placed' | 'cancelled';
}

export async function placeOrder(userId: string, totalCents: number): Promise<OrderSummary> {
  const orderId = \`ord_\${Date.now()}\`;
  await chargeInvoice(orderId, userId, totalCents);
  await saveAuditEvent('order.placed', orderId);
  return { orderId, userId, totalCents, state: 'placed' };
}

export function attachOrderToProfile(profile: UserProfile, sessionId: string): UserProfile {
  return {
    ...profile,
    activeSessionIds: [...profile.activeSessionIds, sessionId],
  };
}
`,
    'src/services/billingService.ts': `import { saveAuditEvent } from '@/db/client';
import type { SessionRecord } from '@/types/session';
import { sendOrderReceipt } from './notificationService';

export interface InvoiceRecord {
  invoiceId: string;
  orderId: string;
  amountCents: number;
}

export async function chargeInvoice(
  orderId: string,
  userId: string,
  amountCents: number,
): Promise<InvoiceRecord> {
  const invoiceId = \`inv_\${orderId}\`;
  await saveAuditEvent('billing.charged', invoiceId);
  await sendOrderReceipt(orderId, userId, invoiceId);
  return { invoiceId, orderId, amountCents };
}

export function isSessionBillable(session: SessionRecord): boolean {
  return Boolean(session.token && session.user.id);
}
`,
    'src/services/notificationService.ts': `import { attachOrderToProfile } from './orderService';
import type { UserProfile } from '@/types/user';

export interface ReceiptNotice {
  orderId: string;
  userId: string;
  invoiceId: string;
  delivered: boolean;
}

export async function sendOrderReceipt(
  orderId: string,
  userId: string,
  invoiceId: string,
): Promise<ReceiptNotice> {
  const profile: UserProfile = {
    id: userId,
    email: \`\${userId}@example.local\`,
    activeSessionIds: [],
  };
  attachOrderToProfile(profile, invoiceId);
  return { orderId, userId, invoiceId, delivered: true };
}
`,
    'src/services/pricingEngine.ts': `export interface PricingLineItem {
  sku: string;
  quantity: number;
  unitCents: number;
  taxable: boolean;
  promoEligible: boolean;
}

export interface PricingInput {
  items: PricingLineItem[];
  tier: 'free' | 'pro' | 'enterprise';
  region: 'US' | 'EU' | 'APAC';
  couponCode?: string;
  expressShipping: boolean;
  isHoliday: boolean;
  loyaltyYears: number;
}

async function recordMetric(name: string, value: number): Promise<void> {
  void name;
  void value;
}

/**
 * Calculates order total across pricing rules.
 * Intentional ARCH-003 (high CC >= 15), BUG-001 (empty catch), BUG-002 (unawaited async in loop).
 */
export async function calculateOrderTotal(input: PricingInput): Promise<number> {
  let subtotal = 0;

  for (const item of input.items) {
    if (item.quantity > 0 && item.unitCents > 0) {
      subtotal += item.quantity * item.unitCents;
      if (item.promoEligible || input.isHoliday) {
        subtotal -= Math.round(item.unitCents * 0.05);
      }
      // BUG-002: unawaited async metric call inside loop.
      recordMetric('item.priced', item.quantity);
    }
  }

  let discount = 0;
  if (input.tier === 'enterprise' && subtotal > 50000) {
    discount += 0.2;
  } else if (input.tier === 'enterprise' || input.loyaltyYears >= 5) {
    discount += 0.14;
  } else if (input.tier === 'pro' && subtotal > 20000) {
    discount += 0.1;
  } else if (input.tier === 'pro' || input.loyaltyYears >= 2) {
    discount += 0.06;
  }

  if (input.couponCode === 'SAVE10') {
    discount += 0.1;
  } else if (input.couponCode === 'WELCOME5') {
    discount += 0.05;
  } else if (input.couponCode === 'VIP15' && input.tier !== 'free') {
    discount += 0.15;
  }

  let taxRate = 0.07;
  if (input.region === 'EU') {
    taxRate = input.tier === 'enterprise' ? 0.19 : 0.21;
  } else if (input.region === 'APAC') {
    taxRate = input.isHoliday ? 0.08 : 0.1;
  }

  const shipping = input.expressShipping
    ? input.tier === 'enterprise'
      ? 0
      : 2500
    : subtotal > 15000
      ? 0
      : 900;

  try {
    const adjusted = Math.max(0, subtotal * (1 - Math.min(discount, 0.45)));
    return Math.round(adjusted * (1 + taxRate) + shipping);
  } catch (err) {}

  return subtotal + shipping;
}
`,
    'src/types/user.ts': `import type { SessionRecord } from './session';

export interface UserProfile {
  id: string;
  email: string;
  activeSessionIds: string[];
  primarySession?: SessionRecord;
}
`,
    'src/types/session.ts': `import type { UserProfile } from './user';

export interface SessionRecord {
  sessionId: string;
  token: string;
  user: UserProfile;
}
`,
  },
  findings: [
    {
      id: 'sec-001-jwt',
      ruleId: 'SEC-001',
      category: 'security',
      severity: 'high',
      filePath: 'src/auth/jwt.ts',
      startLine: 5,
      endLine: 5,
      snippet: "const FALLBACK_SIGNING_SECRET = '[REDACTED:API_KEY]';",
      message: 'Hardcoded fallback signing secret literal used directly inside signToken().',
      triageStatus: 'confirmed',
      llmExplanation:
        'Confirmed: signToken() concatenates FALLBACK_SIGNING_SECRET into every issued token with no environment lookup. Secret redacted in this snapshot.',
      suggestedPatchDiff: [
        '--- a/src/auth/jwt.ts',
        '+++ b/src/auth/jwt.ts',
        '@@ -4,2 +4,4 @@',
        "-const FALLBACK_SIGNING_SECRET = '[REDACTED:API_KEY]';",
        '+const SIGNING_SECRET = process.env.JWT_SIGNING_SECRET;',
        "+if (!SIGNING_SECRET) throw new Error('JWT_SIGNING_SECRET is required');",
      ].join('\n'),
    },
    {
      id: 'sec-003-sql-users',
      ruleId: 'SEC-003',
      category: 'security',
      severity: 'high',
      filePath: 'src/db/client.ts',
      startLine: 19,
      endLine: 23,
      snippet: "const sql = `SELECT id, email FROM users WHERE email = '${email}' LIMIT 1`;",
      message: 'String-interpolated SQL query risks SQL injection from login email input.',
      triageStatus: 'confirmed',
      llmExplanation:
        'Confirmed: handleLogin() passes unescaped body.email directly through createSession() into findUserByEmail(). Switch to parameterized placeholders.',
    },
    {
      id: 'arch-001-cycle',
      ruleId: 'ARCH-001',
      category: 'architecture',
      severity: 'medium',
      filePath: 'src/services/orderService.ts',
      startLine: 12,
      endLine: 17,
      snippet: 'await chargeInvoice(orderId, userId, totalCents);',
      message:
        '3-file runtime circular dependency: orderService.ts → billingService.ts → notificationService.ts → orderService.ts.',
      triageStatus: 'confirmed',
      llmExplanation:
        'Confirmed runtime loop. Extract attachOrderToProfile() into a neutral shared module to break the cycle cleanly without runtime TDZ risk.',
    },
    {
      id: 'arch-003-pricing-cc',
      ruleId: 'ARCH-003',
      category: 'architecture',
      severity: 'medium',
      filePath: 'src/services/pricingEngine.ts',
      startLine: 28,
      endLine: 82,
      snippet: 'export async function calculateOrderTotal(input: PricingInput): Promise<number>',
      message: 'High cyclomatic complexity (CC=19), plus empty catch block (BUG-001) and unawaited recordMetric() in loop (BUG-002).',
      triageStatus: 'needs_review',
    },
  ],
  recordedTurns: [
    {
      question: 'How does authentication work end to end, and are there any security risks?',
      traceSteps: [
        {
          tool: 'get_repo_map',
          args: { maxTokens: 1200 },
          summary: 'Mapped 11 source files; identified src/routes/login.ts, src/auth/jwt.ts, and high fan-in hub src/db/client.ts.',
          durationMs: 14,
        },
        {
          tool: 'read_file_lines',
          args: { filePath: 'src/routes/login.ts', startLine: 1, endLine: 20 },
          summary: 'Inspected handleLogin(): validates email string, calls createSession(), emits auth.login audit event.',
          durationMs: 9,
        },
        {
          tool: 'read_file_lines',
          args: { filePath: 'src/auth/jwt.ts', startLine: 1, endLine: 44 },
          summary: 'Inspected signToken(), verifyToken(), createSession(), and redacted FALLBACK_SIGNING_SECRET.',
          durationMs: 11,
        },
        {
          tool: 'read_file_lines',
          args: { filePath: 'src/db/client.ts', startLine: 19, endLine: 23 },
          summary: 'Confirmed interpolated SQL template literal in findUserByEmail().',
          durationMs: 8,
        },
      ],
      answerMarkdown: [
        '### End-to-End Authentication Flow',
        '',
        '1. `POST /api/login` is registered in `src/index.ts:L11-L14` and delegates to `handleLogin()`.',
        '2. `handleLogin()` in `src/routes/login.ts:L4-L17` checks that `body.email` is a non-empty string, calls `createSession(email)`, and logs `auth.login` via `saveAuditEvent()`.',
        '3. `createSession()` in `src/auth/jwt.ts:L32-L44` queries the database via `findUserByEmail(email)` and signs a token with `signToken()`.',
        '4. `verifyToken()` in `src/auth/jwt.ts:L20-L30` decodes the payload **without verifying the signature**.',
        '',
        '### Confirmed Security Risks',
        '- **Hardcoded secret (`SEC-001`):** `FALLBACK_SIGNING_SECRET` is embedded directly at `src/auth/jwt.ts:L5` (redacted as `[REDACTED:API_KEY]`).',
        '- **SQL injection (`SEC-003`):** `findUserByEmail()` interpolates `email` straight into SQL at `src/db/client.ts:L19-L23`.',
      ].join('\n'),
      verifiedCitations: [
        {
          label: 'src/index.ts:L11-L14',
          filePath: 'src/index.ts',
          startLine: 11,
          endLine: 14,
          status: 'verified',
        },
        {
          label: 'src/routes/login.ts:L4-L17',
          filePath: 'src/routes/login.ts',
          startLine: 4,
          endLine: 17,
          status: 'verified',
        },
        {
          label: 'src/auth/jwt.ts:L5',
          filePath: 'src/auth/jwt.ts',
          startLine: 5,
          endLine: 5,
          status: 'verified',
        },
        {
          label: 'src/auth/jwt.ts:L20-L30',
          filePath: 'src/auth/jwt.ts',
          startLine: 20,
          endLine: 30,
          status: 'repaired',
        },
        {
          label: 'src/auth/jwt.ts:L32-L44',
          filePath: 'src/auth/jwt.ts',
          startLine: 32,
          endLine: 44,
          status: 'verified',
        },
        {
          label: 'src/db/client.ts:L19-L23',
          filePath: 'src/db/client.ts',
          startLine: 19,
          endLine: 23,
          status: 'verified',
        },
      ],
    },
    {
      question: 'Why is there a circular dependency in services, and how does pricingEngine risk stability?',
      traceSteps: [
        {
          tool: 'get_dependents',
          args: { filePath: 'src/services/orderService.ts', depth: 3 },
          summary: 'Reverse BFS traced notificationService.ts → billingService.ts → orderService.ts runtime loop.',
          durationMs: 12,
        },
        {
          tool: 'get_prescan_findings',
          args: { category: 'architecture' },
          summary: 'Returned ARCH-001 runtime cycle and ARCH-003 high complexity (CC=19) in calculateOrderTotal().',
          durationMs: 6,
        },
        {
          tool: 'read_file_lines',
          args: { filePath: 'src/services/pricingEngine.ts', startLine: 28, endLine: 82 },
          summary: 'Verified unawaited recordMetric() call on line 38 and empty catch block on line 79.',
          durationMs: 10,
        },
      ],
      answerMarkdown: [
        '### Runtime Circular Dependency (`ARCH-001`)',
        '',
        'The order pipeline forms a 3-file **runtime** import cycle (distinct from the harmless `import type` cycle between `src/types/user.ts` and `src/types/session.ts`):',
        '- `placeOrder()` in `src/services/orderService.ts:L12-L17` calls `chargeInvoice()`.',
        '- `chargeInvoice()` in `src/services/billingService.ts:L11-L20` calls `sendOrderReceipt()`.',
        '- `sendOrderReceipt()` in `src/services/notificationService.ts:L11-L23` calls back into `attachOrderToProfile()` from `orderService.ts`.',
        '',
        '**Recommended fix:** move `attachOrderToProfile()` into a neutral helper (e.g. `src/services/profileOrders.ts`) so dependencies flow strictly one way.',
        '',
        '### Pricing Engine Stability (`pricingEngine.ts`)',
        '- `calculateOrderTotal()` at `src/services/pricingEngine.ts:L28-L82` combines discount, coupon, regional tax, and shipping rules (CC=19).',
        '- `recordMetric()` is called **without `await`** inside the item loop at `src/services/pricingEngine.ts:L38`.',
        '- An empty `catch (err) {}` block at `src/services/pricingEngine.ts:L79` silently swallows calculation errors.',
      ].join('\n'),
      verifiedCitations: [
        {
          label: 'src/services/orderService.ts:L12-L17',
          filePath: 'src/services/orderService.ts',
          startLine: 12,
          endLine: 17,
          status: 'verified',
        },
        {
          label: 'src/services/billingService.ts:L11-L20',
          filePath: 'src/services/billingService.ts',
          startLine: 11,
          endLine: 20,
          status: 'verified',
        },
        {
          label: 'src/services/notificationService.ts:L11-L23',
          filePath: 'src/services/notificationService.ts',
          startLine: 11,
          endLine: 23,
          status: 'verified',
        },
        {
          label: 'src/services/pricingEngine.ts:L28-L82',
          filePath: 'src/services/pricingEngine.ts',
          startLine: 28,
          endLine: 82,
          status: 'verified',
        },
        {
          label: 'src/services/pricingEngine.ts:L38',
          filePath: 'src/services/pricingEngine.ts',
          startLine: 38,
          endLine: 38,
          status: 'repaired',
        },
        {
          label: 'src/services/pricingEngine.ts:L79',
          filePath: 'src/services/pricingEngine.ts',
          startLine: 79,
          endLine: 79,
          status: 'verified',
        },
      ],
    },
  ],
};
