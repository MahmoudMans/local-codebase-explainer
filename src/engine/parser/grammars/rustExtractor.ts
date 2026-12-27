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

const RUST_DECISION_NODES = new Set([
  'if_expression',
  'for_expression',
  'while_expression',
  'loop_expression',
  'match_arm',
]);

const RUST_NESTED_BOUNDARIES = new Set(['closure_expression', 'function_item']);

const RUST_ROUTE_MACROS = new Set(['get', 'post', 'put', 'delete', 'patch', 'head', 'options', 'route']);

const RUST_FRAMEWORK_MAP: Record<string, string> = {
  axum: 'Axum',
  actix_web: 'Actix',
  'actix-web': 'Actix',
  tokio: 'Tokio',
  serde: 'Serde',
  rocket: 'Rocket',
  sqlx: 'SQLx',
  tonic: 'Tonic',
  warp: 'Warp',
};

const RUST_STDLIB_CRATES = new Set(['std', 'core', 'alloc', 'proc_macro', 'test']);

function isRustPub(node: Node): boolean {
  return node.namedChildren.some((c) => c?.type === 'visibility_modifier' && c.text.startsWith('pub'));
}

function getPrecedingAttributes(node: Node): Node[] {
  const attrs: Node[] = [];
  let cursor = node.previousNamedSibling;
  while (cursor && (cursor.type === 'attribute_item' || cursor.type === 'line_comment' || cursor.type === 'block_comment')) {
    if (cursor.type === 'attribute_item') {
      attrs.unshift(cursor);
    }
    cursor = cursor.previousNamedSibling;
  }
  return attrs;
}

function parseRouteAttribute(attrs: readonly Node[]): { verb: string; path: string; raw: string } | null {
  for (const attrItem of attrs) {
    const attr = attrItem.namedChildren.find((c) => c?.type === 'attribute');
    if (!attr) continue;
    const nameNode = attr.namedChildren[0];
    const verbLower = nameNode?.text.toLowerCase() ?? '';
    if (!RUST_ROUTE_MACROS.has(verbLower)) continue;

    const argsNode = attr.childForFieldName('arguments') ?? attr.namedChildren.find((c) => c?.type === 'token_tree');
    const firstStr = argsNode?.namedChildren.find((c) => c?.type === 'string_literal');
    if (!firstStr) continue;

    const routePath = stripQuotes(firstStr.text);
    return {
      verb: verbLower === 'route' ? 'ROUTE' : verbLower.toUpperCase(),
      path: routePath,
      raw: attrItem.text.trim(),
    };
  }
  return null;
}

function extractImplTargetName(implNode: Node): string | null {
  let typeNode = implNode.childForFieldName('type');
  if (!typeNode) return null;
  if (typeNode.type === 'generic_type') {
    typeNode = typeNode.childForFieldName('type') ?? typeNode.namedChildren[0] ?? null;
  }
  if (typeNode?.type === 'scoped_type_identifier') {
    const name = typeNode.childForFieldName('name');
    return name?.text ?? typeNode.text;
  }
  return typeNode?.text.trim() ?? null;
}

function parseUseTree(node: Node, prefix: string, line: number, out: ExtractedImport[]): void {
  if (node.type === 'scoped_use_list') {
    const pathNode = node.childForFieldName('path');
    const listNode = node.childForFieldName('list');
    const base = pathNode ? (prefix ? `${prefix}::${pathNode.text}` : pathNode.text) : prefix;
    const symbols: string[] = [];
    if (listNode) {
      for (const child of listNode.namedChildren) {
        if (!child) continue;
        if (child.type === 'identifier' || child.type === 'self' || child.type === 'crate' || child.type === 'super') {
          symbols.push(child.text);
        } else if (child.type === 'use_as_clause') {
          const orig = child.childForFieldName('path') ?? child.namedChildren[0];
          if (orig) symbols.push(orig.text);
        } else if (child.type === 'scoped_use_list' || child.type === 'scoped_identifier') {
          parseUseTree(child, base, line, out);
        }
      }
    }
    if (base && (symbols.length > 0 || !out.some((e) => e.specifier === base && e.line === line))) {
      out.push({
        specifier: base,
        importedSymbols: symbols,
        isTypeOnly: false,
        isDynamic: false,
        line,
      });
    }
    return;
  }

  if (node.type === 'use_as_clause') {
    const pathNode = node.childForFieldName('path') ?? node.namedChildren[0];
    if (pathNode) {
      parseUseTree(pathNode, prefix, line, out);
    }
    return;
  }

  if (node.type === 'use_wildcard') {
    const text = node.text.replace(/::\*$/, '');
    const full = prefix ? `${prefix}::${text}` : text;
    if (full) {
      out.push({ specifier: full, importedSymbols: ['*'], isTypeOnly: false, isDynamic: false, line });
    }
    return;
  }

  const rawText = node.text.trim();
  if (!rawText) return;
  const full = prefix ? `${prefix}::${rawText}` : rawText;
  const parts = full.split('::');
  const last = parts[parts.length - 1];
  out.push({
    specifier: full,
    importedSymbols: last && last !== '*' ? [last] : [],
    isTypeOnly: false,
    isDynamic: false,
    line,
  });
}

