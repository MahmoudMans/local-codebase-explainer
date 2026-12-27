const MAX_TRIGRAMS = 500;

/**
 * Splits camelCase, PascalCase, acronym boundaries (e.g. `parseJWTHeader`),
 * snake_case, kebab-case, paths, and punctuation into lowercase word tokens.
 */
export function splitIdentifierWords(text: string): string[] {
  if (!text) return [];

  const normalized = text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .toLowerCase();

  const seen = new Set<string>();
  const words: string[] = [];

  for (const token of normalized.split(/\s+/)) {
    if (token.length === 0 || seen.has(token)) continue;
    seen.add(token);
    words.push(token);
  }

  return words;
}

/**
 * Generates deduplicated 3-character sliding trigrams over identifier words
 * (retaining 1-2 char tokens intact so short symbols like `db` stay searchable).
 */
export function generateTrigrams(text: string, maxTrigrams = MAX_TRIGRAMS): string[] {
  if (!text || maxTrigrams <= 0) return [];

  const seen = new Set<string>();
  const trigrams: string[] = [];
  const words = splitIdentifierWords(text);

  for (const word of words) {
    if (word.length < 3) {
      if (!seen.has(word)) {
        seen.add(word);
        trigrams.push(word);
        if (trigrams.length >= maxTrigrams) return trigrams;
      }
      continue;
    }

    for (let i = 0; i <= word.length - 3; i += 1) {
      const tri = word.slice(i, i + 3);
      if (!seen.has(tri)) {
        seen.add(tri);
        trigrams.push(tri);
        if (trigrams.length >= maxTrigrams) return trigrams;
      }
    }
  }

  return trigrams;
}

/**
 * Combines camelCase/snake_case word tokens with trigrams into a single
 * space-delimited lowercase string suitable for Orama full-text indexing.
 */
export function generateSearchTokens(text: string): string {
  const words = splitIdentifierWords(text);
  const trigrams = generateTrigrams(text);
  const seen = new Set<string>();
  const combined: string[] = [];

  for (const token of words) {
    if (!seen.has(token)) {
      seen.add(token);
      combined.push(token);
    }
  }
  for (const tri of trigrams) {
    if (!seen.has(tri)) {
      seen.add(tri);
      combined.push(tri);
    }
  }

  return combined.join(' ');
}
