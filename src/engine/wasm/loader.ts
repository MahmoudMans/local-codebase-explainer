import { Language, Parser, type Tree } from 'web-tree-sitter';

export type SupportedWasmLanguage =
  | 'typescript'
  | 'tsx'
  | 'javascript'
  | 'python'
  | 'go'
  | 'rust'
  | 'java'
  | 'c'
  | 'cpp';

export const CORE_WASM_FILE = 'tree-sitter.wasm';

export const GRAMMAR_WASM_FILES: Record<SupportedWasmLanguage, string> = {
  typescript: 'tree-sitter-typescript.wasm',
  tsx: 'tree-sitter-tsx.wasm',
  javascript: 'tree-sitter-javascript.wasm',
  python: 'tree-sitter-python.wasm',
  go: 'tree-sitter-go.wasm',
  rust: 'tree-sitter-rust.wasm',
  java: 'tree-sitter-java.wasm',
  c: 'tree-sitter-c.wasm',
  cpp: 'tree-sitter-cpp.wasm',
};

export interface WasmLoadOptions {
  /** Base URL for browser/worker fetch resolution (defaults to import.meta.env.BASE_URL). */
  baseUrl?: string;
  /** Optional filesystem directory path used in Node tests (e.g. path.resolve('public/wasm')). */
  wasmDirPath?: string;
}

export function getCoreWasmFileName(): string {
  return CORE_WASM_FILE;
}

/**
 * Resolves a self-hosted WASM asset URL relative to the configured Vite base path.
 * Never allows path traversal or absolute URL overrides in the filename.
 */
export function resolveWasmAssetUrl(fileName: string, baseUrl = '/'): string {
  if (
    !fileName ||
    fileName.includes('..') ||
    fileName.includes('/') ||
    fileName.includes('\\') ||
    !fileName.endsWith('.wasm')
  ) {
    throw new Error(`Invalid WASM asset filename: "${fileName}"`);
  }

  const trimmedBase = baseUrl.trim();
  const normalizedBase =
    !trimmedBase || trimmedBase === '/'
      ? '/'
      : `${trimmedBase.startsWith('/') ? '' : '/'}${trimmedBase.replace(/\/+$/, '')}/`;

  return `${normalizedBase}wasm/${fileName}`;
}

function resolveWasmLocation(fileName: string, options: WasmLoadOptions = {}): string {
  if (options.wasmDirPath) {
    const normalizedDir = options.wasmDirPath.replace(/[/\\]+$/, '');
    return `${normalizedDir}/${fileName}`;
  }
  const baseUrl =
    options.baseUrl ??
    (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
      ? import.meta.env.BASE_URL
      : '/');
  return resolveWasmAssetUrl(fileName, baseUrl);
}

let parserInitPromise: Promise<void> | null = null;
const languageCache = new Map<string, Promise<Language>>();

/**
 * Initializes the web-tree-sitter WASM runtime once per JS realm (Worker or Node process).
 */
export function initTreeSitterRuntime(options: WasmLoadOptions = {}): Promise<void> {
  if (!parserInitPromise) {
    const coreLocation = resolveWasmLocation(CORE_WASM_FILE, options);
    parserInitPromise = Parser.init({
      locateFile(scriptName: string) {
        if (scriptName === CORE_WASM_FILE || scriptName.endsWith('.wasm')) {
          return resolveWasmLocation(CORE_WASM_FILE, options);
        }
        return coreLocation;
      },
    }).catch((err: unknown) => {
      parserInitPromise = null;
      throw err;
    });
  }
  return parserInitPromise;
}

/**
 * Lazily loads and caches a single language grammar `.wasm` binary.
 */
export async function loadLanguageGrammar(
  language: SupportedWasmLanguage,
  options: WasmLoadOptions = {},
): Promise<Language> {
  await initTreeSitterRuntime(options);
  const grammarFile = GRAMMAR_WASM_FILES[language];
  const location = resolveWasmLocation(grammarFile, options);

  const cached = languageCache.get(location);
  if (cached) {
    return cached;
  }

  const loadPromise = Language.load(location).catch((err: unknown) => {
    languageCache.delete(location);
    throw err;
  });
  languageCache.set(location, loadPromise);
  return loadPromise;
}

/**
 * Parses source code using a lazily loaded web-tree-sitter grammar.
 * Caller is responsible for calling `tree.delete()` to free WASM memory.
 */
export async function parseSourceWithTreeSitter(
  source: string,
  language: SupportedWasmLanguage,
  options: WasmLoadOptions = {},
): Promise<Tree> {
  const lang = await loadLanguageGrammar(language, options);
  const parser = new Parser();
  try {
    parser.setLanguage(lang);
    const tree = parser.parse(source);
    if (!tree) {
      throw new Error(`tree-sitter failed to produce a syntax tree for language "${language}"`);
    }
    return tree;
  } finally {
    parser.delete();
  }
}

/**
 * Resets cached runtime/language promises (intended for tests only).
 */
export function resetWasmLoaderCacheForTests(): void {
  parserInitPromise = null;
  languageCache.clear();
}
