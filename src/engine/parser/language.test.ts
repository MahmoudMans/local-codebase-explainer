import { describe, expect, it } from 'vitest';
import {
  detectLanguageFromPath,
  getNeededWasmLanguages,
  isTestFilePath,
  mapLanguageToWasm,
} from './language';

describe('language detection and WASM grammar selection', () => {
  it('maps supported extensions to canonical languages and falls back to text', () => {
    expect(detectLanguageFromPath('src/index.ts')).toBe('typescript');
    expect(detectLanguageFromPath('src/App.tsx')).toBe('tsx');
    expect(detectLanguageFromPath('src/util.js')).toBe('javascript');
    expect(detectLanguageFromPath('src/view.jsx')).toBe('jsx');
    expect(detectLanguageFromPath('scripts/build.mjs')).toBe('javascript');
    expect(detectLanguageFromPath('app/main.py')).toBe('python');
    expect(detectLanguageFromPath('README.md')).toBe('markdown');
    expect(detectLanguageFromPath('package.json')).toBe('json');
    expect(detectLanguageFromPath('config/app.yaml')).toBe('yaml');
    expect(detectLanguageFromPath('config/app.yml')).toBe('yaml');
    expect(detectLanguageFromPath('pyproject.toml')).toBe('toml');
    expect(detectLanguageFromPath('LICENSE')).toBe('text');
    expect(detectLanguageFromPath('notes.unknownext')).toBe('text');
  });

  it('maps only AST-supported languages to WASM grammars (US-3.07)', () => {
    expect(mapLanguageToWasm('typescript')).toBe('typescript');
    expect(mapLanguageToWasm('tsx')).toBe('tsx');
    expect(mapLanguageToWasm('javascript')).toBe('javascript');
    expect(mapLanguageToWasm('jsx')).toBe('tsx');
    expect(mapLanguageToWasm('python')).toBe('python');
    expect(mapLanguageToWasm('markdown')).toBeNull();
    expect(mapLanguageToWasm('json')).toBeNull();
    expect(mapLanguageToWasm('yaml')).toBeNull();
    expect(mapLanguageToWasm('toml')).toBeNull();
    expect(mapLanguageToWasm('text')).toBeNull();
  });

  it('returns only unique WASM grammars needed by files in the repo', () => {
    expect(getNeededWasmLanguages(['app/main.py', 'pyproject.toml', 'README.md'])).toEqual([
      'python',
    ]);
    expect(
      getNeededWasmLanguages(['src/index.ts', 'src/db.ts', 'package.json', 'tsconfig.json']),
    ).toEqual(['typescript']);
    expect(
      getNeededWasmLanguages(['src/index.ts', 'src/App.tsx', 'src/legacy.jsx', 'scripts/run.mjs']),
    ).toEqual(['javascript', 'tsx', 'typescript']);
    expect(getNeededWasmLanguages(['README.md', 'package.json'])).toEqual([]);
  });

  it('detects common JS/TS and Python test file paths', () => {
    expect(isTestFilePath('src/__tests__/jwt.test.ts')).toBe(true);
    expect(isTestFilePath('src/auth/jwt.spec.tsx')).toBe(true);
    expect(isTestFilePath('tests/test_auth.py')).toBe(true);
    expect(isTestFilePath('app/auth_test.py')).toBe(true);
    expect(isTestFilePath('src/auth/jwt.ts')).toBe(false);
    expect(isTestFilePath('app/main.py')).toBe(false);
  });
});
