import { loadLanguageGrammar, parseSourceWithTreeSitter } from '@/engine/wasm/loader';
import type { CodeSymbol, DependencyEdge, IndexedFile, RawRepoFile } from '@/types';
import { extractFallbackFile } from './fallbackExtractor';
import { extractExtendedLanguageFile } from './grammars';
import { buildImportResolverContext, resolveFileImports } from './importResolver';
import {
  computeSha256Hex,
  countLines,
  detectLanguageFromPath,
  getNeededWasmLanguages,
  isTestFilePath,
  mapLanguageToWasm,
  normalizePosixPath,
} from './language';
import { extractPythonAst } from './pyExtractor';
import { extractTypeScriptAst } from './tsExtractor';
import type {
  ExtractedImport,
  ParseRepositoryOptions,
  ParseRepositoryResult,
} from './types';

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Parsing cancelled', 'AbortError');
  }
}

function mergeEdgeIntoMap(
  edgeMap: Map<string, { edge: DependencyEdge; symbols: Set<string> }>,
  edge: DependencyEdge,
): void {
  const key = `${edge.fromPath}\0${edge.toPath}`;
  const existing = edgeMap.get(key);
  if (existing) {
    existing.edge.isTypeOnly = existing.edge.isTypeOnly && edge.isTypeOnly;
    for (const sym of edge.importedSymbols) {
      existing.symbols.add(sym);
    }
    return;
  }
  edgeMap.set(key, {
    edge: {
      fromPath: edge.fromPath,
      toPath: edge.toPath,
      importedSymbols: [],
      isTypeOnly: edge.isTypeOnly,
      isCircularMember: false,
    },
    symbols: new Set(edge.importedSymbols),
  });
}

const EXTENDED_LANGUAGES = new Set(['go', 'rust', 'java', 'c', 'cpp', 'sql']);

const PY_FRAMEWORK_BY_IMPORT: Record<string, string> = {
  fastapi: 'FastAPI',
  flask: 'Flask',
  django: 'Django',
  pydantic: 'Pydantic',
  sqlalchemy: 'SQLAlchemy',
};

function inferFrameworksFromImportsRaw(language: string, importsRaw: readonly string[]): string[] {
  const found: string[] = [];
  if (language === 'python') {
    for (const raw of importsRaw) {
      const topPkg = raw.replace(/^\.+/, '').split('.')[0] ?? '';
      const fw = PY_FRAMEWORK_BY_IMPORT[topPkg];
      if (fw) found.push(fw);
    }
    return found;
  }
  for (const raw of importsRaw) {
    if (raw === 'react' || raw.startsWith('react-dom')) {
      found.push('React');
    } else if (raw === 'express') {
      found.push('Express');
    } else if (raw === 'fastify') {
      found.push('Fastify');
    } else if (raw === 'next' || raw.startsWith('next/')) {
      found.push('Next.js');
    }
  }
  return found;
}

function parseRawPythonSpecifier(raw: string): ExtractedImport {
  let relativeLevel = 0;
  let rest = raw;
  while (rest.startsWith('.')) {
    relativeLevel += 1;
    rest = rest.slice(1);
  }
  return {
    specifier: rest,
    importedSymbols: [],
    isTypeOnly: false,
    isDynamic: false,
    line: 1,
    relativeLevel,
  };
}