function extractAxumRouteCall(callNode: Node): { verb: string; path: string } | null {
  const fnNode = callNode.childForFieldName('function');
  if (!fnNode || fnNode.type !== 'field_expression') return null;
  const fieldNode = fnNode.childForFieldName('field');
  if (fieldNode?.text !== 'route') return null;

  const argsNode = callNode.childForFieldName('arguments');
  const firstArg = argsNode?.namedChildren[0];
  if (!firstArg || firstArg.type !== 'string_literal') return null;

  const routePath = stripQuotes(firstArg.text);
  if (!routePath.startsWith('/')) return null;

  return { verb: 'ROUTE', path: routePath };
}

export function extractRustAst(
  filePath: string,
  _source: string,
  tree: Tree,
): FileExtractionResult {
  const symbols: CodeSymbol[] = [];
  const exportNames = new Set<string>();
  const imports: ExtractedImport[] = [];
  const frameworksDetected = new Set<string>();
  const typeIds = new Map<string, string>();
  const pendingImplMethods: Array<{ symbol: CodeSymbol; targetType: string | null }> = [];
  let hasEntrySignal = false;

  function recordFrameworkFromSpecifier(specifier: string): void {
    const rootCrate = specifier.split('::')[0] ?? '';
    const fw = RUST_FRAMEWORK_MAP[rootCrate];
    if (fw) frameworksDetected.add(fw);
  }

  function visitCallsForRoutes(node: Node): void {
    if (node.type === 'call_expression') {
      const route = extractAxumRouteCall(node);
      if (route) {
        hasEntrySignal = true;
        const startLine = node.startPosition.row + 1;
        const endLine = node.endPosition.row + 1;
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
          cyclomaticComplexity: 1,
        });
      }
    }
    for (const child of node.namedChildren) {
      if (child) visitCallsForRoutes(child);
    }
  }

  for (const stmt of tree.rootNode.namedChildren) {
    if (!stmt) continue;

    if (stmt.type === 'use_declaration') {
      const arg = stmt.childForFieldName('argument');
      if (arg) {
        const beforeCount = imports.length;
        parseUseTree(arg, '', stmt.startPosition.row + 1, imports);
        for (let i = beforeCount; i < imports.length; i += 1) {
          const added = imports[i];
          if (added) recordFrameworkFromSpecifier(added.specifier);
        }
      }
      continue;
    }

    if (stmt.type === 'mod_item') {
      const nameNode = stmt.childForFieldName('name');
      const bodyNode = stmt.childForFieldName('body');
      if (nameNode) {
        const pub = isRustPub(stmt);
        if (pub) exportNames.add(nameNode.text);
        if (!bodyNode) {
          imports.push({
            specifier: `self::${nameNode.text}`,
            importedSymbols: [nameNode.text],
            isTypeOnly: false,
            isDynamic: false,
            line: stmt.startPosition.row + 1,
          });
        }
      }
      continue;
    }

    if (stmt.type === 'struct_item' || stmt.type === 'enum_item' || stmt.type === 'trait_item') {
      const nameNode = stmt.childForFieldName('name');
      if (!nameNode) continue;
      const startLine = stmt.startPosition.row + 1;
      const endLine = stmt.endPosition.row + 1;
      const exported = isRustPub(stmt);
      const docstring = getLeadingCommentDocstring(stmt);
      const id = buildSymbolId(filePath, nameNode.text, startLine);
      typeIds.set(nameNode.text, id);
      const kind: CodeSymbol['kind'] =
        stmt.type === 'struct_item'
          ? 'struct'
          : stmt.type === 'enum_item'
            ? 'enum'
            : 'interface';

      symbols.push({
        id,
        filePath,
        name: nameNode.text,
        kind,
        signature: compactSignature(stmt.text),
        ...(docstring ? { docstring } : {}),
        exported,
        startLine,
        endLine,
        cyclomaticComplexity: 0,
      });
      if (exported) exportNames.add(nameNode.text);
      continue;
    }

    if (stmt.type === 'function_item') {
      const nameNode = stmt.childForFieldName('name');
      if (!nameNode) continue;
      const startLine = stmt.startPosition.row + 1;
      const endLine = stmt.endPosition.row + 1;
      const exported = isRustPub(stmt);
      const docstring = getLeadingCommentDocstring(stmt);
      const attrs = getPrecedingAttributes(stmt);
      const route = parseRouteAttribute(attrs);
      if (nameNode.text === 'main' || route) {
        hasEntrySignal = true;
      }

      const name = route ? `${route.verb} ${route.path}` : nameNode.text;
      const kind: CodeSymbol['kind'] = route ? 'route' : 'function';
      const sigHeader = compactSignature(stmt.text);
      symbols.push({
        id: buildSymbolId(filePath, name, startLine),
        filePath,
        name,
        kind,
        signature: route ? `${route.raw} ${sigHeader}` : sigHeader,
        ...(docstring ? { docstring } : {}),
        exported,
        startLine,
        endLine,
        cyclomaticComplexity: computeGenericCyclomaticComplexity(
          stmt,
          RUST_DECISION_NODES,
          RUST_NESTED_BOUNDARIES,
        ),
      });
      if (exported) exportNames.add(nameNode.text);
      visitCallsForRoutes(stmt);
      continue;
    }

    if (stmt.type === 'impl_item') {
      const targetType = extractImplTargetName(stmt);
      const bodyNode = stmt.childForFieldName('body');
      if (!bodyNode) continue;
      for (const member of bodyNode.namedChildren) {
        if (!member || member.type !== 'function_item') continue;
        const nameNode = member.childForFieldName('name');
        if (!nameNode) continue;
        const startLine = member.startPosition.row + 1;
        const endLine = member.endPosition.row + 1;
        const exported = isRustPub(member);
        const docstring = getLeadingCommentDocstring(member);
        const methodSym: CodeSymbol = {
          id: buildSymbolId(filePath, nameNode.text, startLine),
          filePath,
          name: nameNode.text,
          kind: 'method',
          signature: compactSignature(member.text),
          ...(docstring ? { docstring } : {}),
          exported,
          startLine,
          endLine,
          cyclomaticComplexity: computeGenericCyclomaticComplexity(
            member,
            RUST_DECISION_NODES,
            RUST_NESTED_BOUNDARIES,
          ),
        };
        pendingImplMethods.push({ symbol: methodSym, targetType });
        symbols.push(methodSym);
        visitCallsForRoutes(member);
      }
    }
  }

  for (const { symbol, targetType } of pendingImplMethods) {
    if (targetType) {
      const parentId = typeIds.get(targetType);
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
    language: 'rust',
    symbols,
    exportNames: [...exportNames],
    imports,
    importsRaw,
    isEntryPoint: hasEntrySignal,
    skeletonText: formatSkeletonText(symbols, '///'),
    maxFunctionComplexity,
    frameworksDetected: [...frameworksDetected].sort(),
    declaredDependencies: [],
  };
}

