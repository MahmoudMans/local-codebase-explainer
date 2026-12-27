import type { CitationHealthSummary, VerifiedCitation } from '@/types';

export interface SnippetLine {
  number: number;
  text: string;
}

export interface ParsedSnippet {
  lines: SnippetLine[];
  truncatedCount: number;
}

export type InlineSegment =
  | { type: 'text'; value: string }
  | { type: 'strong'; value: string }
  | { type: 'em'; value: string }
  | { type: 'code'; value: string }
  | { type: 'link'; label: string; href: string }
  | { type: 'citation'; citation: VerifiedCitation };

export type MarkdownBlock =
  | { type: 'heading'; level: number; text: string }
  | { type: 'code'; language: string; content: string }
  | { type: 'blockquote'; lines: string[] }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'hr' }
  | { type: 'paragraph'; text: string };

export interface StreamingDisplayResult {
  displayText: string | null;
  isStructuredEnvelope: boolean;
}

export interface TokenizeInlineOptions {
  disableCitations?: boolean;
}

const NUMBERED_LINE_PATTERN = /^\s*(\d+)\|\s?(.*)$/;

const INLINE_TOKEN_PATTERN =
  /`([A-Za-z0-9._@/-]+\.[A-Za-z][A-Za-z0-9]*):L?(\d+)(?:-L?(\d+))?`|\[([A-Za-z0-9._@/-]+\.[A-Za-z][A-Za-z0-9]*):L?(\d+)(?:-L?(\d+))?\]|\[([^\]]+)\]\(([^)\s]+)\)|`([^`\n]+)`|\*\*([^*]+)\*\*|\*([^*\n]+)\*|(?<![A-Za-z0-9._@/-])([A-Za-z0-9._@/-]+\.[A-Za-z][A-Za-z0-9]*):L?(\d+)(?:-L?(\d+))?(?![A-Za-z0-9_])/g;

const INLINE_MARKDOWN_ONLY_PATTERN =
  /\[([^\]]+)\]\(([^)\s]+)\)|`([^`\n]+)`|\*\*([^*]+)\*\*|\*([^*\n]+)\*/g;

const LEADING_ENVELOPE_FENCE_PATTERN = /^```(?:json)?\s*/i;
const LEADING_BARE_KEY_PATTERN = /^"(?:checklist|tool|finalAnswer)"\s*:/i;

function readPartialJsonString(
  source: string,
  startIndex: number,
): { value: string; endIndex: number; closed: boolean } {
  let value = '';
  let i = startIndex;
  while (i < source.length) {
    const ch = source[i] ?? '';
    if (ch === '"') {
      return { value, endIndex: i + 1, closed: true };
    }
    if (ch === '\\') {
      if (i + 1 >= source.length) {
        return { value, endIndex: source.length, closed: false };
      }
      const next = source[i + 1] ?? '';
      switch (next) {
        case '"':
          value += '"';
          i += 2;
          break;
        case '\\':
          value += '\\';
          i += 2;
          break;
        case '/':
          value += '/';
          i += 2;
          break;
        case 'b':
          value += '\b';
          i += 2;
          break;
        case 'f':
          value += '\f';
          i += 2;
          break;
        case 'n':
          value += '\n';
          i += 2;
          break;
        case 'r':
          value += '\r';
          i += 2;
          break;
        case 't':
          value += '\t';
          i += 2;
          break;
        case 'u': {
          if (i + 6 > source.length) {
            return { value, endIndex: source.length, closed: false };
          }
          const hex = source.slice(i + 2, i + 6);
          if (/^[0-9a-fA-F]{4}$/.test(hex)) {
            value += String.fromCharCode(Number.parseInt(hex, 16));
            i += 6;
          } else {
            return { value, endIndex: source.length, closed: false };
          }
          break;
        }
        default:
          value += next;
          i += 2;
          break;
      }
      continue;
    }
    value += ch;
    i += 1;
  }
  return { value, endIndex: source.length, closed: false };
}

function skipWhitespace(source: string, index: number): number {
  let i = index;
  while (i < source.length && /\s/.test(source[i] ?? '')) {
    i += 1;
  }
  return i;
}

/**
 * Extracts user-readable prose from streaming Mode A/B JSON Action Envelopes so
 * raw `{"checklist":...}{"tool":...}` tokens never flash inside the UI during generation.
 */
export function extractStreamingDisplayText(
  rawContent: string,
  isStreaming: boolean,
): StreamingDisplayResult {
  if (!isStreaming) {
    return { displayText: rawContent, isStructuredEnvelope: false };
  }

  const trimmed = rawContent.trimStart();
  if (!trimmed) {
    return { displayText: null, isStructuredEnvelope: false };
  }

  const startsWithJsonFence = /^```json(?:\s|$)/i.test(trimmed);
  const startsWithBraceFence = /^```\s*\{/.test(trimmed);
  const startsWithObject = trimmed.startsWith('{');
  const startsWithEnvelopeKey = LEADING_BARE_KEY_PATTERN.test(trimmed);

  if (!startsWithObject && !startsWithJsonFence && !startsWithBraceFence && !startsWithEnvelopeKey) {
    return { displayText: rawContent, isStructuredEnvelope: false };
  }

  const stripped =
    startsWithJsonFence || startsWithBraceFence
      ? trimmed.replace(LEADING_ENVELOPE_FENCE_PATTERN, '')
      : trimmed;
  const scanSource = LEADING_BARE_KEY_PATTERN.test(stripped) ? `{${stripped}` : stripped;

  let i = 0;
  let braceDepth = 0;
  let bracketDepth = 0;
  let expectKey = false;
  let latestFinalAnswer: string | null = null;

  while (i < scanSource.length) {
    const ch = scanSource[i] ?? '';

    if (ch === '{') {
      braceDepth += 1;
      expectKey = braceDepth === 1 && bracketDepth === 0;
      i += 1;
      continue;
    }
    if (ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
      expectKey = false;
      i += 1;
      continue;
    }
    if (ch === '[') {
      bracketDepth += 1;
      expectKey = false;
      i += 1;
      continue;
    }
    if (ch === ']') {
      bracketDepth = Math.max(0, bracketDepth - 1);
      expectKey = false;
      i += 1;
      continue;
    }
    if (ch === ',' && braceDepth === 1 && bracketDepth === 0) {
      expectKey = true;
      i += 1;
      continue;
    }
    if (ch === ':' && braceDepth === 1 && bracketDepth === 0) {
      expectKey = false;
      i += 1;
      continue;
    }
    if (ch === '"') {
      const parsed = readPartialJsonString(scanSource, i + 1);
      if (!parsed.closed) {
        break;
      }
      if (braceDepth === 1 && bracketDepth === 0 && expectKey && parsed.value === 'finalAnswer') {
        const afterKey = skipWhitespace(scanSource, parsed.endIndex);
        if (scanSource[afterKey] === ':') {
          const afterColon = skipWhitespace(scanSource, afterKey + 1);
          if (scanSource[afterColon] === '"') {
            const answer = readPartialJsonString(scanSource, afterColon + 1);
            if (answer.value.trim().length > 0) {
              latestFinalAnswer = answer.value;
            }
            i = answer.endIndex;
            expectKey = false;
            continue;
          }
        }
      }
      i = parsed.endIndex;
      if (braceDepth === 1 && bracketDepth === 0 && expectKey) {
        expectKey = false;
      }
      continue;
    }

    i += 1;
  }

  return {
    displayText: latestFinalAnswer,
    isStructuredEnvelope: true,
  };
}

function normalizePath(rawPath: string): string {
  return rawPath
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/|\/)+/, '')
    .replace(/\/+/g, '/');
}

export function buildCitationDomKey(citation: VerifiedCitation): string {
  return `${citation.status}::${citation.filePath}:${citation.startLine}-${citation.endLine}::${citation.raw}`;
}

export function formatCitationLabel(filePath: string, startLine: number, endLine: number): string {
  return startLine === endLine ? `${filePath}:L${startLine}` : `${filePath}:L${startLine}-L${endLine}`;
}

export function buildCitationLookup(summary?: CitationHealthSummary): {
  byRaw: Map<string, VerifiedCitation>;
  byLabel: Map<string, VerifiedCitation>;
  byKey: Map<string, VerifiedCitation>;
} {
  const byRaw = new Map<string, VerifiedCitation>();
  const byLabel = new Map<string, VerifiedCitation>();
  const byKey = new Map<string, VerifiedCitation>();

  if (!summary) {
    return { byRaw, byLabel, byKey };
  }

  for (const citation of summary.citations) {
    byRaw.set(citation.raw, citation);
    byLabel.set(citation.label, citation);
    const normalizedKey = `${normalizePath(citation.filePath)}:${citation.startLine}-${citation.endLine}`;
    byKey.set(normalizedKey, citation);
    if (citation.originalFilePath) {
      const origKey = `${normalizePath(citation.originalFilePath)}:${citation.startLine}-${citation.endLine}`;
      byKey.set(origKey, citation);
    }
  }

  return { byRaw, byLabel, byKey };
}

function resolveCitation(
  raw: string,
  filePathRaw: string,
  startRaw: string,
  endRaw: string | undefined,
  lookup: ReturnType<typeof buildCitationLookup>,
): VerifiedCitation {
  const direct = lookup.byRaw.get(raw);
  if (direct) {
    return direct;
  }

  const normalized = normalizePath(filePathRaw);
  const startLine = Number.parseInt(startRaw, 10);
  const endLine = endRaw ? Number.parseInt(endRaw, 10) : startLine;
  const label = formatCitationLabel(normalized, startLine, endLine);

  const byLabel = lookup.byLabel.get(label);
  if (byLabel) {
    return byLabel;
  }

  const byKey = lookup.byKey.get(`${normalized}:${startLine}-${endLine}`);
  if (byKey) {
    return byKey;
  }

  return {
    raw,
    label,
    filePath: normalized,
    startLine,
    endLine,
    status: 'unverified',
    reason: 'Citation was not verified against RepoIndex.',
  };
}

function sanitizeHref(rawHref: string): string | null {
  const trimmed = rawHref.trim();
  if (trimmed.startsWith('#')) {
    return trimmed;
  }
  if (trimmed.startsWith('/')) {
    // Reject protocol-relative (`//host`) and backslash-normalized (`/\host`) URLs.
    if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
      return null;
    }
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function tokenizeInlineContent(
  text: string,
  summary?: CitationHealthSummary,
  options?: TokenizeInlineOptions,
): InlineSegment[] {
  const segments: InlineSegment[] = [];
  if (options?.disableCitations) {
    INLINE_MARKDOWN_ONLY_PATTERN.lastIndex = 0;
    let cursor = 0;
    let match: RegExpExecArray | null;

    while ((match = INLINE_MARKDOWN_ONLY_PATTERN.exec(text)) !== null) {
      if (match.index > cursor) {
        segments.push({ type: 'text', value: text.slice(cursor, match.index) });
      }
      const raw = match[0];
      if (match[1] && match[2]) {
        const safeHref = sanitizeHref(match[2]);
        if (safeHref) {
          segments.push({ type: 'link', label: match[1], href: safeHref });
        } else {
          segments.push({ type: 'text', value: match[1] });
        }
      } else if (match[3] !== undefined) {
        segments.push({ type: 'code', value: match[3] });
      } else if (match[4] !== undefined) {
        segments.push({ type: 'strong', value: match[4] });
      } else if (match[5] !== undefined) {
        segments.push({ type: 'em', value: match[5] });
      }
      cursor = match.index + raw.length;
    }

    if (cursor < text.length) {
      segments.push({ type: 'text', value: text.slice(cursor) });
    }
    return segments;
  }

  const lookup = buildCitationLookup(summary);
  INLINE_TOKEN_PATTERN.lastIndex = 0;

  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = INLINE_TOKEN_PATTERN.exec(text)) !== null) {
    if (match.index > cursor) {
      segments.push({ type: 'text', value: text.slice(cursor, match.index) });
    }

    const raw = match[0];
    if (match[1] && match[2]) {
      // Backticked citation: `file.ts:L10-L12`
      segments.push({
        type: 'citation',
        citation: resolveCitation(raw, match[1], match[2], match[3], lookup),
      });
    } else if (match[4] && match[5]) {
      // Bracketed citation: [file.ts:L10-L12]
      segments.push({
        type: 'citation',
        citation: resolveCitation(raw, match[4], match[5], match[6], lookup),
      });
    } else if (match[7] && match[8]) {
      // Markdown link: [label](href) — reject unsafe protocols (javascript:, data:, etc.)
      const safeHref = sanitizeHref(match[8]);
      if (safeHref) {
        segments.push({ type: 'link', label: match[7], href: safeHref });
      } else {
        segments.push({ type: 'text', value: match[7] });
      }
    } else if (match[9] !== undefined) {
      // Inline code
      segments.push({ type: 'code', value: match[9] });
    } else if (match[10] !== undefined) {
      // Bold
      segments.push({ type: 'strong', value: match[10] });
    } else if (match[11] !== undefined) {
      // Italic
      segments.push({ type: 'em', value: match[11] });
    } else if (match[12] && match[13]) {
      // Bare citation: src/auth/jwt.ts:L10-L12
      segments.push({
        type: 'citation',
        citation: resolveCitation(raw, match[12], match[13], match[14], lookup),
      });
    }

    cursor = match.index + raw.length;
  }

  if (cursor < text.length) {
    segments.push({ type: 'text', value: text.slice(cursor) });
  }

  return segments;
}

