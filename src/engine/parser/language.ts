import type { SupportedWasmLanguage } from '@/engine/wasm/loader';
import {
  detectExtendedLanguageFromPath,
  mapExtendedLanguageToWasm,
} from './grammars/extendedRegistry';

const EXTENSION_LANGUAGE_MAP: Record<string, string> = {
  '.ts': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.tsx': 'tsx',
  '.js': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.jsx': 'jsx',
  '.py': 'python',
  '.pyi': 'python',
  '.md': 'markdown',
  '.mdx': 'markdown',
  '.json': 'json',
  '.jsonc': 'json',
  '.yaml': 'yaml',
  '.yml': 'yaml',
  '.toml': 'toml',
};

const LANGUAGE_TO_WASM_MAP: Record<string, SupportedWasmLanguage> = {
  typescript: 'typescript',
  tsx: 'tsx',
  javascript: 'javascript',
  // Use the TSX grammar for .jsx so JSX elements parse cleanly alongside modern JS syntax.
  jsx: 'tsx',
  python: 'python',
};

export function normalizePosixPath(rawPath: string): string {
  const slashes = rawPath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  const parts: string[] = [];
  for (const segment of slashes.split('/')) {
    if (!segment || segment === '.') {
      continue;
    }
    if (segment === '..') {
      parts.pop();
      continue;
    }
    parts.push(segment);
  }
  return parts.join('/');
}

export function getExtensionLower(filePath: string): string {
  const baseName = filePath.split('/').pop() ?? filePath;
  const dotIndex = baseName.lastIndexOf('.');
  if (dotIndex <= 0) {
    return '';
  }
  return baseName.slice(dotIndex).toLowerCase();
}

export function detectLanguageFromPath(filePath: string): string {
  const ext = getExtensionLower(filePath);
  return EXTENSION_LANGUAGE_MAP[ext] ?? detectExtendedLanguageFromPath(filePath) ?? 'text';
}

export function mapLanguageToWasm(language: string): SupportedWasmLanguage | null {
  return LANGUAGE_TO_WASM_MAP[language] ?? mapExtendedLanguageToWasm(language);
}

/**
 * Computes the deduplicated sorted set of WASM grammars required for the given repo paths.
 */
export function getNeededWasmLanguages(filePaths: readonly string[]): SupportedWasmLanguage[] {
  const needed = new Set<SupportedWasmLanguage>();
  for (const filePath of filePaths) {
    const wasmLang = mapLanguageToWasm(detectLanguageFromPath(filePath));
    if (wasmLang) {
      needed.add(wasmLang);
    }
  }
  return [...needed].sort();
}

export function isTestFilePath(filePath: string): boolean {
  const normalized = normalizePosixPath(filePath).toLowerCase();
  if (
    normalized.includes('/__tests__/') ||
    normalized.startsWith('__tests__/') ||
    normalized.includes('/tests/') ||
    normalized.startsWith('tests/') ||
    normalized.includes('/test/') ||
    normalized.startsWith('test/')
  ) {
    return true;
  }
  const baseName = normalized.split('/').pop() ?? normalized;
  return (
    /\.(test|spec)\.[a-z0-9]+$/.test(baseName) ||
    (baseName.startsWith('test_') && baseName.endsWith('.py')) ||
    baseName.endsWith('_test.py') ||
    baseName.endsWith('_test.go')
  );
}

export function countLines(content: string): number {
  if (content.length === 0) {
    return 0;
  }
  const normalized = content.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  return lines[lines.length - 1] === '' ? Math.max(0, lines.length - 1) : lines.length;
}

export function buildSymbolId(filePath: string, name: string, startLine: number): string {
  return `${filePath}::${name}::${startLine}`;
}

export function formatDocstringLine(raw: string): string {
  const firstMeaningful = raw
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*\/?\*+\s?/, '').replace(/\s*\*\/$/, '').trim())
    .find((line) => line.length > 0);
  return firstMeaningful ?? '';
}

export async function computeSha256Hex(content: string): Promise<string> {
  const bytes = new TextEncoder().encode(content);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
