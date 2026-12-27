export const MAX_REGEX_LENGTH = 200;
const MAX_QUANTIFIER_BOUND = 1000;
const MAX_UNBOUNDED_DOT_QUANTIFIERS = 2;

interface QuantifierInfo {
  found: boolean;
  repeats: boolean;
  nextIndex: number;
}

interface GroupFrame {
  hasQuantifier: boolean;
  branches: string[];
  currentBranchStart: number;
}

function readQuantifier(pattern: string, startIndex: number): QuantifierInfo {
  const ch = pattern[startIndex];
  if (ch === undefined) {
    return { found: false, repeats: false, nextIndex: startIndex };
  }

  if (ch === '+' || ch === '*') {
    const nextIndex = pattern[startIndex + 1] === '?' ? startIndex + 2 : startIndex + 1;
    return { found: true, repeats: true, nextIndex };
  }

  if (ch === '?') {
    const nextIndex = pattern[startIndex + 1] === '?' ? startIndex + 2 : startIndex + 1;
    return { found: true, repeats: false, nextIndex };
  }

  if (ch === '{') {
    const rest = pattern.slice(startIndex);
    const match = /^\{(\d+)(?:,(\d*))?\}/.exec(rest);
    if (match) {
      const min = Number.parseInt(match[1] ?? '0', 10);
      const hasComma = match[0].includes(',');
      const maxStr = match[2];
      const max = maxStr !== undefined && maxStr !== '' ? Number.parseInt(maxStr, 10) : undefined;

      if (min > MAX_QUANTIFIER_BOUND || (max !== undefined && max > MAX_QUANTIFIER_BOUND)) {
        throw new Error(
          `Unsafe regex pattern: quantifier bound exceeds maximum of ${MAX_QUANTIFIER_BOUND}`,
        );
      }

      const unbounded = hasComma && (maxStr === undefined || maxStr === '');
      const repeats = unbounded || (max !== undefined ? max >= 2 : min >= 2);
      const afterBrace = startIndex + match[0].length;
      const nextIndex = pattern[afterBrace] === '?' ? afterBrace + 1 : afterBrace;
      return { found: true, repeats, nextIndex };
    }
  }

  return { found: false, repeats: false, nextIndex: startIndex };
}