export async function parseRepositoryFiles(
  rawFiles: readonly RawRepoFile[],
  options: ParseRepositoryOptions = {},
): Promise<ParseRepositoryResult> {
  const {
    previousIndex,
    unchangedShas,
    fileShas,
    wasmOptions,
    onProgress,
    signal,
    parseSource = parseSourceWithTreeSitter,
  } = options;

  throwIfAborted(signal);

  const normalizedFiles = rawFiles.map((file) => ({
    ...file,
    path: normalizePosixPath(file.path),
  }));
  const resolverContext = buildImportResolverContext(normalizedFiles);

  const files: Record<string, IndexedFile> = {};
  const symbols: Record<string, CodeSymbol> = {};
  const languageCounts: Record<string, number> = {};
  const frameworksDetected = new Set<string>();
  const externalDeps = new Set<string>();
  const edgeMap = new Map<string, { edge: DependencyEdge; symbols: Set<string> }>();

  const toParse: Array<{ file: RawRepoFile; language: string; sha256: string }> = [];
  const reusedCandidates: Array<{ file: RawRepoFile; prevFile: IndexedFile; sha256: string }> = [];

  for (const file of normalizedFiles) {
    throwIfAborted(signal);
    const sha256 = fileShas?.[file.path] ?? (await computeSha256Hex(file.content));
    const prevFile = previousIndex?.files[file.path];
    const isUnchanged =
      Boolean(prevFile) &&
      (unchangedShas
        ? unchangedShas[file.path] === sha256
        : prevFile?.sha256 === sha256);

    if (prevFile && isUnchanged && previousIndex) {
      reusedCandidates.push({ file, prevFile, sha256 });
    } else {
      const language = detectLanguageFromPath(file.path);
      toParse.push({ file, language, sha256 });
    }
  }

  // If new files were added, re-parse any reused file whose raw imports might now resolve
  // to an internal target (preserving exact isTypeOnly, importedSymbols, and Python `from . import`).
  const hasAddedFiles = Boolean(
    previousIndex && normalizedFiles.some((file) => !previousIndex.files[file.path]),
  );
  const prevTargetsByFrom = new Map<string, Set<string>>();
  if (previousIndex) {
    for (const prevEdge of previousIndex.edges) {
      if (!resolverContext.filePathSet.has(prevEdge.toPath)) continue;
      const targets = prevTargetsByFrom.get(prevEdge.fromPath) ?? new Set<string>();
      targets.add(prevEdge.toPath);
      prevTargetsByFrom.set(prevEdge.fromPath, targets);
    }
  }

  const reusedPaths = new Set<string>();
  let reusedFiles = 0;

  for (const candidate of reusedCandidates) {
    const { file, prevFile, sha256 } = candidate;
    let needsReparse = false;
    if (hasAddedFiles && prevFile.importsRaw.length > 0) {
      if (EXTENDED_LANGUAGES.has(prevFile.language)) {
        needsReparse = true;
      } else if (prevFile.language === 'python' && prevFile.importsRaw.some((raw) => /^\.+$/.test(raw))) {
        needsReparse = true;
      } else {
        const covered = prevTargetsByFrom.get(file.path);
        const syntheticImports: ExtractedImport[] = prevFile.importsRaw.map((raw) =>
          prevFile.language === 'python'
            ? parseRawPythonSpecifier(raw)
            : { specifier: raw, importedSymbols: [], isTypeOnly: false, isDynamic: false, line: 1 },
        );
        const resolved = resolveFileImports(
          file.path,
          prevFile.language,
          syntheticImports,
          resolverContext,
        );
        if (resolved.edges.some((edge) => !covered?.has(edge.toPath))) {
          needsReparse = true;
        }
      }
    }

    if (needsReparse) {
      toParse.push({ file, language: detectLanguageFromPath(file.path), sha256 });
      continue;
    }

    const clonedFile: IndexedFile = {
      ...prevFile,
      symbolIds: [...prevFile.symbolIds],
      exportNames: [...prevFile.exportNames],
      importsRaw: [...prevFile.importsRaw],
    };
    files[file.path] = clonedFile;
    if (previousIndex) {
      for (const symbolId of clonedFile.symbolIds) {
        const prevSymbol = previousIndex.symbols[symbolId];
        if (prevSymbol) {
          symbols[symbolId] = { ...prevSymbol };
        }
      }
    }
    languageCounts[clonedFile.language] = (languageCounts[clonedFile.language] ?? 0) + 1;
    for (const fw of inferFrameworksFromImportsRaw(clonedFile.language, clonedFile.importsRaw)) {
      frameworksDetected.add(fw);
    }
    reusedPaths.add(file.path);
    reusedFiles += 1;
  }

  // Always include frameworks from live manifests so deleted manifests are dropped accurately.
  for (const manifestFw of resolverContext.manifestFrameworks) {
    frameworksDetected.add(manifestFw);
  }

  const neededGrammars = getNeededWasmLanguages(toParse.map((entry) => entry.file.path));
  onProgress?.({ stage: 'wasm_load', completed: 0, total: neededGrammars.length });

  // Only pre-warm grammars with the default loader; custom parseSource spies control loading themselves.
  if (parseSource === parseSourceWithTreeSitter) {
    let loaded = 0;
    for (const grammar of neededGrammars) {
      throwIfAborted(signal);
      await loadLanguageGrammar(grammar, wasmOptions);
      loaded += 1;
      onProgress?.({ stage: 'wasm_load', completed: loaded, total: neededGrammars.length });
    }
  }

  let completed = 0;
  for (const entry of toParse) {
    throwIfAborted(signal);
    const { file, language, sha256 } = entry;
    onProgress?.({
      stage: 'parsing',
      completed,
      total: toParse.length,
      currentFile: file.path,
    });

    const wasmLang = mapLanguageToWasm(language);
    let extraction;
    if (wasmLang) {
      const tree = await parseSource(file.content, wasmLang, wasmOptions);
      try {
        extraction =
          wasmLang === 'python'
            ? extractPythonAst(file.path, file.content, tree)
            : wasmLang === 'typescript' || wasmLang === 'tsx' || wasmLang === 'javascript'
              ? extractTypeScriptAst(file.path, file.content, tree, language)
              : extractExtendedLanguageFile(file.path, file.content, language, tree);
      } finally {
        tree.delete();
      }
    } else if (language === 'sql') {
      extraction = extractExtendedLanguageFile(file.path, file.content, 'sql');
    } else {
      extraction = extractFallbackFile(file.path, file.content, language);
    }

    const symbolIds: string[] = [];
    for (const sym of extraction.symbols) {
      symbols[sym.id] = sym;
      symbolIds.push(sym.id);
    }

    files[file.path] = {
      path: file.path,
      language: extraction.language,
      sizeBytes: file.sizeBytes,
      lineCount: countLines(file.content),
      sha256,
      isTestFile: isTestFilePath(file.path),
      isEntryPoint: extraction.isEntryPoint,
      symbolIds,
      exportNames: extraction.exportNames,
      importsRaw: extraction.importsRaw,
      fanIn: 0,
      fanOut: 0,
      hubScore: 0,
      maxFunctionComplexity: extraction.maxFunctionComplexity,
      skeletonText: extraction.skeletonText,
    };

    languageCounts[extraction.language] = (languageCounts[extraction.language] ?? 0) + 1;
    for (const fw of extraction.frameworksDetected) {
      frameworksDetected.add(fw);
    }

    const resolved = resolveFileImports(file.path, extraction.language, extraction.imports, resolverContext);
    for (const edge of resolved.edges) {
      mergeEdgeIntoMap(edgeMap, edge);
    }
    for (const dep of resolved.externalDeps) {
      externalDeps.add(dep);
    }

    completed += 1;
    onProgress?.({
      stage: 'parsing',
      completed,
      total: toParse.length,
      currentFile: file.path,
    });
  }

  // Carry over edges and externalDeps from reused files without re-invoking WASM parsing,
  // dropping edges pointing to removed files.
  if (reusedPaths.size > 0 && previousIndex) {
    for (const prevEdge of previousIndex.edges) {
      if (!reusedPaths.has(prevEdge.fromPath)) continue;
      if (!resolverContext.filePathSet.has(prevEdge.toPath)) continue;
      mergeEdgeIntoMap(edgeMap, prevEdge);
    }

    for (const reusedPath of reusedPaths) {
      const reusedFile = files[reusedPath];
      if (!reusedFile || reusedFile.importsRaw.length === 0) continue;
      const syntheticImports: ExtractedImport[] = reusedFile.importsRaw.map((raw) =>
        reusedFile.language === 'python'
          ? parseRawPythonSpecifier(raw)
          : { specifier: raw, importedSymbols: [], isTypeOnly: false, isDynamic: false, line: 1 },
      );
      const resolved = resolveFileImports(
        reusedPath,
        reusedFile.language,
        syntheticImports,
        resolverContext,
      );
      for (const dep of resolved.externalDeps) {
        externalDeps.add(dep);
      }
    }
  }

  const edges = [...edgeMap.values()]
    .map(({ edge, symbols: symSet }) => ({
      ...edge,
      importedSymbols: [...symSet].sort(),
    }))
    .sort((a, b) => a.fromPath.localeCompare(b.fromPath) || a.toPath.localeCompare(b.toPath));

  onProgress?.({ stage: 'done', completed: normalizedFiles.length, total: normalizedFiles.length });

  return {
    files,
    symbols,
    edges,
    externalDeps: [...externalDeps].sort(),
    frameworksDetected: [...frameworksDetected].sort(),
    languageCounts,
    reparsedFiles: toParse.length,
    reusedFiles,
  };
}