export interface CargoTomlInfo {
  packageName?: string;
  dependencies: string[];
  workspaceMembers: string[];
  frameworksDetected: string[];
}

export function parseCargoTomlInfo(content: string): CargoTomlInfo {
  let packageName: string | undefined;
  const deps = new Set<string>();
  const workspaceMembers = new Set<string>();
  let currentSection = '';
  let inMembersArray = false;

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;

    const sectionMatch = /^\[([^\]]+)\]$/.exec(line);
    if (sectionMatch?.[1]) {
      currentSection = sectionMatch[1].trim();
      inMembersArray = false;
      continue;
    }

    if (inMembersArray) {
      for (const m of line.matchAll(/["']([^"']+)["']/g)) {
        if (m[1]) workspaceMembers.add(m[1]);
      }
      if (line.includes(']')) inMembersArray = false;
      continue;
    }

    if (currentSection === 'package') {
      const nameMatch = /^name\s*=\s*["']([^"']+)["']/.exec(line);
      if (nameMatch?.[1]) packageName = nameMatch[1];
      continue;
    }

    if (currentSection === 'workspace' && /^members\s*=/.test(line)) {
      for (const m of line.matchAll(/["']([^"']+)["']/g)) {
        if (m[1]) workspaceMembers.add(m[1]);
      }
      if (line.includes('[') && !line.includes(']')) {
        inMembersArray = true;
      }
      continue;
    }

    if (
      currentSection === 'dependencies' ||
      currentSection === 'dev-dependencies' ||
      currentSection === 'build-dependencies' ||
      currentSection.endsWith('.dependencies')
    ) {
      const depMatch = /^([A-Za-z0-9_-]+)\s*=/.exec(line);
      if (depMatch?.[1]) deps.add(depMatch[1]);
    }
  }

  const frameworks = new Set<string>();
  for (const dep of deps) {
    const fw = RUST_FRAMEWORK_MAP[dep];
    if (fw) frameworks.add(fw);
  }

  return {
    ...(packageName ? { packageName } : {}),
    dependencies: [...deps].sort(),
    workspaceMembers: [...workspaceMembers].sort(),
    frameworksDetected: [...frameworks].sort(),
  };
}

