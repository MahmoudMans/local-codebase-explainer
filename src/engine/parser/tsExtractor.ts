import type { Node, Tree } from 'web-tree-sitter';
import type { CodeSymbol } from '@/types';
import { buildSymbolId, formatDocstringLine } from './language';
import type { ExtractedImport, FileExtractionResult } from './types';

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'options', 'head', 'all', 'route']);
const NEXT_ROUTE_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
const ROUTE_OBJECTS = new Set(['app', 'router', 'fastify', 'server', 'api', 'route']);
const JS_TS_DECISION_NODE_TYPES = new Set([
  'if_statement',
  'for_statement',
  'for_in_statement',
  'while_statement',
  'do_statement',
  'switch_case',
  'ternary_expression',
  'catch_clause',
]);
const NESTED_BOUNDARY_TYPES = new Set([
  'function_declaration',
  'generator_function_declaration',
  'arrow_function',
  'function_expression',
  'method_definition',
  'class_declaration',
  'abstract_class_declaration',
]);

function stripQuotes(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith('`') && trimmed.endsWith('`'))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function hasDirectToken(node: Node, tokenType: string): boolean {
  for (const child of node.children) {
    if (child && !child.isNamed && child.type === tokenType) {
      return true;
    }
  }
  return false;
}

function getLeadingDocstring(node: Node): string | undefined {
  let candidate: Node | null = node.previousNamedSibling;
  if (!candidate && node.parent) {
    if (
      node.parent.type === 'export_statement' ||
      node.parent.type === 'lexical_declaration' ||
      node.parent.type === 'variable_declaration'
    ) {
      candidate = node.parent.previousNamedSibling;
    } else if (
      node.parent.type === 'variable_declarator' &&
      node.parent.parent &&
      (node.parent.parent.type === 'lexical_declaration' ||
        node.parent.parent.type === 'variable_declaration')
    ) {
      candidate =
        node.parent.parent.parent?.type === 'export_statement'
          ? node.parent.parent.parent.previousNamedSibling
          : node.parent.parent.previousNamedSibling;
    }
  }

  while (candidate && candidate.type === 'comment') {
    if (candidate.text.startsWith('/**')) {
      const cleaned = formatDocstringLine(candidate.text);
      return cleaned || undefined;
    }
    candidate = candidate.previousNamedSibling;
  }
  return undefined;
}

function containsJsx(node: Node): boolean {
  if (
    node.type === 'jsx_element' ||
    node.type === 'jsx_self_closing_element' ||
    node.type === 'jsx_fragment'
  ) {
    return true;
  }
  for (const child of node.namedChildren) {
    if (!child) continue;
    if (NESTED_BOUNDARY_TYPES.has(child.type)) continue;
    if (containsJsx(child)) return true;
  }
  return false;
}

function computeTsCyclomaticComplexity(root: Node): number {
  let complexity = 1;

  function walk(node: Node, isRoot: boolean): void {
    if (!isRoot && NESTED_BOUNDARY_TYPES.has(node.type)) {
      return;
    }
    if (!isRoot) {
      if (JS_TS_DECISION_NODE_TYPES.has(node.type)) {
        complexity += 1;
      } else if (node.type === 'binary_expression') {
        const operator = node.childForFieldName('operator')?.text;
        if (operator === '&&' || operator === '||' || operator === '??') {
          complexity += 1;
        }
      }
    }
    for (const child of node.namedChildren) {
      if (child) walk(child, false);
    }
  }

  walk(root, true);
  return complexity;
}

function compactSignature(text: string): string {
  const firstHeader = text.split('{')[0] ?? text.split('\n')[0] ?? text;
  const normalized = firstHeader.replace(/\s+/g, ' ').trim();
  return normalized.length > 160 ? `${normalized.slice(0, 157)}...` : normalized;
}

function isNextRouteFile(filePath: string): boolean {
  return /(^|\/)route\.(ts|tsx|js|jsx|mjs)$/.test(filePath);
}

function isEntryPath(filePath: string): boolean {
  return /^(?:src\/)?(?:index|main|server|app)\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(filePath);
}

