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

const GO_DECISION_NODES = new Set([
  'if_statement',
  'for_statement',
  'expression_case',
  'type_case',
  'communication_case',
]);

const GO_NESTED_BOUNDARIES = new Set(['func_literal', 'function_declaration', 'method_declaration']);

const GO_HTTP_ROUTE_METHODS: Record<string, string> = {
  handlefunc: 'ROUTE',
  handle: 'ROUTE',
  get: 'GET',
  post: 'POST',
  put: 'PUT',
  delete: 'DELETE',
  patch: 'PATCH',
  head: 'HEAD',
  options: 'OPTIONS',
  any: 'ROUTE',
};

const GO_FRAMEWORK_BY_IMPORT_PREFIX: ReadonlyArray<[string, string]> = [
  ['github.com/gin-gonic/gin', 'Gin'],
  ['github.com/go-chi/chi', 'Chi'],
  ['github.com/labstack/echo', 'Echo'],
  ['github.com/gofiber/fiber', 'Fiber'],
  ['google.golang.org/grpc', 'gRPC'],
];

const GO_STDLIB_ROOTS = new Set([
  'archive',
  'bufio',
  'bytes',
  'compress',
  'container',
  'context',
  'crypto',
  'database',
  'debug',
  'embed',
  'encoding',
  'errors',
  'expvar',
  'flag',
  'fmt',
  'go',
  'hash',
  'html',
  'image',
  'index',
  'io',
  'log',
  'maps',
  'math',
  'mime',
  'net',
  'os',
  'path',
  'plugin',
  'reflect',
  'regexp',
  'runtime',
  'slices',
  'sort',
  'strconv',
  'strings',
  'sync',
  'syscall',
  'testing',
  'text',
  'time',
  'unicode',
  'unsafe',
]);

function isGoExported(name: string): boolean {
  const first = name.charAt(0);
  return first.length > 0 && first !== first.toLowerCase() && first === first.toUpperCase();
}

function extractReceiverTypeName(methodNode: Node): string | null {
  const receiver = methodNode.childForFieldName('receiver');
  if (!receiver) return null;
  for (const param of receiver.namedChildren) {
    if (!param || param.type !== 'parameter_declaration') continue;
    let typeNode = param.childForFieldName('type');
    while (typeNode && typeNode.type === 'pointer_type') {
      typeNode = typeNode.namedChildren[0] ?? null;
    }
    if (typeNode && typeNode.type === 'generic_type') {
      typeNode = typeNode.childForFieldName('type') ?? typeNode.namedChildren[0] ?? null;
    }
    if (typeNode) {
      return typeNode.text.trim();
    }
  }
  return null;
}

function extractGoRoute(callNode: Node): { verb: string; path: string; handlerNode: Node | null } | null {
  const fnNode = callNode.childForFieldName('function');
  if (!fnNode || fnNode.type !== 'selector_expression') return null;

  const operand = fnNode.childForFieldName('operand');
  const field = fnNode.childForFieldName('field');
  if (!operand || !field) return null;

  const methodLower = field.text.toLowerCase();
  const verb = GO_HTTP_ROUTE_METHODS[methodLower];
  if (!verb) return null;

  // Guard against unrelated map.Get("key") by requiring HTTP-style path starting with '/'.
  const argsNode = callNode.childForFieldName('arguments');
  const firstArg = argsNode?.namedChildren[0];
  if (!firstArg || (firstArg.type !== 'interpreted_string_literal' && firstArg.type !== 'raw_string_literal')) {
    return null;
  }
  const routePath = stripQuotes(firstArg.text);
  if (!routePath.startsWith('/')) return null;

  const operandLower = operand.text.toLowerCase();
  const isKnownHttpRegister =
    methodLower === 'handlefunc' ||
    methodLower === 'handle' ||
    field.text === field.text.toUpperCase() ||
    /http|mux|router|route|gin|echo|chi|app|api|server|group|^r$|^e$|^g$/.test(operandLower);
  if (!isKnownHttpRegister) return null;

  const lastArg = argsNode?.namedChildren[argsNode.namedChildren.length - 1] ?? null;
  return {
    verb,
    path: routePath,
    handlerNode: lastArg && lastArg.type === 'func_literal' ? lastArg : null,
  };
}