export function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();

    if (trimmed === '') {
      i += 1;
      continue;
    }

    // Fenced code block
    const fenceMatch = /^```([^\s`]*)\s*$/.exec(trimmed);
    if (fenceMatch) {
      const language = fenceMatch[1] ?? '';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length) {
        const current = lines[i] ?? '';
        if (/^```\s*$/.test(current.trim())) {
          i += 1;
          break;
        }
        codeLines.push(current);
        i += 1;
      }
      blocks.push({ type: 'code', language, content: codeLines.join('\n') });
      continue;
    }

    // Horizontal rule
    if (/^(?:---|\*\*\*|___)\s*$/.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    // Heading
    const headingMatch = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    if (headingMatch) {
      blocks.push({
        type: 'heading',
        level: (headingMatch[1] ?? '#').length,
        text: headingMatch[2] ?? '',
      });
      i += 1;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const current = (lines[i] ?? '').trim();
        if (!current.startsWith('>')) {
          break;
        }
        quoteLines.push(current.replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push({ type: 'blockquote', lines: quoteLines });
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length) {
        const current = (lines[i] ?? '').trim();
        const itemMatch = /^[-*+]\s+(.*)$/.exec(current);
        if (!itemMatch) {
          break;
        }
        items.push(itemMatch[1] ?? '');
        i += 1;
      }
      blocks.push({ type: 'list', ordered: false, items });
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length) {
        const current = (lines[i] ?? '').trim();
        const itemMatch = /^\d+\.\s+(.*)$/.exec(current);
        if (!itemMatch) {
          break;
        }
        items.push(itemMatch[1] ?? '');
        i += 1;
      }
      blocks.push({ type: 'list', ordered: true, items });
      continue;
    }

    // Paragraph (join contiguous non-structural lines)
    const paraLines: string[] = [trimmed];
    i += 1;
    while (i < lines.length) {
      const current = (lines[i] ?? '').trim();
      if (
        current === '' ||
        current.startsWith('```') ||
        current.startsWith('#') ||
        current.startsWith('>') ||
        /^[-*+]\s+/.test(current) ||
        /^\d+\.\s+/.test(current) ||
        /^(?:---|\*\*\*|___)\s*$/.test(current)
      ) {
        break;
      }
      paraLines.push(current);
      i += 1;
    }
    blocks.push({ type: 'paragraph', text: paraLines.join(' ') });
  }

  return blocks;
}

