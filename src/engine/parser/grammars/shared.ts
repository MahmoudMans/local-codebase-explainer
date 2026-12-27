import type { Node } from 'web-tree-sitter';
import { formatDocstringLine } from '../language';

export function stripQuotes(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith('`') && trimmed.endsWith('`'))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function compactSignature(text: string, maxLength = 160): string {
  const firstHeader = text.split('{')[0] ?? text.split('\n')[0] ?? text;
  const normalized = firstHeader.replace(/\s+/g, ' ').trim();
  return normalized.length > maxLength ? `${normalized.slice(0, maxLength - 3)}...` : normalized;
}

export function dirnamePosix(filePath: string): string {
  const idx = filePath.lastIndexOf('/');
  return idx === -1 ? '' : filePath.slice(0, idx);
}

export function joinPosix(baseDir: string, rel: string): string {
  const combined = baseDir ? `${baseDir}/${rel}` : rel;
  const parts: string[] = [];
  for (const segment of combined.replace(/\\/g, '/').split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      parts.pop();
      continue;
    }
    parts.push(segment);
  }
  return parts.join('/');
}

export function computeGenericCyclomaticComplexity(
  root: Node,
  decisionNodeTypes: ReadonlySet<string>,
  nestedBoundaryTypes: ReadonlySet<string>,
  logicalOperators: ReadonlySet<string> = new Set(['&&', '||']),
): number {
  let complexity = 1;

  function walk(node: Node, isRoot: boolean): void {
    if (!isRoot && nestedBoundaryTypes.has(node.type)) {
      return;
    }
    if (!isRoot) {
      if (decisionNodeTypes.has(node.type)) {
        complexity += 1;
      } else if (node.type === 'binary_expression') {
        const operator = node.childForFieldName('operator')?.text;
        if (operator && logicalOperators.has(operator)) {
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

export function getLeadingCommentDocstring(
  node: Node,
  commentNodeTypes: ReadonlySet<string> = new Set(['comment', 'line_comment', 'block_comment']),
): string | undefined {
  const lines: string[] = [];
  let cursor: Node | null = node.previousNamedSibling;

  while (cursor && (commentNodeTypes.has(cursor.type) || cursor.type === 'attribute_item')) {
    if (cursor.type === 'attribute_item') {
      cursor = cursor.previousNamedSibling;
      continue;
    }
    const raw = cursor.text.trim();
    if (raw.startsWith('/*')) {
      const cleaned = formatDocstringLine(raw);
      return cleaned || undefined;
    }
    if (raw.startsWith('///') || raw.startsWith('//!')) {
      const cleaned = raw.slice(3).trim();
      if (cleaned) lines.unshift(cleaned);
    } else if (raw.startsWith('//')) {
      const cleaned = raw.slice(2).trim();
      if (cleaned) lines.unshift(cleaned);
    }
    cursor = cursor.previousNamedSibling;
  }

  return lines[0];
}

export function normalizeRoutePath(basePath: string, methodPath: string): string {
  const cleanBase = basePath.trim().replace(/\/+$/, '');
  const cleanMethod = methodPath.trim();
  if (!cleanBase && !cleanMethod) return '/';
  if (!cleanBase) return cleanMethod.startsWith('/') ? cleanMethod : `/${cleanMethod}`;
  if (!cleanMethod || cleanMethod === '/') return cleanBase.startsWith('/') ? cleanBase : `/${cleanBase}`;
  const normalizedMethod = cleanMethod.startsWith('/') ? cleanMethod : `/${cleanMethod}`;
  const normalizedBase = cleanBase.startsWith('/') ? cleanBase : `/${cleanBase}`;
  return `${normalizedBase}${normalizedMethod}`;
}

export function formatSkeletonText(
  symbols: ReadonlyArray<{ exported: boolean; kind: string; signature: string; docstring?: string }>,
  commentPrefix: string,
): string {
  const preferred = symbols.filter((s) => s.exported || s.kind === 'route');
  const source = preferred.length > 0 ? preferred : symbols;
  return source
    .map((s) => (s.docstring ? `${commentPrefix} ${s.docstring}\n${s.signature}` : s.signature))
    .join('\n');
}