function hasOverlappingAlternation(branches: readonly string[]): boolean {
  if (branches.length < 2) {
    return false;
  }

  for (const branch of branches) {
    if (branch.length === 0) {
      return true;
    }
    if (/(?<!\\)[.[]/.test(branch) || /\\[wdWsSD]/.test(branch)) {
      return true;
    }
  }

  // Check if any two literal branches share a leading character or prefix
  const normalized = branches.map((b) => b.replace(/\\(.)/g, '$1'));
  for (let i = 0; i < normalized.length; i += 1) {
    const left = normalized[i] ?? '';
    for (let j = i + 1; j < normalized.length; j += 1) {
      const right = normalized[j] ?? '';
      if (left.startsWith(right) || right.startsWith(left) || left[0] === right[0]) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Validates and compiles a user/agent-supplied regex pattern with ReDoS guardrails.
 * Rejects oversized patterns, backreferences, excessive unbounded wildcards,
 * nested quantifiers inside repeating groups, and overlapping repeated alternations.
 */
export function compileSafeRegex(pattern: string): RegExp {
  if (pattern.length === 0) {
    throw new Error('Regex pattern must not be empty');
  }
  if (pattern.length > MAX_REGEX_LENGTH) {
    throw new Error(
      `Regex pattern too long (${pattern.length} chars; max length is ${MAX_REGEX_LENGTH})`,
    );
  }

  const stack: GroupFrame[] = [];
  let inCharClass = false;
  let unboundedDotCount = 0;
  let i = 0;

  while (i < pattern.length) {
    const ch = pattern[i];
    if (ch === undefined) {
      break;
    }

    if (ch === '\\') {
      const next = pattern[i + 1];
      if (!inCharClass && next !== undefined && /[1-9]/.test(next)) {
        throw new Error('Unsafe regex pattern: backreferences are rejected to prevent ReDoS');
      }
      i += 2;
      const quant = !inCharClass ? readQuantifier(pattern, i) : { found: false, repeats: false, nextIndex: i };
      if (quant.found) {
        const top = stack[stack.length - 1];
        if (top) {
          top.hasQuantifier = true;
        }
        i = quant.nextIndex;
      }
      continue;
    }

    if (inCharClass) {
      if (ch === ']') {
        inCharClass = false;
        const quant = readQuantifier(pattern, i + 1);
        if (quant.found) {
          const top = stack[stack.length - 1];
          if (top) {
            top.hasQuantifier = true;
          }
          i = quant.nextIndex;
          continue;
        }
      }
      i += 1;
      continue;
    }

    if (ch === '[') {
      inCharClass = true;
      i += 1;
      continue;
    }

    if (ch === '(') {
      let nextIdx = i + 1;
      // Skip non-capturing / lookaround prefix markers
      if (pattern[nextIdx] === '?') {
        if (pattern[nextIdx + 1] === ':' || pattern[nextIdx + 1] === '=' || pattern[nextIdx + 1] === '!') {
          nextIdx += 2;
        } else if (
          pattern[nextIdx + 1] === '<' &&
          (pattern[nextIdx + 2] === '=' || pattern[nextIdx + 2] === '!')
        ) {
          nextIdx += 3;
        }
      }
      stack.push({
        hasQuantifier: false,
        branches: [],
        currentBranchStart: nextIdx,
      });
      i = nextIdx;
      continue;
    }

    if (ch === '|') {
      const top = stack[stack.length - 1];
      if (top) {
        top.branches.push(pattern.slice(top.currentBranchStart, i));
        top.currentBranchStart = i + 1;
      }
      i += 1;
      continue;
    }

    if (ch === ')') {
      const closed = stack.pop();
      const quant = readQuantifier(pattern, i + 1);
      if (closed) {
        closed.branches.push(pattern.slice(closed.currentBranchStart, i));
        if (quant.repeats) {
          if (closed.hasQuantifier) {
            throw new Error(
              'Unsafe regex pattern: nested quantifier detected (ReDoS protection)',
            );
          }
          if (hasOverlappingAlternation(closed.branches)) {
            throw new Error(
              'Unsafe regex pattern: overlapping alternation inside repeated group (ReDoS protection)',
            );
          }
        }
        const parent = stack[stack.length - 1];
        if (parent && (closed.hasQuantifier || quant.found)) {
          parent.hasQuantifier = true;
        }
      }
      i = quant.found ? quant.nextIndex : i + 1;
      continue;
    }

    const quant = readQuantifier(pattern, i + 1);
    if (quant.found) {
      if (ch === '.' && quant.repeats) {
        unboundedDotCount += 1;
        if (unboundedDotCount > MAX_UNBOUNDED_DOT_QUANTIFIERS) {
          throw new Error(
            'Unsafe regex pattern: too many unbounded wildcard quantifiers (ReDoS protection)',
          );
        }
      }
      const top = stack[stack.length - 1];
      if (top) {
        top.hasQuantifier = true;
      }
      i = quant.nextIndex;
      continue;
    }

    i += 1;
  }

  try {
    return new RegExp(pattern);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Invalid regex pattern: ${message}`);
  }
}

export function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Converts a POSIX glob pattern (supporting `**`, `*`, and `?`) into an anchored RegExp.
 */
export function globToRegExp(glob: string): RegExp {
  const normalized = glob
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/|\/)+/, '')
    .replace(/\/+/g, '/')
    .replace(/\*{3,}/g, '**')
    .replace(/(?:\*\*\/)+/g, '**/');

  let regexStr = '^';
  let i = 0;

  while (i < normalized.length) {
    const ch = normalized[i];
    if (ch === '*' && normalized[i + 1] === '*') {
      if (normalized[i + 2] === '/') {
        regexStr += '(?:[^/]+/)*';
        i += 3;
      } else {
        regexStr += '.*';
        i += 2;
      }
    } else if (ch === '*') {
      regexStr += '[^/]*';
      i += 1;
    } else if (ch === '?') {
      regexStr += '[^/]';
      i += 1;
    } else if (ch !== undefined) {
      regexStr += escapeRegExp(ch);
      i += 1;
    }
  }

  regexStr += '$';
  return new RegExp(regexStr);
}