function parseImportStatement(node: Node): ExtractedImport | null {
  const sourceNode = node.childForFieldName('source');
  if (!sourceNode) return null;
  const specifier = stripQuotes(sourceNode.text);
  const statementTypeOnly = hasDirectToken(node, 'type');

  const importedSymbols: string[] = [];
  let hasRuntimeSpecifier = false;
  let hasTypeSpecifier = false;

  const clause = node.namedChildren.find((c) => c?.type === 'import_clause');
  if (clause) {
    for (const part of clause.namedChildren) {
      if (!part) continue;
      if (part.type === 'identifier') {
        importedSymbols.push(part.text);
        if (statementTypeOnly) hasTypeSpecifier = true;
        else hasRuntimeSpecifier = true;
      } else if (part.type === 'namespace_import') {
        const alias = part.namedChildren.find((c) => c?.type === 'identifier');
        importedSymbols.push(alias ? `* as ${alias.text}` : '*');
        if (statementTypeOnly) hasTypeSpecifier = true;
        else hasRuntimeSpecifier = true;
      } else if (part.type === 'named_imports') {
        for (const spec of part.namedChildren) {
          if (!spec || spec.type !== 'import_specifier') continue;
          const nameNode = spec.childForFieldName('name') ?? spec.namedChildren[0];
          if (nameNode) importedSymbols.push(nameNode.text);
          const specTypeOnly = statementTypeOnly || hasDirectToken(spec, 'type');
          if (specTypeOnly) hasTypeSpecifier = true;
          else hasRuntimeSpecifier = true;
        }
      }
    }
  }

  const isTypeOnly = statementTypeOnly || (hasTypeSpecifier && !hasRuntimeSpecifier);
  return {
    specifier,
    importedSymbols,
    isTypeOnly,
    isDynamic: false,
    line: node.startPosition.row + 1,
  };
}

function parseExportReexport(node: Node): ExtractedImport | null {
  const sourceNode = node.childForFieldName('source');
  if (!sourceNode) return null;
  const specifier = stripQuotes(sourceNode.text);
  const statementTypeOnly = hasDirectToken(node, 'type');
  const importedSymbols: string[] = [];
  let hasRuntime = false;
  let hasType = false;

  const exportClause = node.namedChildren.find((c) => c?.type === 'export_clause');
  if (exportClause) {
    for (const spec of exportClause.namedChildren) {
      if (!spec || spec.type !== 'export_specifier') continue;
      const nameNode = spec.childForFieldName('name') ?? spec.namedChildren[0];
      if (nameNode) importedSymbols.push(nameNode.text);
      const specTypeOnly = statementTypeOnly || hasDirectToken(spec, 'type');
      if (specTypeOnly) hasType = true;
      else hasRuntime = true;
    }
  } else if (node.text.includes('*')) {
    importedSymbols.push('*');
    if (statementTypeOnly) hasType = true;
    else hasRuntime = true;
  }

  return {
    specifier,
    importedSymbols,
    isTypeOnly: statementTypeOnly || (hasType && !hasRuntime),
    isDynamic: false,
    line: node.startPosition.row + 1,
  };
}

function isModuleScopeDeclarator(node: Node): boolean {
  const decl = node.parent;
  if (!decl || (decl.type !== 'lexical_declaration' && decl.type !== 'variable_declaration')) {
    return false;
  }
  const container = decl.parent;
  return container?.type === 'program' || container?.type === 'export_statement';
}

function isExportedStatement(node: Node): boolean {
  let current: Node | null = node;
  while (current) {
    if (current.type === 'export_statement') return true;
    if (current.type === 'program' || current.type === 'statement_block') break;
    current = current.parent;
  }
  return false;
}

function recordExportNamesFromStatement(node: Node, exportNames: Set<string>): void {
  const declaration = node.childForFieldName('declaration');
  if (declaration) {
    const nameNode = declaration.childForFieldName('name');
    if (nameNode) {
      exportNames.add(nameNode.text);
      return;
    }
    if (
      declaration.type === 'lexical_declaration' ||
      declaration.type === 'variable_declaration'
    ) {
      for (const declarator of declaration.namedChildren) {
        if (declarator?.type === 'variable_declarator') {
          const varName = declarator.childForFieldName('name');
          if (varName?.type === 'identifier') {
            exportNames.add(varName.text);
          }
        }
      }
      return;
    }
  }

  const exportClause = node.namedChildren.find((c) => c?.type === 'export_clause');
  if (exportClause) {
    for (const spec of exportClause.namedChildren) {
      if (spec?.type === 'export_specifier') {
        const alias = spec.childForFieldName('alias') ?? spec.childForFieldName('name');
        if (alias) exportNames.add(alias.text);
      }
    }
    return;
  }

  if (hasDirectToken(node, 'default')) {
    exportNames.add('default');
  }
}

