import type { Node, Tree } from 'web-tree-sitter';
import type { CodeSymbol } from '@/types';
import { buildSymbolId } from '../language';
import type { ExtractedImport, FileExtractionResult } from '../types';
import {
  compactSignature,
  computeGenericCyclomaticComplexity,
  formatSkeletonText,
  getLeadingCommentDocstring,
  normalizeRoutePath,
  stripQuotes,
} from './shared';

const JAVA_DECISION_NODES = new Set([
  'if_statement',
  'for_statement',
  'enhanced_for_statement',
  'while_statement',
  'do_statement',
  'switch_label',
  'catch_clause',
  'ternary_expression',
]);

const JAVA_NESTED_BOUNDARIES = new Set(['lambda_expression', 'method_declaration', 'class_declaration']);

const SPRING_MAPPING_VERBS: Record<string, string> = {
  GetMapping: 'GET',
  PostMapping: 'POST',
  PutMapping: 'PUT',
  DeleteMapping: 'DELETE',
  PatchMapping: 'PATCH',
  RequestMapping: 'ROUTE',
};

function hasModifier(node: Node, modifier: string): boolean {
  const mods = node.namedChildren.find((c) => c?.type === 'modifiers');
  if (!mods) return false;
  return mods.children.some((c) => c?.text === modifier);
}

function getAnnotations(node: Node): Array<{ name: string; raw: string; path: string }> {
  const mods = node.namedChildren.find((c) => c?.type === 'modifiers');
  if (!mods) return [];
  const results: Array<{ name: string; raw: string; path: string }> = [];
  for (const child of mods.namedChildren) {
    if (!child || (child.type !== 'annotation' && child.type !== 'marker_annotation')) continue;
    const nameNode = child.childForFieldName('name') ?? child.namedChildren[0];
    if (!nameNode) continue;
    const simpleName = nameNode.text.split('.').pop() ?? nameNode.text;
    let path = '';
    const args = child.childForFieldName('arguments');
    if (args) {
      const strNode = findFirstStringLiteral(args);
      if (strNode) path = stripQuotes(strNode.text);
    }
    results.push({ name: simpleName, raw: child.text.trim(), path });
  }
  return results;
}

function findFirstStringLiteral(node: Node): Node | null {
  if (node.type === 'string_literal') return node;
  for (const child of node.namedChildren) {
    if (!child) continue;
    const found = findFirstStringLiteral(child);
    if (found) return found;
  }
  return null;
}

function isJavaMainMethod(methodNode: Node, name: string): boolean {
  return name === 'main' && hasModifier(methodNode, 'public') && hasModifier(methodNode, 'static');
}

function inferJavaFramework(importSpec: string): string | null {
  if (importSpec.startsWith('org.springframework')) return 'Spring';
  if (importSpec.startsWith('jakarta.persistence') || importSpec.startsWith('javax.persistence')) {
    return 'JPA';
  }
  if (importSpec.startsWith('org.junit')) return 'JUnit';
  if (importSpec.startsWith('io.quarkus')) return 'Quarkus';
  if (importSpec.startsWith('io.micronaut')) return 'Micronaut';
  return null;
}

export function extractJavaPackageName(content: string): string | null {
  const match = /^\s*package\s+([A-Za-z_][A-Za-z0-9_.]*)\s*;/m.exec(content);
  return match?.[1] ?? null;
}

