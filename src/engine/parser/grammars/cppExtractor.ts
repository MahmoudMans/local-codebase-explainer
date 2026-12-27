import type { Node, Tree } from 'web-tree-sitter';
import type { CodeSymbol } from '@/types';
import { buildSymbolId } from '../language';
import type { ExtractedImport, FileExtractionResult } from '../types';
import {
  compactSignature,
  computeGenericCyclomaticComplexity,
  dirnamePosix,
  formatSkeletonText,
  getLeadingCommentDocstring,
  joinPosix,
  stripQuotes,
} from './shared';

const CPP_DECISION_NODES = new Set([
  'if_statement',
  'for_statement',
  'for_range_loop',
  'while_statement',
  'do_statement',
  'case_statement',
  'catch_clause',
  'conditional_expression',
]);

const CPP_NESTED_BOUNDARIES = new Set(['lambda_expression', 'function_definition']);

function isHeaderFile(filePath: string): boolean {
  return /\.(h|hh|hpp|hxx|inl)$/i.test(filePath);
}

function hasStaticStorage(node: Node): boolean {
  return node.namedChildren.some(
    (c) => c?.type === 'storage_class_specifier' && c.text.trim() === 'static',
  );
}

function extractFunctionNameFromDeclarator(node: Node | null): {
  name: string;
  qualifier: string | null;
} | null {
  if (!node) return null;
  let current: Node | null = node;
  while (current) {
    if (current.type === 'function_declarator') {
      current = current.childForFieldName('declarator');
      continue;
    }
    if (
      current.type === 'pointer_declarator' ||
      current.type === 'reference_declarator' ||
      current.type === 'parenthesized_declarator'
    ) {
      current = current.childForFieldName('declarator') ?? current.namedChildren[0] ?? null;
      continue;
    }
    if (current.type === 'qualified_identifier') {
      const scope = current.childForFieldName('scope');
      const name = current.childForFieldName('name');
      return name ? { name: name.text, qualifier: scope?.text ?? null } : null;
    }
    if (
      current.type === 'identifier' ||
      current.type === 'field_identifier' ||
      current.type === 'destructor_name' ||
      current.type === 'operator_name'
    ) {
      return { name: current.text, qualifier: null };
    }
    current = current.namedChildren[0] ?? null;
  }
  return null;
}

