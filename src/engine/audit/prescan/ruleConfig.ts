import { compileSafeRegex } from '@/engine/tools';
import type { PreScanFinding } from '@/types';

export interface BuiltInPreScanRuleMeta {
  ruleId: string;
  name: string;
  category: PreScanFinding['category'];
  defaultSeverity: PreScanFinding['severity'];
  engine: string;
  description: string;
  suppressionCue: string;
}

export interface AuditRuleThresholds {
  maxCyclomaticComplexity: number;
  godFileLoc: number;
  godFileExports: number;
}

export interface CustomRegexRule {
  id: string;
  name: string;
  pattern: string;
  flags?: string;
  category: PreScanFinding['category'];
  severity: PreScanFinding['severity'];
  message: string;
  enabled: boolean;
}

export interface AuditRuleConfig {
  enabledRules: Record<string, boolean>;
  thresholds: AuditRuleThresholds;
  customRules: CustomRegexRule[];
}

export const DEFAULT_AUDIT_RULE_THRESHOLDS: AuditRuleThresholds = {
  maxCyclomaticComplexity: 15,
  godFileLoc: 600,
  godFileExports: 20,
};

export const BUILT_IN_PRE_SCAN_RULES: readonly BuiltInPreScanRuleMeta[] = [
  {
    ruleId: 'SEC-001',
    name: 'Hardcoded Secret / High-Entropy Token',
    category: 'security',
    defaultSeverity: 'high',
    engine: 'Regex + Entropy',
    description:
      'Flags high-entropy string literals resembling API keys, tokens, or PEM private key headers.',
    suppressionCue: 'Ignores .env.example, mock/fixture files, test files, and placeholder values.',
  },
  {
    ruleId: 'SEC-002',
    name: 'Dynamic Code Execution',
    category: 'security',
    defaultSeverity: 'high',
    engine: 'AST Sink',
    description: 'Flags eval(), new Function(), and Python exec() dynamic execution sinks.',
    suppressionCue: 'Ignores constant literal args in build scripts and test files.',
  },
  {
    ruleId: 'SEC-003',
    name: 'Interpolated SQL or Shell Execution',
    category: 'security',
    defaultSeverity: 'high',
    engine: 'AST + Regex',
    description:
      'Flags string-interpolated SQL statements and interpolated shell commands (critical severity for shell exec).',
    suppressionCue: 'Ignores parameterized query placeholders (?, $1) and test files.',
  },
  {
    ruleId: 'SEC-004',
    name: 'Unsafe HTML Injection Sink',
    category: 'security',
    defaultSeverity: 'high',
    engine: 'AST Sink',
    description: 'Flags dangerouslySetInnerHTML, .innerHTML assignments, and Vue v-html bindings.',
    suppressionCue: 'Ignores immediate DOMPurify.sanitize(...) wrappers and test files.',
  },
  {
    ruleId: 'SEC-005',
    name: 'Permissive CORS or Disabled TLS',
    category: 'security',
    defaultSeverity: 'medium',
    engine: 'Regex / AST',
    description:
      'Flags wildcard CORS origins (*) and disabled TLS verification (rejectUnauthorized: false, verify=False).',
    suppressionCue: 'Ignores guards scoped to local dev (NODE_ENV / localhost) and test files.',
  },
  {
    ruleId: 'BUG-001',
    name: 'Empty or Comment-Only Catch Block',
    category: 'bug',
    defaultSeverity: 'medium',
    engine: 'AST',
    description: 'Flags empty or comment-only catch {} blocks and Python except ...: pass handlers.',
    suppressionCue: 'Ignores explicit feature-probe / intentional comments and test files.',
  },
  {
    ruleId: 'BUG-002',
    name: 'Unawaited Async Call in Loop',
    category: 'bug',
    defaultSeverity: 'medium',
    engine: 'AST',
    description:
      'Flags unawaited async function or Promise-returning calls inside for/while loops without rejection handling.',
    suppressionCue: 'Ignores explicit void prefix, .catch() handlers, or // fire-and-forget comments.',
  },
  {
    ruleId: 'BUG-003',
    name: 'Equality, Unreachable Code & Switch Default',
    category: 'bug',
    defaultSeverity: 'low',
    engine: 'AST',
    description:
      'Flags JS/TS loose equality (excluding null checks), unreachable code after return/throw, and switch statements missing default.',
    suppressionCue: 'Ignores == null / != null, Python equality, and // exhaustive switch comments.',
  },
  {
    ruleId: 'ARCH-001',
    name: 'Runtime Circular Import Cycle',
    category: 'architecture',
    defaultSeverity: 'high',
    engine: 'Graph (Tarjan)',
    description: 'Flags runtime circular module dependency loops detected via Tarjan SCC.',
    suppressionCue: 'Excludes type-only import cycles breakable at compile time.',
  },
  {
    ruleId: 'ARCH-002',
    name: 'God File / Oversized Module',
    category: 'architecture',
    defaultSeverity: 'medium',
    engine: 'Metrics',
    description:
      'Flags files exceeding the LOC threshold or combining excessive exports (> threshold) with high fan-out (>= 8).',
    suppressionCue: 'Ignores generated, migration, and .d.ts declaration files.',
  },
  {
    ruleId: 'ARCH-003',
    name: 'High Cyclomatic Complexity',
    category: 'architecture',
    defaultSeverity: 'medium',
    engine: 'AST',
    description: 'Flags functions or methods whose cyclomatic complexity meets or exceeds the threshold.',
    suppressionCue: 'Ignores flat state-table switches tagged with // state-table.',
  },
  {
    ruleId: 'ARCH-004',
    name: 'Probable Unused Export',
    category: 'architecture',
    defaultSeverity: 'low',
    engine: 'Graph',
    description: 'Flags exported symbols with zero internal cross-file references.',
    suppressionCue: 'Excludes entry points, index.*, route files, package.json main/exports, and tests.',
  },
];