function parseImportSpec(specNode: Node): ExtractedImport | null {
  const pathNode = specNode.childForFieldName('path');
  if (!pathNode) return null;
  const specifier = stripQuotes(pathNode.text);
  if (!specifier) return null;

  const aliasNode = specNode.childForFieldName('name');
  const aliasText = aliasNode?.text.trim();
  const importedSymbols = aliasText && aliasText !== '_' && aliasText !== '.' ? [aliasText] : [];

  return {
    specifier,
    importedSymbols,
    isTypeOnly: false,
    isDynamic: false,
    line: specNode.startPosition.row + 1,
  };
}

export function extractGoAst(
  filePath: string,
  _source: string,
  tree: Tree,
): FileExtractionResult {
  const symbols: CodeSymbol[] = [];
  const exportNames = new Set<string>();
  const imports: ExtractedImport[] = [];
  const frameworksDetected = new Set<string>();
  const typeSymbolIds = new Map<string, string>();
  let packageName = '';
  let hasEntrySignal = false;

  const pendingMethods: Array<{ symbol: CodeSymbol; receiverType: string | null }> = [];

  function pushSymbol(sym: CodeSymbol): void {
    symbols.push(sym);
    if (sym.exported && !sym.parentSymbolId) {
      exportNames.add(sym.name);
    }
  }

  function visitCallsForRoutes(root: Node): void {
    if (root.type === 'call_expression') {
      const route = extractGoRoute(root);
      if (route) {
        hasEntrySignal = true;
        const startLine = root.startPosition.row + 1;
        const endLine = root.endPosition.row + 1;
        const name = `${route.verb} ${route.path}`;
        symbols.push({
          id: buildSymbolId(filePath, name, startLine),
          filePath,
          name,
          kind: 'route',
          signature: `${route.verb} ${route.path}`,
          exported: false,
          startLine,
          endLine,
          cyclomaticComplexity: route.handlerNode
            ? computeGenericCyclomaticComplexity(
                route.handlerNode,
                GO_DECISION_NODES,
                GO_NESTED_BOUNDARIES,
              )
            : 1,
        });
      }
    }
    for (const child of root.namedChildren) {
      if (child) visitCallsForRoutes(child);
    }
  }

  for (const stmt of tree.rootNode.namedChildren) {
    if (!stmt) continue;

    if (stmt.type === 'package_clause') {
      const pkgId = stmt.namedChildren.find((c) => c?.type === 'package_identifier');
      packageName = pkgId?.text ?? '';
      continue;
    }

    if (stmt.type === 'import_declaration') {
      const specs: Node[] = [];
      for (const child of stmt.namedChildren) {
        if (!child) continue;
        if (child.type === 'import_spec') {
          specs.push(child);
        } else if (child.type === 'import_spec_list') {
          for (const item of child.namedChildren) {
            if (item?.type === 'import_spec') specs.push(item);
          }
        }
      }
      for (const spec of specs) {
        const parsed = parseImportSpec(spec);
        if (!parsed) continue;
        imports.push(parsed);
        for (const [prefix, label] of GO_FRAMEWORK_BY_IMPORT_PREFIX) {
          if (parsed.specifier === prefix || parsed.specifier.startsWith(`${prefix}/`)) {
            frameworksDetected.add(label);
          }
        }
      }
      continue;
    }

    if (stmt.type === 'type_declaration') {
      const declDoc = getLeadingCommentDocstring(stmt);
      for (const child of stmt.namedChildren) {
        if (!child) continue;
        if (child.type === 'type_spec') {
          const nameNode = child.childForFieldName('name');
          const typeNode = child.childForFieldName('type');
          if (!nameNode) continue;
          const startLine = child.startPosition.row + 1;
          const endLine = child.endPosition.row + 1;
          let kind: CodeSymbol['kind'] = 'type';
          if (typeNode?.type === 'struct_type') kind = 'struct';
          else if (typeNode?.type === 'interface_type') kind = 'interface';

          const id = buildSymbolId(filePath, nameNode.text, startLine);
          typeSymbolIds.set(nameNode.text, id);
          const docstring = getLeadingCommentDocstring(child) ?? declDoc;
          pushSymbol({
            id,
            filePath,
            name: nameNode.text,
            kind,
            signature: compactSignature(`type ${child.text}`),
            ...(docstring ? { docstring } : {}),
            exported: isGoExported(nameNode.text),
            startLine,
            endLine,
            cyclomaticComplexity: 0,
          });
        } else if (child.type === 'type_alias') {
          const nameNode = child.childForFieldName('name');
          if (!nameNode) continue;
          const startLine = child.startPosition.row + 1;
          const endLine = child.endPosition.row + 1;
          const id = buildSymbolId(filePath, nameNode.text, startLine);
          typeSymbolIds.set(nameNode.text, id);
          const docstring = getLeadingCommentDocstring(child) ?? declDoc;
          pushSymbol({
            id,
            filePath,
            name: nameNode.text,
            kind: 'type',
            signature: compactSignature(`type ${child.text}`),
            ...(docstring ? { docstring } : {}),
            exported: isGoExported(nameNode.text),
            startLine,
            endLine,
            cyclomaticComplexity: 0,
          });
        }
      }
      continue;
    }

    if (stmt.type === 'function_declaration') {
      const nameNode = stmt.childForFieldName('name');
      if (!nameNode) continue;
      const startLine = stmt.startPosition.row + 1;
      const endLine = stmt.endPosition.row + 1;
      const docstring = getLeadingCommentDocstring(stmt);
      if (nameNode.text === 'main' && (packageName === 'main' || !packageName)) {
        hasEntrySignal = true;
      }
      pushSymbol({
        id: buildSymbolId(filePath, nameNode.text, startLine),
        filePath,
        name: nameNode.text,
        kind: 'function',
        signature: compactSignature(stmt.text),
        ...(docstring ? { docstring } : {}),
        exported: isGoExported(nameNode.text),
        startLine,
        endLine,
        cyclomaticComplexity: computeGenericCyclomaticComplexity(
          stmt,
          GO_DECISION_NODES,
          GO_NESTED_BOUNDARIES,
        ),
      });
      visitCallsForRoutes(stmt);
      continue;
    }

    if (stmt.type === 'method_declaration') {
      const nameNode = stmt.childForFieldName('name');
      if (!nameNode) continue;
      const startLine = stmt.startPosition.row + 1;
      const endLine = stmt.endPosition.row + 1;
      const docstring = getLeadingCommentDocstring(stmt);
      const receiverType = extractReceiverTypeName(stmt);
      const methodSym: CodeSymbol = {
        id: buildSymbolId(filePath, nameNode.text, startLine),
        filePath,
        name: nameNode.text,
        kind: 'method',
        signature: compactSignature(stmt.text),
        ...(docstring ? { docstring } : {}),
        exported: isGoExported(nameNode.text),
        startLine,
        endLine,
        cyclomaticComplexity: computeGenericCyclomaticComplexity(
          stmt,
          GO_DECISION_NODES,
          GO_NESTED_BOUNDARIES,
        ),
      };
      pendingMethods.push({ symbol: methodSym, receiverType });
      symbols.push(methodSym);
      if (methodSym.exported) {
        exportNames.add(methodSym.name);
      }
      visitCallsForRoutes(stmt);
    }
  }

  for (const { symbol, receiverType } of pendingMethods) {
    if (receiverType) {
      const parentId = typeSymbolIds.get(receiverType);
      if (parentId) {
        symbol.parentSymbolId = parentId;
      }
    }
  }

  const importsRaw = [...new Set(imports.map((imp) => imp.specifier))];
  const maxFunctionComplexity = symbols.reduce(
    (max, sym) => Math.max(max, sym.cyclomaticComplexity),
    0,
  );

  return {
    language: 'go',
    symbols,
    exportNames: [...exportNames],
    imports,
    importsRaw,
    isEntryPoint: hasEntrySignal,
    skeletonText: formatSkeletonText(symbols, '//'),
    maxFunctionComplexity,
    frameworksDetected: [...frameworksDetected].sort(),
    declaredDependencies: [],
  };
}

