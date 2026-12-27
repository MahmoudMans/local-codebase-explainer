import { describe, expect, it } from 'vitest';
import {
  createGitignoreMatcher,
  getIgnoredDirectorySegment,
  isBinaryBytes,
  isBinaryExtension,
  isGeneratedFile,
  isLockfilePath,
  isMinifiedFile,
  isTestFilePath,
  parseGitignore,
} from './filters';

describe('parseGitignore and createGitignoreMatcher', () => {
  it('handles comments, blanks, escaped chars, globs, directory rules, and negation', () => {
    const rules = parseGitignore(`
# Comment line
   
\\#not-a-comment.txt
*.log
!important.log
logs/
/root-only.txt
src/generated
**/fixtures/**
file[0-9].tmp
`);
    const isIgnored = createGitignoreMatcher(rules);

    expect(isIgnored('#not-a-comment.txt')).toBe(true);
    expect(isIgnored('debug.log')).toBe(true);
    expect(isIgnored('nested/debug.log')).toBe(true);
    expect(isIgnored('important.log')).toBe(false);
    expect(isIgnored('nested/important.log')).toBe(false);
    expect(isIgnored('logs/app.txt')).toBe(true);
    expect(isIgnored('a/logs/app.txt')).toBe(true);
    expect(isIgnored('logs', true)).toBe(true);
    expect(isIgnored('logs', false)).toBe(false);
    expect(isIgnored('root-only.txt')).toBe(true);
    expect(isIgnored('sub/root-only.txt')).toBe(false);
    expect(isIgnored('src/generated/out.ts')).toBe(true);
    expect(isIgnored('src/fixtures/data.json')).toBe(true);
    expect(isIgnored('file3.tmp')).toBe(true);
    expect(isIgnored('filea.tmp')).toBe(false);
  });

  it('scopes nested .gitignore rules to their baseDir', () => {
    const rootRules = parseGitignore('*.bak\n');
    const subRules = parseGitignore('local-cache/\n!keep.bak\n', 'packages/web');
    const isIgnored = createGitignoreMatcher([...rootRules, ...subRules]);

    expect(isIgnored('packages/web/local-cache/a.json')).toBe(true);
    expect(isIgnored('packages/api/local-cache/a.json')).toBe(false);
    expect(isIgnored('packages/web/keep.bak')).toBe(false);
    expect(isIgnored('packages/api/keep.bak')).toBe(true);
  });

  it('evaluates deeply nested glob patterns quickly without backtracking hangs', () => {
    const rules = parseGitignore('a/**/b/**/c/**/d/*.log\n');
    const isIgnored = createGitignoreMatcher(rules);
    const start = performance.now();
    const result = isIgnored(`${'a/'.repeat(40)}x.ts`);
    expect(result).toBe(false);
    expect(performance.now() - start).toBeLessThan(100);
  });
});

describe('default noise filters', () => {
  it('detects default ignored directories at root and nested paths', () => {
    expect(getIgnoredDirectorySegment('node_modules/react/index.js')).toBe('node_modules');
    expect(getIgnoredDirectorySegment('packages/web/node_modules/pkg/a.js')).toBe(
      'packages/web/node_modules',
    );
    expect(getIgnoredDirectorySegment('.git/config')).toBe('.git');
    expect(getIgnoredDirectorySegment('dist/bundle.js')).toBe('dist');
    expect(getIgnoredDirectorySegment('build/output.js')).toBe('build');
    expect(getIgnoredDirectorySegment('.venv/lib/site-packages/a.py')).toBe('.venv');
    expect(getIgnoredDirectorySegment('app/__pycache__/main.cpython-312.pyc')).toBe(
      'app/__pycache__',
    );
    expect(getIgnoredDirectorySegment('src/services/builder.ts')).toBeNull();
  });

  it('detects lockfiles by basename', () => {
    expect(isLockfilePath('package-lock.json')).toBe(true);
    expect(isLockfilePath('pnpm-lock.yaml')).toBe(true);
    expect(isLockfilePath('yarn.lock')).toBe(true);
    expect(isLockfilePath('Cargo.lock')).toBe(true);
    expect(isLockfilePath('poetry.lock')).toBe(true);
    expect(isLockfilePath('packages/web/package-lock.json')).toBe(true);
    expect(isLockfilePath('package.json')).toBe(false);
  });

  it('detects binary files by extension and bytes', () => {
    expect(isBinaryExtension('assets/logo.png')).toBe(true);
    expect(isBinaryExtension('public/wasm/tree-sitter.wasm')).toBe(true);
    expect(isBinaryExtension('app/main.pyc')).toBe(true);
    expect(isBinaryExtension('src/index.ts')).toBe(false);
    expect(isBinaryExtension('docs/icon.svg')).toBe(false);

    expect(isBinaryBytes(new Uint8Array([0x61, 0x00, 0x62]))).toBe(true);
    expect(isBinaryBytes(new Uint8Array([0xff, 0xfe, 0xfd]))).toBe(true);
    expect(isBinaryBytes(new TextEncoder().encode('export const ok = "café 🚀";\n'))).toBe(false);
  });

  it('detects minified bundles by filename and average line length', () => {
    expect(isMinifiedFile('vendor/app.min.js')).toBe(true);
    expect(isMinifiedFile('styles/site.min.css')).toBe(true);
    expect(isMinifiedFile('dist/main.bundle.js')).toBe(true);

    const longLine = `const a="${'x'.repeat(700)}";`;
    expect(isMinifiedFile('src/vendor.js', longLine)).toBe(true);

    const normalShort = 'export const answer = 42;\n';
    expect(isMinifiedFile('src/answer.ts', normalShort)).toBe(false);
  });

  it('detects generated and migration files', () => {
    expect(isGeneratedFile('db/migrations/0001_init.sql')).toBe(true);
    expect(isGeneratedFile('src/__generated__/graphql.ts')).toBe(true);
    expect(isGeneratedFile('proto/user.pb.go')).toBe(true);
    expect(isGeneratedFile('proto/user_pb2.py')).toBe(true);
    expect(isGeneratedFile('src/schema.ts', '// @generated\nexport type A = string;\n')).toBe(true);
    expect(isGeneratedFile('src/client.ts', '// Code generated by protoc. DO NOT EDIT.\n')).toBe(
      true,
    );
    expect(isGeneratedFile('src/utils/generator.ts', 'export function makeId() { return 1; }\n')).toBe(
      false,
    );
  });

  it('detects test files accurately via isTestFilePath', () => {
    expect(isTestFilePath('src/__tests__/jwt.test.ts')).toBe(true);
    expect(isTestFilePath('src/auth/jwt.test.ts')).toBe(true);
    expect(isTestFilePath('src/ui/Button.spec.tsx')).toBe(true);
    expect(isTestFilePath('tests/test_auth.py')).toBe(true);
    expect(isTestFilePath('app/test_billing.py')).toBe(true);
    expect(isTestFilePath('src/test/setup.ts')).toBe(true);
    expect(isTestFilePath('pkg/handler_test.go')).toBe(true);

    expect(isTestFilePath('src/auth/jwt.ts')).toBe(false);
    expect(isTestFilePath('src/services/testingUtils.ts')).toBe(false);
    expect(isTestFilePath('src/latest.ts')).toBe(false);
  });
});