function isRouteObjectName(objName: string): boolean {
  const lower = objName.toLowerCase();
  return ROUTE_OBJECTS.has(lower) || lower.endsWith('router') || lower.endsWith('app');
}

function extractRouteFromCall(node: Node): {
  verb: string;
  routePath: string;
  handlerNode: Node | null;
} | null {
  const fnNode = node.childForFieldName('function');
  if (!fnNode || fnNode.type !== 'member_expression') return null;

  const objNode = fnNode.childForFieldName('object');
  const propNode = fnNode.childForFieldName('property');
  if (!objNode || !propNode) return null;

  const propName = propNode.text.toLowerCase();
  if (!HTTP_METHODS.has(propName) || !isRouteObjectName(objNode.text)) {
    return null;
  }

  const argsNode = node.childForFieldName('arguments');
  if (!argsNode) return null;
  const firstArg = argsNode.namedChildren[0];
  if (
    !firstArg ||
    (firstArg.type !== 'string' && firstArg.type !== 'template_string')
  ) {
    return null;
  }
  const routePath = stripQuotes(firstArg.text);
  if (!routePath.startsWith('/')) return null;

  const handlerNode = argsNode.namedChildren[argsNode.namedChildren.length - 1] ?? null;
  return {
    verb: propName.toUpperCase(),
    routePath,
    handlerNode:
      handlerNode &&
      (handlerNode.type === 'arrow_function' || handlerNode.type === 'function_expression')
        ? handlerNode
        : null,
  };
}