export function extractCppAst(
  filePath: string,
  _source: string,
  tree: Tree,
  language: 'c' | 'cpp',
): FileExtractionResult {
  const symbols: CodeSymbol[] = [];
  const exportNames = new Set<string>();
  const imports: ExtractedImport[] = [];
  const classIds = new Map<string, string>();
  const headerFile = isHeaderFile(filePath);
  let hasEntrySignal = false;
  const pendingQualifiedMethods: Array<{ symbol: CodeSymbol; qualifier: string }> = [];

  function visitNode(node: Node, parentClassId?: string): void {
    for (const child of node.namedChildren) {
      if (!child) continue;

      if (child.type === 'preproc_include') {
        const pathNode = child.childForFieldName('path');
        if (pathNode) {
          if (pathNode.type === 'system_lib_string') {
            // Preserve angle brackets so resolver distinguishes system <...> from local "..." includes.
            imports.push({
              specifier: pathNode.text.trim(),
              importedSymbols: [],
              isTypeOnly: false,
              isDynamic: false,
              line: child.startPosition.row + 1,
            });
          } else {
            const cleaned = stripQuotes(pathNode.text);
            if (cleaned) {
              imports.push({
                specifier: cleaned,
                importedSymbols: [],
                isTypeOnly: false,
                isDynamic: false,
                line: child.startPosition.row + 1,
              });
            }
          }
        }
        continue;
      }

      if (child.type === 'namespace_definition') {
        const nameNode = child.childForFieldName('name');
        const bodyNode = child.childForFieldName('body');
        if (nameNode) {
          const startLine = child.startPosition.row + 1;
          const endLine = child.endPosition.row + 1;
          const docstring = getLeadingCommentDocstring(child);
          const nsSym: CodeSymbol = {
            id: buildSymbolId(filePath, nameNode.text, startLine),
            filePath,
            name: nameNode.text,
            kind: 'type',
            signature: `namespace ${nameNode.text}`,
            ...(docstring ? { docstring } : {}),
            exported: true,
            startLine,
            endLine,
            cyclomaticComplexity: 0,
          };
          symbols.push(nsSym);
          exportNames.add(nameNode.text);
          if (bodyNode) visitNode(bodyNode, undefined);
        } else if (bodyNode) {
          visitNode(bodyNode, undefined);
        }
        continue;
      }

      if (child.type === 'struct_specifier' || child.type === 'class_specifier') {
        const nameNode = child.childForFieldName('name');
        const bodyNode = child.childForFieldName('body');
        // Ignore forward declarations (`struct Foo;`) without a body.
        if (nameNode && bodyNode) {
          const startLine = child.startPosition.row + 1;
          const endLine = child.endPosition.row + 1;
          const docstring = getLeadingCommentDocstring(child);
          const id = buildSymbolId(filePath, nameNode.text, startLine);
          classIds.set(nameNode.text, id);
          const kind: CodeSymbol['kind'] = child.type === 'class_specifier' ? 'class' : 'struct';
          symbols.push({
            id,
            filePath,
            name: nameNode.text,
            kind,
            signature: compactSignature(child.text),
            ...(docstring ? { docstring } : {}),
            exported: true,
            startLine,
            endLine,
            cyclomaticComplexity: 1,
            ...(parentClassId ? { parentSymbolId: parentClassId } : {}),
          });
          if (!parentClassId) {
            exportNames.add(nameNode.text);
          }
          visitNode(bodyNode, id);
        }
        continue;
      }

      if (child.type === 'function_definition') {
        const declNode = child.childForFieldName('declarator');
        const parsedName = extractFunctionNameFromDeclarator(declNode);
        if (!parsedName) continue;
        const startLine = child.startPosition.row + 1;
        const endLine = child.endPosition.row + 1;
        const docstring = getLeadingCommentDocstring(child);
        const isStatic = hasStaticStorage(child);
        if (parsedName.name === 'main' && !parentClassId && !parsedName.qualifier) {
          hasEntrySignal = true;
        }
        const isMethod = Boolean(parentClassId || parsedName.qualifier);
        const exported = headerFile ? true : !isStatic;
        const sym: CodeSymbol = {
          id: buildSymbolId(filePath, parsedName.name, startLine),
          filePath,
          name: parsedName.name,
          kind: isMethod ? 'method' : 'function',
          signature: compactSignature(child.text),
          ...(docstring ? { docstring } : {}),
          exported,
          startLine,
          endLine,
          cyclomaticComplexity: computeGenericCyclomaticComplexity(
            child,
            CPP_DECISION_NODES,
            CPP_NESTED_BOUNDARIES,
          ),
          ...(parentClassId ? { parentSymbolId: parentClassId } : {}),
        };
        if (!parentClassId && parsedName.qualifier) {
          pendingQualifiedMethods.push({ symbol: sym, qualifier: parsedName.qualifier });
        }
        symbols.push(sym);
        if (exported && !isMethod) {
          exportNames.add(parsedName.name);
        }
      }
    }
  }

  visitNode(tree.rootNode);

  for (const { symbol, qualifier } of pendingQualifiedMethods) {
    const simpleQualifier = qualifier.split('::').pop() ?? qualifier;
    const parentId = classIds.get(simpleQualifier);
    if (parentId) {
      symbol.parentSymbolId = parentId;
    }
  }

  const importsRaw = [...new Set(imports.map((imp) => imp.specifier))];
  const maxFunctionComplexity = symbols.reduce(
    (max, sym) => Math.max(max, sym.cyclomaticComplexity),
    0,
  );

  return {
    language,
    symbols,
    exportNames: [...exportNames],
    imports,
    importsRaw,
    isEntryPoint: hasEntrySignal,
    skeletonText: formatSkeletonText(symbols, '//'),
    maxFunctionComplexity,
    frameworksDetected: [],
    declaredDependencies: [],
  };
}

export interface CppResolveContext {
  filePathSet: ReadonlySet<string>;
  includeDirs?: readonly string[];
}

export function resolveCppInclude(
  importerPath: string,
  imp: ExtractedImport,
  ctx: CppResolveContext,
): { internalPaths: string[]; externalPkg: string | null } {
  const raw = imp.specifier.trim();
  if (!raw) return { internalPaths: [], externalPkg: null };

  // Angle-bracket `#include <...>` entries are treated as external/system headers.
  if (raw.startsWith('<') && raw.endsWith('>')) {
    return { internalPaths: [], externalPkg: raw.slice(1, -1) };
  }

  const searchDirs = [dirnamePosix(importerPath), ...(ctx.includeDirs ?? []), 'include', 'src', ''];
  const seenDirs = new Set<string>();
  for (const dir of searchDirs) {
    if (seenDirs.has(dir)) continue;
    seenDirs.add(dir);
    const candidate = joinPosix(dir, raw);
    if (ctx.filePathSet.has(candidate)) {
      return { internalPaths: [candidate], externalPkg: null };
    }
  }

  // Fallback to unique basename match when a header lives in an unlisted include subdir.
  const baseName = raw.split('/').pop() ?? raw;
  const suffixMatches: string[] = [];
  for (const filePath of ctx.filePathSet) {
    if (filePath === raw || filePath.endsWith(`/${raw}`)) {
      suffixMatches.push(filePath);
    }
  }
  if (suffixMatches.length === 1 && suffixMatches[0]) {
    return { internalPaths: [suffixMatches[0]], externalPkg: null };
  }
  const baseMatches: string[] = [];
  for (const filePath of ctx.filePathSet) {
    if ((filePath.split('/').pop() ?? filePath) === baseName) {
      baseMatches.push(filePath);
    }
  }
  if (baseMatches.length === 1 && baseMatches[0]) {
    return { internalPaths: [baseMatches[0]], externalPkg: null };
  }

  return { internalPaths: [], externalPkg: null };
}