export function parseNumberedSnippetLines(
  snippet: string | readonly string[] | null | undefined,
  startLine: number,
  maxLines = 16,
): ParsedSnippet {
  if (!snippet) {
    return { lines: [], truncatedCount: 0 };
  }

  const rawLines = typeof snippet === 'string' ? snippet.replace(/\r\n/g, '\n').split('\n') : snippet;
  const parsed: SnippetLine[] = rawLines.map((line, idx) => {
    const numbered = NUMBERED_LINE_PATTERN.exec(line);
    if (numbered && numbered[1] !== undefined) {
      return {
        number: Number.parseInt(numbered[1], 10),
        text: numbered[2] ?? '',
      };
    }
    return {
      number: Math.max(1, startLine) + idx,
      text: line,
    };
  });

  if (parsed.length <= maxLines) {
    return { lines: parsed, truncatedCount: 0 };
  }

  return {
    lines: parsed.slice(0, maxLines),
    truncatedCount: parsed.length - maxLines,
  };
}

export function formatDurationMs(durationMs: number): string {
  if (durationMs < 1000) {
    return `${Math.round(durationMs)}ms`;
  }
  return `${(durationMs / 1000).toFixed(2)}s`;
}

export function formatCompactArgs(args: Record<string, unknown>): string {
  const entries = Object.entries(args).filter(([, value]) => value !== undefined);
  if (entries.length === 0) {
    return '';
  }
  const formatted = entries
    .map(([key, value]) => {
      if (typeof value === 'string') {
        const clipped = value.length > 44 ? `${value.slice(0, 41)}…` : value;
        return `${key}="${clipped}"`;
      }
      return `${key}=${String(value)}`;
    })
    .join(', ');
  return formatted.length > 100 ? `${formatted.slice(0, 97)}…` : formatted;
}
