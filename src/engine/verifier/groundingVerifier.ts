import type {
  CitationHealthSummary,
  CodeSymbol,
  RepoIndex,
  VerifiedCitation,
} from '@/types';

const CITATION_PATTERN =
  /`([A-Za-z0-9._@/-]+\.[A-Za-z0-9]+):L?(\d+)(?:-L?(\d+))?`|\[([A-Za-z0-9._@/-]+\.[A-Za-z0-9]+):L?(\d+)(?:-L?(\d+))?\]/g;

const IDENTIFIER_BACKTICK_PATTERN = /`([A-Za-z_$][A-Za-z0-9_$]*)(?:\(\))?`/g;

const IGNORED_KEYWORDS = new Set([
  'null',
  'true',
  'false',
  'undefined',
  'const',
  'let',
  'var',
  'function',
  'class',
  'interface',
  'type',
  'enum',
  'struct',
  'return',
  'import',
  'export',
  'async',
  'await',
  'string',
  'number',
  'boolean',
  'void',
  'any',
  'unknown',
  'never',
  'object',
  'self',
  'this',
  'None',
  'True',
  'False',
]);

interface RawCitationMatch {
  raw: string;
  filePath: string;
  startLine: number;
  endLine: number;
  index: number;
  endIndex: number;
  symbolName?: string;
}

function normalizePath(rawPath: string): string {
  return rawPath
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/|\/)+/, '')
    .replace(/\/+/g, '/');
}

function getBasename(filePath: string): string {
  const idx = filePath.lastIndexOf('/');
  return idx === -1 ? filePath : filePath.slice(idx + 1);
}

function formatCitationLabel(filePath: string, startLine: number, endLine: number): string {
  return startLine === endLine ? `${filePath}:L${startLine}` : `${filePath}:L${startLine}-L${endLine}`;
}

function extractSymbolFromWindow(windowText: string, pickLast: boolean): string | undefined {
  const matches = [...windowText.matchAll(IDENTIFIER_BACKTICK_PATTERN)];
  const chosen = pickLast ? matches[matches.length - 1] : matches[0];
  const candidate = chosen?.[1];
  if (!candidate || IGNORED_KEYWORDS.has(candidate)) {
    return undefined;
  }
  return candidate;
}

function findAssociatedSymbol(
  markdown: string,
  matchStart: number,
  matchEnd: number,
  prevMatchEnd: number,
  nextMatchStart: number,
): string | undefined {
  const lineStart = markdown.lastIndexOf('\n', matchStart - 1) + 1;
  const lineEndRaw = markdown.indexOf('\n', matchEnd);
  const lineEnd = lineEndRaw === -1 ? markdown.length : lineEndRaw;

  const beforeBound = Math.max(lineStart, prevMatchEnd, matchStart - 60);
  let beforeWindow = markdown.slice(beforeBound, matchStart);
  const sentenceBreakBefore = Math.max(
    beforeWindow.lastIndexOf('. '),
    beforeWindow.lastIndexOf('; '),
  );
  if (sentenceBreakBefore !== -1) {
    beforeWindow = beforeWindow.slice(sentenceBreakBefore + 2);
  }
  const symbolBefore = extractSymbolFromWindow(beforeWindow, true);
  if (symbolBefore) {
    return symbolBefore;
  }

  const afterBound = Math.min(lineEnd, nextMatchStart, matchEnd + 40);
  const afterWindow = markdown.slice(matchEnd, afterBound);
  if (/^\s*(?:\(|:|—|-|defines\b|declares\b|exports\b|implements\b)/i.test(afterWindow)) {
    const clauseEnd = afterWindow.search(/[.;]/);
    const trimmedAfter = clauseEnd === -1 ? afterWindow : afterWindow.slice(0, clauseEnd);
    return extractSymbolFromWindow(trimmedAfter, false);
  }

  return undefined;
}

function extractCitations(draftMarkdown: string): RawCitationMatch[] {
  const rawMatches: RawCitationMatch[] = [];
  CITATION_PATTERN.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = CITATION_PATTERN.exec(draftMarkdown)) !== null) {
    const filePathRaw = match[1] ?? match[4];
    const startRaw = match[2] ?? match[5];
    const endRaw = match[3] ?? match[6];
    if (!filePathRaw || !startRaw) {
      continue;
    }
    const startLine = Number.parseInt(startRaw, 10);
    const endLine = endRaw ? Number.parseInt(endRaw, 10) : startLine;
    rawMatches.push({
      raw: match[0],
      filePath: normalizePath(filePathRaw),
      startLine,
      endLine,
      index: match.index,
      endIndex: match.index + match[0].length,
    });
  }

  for (let i = 0; i < rawMatches.length; i += 1) {
    const current = rawMatches[i];
    if (!current) {
      continue;
    }
    const prevEnd = i > 0 ? (rawMatches[i - 1]?.endIndex ?? 0) : 0;
    const nextStart = i + 1 < rawMatches.length ? (rawMatches[i + 1]?.index ?? draftMarkdown.length) : draftMarkdown.length;
    const symbolName = findAssociatedSymbol(
      draftMarkdown,
      current.index,
      current.endIndex,
      prevEnd,
      nextStart,
    );
    if (symbolName) {
      current.symbolName = symbolName;
    }
  }

  return rawMatches;
}

function rangesOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

function buildBasenameIndex(index: RepoIndex): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const filePath of Object.keys(index.files).sort()) {
    const base = getBasename(filePath);
    const existing = map.get(base);
    if (existing) {
      existing.push(filePath);
    } else {
      map.set(base, [filePath]);
    }
  }
  return map;
}

function findSymbolsByNameInFile(
  symbols: CodeSymbol[],
  filePath: string,
  symbolName: string,
): CodeSymbol[] {
  return symbols.filter((sym) => sym.filePath === filePath && sym.name === symbolName);
}

/**
 * Deterministically verifies every file:line (and optional symbol) citation in draft Markdown
 * against RepoIndex, auto-repairing unambiguous basenames and shifted symbol line ranges.
 */
export function verifyExplanationGrounding(
  draftMarkdown: string,
  index: RepoIndex,
): CitationHealthSummary {
  const extracted = extractCitations(draftMarkdown);
  const basenameMap = buildBasenameIndex(index);
  const allSymbols = Object.values(index.symbols);

  const seenKeys = new Set<string>();
  const citations: VerifiedCitation[] = [];

  for (const item of extracted) {
    const dedupeKey = `${item.raw}::${item.symbolName ?? ''}`;
    if (seenKeys.has(dedupeKey)) {
      continue;
    }
    seenKeys.add(dedupeKey);

    let resolvedPath = item.filePath;
    let originalFilePath: string | undefined;
    let repaired = false;
    const reasons: string[] = [];

    // Step 1: File existence check + unique basename repair
    if (!index.files[resolvedPath]) {
      const base = getBasename(resolvedPath);
      const candidates = basenameMap.get(base) ?? [];
      if (candidates.length === 1 && candidates[0]) {
        originalFilePath = resolvedPath;
        resolvedPath = candidates[0];
        repaired = true;
        reasons.push(`Resolved unique basename "${base}" to "${resolvedPath}".`);
      } else if (candidates.length > 1) {
        citations.push({
          raw: item.raw,
          label: formatCitationLabel(item.filePath, item.startLine, item.endLine),
          filePath: item.filePath,
          startLine: item.startLine,
          endLine: item.endLine,
          ...(item.symbolName ? { symbolName: item.symbolName } : {}),
          status: 'unverified',
          reason: `File "${item.filePath}" not found; basename "${base}" is ambiguous (${candidates.join(', ')}).`,
        });
        continue;
      } else {
        citations.push({
          raw: item.raw,
          label: formatCitationLabel(item.filePath, item.startLine, item.endLine),
          filePath: item.filePath,
          startLine: item.startLine,
          endLine: item.endLine,
          ...(item.symbolName ? { symbolName: item.symbolName } : {}),
          status: 'unverified',
          reason: `File "${item.filePath}" not found in RepoIndex.`,
        });
        continue;
      }
    }

    const file = index.files[resolvedPath];
    if (!file) {
      continue;
    }

    let startLine = item.startLine;
    let endLine = item.endLine;
    const linesValid = startLine >= 1 && startLine <= endLine && endLine <= file.lineCount;

    // Step 2 & 3: Line bounds check + Symbol existence/overlap check
    if (item.symbolName) {
      const matchingInFile = findSymbolsByNameInFile(allSymbols, resolvedPath, item.symbolName);
      if (matchingInFile.length === 0) {
        const elsewhere = allSymbols.find((sym) => sym.name === item.symbolName);
        const hint = elsewhere
          ? ` Found in "${elsewhere.filePath}:L${elsewhere.startLine}-L${elsewhere.endLine}".`
          : '';
        citations.push({
          raw: item.raw,
          label: formatCitationLabel(resolvedPath, startLine, endLine),
          filePath: resolvedPath,
          ...(originalFilePath ? { originalFilePath } : {}),
          startLine,
          endLine,
          symbolName: item.symbolName,
          status: 'unverified',
          reason: `Symbol "${item.symbolName}" not found in "${resolvedPath}".${hint}`,
        });
        continue;
      }

      const overlappingMatch =
        linesValid &&
        matchingInFile.some((sym) => rangesOverlap(startLine, endLine, sym.startLine, sym.endLine));

      if (!overlappingMatch) {
        if (matchingInFile.length === 1 && matchingInFile[0]) {
          const target = matchingInFile[0];
          const wasInvalidBounds = !linesValid;
          startLine = target.startLine;
          endLine = target.endLine;
          repaired = true;
          reasons.push(
            wasInvalidBounds
              ? `Repaired out-of-range line bounds to symbol "${item.symbolName}" (L${startLine}-L${endLine}).`
              : `Shifted line range to match symbol "${item.symbolName}" (L${startLine}-L${endLine}).`,
          );
        } else {
          citations.push({
            raw: item.raw,
            label: formatCitationLabel(resolvedPath, startLine, endLine),
            filePath: resolvedPath,
            ...(originalFilePath ? { originalFilePath } : {}),
            startLine,
            endLine,
            symbolName: item.symbolName,
            status: 'unverified',
            reason: `Symbol "${item.symbolName}" has multiple definitions in "${resolvedPath}" and cited lines do not overlap any definition.`,
          });
          continue;
        }
      }
    } else if (!linesValid) {
      const reason =
        startLine > endLine
          ? `Invalid line range L${startLine}-L${endLine}: startLine exceeds endLine.`
          : `Cited line range L${startLine}-L${endLine} is out of bounds for "${resolvedPath}" (1-${file.lineCount}).`;
      citations.push({
        raw: item.raw,
        label: formatCitationLabel(resolvedPath, startLine, endLine),
        filePath: resolvedPath,
        ...(originalFilePath ? { originalFilePath } : {}),
        startLine,
        endLine,
        status: 'unverified',
        reason,
      });
      continue;
    }

    citations.push({
      raw: item.raw,
      label: formatCitationLabel(resolvedPath, startLine, endLine),
      filePath: resolvedPath,
      ...(originalFilePath ? { originalFilePath } : {}),
      startLine,
      endLine,
      ...(item.symbolName ? { symbolName: item.symbolName } : {}),
      status: repaired ? 'repaired' : 'verified',
      ...(reasons.length > 0 ? { reason: reasons.join(' ') } : {}),
    });
  }

  let verified = 0;
  let repairedCount = 0;
  let unverified = 0;
  for (const citation of citations) {
    if (citation.status === 'verified') {
      verified += 1;
    } else if (citation.status === 'repaired') {
      repairedCount += 1;
    } else {
      unverified += 1;
    }
  }

  return {
    total: citations.length,
    verified,
    repaired: repairedCount,
    unverified,
    citations,
  };
}

/**
 * Generates a concise 1-turn repair prompt nudge listing every unverified citation,
 * or returns null when all citations are verified/repaired.
 */
export function buildCitationRepairFeedback(summary: CitationHealthSummary): string | null {
  const unverified = summary.citations.filter((c) => c.status === 'unverified');
  if (unverified.length === 0) {
    return null;
  }

  const lines = unverified.map((citation) => {
    const symbolInfo = citation.symbolName ? ` [symbol: \`${citation.symbolName}\`]` : '';
    const detail = citation.reason ?? 'Citation could not be verified against RepoIndex.';
    return `- ${citation.raw}${symbolInfo}: ${detail}`;
  });

  return [
    `Grounding check flagged ${unverified.length} unverified citation(s).`,
    'Inspect the exact code using read_file_lines, search_symbols, or find_references, then revise your answer to fix or remove these citations:',
    ...lines,
  ].join('\n');
}
