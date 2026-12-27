import type { Tree } from 'web-tree-sitter';
import type { SupportedWasmLanguage, WasmLoadOptions } from '@/engine/wasm/loader';
import type { CodeSymbol, DependencyEdge, IndexedFile, RawRepoFile, RepoIndex } from '@/types';

export interface ExtractedImport {
  specifier: string;
  importedSymbols: string[];
  isTypeOnly: boolean;
  isDynamic: boolean;
  line: number;
  /** Python relative import dot count (0 for absolute, 1 for `.`, 2 for `..`, etc.). */
  relativeLevel?: number;
}

export interface TsConfigMetadata {
  baseUrl?: string;
  paths: Record<string, string[]>;
}

export interface ManifestMetadata {
  tsConfig?: TsConfigMetadata;
  pythonSourceRoots?: string[];
  packageEntries?: string[];
}

export interface FileExtractionResult {
  language: string;
  symbols: CodeSymbol[];
  exportNames: string[];
  imports: ExtractedImport[];
  importsRaw: string[];
  isEntryPoint: boolean;
  skeletonText: string;
  maxFunctionComplexity: number;
  frameworksDetected: string[];
  declaredDependencies: string[];
  manifestInfo?: ManifestMetadata;
}

export interface ParseProgressInfo {
  stage: 'filtering' | 'wasm_load' | 'parsing' | 'done';
  completed: number;
  total: number;
  currentFile?: string;
}

export type ParseSourceFn = (
  source: string,
  language: SupportedWasmLanguage,
  options?: WasmLoadOptions,
) => Promise<Tree>;

export interface ParseRepositoryOptions {
  previousIndex?: RepoIndex;
  /** Map of repo-relative file path -> sha256 hex for files verified unchanged. */
  unchangedShas?: Record<string, string>;
  /** Optional precomputed sha256 hex map keyed by repo-relative file path. */
  fileShas?: Record<string, string>;
  wasmOptions?: WasmLoadOptions;
  onProgress?: (progress: ParseProgressInfo) => void;
  signal?: AbortSignal;
  /** Optional override used in tests to verify incremental reuse skips WASM parsing. */
  parseSource?: ParseSourceFn;
}

export interface ParseRepositoryResult {
  files: Record<string, IndexedFile>;
  symbols: Record<string, CodeSymbol>;
  edges: DependencyEdge[];
  externalDeps: string[];
  frameworksDetected: string[];
  languageCounts: Record<string, number>;
  reparsedFiles: number;
  reusedFiles: number;
}

export type RepoFileInput = RawRepoFile;