export function extractJavaAst(
  filePath: string,
  _source: string,
  tree: Tree,
): FileExtractionResult {
  const symbols: CodeSymbol[] = [];
  const exportNames = new Set<string>();
  const imports: ExtractedImport[] = [];
  const frameworksDetected = new Set<string>();
  let hasEntrySignal = false;

  function visitTypeBody(
    bodyNode: Node | null,
    parentSymbol: CodeSymbol,
    baseRoutePath: string,
    isController: boolean,
  ): void {
    if (!bodyNode) return;
    for (const member of bodyNode.namedChildren) {
      if (!member) continue;
      if (member.type === 'method_declaration') {
        const nameNode = member.childForFieldName('name');
        if (!nameNode) continue;
        const startLine = member.startPosition.row + 1;
        const endLine = member.endPosition.row + 1;
        const docstring = getLeadingCommentDocstring(member);
        const annotations = getAnnotations(member);
        const mappingAnn = annotations.find((a) => SPRING_MAPPING_VERBS[a.name] !== undefined);
        if (mappingAnn) {
          frameworksDetected.add('Spring');
          hasEntrySignal = true;
        }
        if (isJavaMainMethod(member, nameNode.text)) {
          hasEntrySignal = true;
        }

        const isRoute = Boolean(mappingAnn) && (isController || Boolean(mappingAnn));
        const verb = mappingAnn ? SPRING_MAPPING_VERBS[mappingAnn.name] ?? 'ROUTE' : '';
        const fullRoutePath = mappingAnn ? normalizeRoutePath(baseRoutePath, mappingAnn.path) : '';
        const symbolName = isRoute ? `${verb} ${fullRoutePath}` : nameNode.text;
        const sigHeader = compactSignature(member.text);
        symbols.push({
          id: buildSymbolId(filePath, symbolName, startLine),
          filePath,
          name: symbolName,
          kind: isRoute ? 'route' : 'method',
          signature: isRoute && mappingAnn ? `${mappingAnn.raw} ${sigHeader}` : sigHeader,
          ...(docstring ? { docstring } : {}),
          exported: hasModifier(member, 'public'),
          startLine,
          endLine,
          cyclomaticComplexity: computeGenericCyclomaticComplexity(
            member,
            JAVA_DECISION_NODES,
            JAVA_NESTED_BOUNDARIES,
          ),
          parentSymbolId: parentSymbol.id,
        });
      } else if (
        member.type === 'class_declaration' ||
        member.type === 'interface_declaration' ||
        member.type === 'record_declaration' ||
        member.type === 'enum_declaration'
      ) {
        visitTypeDeclaration(member, parentSymbol.id);
      }
    }
  }

  function visitTypeDeclaration(node: Node, parentSymbolId?: string): void {
    const nameNode = node.childForFieldName('name');
    if (!nameNode) return;
    const startLine = node.startPosition.row + 1;
    const endLine = node.endPosition.row + 1;
    const docstring = getLeadingCommentDocstring(node);
    const exported = hasModifier(node, 'public');
    const annotations = getAnnotations(node);
    const isController = annotations.some(
      (a) => a.name === 'RestController' || a.name === 'Controller',
    );
    const baseRoute = annotations.find((a) => a.name === 'RequestMapping')?.path ?? '';
    if (isController) {
      frameworksDetected.add('Spring');
      hasEntrySignal = true;
    }

    const kind: CodeSymbol['kind'] =
      node.type === 'interface_declaration'
        ? 'interface'
        : node.type === 'record_declaration'
          ? 'struct'
          : node.type === 'enum_declaration'
            ? 'enum'
            : 'class';

    const typeSymbol: CodeSymbol = {
      id: buildSymbolId(filePath, nameNode.text, startLine),
      filePath,
      name: nameNode.text,
      kind,
      signature: compactSignature(node.text),
      ...(docstring ? { docstring } : {}),
      exported,
      startLine,
      endLine,
      cyclomaticComplexity: 1,
      ...(parentSymbolId ? { parentSymbolId } : {}),
    };
    symbols.push(typeSymbol);
    if (exported && !parentSymbolId) {
      exportNames.add(nameNode.text);
    }

    const bodyNode = node.childForFieldName('body');
    visitTypeBody(bodyNode, typeSymbol, baseRoute, isController);
  }

  for (const stmt of tree.rootNode.namedChildren) {
    if (!stmt) continue;
    if (stmt.type === 'import_declaration') {
      const text = stmt.text
        .replace(/^\s*import\s+(?:static\s+)?/, '')
        .replace(/;\s*$/, '')
        .trim();
      if (!text) continue;
      const parts = text.split('.');
      const last = parts[parts.length - 1] ?? text;
      imports.push({
        specifier: text,
        importedSymbols: [last],
        isTypeOnly: false,
        isDynamic: false,
        line: stmt.startPosition.row + 1,
      });
      const fw = inferJavaFramework(text);
      if (fw) frameworksDetected.add(fw);
      continue;
    }
    if (
      stmt.type === 'class_declaration' ||
      stmt.type === 'interface_declaration' ||
      stmt.type === 'record_declaration' ||
      stmt.type === 'enum_declaration'
    ) {
      visitTypeDeclaration(stmt);
    }
  }

  const importsRaw = [...new Set(imports.map((imp) => imp.specifier))];
  const maxFunctionComplexity = symbols.reduce(
    (max, sym) => Math.max(max, sym.cyclomaticComplexity),
    0,
  );

  return {
    language: 'java',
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

export interface JavaResolveContext {
  filePathSet: ReadonlySet<string>;
}

export function resolveJavaImport(
  _importerPath: string,
  imp: ExtractedImport,
  ctx: JavaResolveContext,
): { internalPaths: string[]; externalPkg: string | null } {
  const spec = imp.specifier.trim();
  if (!spec) return { internalPaths: [], externalPkg: null };

  if (spec.endsWith('.*')) {
    const pkgPath = spec.slice(0, -2).replace(/\./g, '/');
    const matches: string[] = [];
    for (const filePath of ctx.filePathSet) {
      if (!filePath.endsWith('.java')) continue;
      const marker = `${pkgPath}/`;
      const idx = filePath.indexOf(marker);
      if (idx === 0 || (idx > 0 && filePath[idx - 1] === '/')) {
        const rest = filePath.slice(idx + marker.length);
        if (!rest.includes('/')) {
          matches.push(filePath);
        }
      }
    }
    if (matches.length > 0) {
      return { internalPaths: matches.sort(), externalPkg: null };
    }
  } else {
    const relJavaPath = `${spec.replace(/\./g, '/')}.java`;
    for (const filePath of ctx.filePathSet) {
      if (filePath === relJavaPath || filePath.endsWith(`/${relJavaPath}`)) {
        return { internalPaths: [filePath], externalPkg: null };
      }
    }
  }

  const parts = spec.replace(/\.\*$/, '').split('.');
  const externalPkg = parts.length >= 2 ? `${parts[0]}.${parts[1]}` : parts[0] ?? spec;
  return { internalPaths: [], externalPkg };
}