export function parseGoModModulePrefix(content: string): string | null {
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.replace(/\/\/.*$/, '').trim();
    if (!line) continue;
    const match = /^module\s+(?:"([^"]+)"|([^\s]+))/.exec(line);
    const mod = match?.[1] ?? match?.[2];
    if (mod) {
      return mod.replace(/\/+$/, '');
    }
  }
  return null;
}

export interface GoResolveContext {
  filePathSet: ReadonlySet<string>;
  goModulePrefix?: string | null;
  goModules?: ReadonlyArray<{ dir: string; modulePrefix: string }>;
}

function findGoFilesInDir(dirPath: string, filePathSet: ReadonlySet<string>): string[] {
  const prefix = dirPath ? `${dirPath}/` : '';
  const allMatches: string[] = [];
  const nonTestMatches: string[] = [];
  for (const filePath of filePathSet) {
    if (!filePath.endsWith('.go')) continue;
    if (prefix) {
      if (!filePath.startsWith(prefix)) continue;
      const rest = filePath.slice(prefix.length);
      if (rest.includes('/')) continue;
    } else if (filePath.includes('/')) {
      continue;
    }
    allMatches.push(filePath);
    if (!filePath.endsWith('_test.go')) {
      nonTestMatches.push(filePath);
    }
  }
  const chosen = nonTestMatches.length > 0 ? nonTestMatches : allMatches;
  return chosen.sort();
}