const ALLOWED_REGEX_FLAGS = new Set(['g', 'i', 'm', 's', 'u']);

export function createDefaultAuditRuleConfig(): AuditRuleConfig {
  const enabledRules: Record<string, boolean> = {};
  for (const rule of BUILT_IN_PRE_SCAN_RULES) {
    enabledRules[rule.ruleId] = true;
  }
  return {
    enabledRules,
    thresholds: { ...DEFAULT_AUDIT_RULE_THRESHOLDS },
    customRules: [],
  };
}

function clampPositiveInt(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(1, Math.floor(value));
}

export function mergeAuditRuleConfig(partial?: Partial<AuditRuleConfig>): AuditRuleConfig {
  const defaults = createDefaultAuditRuleConfig();
  if (!partial) {
    return defaults;
  }

  const enabledRules: Record<string, boolean> = { ...defaults.enabledRules };
  if (partial.enabledRules) {
    for (const [ruleId, enabled] of Object.entries(partial.enabledRules)) {
      if (typeof enabled === 'boolean') {
        enabledRules[ruleId] = enabled;
      }
    }
  }

  const thresholds: AuditRuleThresholds = {
    maxCyclomaticComplexity: clampPositiveInt(
      partial.thresholds?.maxCyclomaticComplexity,
      DEFAULT_AUDIT_RULE_THRESHOLDS.maxCyclomaticComplexity,
    ),
    godFileLoc: clampPositiveInt(
      partial.thresholds?.godFileLoc,
      DEFAULT_AUDIT_RULE_THRESHOLDS.godFileLoc,
    ),
    godFileExports: clampPositiveInt(
      partial.thresholds?.godFileExports,
      DEFAULT_AUDIT_RULE_THRESHOLDS.godFileExports,
    ),
  };

  const customRules = Array.isArray(partial.customRules)
    ? partial.customRules.map((rule) => ({ ...rule }))
    : [];

  return {
    enabledRules,
    thresholds,
    customRules,
  };
}

export type RegexValidationResult =
  | { valid: true; regex: RegExp; normalizedFlags: string }
  | { valid: false; error: string };

/**
 * Validates a custom audit rule regex and flags reusing `compileSafeRegex`
 * so invalid syntax or catastrophic backtracking (ReDoS) patterns are rejected safely.
 */
export function validateCustomRuleRegex(pattern: string, flags = ''): RegexValidationResult {
  const trimmedFlags = flags.trim();
  const dedupedFlags: string[] = [];
  for (const ch of trimmedFlags) {
    if (!ALLOWED_REGEX_FLAGS.has(ch)) {
      return {
        valid: false,
        error: `Unsupported regex flag "${ch}". Allowed flags: g, i, m, s, u.`,
      };
    }
    if (!dedupedFlags.includes(ch)) {
      dedupedFlags.push(ch);
    }
  }

  try {
    // ReDoS + length + backreference + syntax validation via shared guardrail.
    compileSafeRegex(pattern);
    const normalizedFlags = dedupedFlags.join('');
    const regex = new RegExp(pattern, normalizedFlags);
    return { valid: true, regex, normalizedFlags };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
