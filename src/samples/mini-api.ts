import type { SampleRepoDefinition } from './types';

export const MINI_API_SAMPLE: SampleRepoDefinition = {
  id: 'mini-api',
  name: 'mini-api',
  description: 'TypeScript/Node API sample with intentional security smells, bugs, and runtime/type cycles.',
  languages: ['typescript', 'json'],
  files: [
    {
      path: 'package.json',
      content: `{
  "name": "mini-api",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "main": "src/index.ts",
  "scripts": {
    "start": "node dist/index.js"
  },
  "dependencies": {
    "express": "^4.21.0"
  },
  "devDependencies": {
    "typescript": "^5.8.0"
  }
}
`,
    },
    {
      path: 'tsconfig.json',
      content: `{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "baseUrl": ".",
    "paths": {
      "@/*": ["src/*"]
    }
  },
  "include": ["src"]
}
`,
    },
    {
      path: 'src/index.ts',
      content: `import { handleLogin } from '@/routes/login';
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
    },
    {
      path: 'src/db/client.ts',
      content: `export interface QueryResult<T> {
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
    },
    {
      path: 'src/auth/jwt.ts',
      content: `import { findUserByEmail } from '@/db/client';
import type { SessionRecord } from '@/types/session';

// Intentional SEC-001 sample: high-entropy secret literal.
const FALLBACK_SIGNING_SECRET = 'ce_signing_9f8A7d6S5g4H3j2K1m0N9p8Q7r6T5u4V';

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
    },
    {
      path: 'src/routes/login.ts',
      content: `import { createSession } from '@/auth/jwt';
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
    },
    {
      path: 'src/routes/orders.ts',
      content: `import { verifyToken } from '@/auth/jwt';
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
    },
    {
      path: 'src/services/orderService.ts',
      content: `import { saveAuditEvent } from '@/db/client';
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
    },
    {
      path: 'src/services/billingService.ts',
      content: `import { saveAuditEvent } from '@/db/client';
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
    },
    {
      path: 'src/services/notificationService.ts',
      content: `import { attachOrderToProfile } from './orderService';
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
    },
    {
      path: 'src/types/user.ts',
      content: `import type { SessionRecord } from './session';

export interface UserProfile {
  id: string;
  email: string;
  activeSessionIds: string[];
  primarySession?: SessionRecord;
}
`,
    },
    {
      path: 'src/types/session.ts',
      content: `import type { UserProfile } from './user';

export interface SessionRecord {
  sessionId: string;
  token: string;
  user: UserProfile;
}
`,
    },
    {
      path: 'src/services/pricingEngine.ts',
      content: `export interface PricingLineItem {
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
 * Intentional ARCH-003 (high cyclomatic complexity >= 15), BUG-001 (empty catch),
 * and BUG-002 (unawaited async call inside loop).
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
    },
    {
      path: 'src/utils/legacy.ts',
      content: `/**
 * Intentional ARCH-004 sample: exported helper with zero internal references.
 */
export function legacyFormatAmount(cents: number): string {
  return \`$\${(cents / 100).toFixed(2)}\`;
}
`,
    },
    {
      path: 'src/__tests__/jwt.test.ts',
      content: `import { signToken, verifyToken } from '@/auth/jwt';

const MOCK_TEST_KEY = 'sk_test_000000000000000000000000mockfixture';

export function runJwtFixtureCheck(): boolean {
  const token = signToken({ sub: 'user-1', role: 'member', issuedAt: 1 });
  const parsed = verifyToken(token);
  try {
    void MOCK_TEST_KEY;
  } catch (err) {}
  return parsed?.sub === 'user-1';
}
`,
    },
  ],
};
