export interface ParsedPathLineQuery {
  pathQuery: string;
  startLine: number;
  endLine?: number;
}

const PATH_LINE_RE = /^(.+?):L?(\d+)(?:\s*-\s*L?(\d+))?$/i;

/**
 * Parses quick-jump queries like `jwt.ts:40`, `src/auth/jwt.ts:L20-L25`, or `app.py:12-18`.
 * Returns null for non-line queries, bare `:40`, Windows drive paths, or non-positive lines.
 */
export function parsePathLineQuery(rawQuery: string): ParsedPathLineQuery | null {
  const trimmed = rawQuery.trim();
  if (!trimmed) return null;

  // Reject Windows drive-letter prefixes like `C:\foo` or `C:/foo`.
  if (/^[A-Za-z]:[\\/]/.test(trimmed)) {
    return null;
  }

  const match = PATH_LINE_RE.exec(trimmed);
  if (!match?.[1] || !match[2]) return null;

  const pathQuery = match[1].trim();
  if (!pathQuery) return null;

  const rawStart = Number.parseInt(match[2], 10);
  if (!Number.isFinite(rawStart) || rawStart < 1) return null;

  if (match[3]) {
    const rawEnd = Number.parseInt(match[3], 10);
    if (!Number.isFinite(rawEnd) || rawEnd < 1) return null;
    const startLine = Math.min(rawStart, rawEnd);
    const endLine = Math.max(rawStart, rawEnd);
    return { pathQuery, startLine, endLine };
  }

  return { pathQuery, startLine: rawStart };
}

/**
 * Deterministic case-insensitive fuzzy scorer ranking exact > prefix > substring > word boundary > subsequence.
 * Returns null when the target does not match the query.
 */
export function fuzzyScore(rawQuery: string, rawTarget: string): number | null {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return 0;

  const target = rawTarget.toLowerCase();
  if (target === query) return 1000;
  if (target.startsWith(query)) return 850 - Math.min(100, target.length - query.length);

  const subIdx = target.indexOf(query);
  if (subIdx !== -1) {
    const prevChar = subIdx > 0 ? target[subIdx - 1] : '/';
    const atBoundary =
      prevChar === '/' || prevChar === '_' || prevChar === '-' || prevChar === '.' || prevChar === ' ';
    return (atBoundary ? 720 : 600) - Math.min(120, subIdx * 2);
  }

  // Ordered subsequence match with bonuses for consecutive matches and word boundaries.
  let qi = 0;
  let score = 0;
  let consecutive = 0;
  for (let ti = 0; ti < target.length && qi < query.length; ti += 1) {
    const tChar = target[ti];
    const qChar = query[qi];
    if (tChar === qChar) {
      qi += 1;
      consecutive += 1;
      const prev = ti > 0 ? target[ti - 1] : '/';
      const boundary =
        prev === '/' || prev === '_' || prev === '-' || prev === '.' || prev === ' ';
      score += 10 + consecutive * 6 + (boundary ? 14 : 0);
    } else {
      consecutive = 0;
      score -= 1;
    }
  }

  if (qi < query.length) {
    return null;
  }

  return Math.max(1, 220 + score - Math.min(100, target.length - query.length));
}

/**
 * Scores a short primary label with full fuzzy matching while restricting long
 * secondary descriptions to exact substring matching to prevent noisy false hits.
 */
export function scoreSearchItem(
  rawQuery: string,
  primaryFields: readonly string[],
  secondaryText?: string,
): number | null {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return 0;

  let best: number | null = null;
  for (const field of primaryFields) {
    if (!field) continue;
    const score = fuzzyScore(query, field);
    if (score !== null && (best === null || score > best)) {
      best = score;
    }
  }

  if (secondaryText) {
    const lowerDesc = secondaryText.toLowerCase();
    const subIdx = lowerDesc.indexOf(query);
    if (subIdx !== -1) {
      const descScore = Math.max(100, 420 - Math.min(120, subIdx));
      if (best === null || descScore > best) {
        best = descScore;
      }
    }
  }

  return best;
}

export function clampLineRange(
  startLine: number,
  endLine: number | undefined,
  maxLines: number,
): { startLine: number; endLine?: number } {
  const safeMax = maxLines > 0 ? maxLines : Math.max(startLine, endLine ?? startLine);
  const clampedStart = Math.min(Math.max(1, startLine), safeMax);
  if (endLine === undefined) {
    return { startLine: clampedStart };
  }
  const clampedEnd = Math.min(Math.max(clampedStart, endLine), safeMax);
  return { startLine: clampedStart, endLine: clampedEnd };
}
