import { describe, expect, it } from 'vitest';
import { buildMiniApiFixture } from '@/engine/onboarding/testFixtures';
import { generateModuleReferenceMarkdown } from './moduleReferenceExporter';

describe('generateModuleReferenceMarkdown', () => {
  it('compiles AST signatures, docstrings, exports, and fanIn/fanOut for selected files and folders', () => {
    const { index } = buildMiniApiFixture();
    const markdown = generateModuleReferenceMarkdown(index, [
      'src/auth/jwt.ts',
      'src/services',
    ]);

    expect(markdown).toContain('# Module Reference — mini-api');
    expect(markdown).toContain('## `src/auth/jwt.ts`');
    expect(markdown).toContain('## `src/services/pricingEngine.ts`');
    expect(markdown).toContain('## `src/services/orderService.ts`');
    expect(markdown).not.toContain('## `src/utils/legacy.ts`');

    // Signatures, kinds, parameters, docstrings, fanIn/fanOut
    expect(markdown).toContain('signToken(payload: TokenPayload): string');
    expect(markdown).toContain('payload: TokenPayload');
    expect(markdown).toContain('Authenticates an email lookup and mints a session token.');
    expect(markdown).toContain('fanIn');
    expect(markdown).toContain('fanOut');
    expect(markdown).toContain('function');
    expect(markdown).toContain('interface');
  });

  it('marks generated usage examples explicitly with Unverified prose example', () => {
    const { index } = buildMiniApiFixture();
    const markdown = generateModuleReferenceMarkdown(index, ['src/auth/jwt.ts'], {
      includeUsageExamples: true,
    });

    expect(markdown).toContain('> **Unverified prose example**');
    expect(markdown).toContain('signToken');
  });

  it('omits unverified prose example callouts when includeUsageExamples is false', () => {
    const { index } = buildMiniApiFixture();
    const markdown = generateModuleReferenceMarkdown(index, ['src/auth/jwt.ts'], {
      includeUsageExamples: false,
    });

    expect(markdown).not.toContain('Unverified prose example');
  });

  it('returns an informative notice when no matching modules are selected', () => {
    const { index } = buildMiniApiFixture();
    const markdown = generateModuleReferenceMarkdown(index, ['nonexistent/path.ts']);
    expect(markdown).toContain('No matching modules selected');
  });
});