export interface RustResolveContext {
  filePathSet: ReadonlySet<string>;
  cargoDeps?: ReadonlySet<string>;
  crateRootDir?: string;
}

function probeRustModule(basePath: string, filePathSet: ReadonlySet<string>): string | null {
  const rsFile = `${basePath}.rs`;
  if (filePathSet.has(rsFile)) return rsFile;
  const modFile = `${basePath}/mod.rs`;
  if (filePathSet.has(modFile)) return modFile;
  return null;
}

function rustModuleBaseDir(importerPath: string): string {
  const fileName = importerPath.split('/').pop() ?? importerPath;
  const dir = dirnamePosix(importerPath);
  if (fileName === 'mod.rs' || fileName === 'lib.rs' || fileName === 'main.rs') {
    return dir;
  }
  const stem = fileName.replace(/\.rs$/, '');
  return joinPosix(dir, stem);
}

export function resolveRustImport(
  importerPath: string,
  imp: ExtractedImport,
  ctx: RustResolveContext,
): { internalPaths: string[]; externalPkg: string | null } {
  const spec = imp.specifier.trim();
  if (!spec) return { internalPaths: [], externalPkg: null };

  const segments = spec.split('::').filter(Boolean);
  const root = segments[0];
  if (!root) return { internalPaths: [], externalPkg: null };

  let baseDir: string | null = null;
  let rest = segments.slice(1);

  if (root === 'crate') {
    const crateDir = ctx.crateRootDir ?? '';
    baseDir = joinPosix(crateDir, 'src');
  } else if (root === 'self') {
    baseDir = rustModuleBaseDir(importerPath);
  } else if (root === 'super') {
    baseDir = dirnamePosix(rustModuleBaseDir(importerPath));
    while (rest[0] === 'super') {
      baseDir = dirnamePosix(baseDir);
      rest = rest.slice(1);
    }
  }

  if (baseDir !== null) {
    const matches: string[] = [];
    // Prefer leaf module matches when `importedSymbols` lists child submodules (e.g. `use crate::domain::{invoice}`).
    for (const sym of imp.importedSymbols) {
      if (!sym || sym === '*' || sym === 'self') continue;
      const target = probeRustModule(joinPosix(baseDir, [...rest, sym].join('/')), ctx.filePathSet);
      if (target) matches.push(target);
    }
    if (matches.length > 0) {
      return { internalPaths: [...new Set(matches)].sort(), externalPkg: null };
    }

    for (let len = rest.length; len >= 1; len -= 1) {
      const candidate = joinPosix(baseDir, rest.slice(0, len).join('/'));
      const found = probeRustModule(candidate, ctx.filePathSet);
      if (found) {
        return { internalPaths: [found], externalPkg: null };
      }
    }
    return { internalPaths: [], externalPkg: null };
  }

  const normalizedRoot = root.replace(/-/g, '_');
  const hasCargoMatch =
    ctx.cargoDeps?.has(root) || ctx.cargoDeps?.has(root.replace(/_/g, '-')) || ctx.cargoDeps?.has(normalizedRoot);
  if (RUST_STDLIB_CRATES.has(root) || hasCargoMatch || /^[a-z_][a-z0-9_]*$/.test(root)) {
    return { internalPaths: [], externalPkg: root };
  }

  return { internalPaths: [], externalPkg: null };
}