export function extractTypeScriptAst(
  filePath: string,
  source: string,
  tree: Tree,
  language: string,
): FileExtractionResult {
  const symbols: CodeSymbol[] = [];
  const exportNames = new Set<string>();
  const imports: ExtractedImport[] = [];
  const seenDynamic = new Set<string>();
  const frameworksDetected = new Set<string>();
  let hasEntrySignal = isEntryPath(filePath) || source.startsWith('#!/usr/bin/env node');
  const routeFile = isNextRouteFile(filePath);
  const canHaveJsx = language === 'tsx' || language === 'jsx';

  function pushSymbol(symbol: CodeSymbol): void {
    symbols.push(symbol);
    if (symbol.exported) {
      exportNames.add(symbol.name);
    }
  }

  function visitClassBody(classNode: Node, classSymbol: CodeSymbol): void {
    const body = classNode.childForFieldName('body');
    if (!body) return;
    for (const member of body.namedChildren) {
      if (!member) continue;
      if (member.type === 'method_definition') {
        const nameNode = member.childForFieldName('name');
        if (!nameNode) continue;
        const startLine = member.startPosition.row + 1;
        const endLine = member.endPosition.row + 1;
        const docstring = getLeadingDocstring(member);
        symbols.push({
          id: buildSymbolId(filePath, nameNode.text, startLine),
          filePath,
          name: nameNode.text,
          kind: 'method',
          signature: compactSignature(member.text),
          ...(docstring ? { docstring } : {}),
          exported: classSymbol.exported,
          startLine,
          endLine,
          cyclomaticComplexity: computeTsCyclomaticComplexity(member),
          parentSymbolId: classSymbol.id,
        });
      }
    }
  }

  function visit(node: Node): void {
    if (node.type === 'import_statement') {
      const parsed = parseImportStatement(node);
      if (parsed) {
        imports.push(parsed);
        if (parsed.specifier === 'react' || parsed.specifier.startsWith('react-dom')) {
          frameworksDetected.add('React');
        } else if (parsed.specifier === 'express') {
          frameworksDetected.add('Express');
        } else if (parsed.specifier === 'fastify') {
          frameworksDetected.add('Fastify');
        } else if (parsed.specifier === 'next' || parsed.specifier.startsWith('next/')) {
          frameworksDetected.add('Next.js');
        }
      }
      return;
    }

    if (node.type === 'export_statement') {
      recordExportNamesFromStatement(node, exportNames);
      const reexport = parseExportReexport(node);
      if (reexport) {
        imports.push(reexport);
      }
    }

    if (
      node.type === 'function_declaration' ||
      node.type === 'generator_function_declaration'
    ) {
      const nameNode = node.childForFieldName('name');
      if (nameNode) {
        const startLine = node.startPosition.row + 1;
        const endLine = node.endPosition.row + 1;
        const exported = isExportedStatement(node);
        const docstring = getLeadingDocstring(node);
        let kind: CodeSymbol['kind'] = 'function';
        if (routeFile && exported && NEXT_ROUTE_METHODS.has(nameNode.text)) {
          kind = 'route';
          hasEntrySignal = true;
        } else if (canHaveJsx && /^[A-Z]/.test(nameNode.text) && containsJsx(node)) {
          kind = 'component';
        }
        pushSymbol({
          id: buildSymbolId(filePath, nameNode.text, startLine),
          filePath,
          name: nameNode.text,
          kind,
          signature: compactSignature(node.text),
          ...(docstring ? { docstring } : {}),
          exported,
          startLine,
          endLine,
          cyclomaticComplexity: computeTsCyclomaticComplexity(node),
        });
      }
    } else if (node.type === 'variable_declarator' && isModuleScopeDeclarator(node)) {
      const nameNode = node.childForFieldName('name');
      const valueNode = node.childForFieldName('value');
      if (
        nameNode?.type === 'identifier' &&
        valueNode &&
        (valueNode.type === 'arrow_function' || valueNode.type === 'function_expression')
      ) {
        const startLine = node.startPosition.row + 1;
        const endLine = valueNode.endPosition.row + 1;
        const exported = isExportedStatement(node);
        const docstring = getLeadingDocstring(node);
        const isComponent = canHaveJsx && /^[A-Z]/.test(nameNode.text) && containsJsx(valueNode);
        const sigText = `const ${nameNode.text} = ${valueNode.text.split('=>')[0]?.trim() ?? ''}`;
        pushSymbol({
          id: buildSymbolId(filePath, nameNode.text, startLine),
          filePath,
          name: nameNode.text,
          kind: isComponent ? 'component' : 'function',
          signature: compactSignature(
            valueNode.type === 'arrow_function' ? `${sigText} => ...` : `const ${nameNode.text} = ${valueNode.text}`,
          ),
          ...(docstring ? { docstring } : {}),
          exported,
          startLine,
          endLine,
          cyclomaticComplexity: computeTsCyclomaticComplexity(valueNode),
        });
      }
    } else if (
      node.type === 'class_declaration' ||
      node.type === 'abstract_class_declaration'
    ) {
      const nameNode = node.childForFieldName('name');
      if (nameNode) {
        const startLine = node.startPosition.row + 1;
        const endLine = node.endPosition.row + 1;
        const docstring = getLeadingDocstring(node);
        const classSymbol: CodeSymbol = {
          id: buildSymbolId(filePath, nameNode.text, startLine),
          filePath,
          name: nameNode.text,
          kind: 'class',
          signature: compactSignature(node.text),
          ...(docstring ? { docstring } : {}),
          exported: isExportedStatement(node),
          startLine,
          endLine,
          cyclomaticComplexity: 1,
        };
        pushSymbol(classSymbol);
        visitClassBody(node, classSymbol);
      }
    } else if (node.type === 'interface_declaration') {
      const nameNode = node.childForFieldName('name');
      if (nameNode) {
        const startLine = node.startPosition.row + 1;
        const endLine = node.endPosition.row + 1;
        const docstring = getLeadingDocstring(node);
        pushSymbol({
          id: buildSymbolId(filePath, nameNode.text, startLine),
          filePath,
          name: nameNode.text,
          kind: 'interface',
          signature: compactSignature(node.text),
          ...(docstring ? { docstring } : {}),
          exported: isExportedStatement(node),
          startLine,
          endLine,
          cyclomaticComplexity: 0,
        });
      }
    } else if (node.type === 'type_alias_declaration') {
      const nameNode = node.childForFieldName('name');
      if (nameNode) {
        const startLine = node.startPosition.row + 1;
        const endLine = node.endPosition.row + 1;
        const docstring = getLeadingDocstring(node);
        pushSymbol({
          id: buildSymbolId(filePath, nameNode.text, startLine),
          filePath,
          name: nameNode.text,
          kind: 'type',
          signature: compactSignature(node.text.replace(/;\s*$/, '')),
          ...(docstring ? { docstring } : {}),
          exported: isExportedStatement(node),
          startLine,
          endLine,
          cyclomaticComplexity: 0,
        });
      }
    } else if (node.type === 'enum_declaration') {
      const nameNode = node.childForFieldName('name');
      if (nameNode) {
        const startLine = node.startPosition.row + 1;
        const endLine = node.endPosition.row + 1;
        const docstring = getLeadingDocstring(node);
        pushSymbol({
          id: buildSymbolId(filePath, nameNode.text, startLine),
          filePath,
          name: nameNode.text,
          kind: 'enum',
          signature: compactSignature(node.text),
          ...(docstring ? { docstring } : {}),
          exported: isExportedStatement(node),
          startLine,
          endLine,
          cyclomaticComplexity: 0,
        });
      }
    } else if (node.type === 'call_expression') {
      const fnNode = node.childForFieldName('function');
      const argsNode = node.childForFieldName('arguments');
      const firstArg = argsNode?.namedChildren[0];

      if (fnNode?.type === 'import' && firstArg && firstArg.type === 'string') {
        const spec = stripQuotes(firstArg.text);
        const key = `dyn:${spec}:${node.startPosition.row}`;
        if (!seenDynamic.has(key)) {
          seenDynamic.add(key);
          imports.push({
            specifier: spec,
            importedSymbols: [],
            isTypeOnly: false,
            isDynamic: true,
            line: node.startPosition.row + 1,
          });
        }
      } else if (
        fnNode?.type === 'identifier' &&
        fnNode.text === 'require' &&
        firstArg &&
        firstArg.type === 'string'
      ) {
        const spec = stripQuotes(firstArg.text);
        const key = `req:${spec}:${node.startPosition.row}`;
        if (!seenDynamic.has(key)) {
          seenDynamic.add(key);
          imports.push({
            specifier: spec,
            importedSymbols: [],
            isTypeOnly: false,
            isDynamic: true,
            line: node.startPosition.row + 1,
          });
        }
      } else if (fnNode?.type === 'identifier' && fnNode.text === 'createRoot') {
        hasEntrySignal = true;
      } else if (
        fnNode?.type === 'member_expression' &&
        fnNode.childForFieldName('property')?.text === 'listen'
      ) {
        hasEntrySignal = true;
      } else {
        const route = extractRouteFromCall(node);
        if (route) {
          hasEntrySignal = true;
          const startLine = node.startPosition.row + 1;
          const endLine = node.endPosition.row + 1;
          const name = `${route.verb} ${route.routePath}`;
          symbols.push({
            id: buildSymbolId(filePath, name, startLine),
            filePath,
            name,
            kind: 'route',
            signature: `${route.verb} ${route.routePath}`,
            exported: false,
            startLine,
            endLine,
            cyclomaticComplexity: route.handlerNode
              ? computeTsCyclomaticComplexity(route.handlerNode)
              : 1,
          });
        }
      }
    }

    for (const child of node.namedChildren) {
      if (child) visit(child);
    }
  }

  visit(tree.rootNode);

  const importsRaw = [...new Set(imports.map((imp) => imp.specifier))];
  const maxFunctionComplexity = symbols.reduce(
    (max, sym) => Math.max(max, sym.cyclomaticComplexity),
    0,
  );
  const skeletonSymbols = symbols.filter((s) => s.exported || s.kind === 'route');
  const skeletonSource = skeletonSymbols.length > 0 ? skeletonSymbols : symbols;
  const skeletonText = skeletonSource
    .map((s) => (s.docstring ? `// ${s.docstring}\n${s.signature}` : s.signature))
    .join('\n');

  return {
    language,
    symbols,
    exportNames: [...exportNames],
    imports,
    importsRaw,
    isEntryPoint: hasEntrySignal,
    skeletonText,
    maxFunctionComplexity,
    frameworksDetected: [...frameworksDetected].sort(),
    declaredDependencies: [],
  };
}