export function resolveGoImport(
  importerPath: string,
  imp: ExtractedImport,
  ctx: GoResolveContext,
): { internalPaths: string[]; externalPkg: string | null } {
  const spec = imp.specifier.trim();
  if (!spec) return { internalPaths: [], externalPkg: null };

  if (spec.startsWith('./') || spec.startsWith('../')) {
    const targetDir = joinPosix(dirnamePosix(importerPath), spec);
    const matches = findGoFilesInDir(targetDir, ctx.filePathSet);
    return { internalPaths: matches, externalPkg: null };
  }

  const moduleEntries: Array<{ dir: string; modulePrefix: string }> = [
    ...(ctx.goModules ?? []),
    ...(ctx.goModulePrefix ? [{ dir: '', modulePrefix: ctx.goModulePrefix }] : []),
  ].sort((a, b) => b.modulePrefix.length - a.modulePrefix.length);

  for (const entry of moduleEntries) {
    const mod = entry.modulePrefix.replace(/\/+$/, '');
    if (spec === mod || spec.startsWith(`${mod}/`)) {
      const subPkg = spec === mod ? '' : spec.slice(mod.length + 1);
      const targetDir = joinPosix(entry.dir, subPkg);
      const matches = findGoFilesInDir(targetDir, ctx.filePathSet);
      if (matches.length > 0) {
        return { internalPaths: matches, externalPkg: null };
      }
      return { internalPaths: [], externalPkg: null };
    }
  }

  const firstSeg = spec.split('/')[0] ?? spec;
  if (GO_STDLIB_ROOTS.has(firstSeg) || firstSeg.includes('.')) {
    return { internalPaths: [], externalPkg: spec };
  }

  return { internalPaths: [], externalPkg: spec };
}
