import type { Node, Tree } from 'web-tree-sitter';
import type { CodeSymbol } from '@/types';
import { buildSymbolId, formatDocstringLine } from './language';
import type { ExtractedImport, FileExtractionResult } from './types';

const PY_DECISION_NODES = new Set([
  'if_statement',
  'elif_clause',
  'for_statement',
  'while_statement',
  'except_clause',
  'conditional_expression',
  'if_clause',
  'case_clause',
]);
const PY_NESTED_BOUNDARIES = new Set(['function_definition', 'class_definition', 'lambda']);
const PY_ROUTE_VERBS = new Set(['get', 'post', 'put', 'patch', 'delete', 'options', 'head', 'route', 'api_route']);
const PY_FRAMEWORK_IMPORTS: Record<string, string> = {
  fastapi: 'FastAPI',
  flask: 'Flask',
  django: 'Django',
  pydantic: 'Pydantic',
  sqlalchemy: 'SQLAlchemy',
};

function stripPyString(raw: string): string {
  const trimmed = raw.trim().replace(/^[rRbBuUfF]+/, '');
  if (
    (trimmed.startsWith('"""') && trimmed.endsWith('"""')) ||
    (trimmed.startsWith("'''") && trimmed.endsWith("'''"))
  ) {
    return trimmed.slice(3, -3).trim();
  }
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function getPythonDocstring(bodyNode: Node | null): string | undefined {
  if (!bodyNode) return undefined;
  const firstStmt = bodyNode.namedChildren[0];
  if (!firstStmt || firstStmt.type !== 'expression_statement') return undefined;
  const expr = firstStmt.namedChildren[0];
  if (!expr || expr.type !== 'string') return undefined;
  const cleaned = formatDocstringLine(stripPyString(expr.text));
  return cleaned || undefined;
}

function computePyCyclomaticComplexity(root: Node): number {
  let complexity = 1;

  function walk(node: Node, isRoot: boolean): void {
    if (!isRoot && PY_NESTED_BOUNDARIES.has(node.type)) {
      return;
    }
    if (!isRoot) {
      if (PY_DECISION_NODES.has(node.type) || node.type === 'boolean_operator') {
        complexity += 1;
      }
    }
    for (const child of node.namedChildren) {
      if (child) walk(child, false);
    }
  }

  walk(root, true);
  return complexity;
}

function compactPythonSignature(node: Node, decoratorPrefix?: string): string {
  const header = node.text.split(':')[0] ?? node.text.split('\n')[0] ?? node.text;
  const bodyIdx = node.childForFieldName('body')?.startIndex;
  const rawHeader =
    bodyIdx !== undefined && bodyIdx > node.startIndex
      ? node.text.slice(0, bodyIdx - node.startIndex).replace(/:\s*$/, '')
      : header;
  const normalized = rawHeader.replace(/\s+/g, ' ').trim();
  const full = decoratorPrefix ? `${decoratorPrefix} ${normalized}` : normalized;
  return full.length > 180 ? `${full.slice(0, 177)}...` : full;
}

function parseRouteDecorator(decorator: Node): { verb: string; path: string; raw: string } | null {
  const expr = decorator.namedChildren[0];
  if (!expr || expr.type !== 'call') return null;

  const fnNode = expr.childForFieldName('function');
  if (!fnNode || fnNode.type !== 'attribute') return null;

  const attrNode = fnNode.childForFieldName('attribute');
  const verb = attrNode?.text.toLowerCase() ?? '';
  if (!PY_ROUTE_VERBS.has(verb)) return null;

  const argsNode = expr.childForFieldName('arguments');
  const firstArg = argsNode?.namedChildren[0];
  if (!firstArg || firstArg.type !== 'string') return null;

  const routePath = stripPyString(firstArg.text);
  return {
    verb: verb === 'api_route' ? 'ROUTE' : verb.toUpperCase(),
    path: routePath,
    raw: decorator.text.trim(),
  };
}

function hasDataclassDecorator(decorators: Node[]): boolean {
  return decorators.some((d) => /(^|\.)dataclass\b/.test(d.text));
}

function isMainGuard(ifNode: Node): boolean {
  const condition = ifNode.childForFieldName('condition');
  if (!condition || condition.type !== 'comparison_operator') return false;
  const text = condition.text.replace(/\s+/g, '');
  return (
    text === '__name__=="__main__"' ||
    text === "__name__=='__main__'" ||
    text === '"__main__"==__name__' ||
    text === "'__main__'==__name__"
  );
}

function parseAllList(stmtNode: Node): string[] | null {
  const assignment = stmtNode.namedChildren[0];
  if (!assignment || assignment.type !== 'assignment') return null;
  const left = assignment.childForFieldName('left');
  const right = assignment.childForFieldName('right');
  if (left?.text !== '__all__' || !right || (right.type !== 'list' && right.type !== 'tuple')) {
    return null;
  }
  const names: string[] = [];
  for (const elem of right.namedChildren) {
    if (elem?.type === 'string') {
      const value = stripPyString(elem.text);
      if (value) names.push(value);
    }
  }
  return names;
}

function parseTopLevelConstant(stmtNode: Node): string | null {
  const assignment = stmtNode.namedChildren[0];
  if (!assignment || assignment.type !== 'assignment') return null;
  const left = assignment.childForFieldName('left');
  if (left?.type === 'identifier' && /^[A-Z][A-Z0-9_]*$/.test(left.text)) {
    return left.text;
  }
  return null;
}

function parseImportStatement(node: Node): ExtractedImport[] {
  const results: ExtractedImport[] = [];
  const line = node.startPosition.row + 1;
  for (const child of node.namedChildren) {
    if (!child) continue;
    if (child.type === 'dotted_name') {
      results.push({
        specifier: child.text,
        importedSymbols: [],
        isTypeOnly: false,
        isDynamic: false,
        line,
        relativeLevel: 0,
      });
    } else if (child.type === 'aliased_import') {
      const nameNode = child.childForFieldName('name') ?? child.namedChildren[0];
      if (nameNode) {
        results.push({
          specifier: nameNode.text,
          importedSymbols: [],
          isTypeOnly: false,
          isDynamic: false,
          line,
          relativeLevel: 0,
        });
      }
    }
  }
  return results;
}

function parseImportFromStatement(node: Node): ExtractedImport | null {
  const moduleNode = node.childForFieldName('module_name');
  if (!moduleNode) return null;

  let relativeLevel = 0;
  let specifier = '';
  if (moduleNode.type === 'relative_import') {
    const prefix = moduleNode.namedChildren.find((c) => c?.type === 'import_prefix');
    const dotted = moduleNode.namedChildren.find((c) => c?.type === 'dotted_name');
    relativeLevel = prefix ? prefix.text.length : 1;
    specifier = dotted?.text ?? '';
  } else {
    specifier = moduleNode.text;
  }

  const importedSymbols: string[] = [];
  for (const child of node.namedChildren) {
    if (!child || child.id === moduleNode.id) continue;
    if (child.type === 'dotted_name') {
      importedSymbols.push(child.text);
    } else if (child.type === 'aliased_import') {
      const nameNode = child.childForFieldName('name') ?? child.namedChildren[0];
      if (nameNode) importedSymbols.push(nameNode.text);
    } else if (child.type === 'wildcard_import') {
      importedSymbols.push('*');
    }
  }

  return {
    specifier,
    importedSymbols,
    isTypeOnly: false,
    isDynamic: false,
    line: node.startPosition.row + 1,
    relativeLevel,
  };
}

function isPythonEntryPath(filePath: string): boolean {
  return /(^|\/)(main|app|wsgi|asgi)\.py$/i.test(filePath);
}

export function extractPythonAst(
  filePath: string,
  _source: string,
  tree: Tree,
): FileExtractionResult {
  const symbols: CodeSymbol[] = [];
  const imports: ExtractedImport[] = [];
  const constants: string[] = [];
  const frameworksDetected = new Set<string>();
  let explicitAll: string[] | null = null;
  let hasEntrySignal = isPythonEntryPath(filePath);

  function extractDefinition(
    node: Node,
    decorators: Node[],
    parentSymbolId?: string,
  ): void {
    const nameNode = node.childForFieldName('name');
    if (!nameNode) return;
    const bodyNode = node.childForFieldName('body');
    const docstring = getPythonDocstring(bodyNode);
    const startLine = node.startPosition.row + 1;
    const endLine = node.endPosition.row + 1;

    if (node.type === 'class_definition') {
      const classId = buildSymbolId(filePath, nameNode.text, startLine);
      symbols.push({
        id: classId,
        filePath,
        name: nameNode.text,
        kind: hasDataclassDecorator(decorators) ? 'struct' : 'class',
        signature: compactPythonSignature(node),
        ...(docstring ? { docstring } : {}),
        exported: !nameNode.text.startsWith('_'),
        startLine,
        endLine,
        cyclomaticComplexity: 1,
        ...(parentSymbolId ? { parentSymbolId } : {}),
      });

      if (bodyNode) {
        for (const stmt of bodyNode.namedChildren) {
          if (!stmt) continue;
          if (stmt.type === 'function_definition' || stmt.type === 'class_definition') {
            extractDefinition(stmt, [], classId);
          } else if (stmt.type === 'decorated_definition') {
            const innerDecorators = stmt.namedChildren.filter(
              (c): c is Node => Boolean(c && c.type === 'decorator'),
            );
            const innerDef = stmt.childForFieldName('definition');
            if (innerDef) extractDefinition(innerDef, innerDecorators, classId);
          }
        }
      }
      return;
    }

    if (node.type === 'function_definition') {
      const routeInfo = decorators.map(parseRouteDecorator).find((r) => r !== null) ?? null;
      const isRoute = routeInfo !== null && !parentSymbolId;
      if (isRoute) hasEntrySignal = true;

      const symbolName = isRoute ? `${routeInfo.verb} ${routeInfo.path}` : nameNode.text;
      const kind: CodeSymbol['kind'] = isRoute
        ? 'route'
        : parentSymbolId
          ? 'method'
          : 'function';

      symbols.push({
        id: buildSymbolId(filePath, symbolName, startLine),
        filePath,
        name: symbolName,
        kind,
        signature: compactPythonSignature(node, isRoute ? routeInfo.raw : undefined),
        ...(docstring ? { docstring } : {}),
        exported: !nameNode.text.startsWith('_'),
        startLine,
        endLine,
        cyclomaticComplexity: computePyCyclomaticComplexity(node),
        ...(parentSymbolId ? { parentSymbolId } : {}),
      });
    }
  }

  for (const stmt of tree.rootNode.namedChildren) {
    if (!stmt) continue;
    if (stmt.type === 'import_statement') {
      const parsed = parseImportStatement(stmt);
      for (const imp of parsed) {
        imports.push(imp);
        const topPkg = imp.specifier.split('.')[0] ?? '';
        const fw = PY_FRAMEWORK_IMPORTS[topPkg];
        if (fw) frameworksDetected.add(fw);
      }
    } else if (stmt.type === 'import_from_statement') {
      const parsed = parseImportFromStatement(stmt);
      if (parsed) {
        imports.push(parsed);
        const topPkg = parsed.specifier.split('.')[0] ?? '';
        const fw = PY_FRAMEWORK_IMPORTS[topPkg];
        if (fw) frameworksDetected.add(fw);
      }
    } else if (stmt.type === 'function_definition' || stmt.type === 'class_definition') {
      extractDefinition(stmt, []);
    } else if (stmt.type === 'decorated_definition') {
      const decorators = stmt.namedChildren.filter(
        (c): c is Node => Boolean(c && c.type === 'decorator'),
      );
      const innerDef = stmt.childForFieldName('definition');
      if (innerDef) extractDefinition(innerDef, decorators);
    } else if (stmt.type === 'if_statement') {
      if (isMainGuard(stmt)) {
        hasEntrySignal = true;
      }
    } else if (stmt.type === 'expression_statement') {
      const allList = parseAllList(stmt);
      if (allList) {
        explicitAll = allList;
      } else {
        const constName = parseTopLevelConstant(stmt);
        if (constName) constants.push(constName);
      }
    }
  }

  const exportNames = new Set<string>();
  if (explicitAll) {
    const allowed = new Set(explicitAll);
    for (const sym of symbols) {
      sym.exported = allowed.has(sym.name);
      if (sym.exported) exportNames.add(sym.name);
    }
    for (const name of explicitAll) {
      exportNames.add(name);
    }
  } else {
    for (const sym of symbols) {
      if (sym.exported && !sym.parentSymbolId) {
        exportNames.add(sym.name);
      }
    }
    for (const constName of constants) {
      if (!constName.startsWith('_')) exportNames.add(constName);
    }
  }

  const importsRaw = [
    ...new Set(
      imports.map((imp) =>
        imp.relativeLevel && imp.relativeLevel > 0
          ? `${'.'.repeat(imp.relativeLevel)}${imp.specifier}`
          : imp.specifier,
      ),
    ),
  ];

  const maxFunctionComplexity = symbols.reduce(
    (max, sym) => Math.max(max, sym.cyclomaticComplexity),
    0,
  );

  const skeletonLines: string[] = [];
  const skeletonSymbols = symbols.filter((s) => !s.parentSymbolId && (s.exported || s.kind === 'route'));
  for (const sym of skeletonSymbols.length > 0 ? skeletonSymbols : symbols) {
    if (sym.docstring) skeletonLines.push(`# ${sym.docstring}`);
    skeletonLines.push(sym.signature);
  }
  for (const constName of constants) {
    skeletonLines.push(`const ${constName}`);
  }

  return {
    language: 'python',
    symbols,
    exportNames: [...exportNames],
    imports,
    importsRaw,
    isEntryPoint: hasEntrySignal,
    skeletonText: skeletonLines.join('\n'),
    maxFunctionComplexity,
    frameworksDetected: [...frameworksDetected].sort(),
    declaredDependencies: [],
  };
}
