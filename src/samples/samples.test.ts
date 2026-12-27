import { describe, expect, it } from 'vitest';
import { getSampleRepo, SAMPLE_REPOS } from './index';

describe('built-in sample repositories', () => {
  it('exposes mini-api and py-service sample repos', () => {
    const ids = SAMPLE_REPOS.map((repo) => repo.id);
    expect(ids).toEqual(['mini-api', 'py-service']);
    expect(getSampleRepo('mini-api')?.name).toBe('mini-api');
    expect(getSampleRepo('py-service')?.name).toBe('py-service');
    expect(getSampleRepo('missing')).toBeUndefined();
  });

  describe('mini-api (TypeScript/Node)', () => {
    it('contains ~14 files with expected manifests, entry points, and test file', () => {
      const repo = getSampleRepo('mini-api');
      expect(repo).toBeDefined();
      const paths = repo!.files.map((f) => f.path);

      expect(paths.length).toBeGreaterThanOrEqual(13);
      expect(paths.length).toBeLessThanOrEqual(16);
      expect(paths).toEqual(
        expect.arrayContaining([
          'package.json',
          'tsconfig.json',
          'src/index.ts',
          'src/routes/login.ts',
          'src/routes/orders.ts',
          'src/db/client.ts',
          'src/auth/jwt.ts',
          'src/services/orderService.ts',
          'src/services/billingService.ts',
          'src/services/notificationService.ts',
          'src/types/user.ts',
          'src/types/session.ts',
          'src/services/pricingEngine.ts',
          'src/utils/legacy.ts',
          'src/__tests__/jwt.test.ts',
        ]),
      );

      const tsconfig = JSON.parse(repo!.files.find((f) => f.path === 'tsconfig.json')!.content);
      expect(tsconfig.compilerOptions.baseUrl).toBe('.');
      expect(tsconfig.compilerOptions.paths['@/*']).toEqual(['src/*']);
    });

    it('embeds intentional deterministic findings and a false-positive test fixture', () => {
      const repo = getSampleRepo('mini-api')!;
      const byPath = new Map(repo.files.map((f) => [f.path, f.content]));

      // SEC-003 SQL interpolation in high fan-in hub db/client.ts
      expect(byPath.get('src/db/client.ts')).toMatch(/SELECT.*\$\{/s);

      // SEC-001 high-entropy hardcoded secret in auth/jwt.ts
      expect(byPath.get('src/auth/jwt.ts')).toMatch(/ce_signing_[A-Za-z0-9]{20,}/);

      // 3-file runtime cycle: orderService -> billingService -> notificationService -> orderService
      expect(byPath.get('src/services/orderService.ts')).toContain('./billingService');
      expect(byPath.get('src/services/billingService.ts')).toContain('./notificationService');
      expect(byPath.get('src/services/notificationService.ts')).toContain('./orderService');

      // Type-only cycle: types/user.ts <-> types/session.ts
      expect(byPath.get('src/types/user.ts')).toMatch(/import type\s+\{.*\}\s+from\s+['"]\.\/session['"]/);
      expect(byPath.get('src/types/session.ts')).toMatch(/import type\s+\{.*\}\s+from\s+['"]\.\/user['"]/);

      // ARCH-003 high CC (>= 15), BUG-001 empty catch, BUG-002 unawaited async in loop
      const pricing = byPath.get('src/services/pricingEngine.ts')!;
      const branchMatches = pricing.match(/\b(if|for|while|case|catch)\b|&&|\|\||\?(?!\.)/g) ?? [];
      expect(branchMatches.length).toBeGreaterThanOrEqual(15);
      expect(pricing).toMatch(/catch\s*\([^)]*\)\s*\{\s*\}/);
      expect(pricing).toMatch(/for\s*\([^)]*\)\s*\{[\s\S]*?(?<!await\s)recordMetric\(/);

      // ARCH-004 unused export in legacy.ts
      expect(byPath.get('src/utils/legacy.ts')).toMatch(/export\s+function\s+legacyFormatAmount/);

      // False-positive suppression test fixture
      const testFile = byPath.get('src/__tests__/jwt.test.ts')!;
      expect(testFile).toMatch(/sk_test_|mock/i);
      expect(testFile).toMatch(/catch\s*(\([^)]*\))?\s*\{\s*\}/);

      // Ensure hub db/client.ts has multiple inbound references (fan-in >= 3)
      const dbImporters = repo.files.filter(
        (f) => f.path !== 'src/db/client.ts' && f.content.includes('db/client'),
      );
      expect(dbImporters.length).toBeGreaterThanOrEqual(3);
    });
  });

  describe('py-service (Python)', () => {
    it('contains ~10 Python/manifest files with intentional findings and cycle', () => {
      const repo = getSampleRepo('py-service');
      expect(repo).toBeDefined();
      const paths = repo!.files.map((f) => f.path);

      expect(paths.length).toBeGreaterThanOrEqual(9);
      expect(paths.length).toBeLessThanOrEqual(12);
      expect(paths).toEqual(
        expect.arrayContaining([
          'pyproject.toml',
          'app/main.py',
          'app/db/queries.py',
          'app/auth/tokens.py',
          'app/services/cart.py',
          'app/services/inventory.py',
          'app/services/pricing.py',
          'app/utils/deprecated.py',
          'tests/test_auth.py',
        ]),
      );

      const byPath = new Map(repo!.files.map((f) => [f.path, f.content]));

      // Entry point and FastAPI routes
      const mainPy = byPath.get('app/main.py')!;
      expect(mainPy).toContain('if __name__ == "__main__":');
      expect(mainPy).toContain('@app.get');
      expect(mainPy).toContain('@app.post');

      // SEC-003 SQL f-string
      expect(byPath.get('app/db/queries.py')).toMatch(/f["']SELECT\s+.*\{/);

      // SEC-001 hardcoded secret + BUG-001 except Exception: pass
      const tokensPy = byPath.get('app/auth/tokens.py')!;
      expect(tokensPy).toMatch(/ce_py_signing_[A-Za-z0-9]{20,}/);
      expect(tokensPy).toMatch(/except\s+Exception:\s*\n\s+pass/);

      // 3-file runtime cycle: cart -> inventory -> pricing -> cart
      expect(byPath.get('app/services/cart.py')).toContain('inventory');
      expect(byPath.get('app/services/inventory.py')).toContain('pricing');
      expect(byPath.get('app/services/pricing.py')).toContain('cart');

      // ARCH-003 CC >= 15 in pricing.py
      const pricingPy = byPath.get('app/services/pricing.py')!;
      const branchMatches = pricingPy.match(/\b(if|elif|for|while|and|or)\b/g) ?? [];
      expect(branchMatches.length).toBeGreaterThanOrEqual(15);

      // ARCH-004 unused export in deprecated.py
      expect(byPath.get('app/utils/deprecated.py')).toMatch(/def\s+legacy_tax_rate/);

      // False-positive test file
      expect(byPath.get('tests/test_auth.py')).toMatch(/def\s+test_/);
    });
  });
});
