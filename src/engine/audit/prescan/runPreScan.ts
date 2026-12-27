import type { CodeSymbol, IndexedFile, PreScanFinding, RepoIndex } from '@/types';
import { findDeadCodeCandidates } from './deadCode';
import {
  mergeAuditRuleConfig,
  validateCustomRuleRegex,
  type AuditRuleConfig,
} from './ruleConfig';

const SEVERITY_ORDER: Record<PreScanFinding['severity'], number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  info: 1,
};

const MAX_CUSTOM_MATCHES_PER_FILE = 10;
const ENTROPY_THRESHOLD = 3.3;
const MIN_SECRET_LENGTH = 16;

const SECRET_PREFIX_RE =
  /\b(?:sk_live_[A-Za-z0-9_-]{12,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{20,})\b/;
const PRIVATE_KEY_RE = /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/;
const SECRET_ASSIGNMENT_RE =
  /\b[A-Za-z0-9_]*(?:SECRET|TOKEN|API_?KEY|PRIVATE_?KEY|AUTH_?KEY|ACCESS_?KEY|CLIENT_?SECRET|PASSWORD)[A-Za-z0-9_]*\b\s*[:=]\s*(['"`])([^'"`\r\n]{16,})\1/i;
const PLACEHOLDER_SECRET_RE =
  /(?:sk_test_|example|changeme|placeholder|your[_-]|dummy|mock|fixture|test[_-]?key|00000000|xxxx)/i;

const EVAL_CALL_RE = /(?<![.\w$])eval\s*\(([^)]*)\)/g;
const NEW_FUNCTION_RE = /(?<![.\w$])new\s+Function\s*\(([^)]*)\)/g;
const PY_EXEC_RE = /(?<![.\w$])exec\s*\(([^)]*)\)/g;
const SINGLE_LITERAL_ARG_RE = /^\s*(?:'[^'\\]*'|"[^"\\]*"|`[^`$\\]*`|\d+(?:\.\d+)?)\s*$/;

const SQL_KEYWORD_SRC = '(?:SELECT|INSERT\\s+INTO|UPDATE\\s+\\w+\\s+SET|DELETE\\s+FROM)';
const SQL_TEMPLATE_RE = new RegExp(`\`[^\`]*\\b${SQL_KEYWORD_SRC}\\b[^\`]*\\$\\{[^}]+\\}[^\`]*\``, 'i');
const SQL_CONCAT_DQ_RE = new RegExp(`"[^"]*\\b${SQL_KEYWORD_SRC}\\b[^"]*"\\s*\\+`, 'i');
const SQL_CONCAT_SQ_RE = new RegExp(`'[^']*\\b${SQL_KEYWORD_SRC}\\b[^']*'\\s*\\+`, 'i');
const SQL_PY_FSTRING_DQ_RE = new RegExp(`[fF]"[^"]*\\b${SQL_KEYWORD_SRC}\\b[^"]*\\{[^}]+\\}[^"]*"`, 'i');
const SQL_PY_FSTRING_SQ_RE = new RegExp(`[fF]'[^']*\\b${SQL_KEYWORD_SRC}\\b[^']*\\{[^}]+\\}[^']*'`, 'i');

const SHELL_TS_TEMPLATE_RE = /(?<![.\w$])(?:child_process\.)?(?:exec|execSync)\s*\(\s*`[^`]*\$\{[^}]+\}[^`]*`/;
const SHELL_TS_CONCAT_RE =
  /(?<![.\w$])(?:child_process\.)?(?:exec|execSync)\s*\(\s*(?:"[^"]*"|'[^']*')\s*\+/;
const SHELL_PY_FSTRING_RE =
  /\b(?:os\.(?:system|popen)|subprocess\.(?:run|call|Popen|check_output))\s*\(\s*[fF](?:"[^"]*\{[^}]+\}[^"]*"|'[^']*\{[^}]+\}[^']*')/;
const SHELL_PY_CONCAT_RE =
  /\b(?:os\.(?:system|popen)|subprocess\.(?:run|call|Popen|check_output))\s*\(\s*(?:"[^"]*"|'[^']*')\s*\+/;

const UNSAFE_HTML_RE = /\bdangerouslySetInnerHTML\b|\.innerHTML\s*\+?=|\bv-html\s*=/;
const CORS_WILDCARD_RE =
  /\borigin\s*:\s*['"]\*['"]|Access-Control-Allow-Origin['"`\s,:=]+['"`]\*['"`]|\ballow_origins\s*=\s*\[\s*['"]\*['"]\s*\]/i;
const TLS_DISABLED_RE =
  /\brejectUnauthorized\s*:\s*false\b|\bverify\s*=\s*False\b|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0['"]?/;
const DEV_GUARD_RE =
  /NODE_ENV[^\n]{0,40}(?:development|dev|test)|localhost|127\.0\.0\.1|isDev|DEBUG\s*=\s*True/i;

const FEATURE_PROBE_RE = /\b(?:feature[- ]probe|intentional|expected to fail)\b/i;
const FIRE_AND_FORGET_RE = /fire[- ]and[- ]forget/i;
const STATE_TABLE_RE = /\b(?:state[- ]table|flat[- ]switch)\b/i;
const EXHAUSTIVE_RE = /\bexhaustive\b/i;

const MOCK_OR_FIXTURE_RE =
  /(?:^|\/)\.env\.(?:example|sample|template)$|(?:^|\/)(?:mocks?|fixtures?|__mocks__|__fixtures__)\/|\.(?:mock|fixture|example|sample)\./i;
const GENERATED_OR_MIGRATION_RE =
  /(?:^|\/)(?:generated|__generated__|migrations?)\/|\.generated\.|\.d\.ts$|\.min\.(?:js|css)$/i;
const BUILD_SCRIPT_RE = /(?:^|\/)(?:scripts|build|tools)\/|\.config\.[cm]?[jt]s$/i;

const CODE_LANGUAGES = new Set([
  'typescript',
  'tsx',
  'javascript',
  'jsx',
  'python',
  'go',
  'rust',
  'java',
  'c',
  'cpp',
  'vue',
]);
const JS_TS_LANGUAGES = new Set(['typescript', 'tsx', 'javascript', 'jsx']);
const C_STYLE_LANGUAGES = new Set(['typescript', 'tsx', 'javascript', 'jsx', 'java', 'go', 'c', 'cpp']);

export function shannonEntropy(input: string): number {
  if (input.length === 0) {
    return 0;
  }
  const counts = new Map<string, number>();
  for (const ch of input) {
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  const len = input.length;
  for (const count of counts.values()) {
    const p = count / len;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function isCommentLine(line: string, language: string): boolean {
  const trimmed = line.trim();
  if (trimmed.length === 0) {
    return false;
  }
  if (language === 'python') {
    return trimmed.startsWith('#');
  }
  return trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*');
}

function stripInlineCommentsAndStrings(line: string, language: string): string {
  if (language === 'python') {
    return line
      .replace(/"(?:\\.|[^"\\])*"/g, '""')
      .replace(/'(?:\\.|[^'\\])*'/g, "''")
      .replace(/#.*$/, '');
  }
  return line
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/`(?:\\.|[^`\\])*`/g, '""')
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/\/\/.*$/, '');
}

function findEnclosingSymbol(
  fileSymbols: readonly CodeSymbol[],
  line: number,
): CodeSymbol | undefined {
  let best: CodeSymbol | undefined;
  let bestSpan = Number.POSITIVE_INFINITY;
  for (const sym of fileSymbols) {
    if (line >= sym.startLine && line <= sym.endLine) {
      const span = sym.endLine - sym.startLine;
      if (span < bestSpan) {
        bestSpan = span;
        best = sym;
      }
    }
  }
  return best;
}

function buildSnippet(lines: readonly string[], startLine: number, endLine: number): string {
  const startIdx = Math.max(0, startLine - 1);
  const endIdx = Math.min(lines.length, Math.max(startIdx + 1, endLine), startIdx + 4);
  return lines.slice(startIdx, endIdx).join('\n').trim().slice(0, 240);
}

function makeFindingId(
  ruleId: string,
  filePath: string,
  startLine: number,
  tag: string | number,
): string {
  return `${ruleId}::${filePath}::${startLine}::${tag}`;
}

function createFinding(params: {
  ruleId: string;
  category: PreScanFinding['category'];
  severity: PreScanFinding['severity'];
  filePath: string;
  fileSymbols: readonly CodeSymbol[];
  lines: readonly string[];
  startLine: number;
  endLine?: number;
  message: string;
  snippetOverride?: string;
  tag: string | number;
}): PreScanFinding {
  const safeStart = Math.max(1, params.startLine);
  const safeEnd = Math.max(safeStart, params.endLine ?? safeStart);
  const enclosing = findEnclosingSymbol(params.fileSymbols, safeStart);
  return {
    id: makeFindingId(params.ruleId, params.filePath, safeStart, params.tag),
    ruleId: params.ruleId,
    category: params.category,
    severity: params.severity,
    filePath: params.filePath,
    ...(enclosing !== undefined ? { symbolId: enclosing.id } : {}),
    startLine: safeStart,
    endLine: safeEnd,
    snippet: params.snippetOverride ?? buildSnippet(params.lines, safeStart, safeEnd),
    message: params.message,
    triageStatus: 'pending',
  };
}

function countBraceDelta(codeLine: string): number {
  let delta = 0;
  for (const ch of codeLine) {
    if (ch === '{') {
      delta += 1;
    } else if (ch === '}') {
      delta -= 1;
    }
  }
  return delta;
}

function findMatchingBraceEnd(
  lines: readonly string[],
  startLineIdx: number,
  startCol: number,
  language: string,
): { endLineIdx: number; endCol: number; bodyText: string } | null {
  let depth = 0;
  let body = '';
  for (let i = startLineIdx; i < lines.length; i += 1) {
    const raw = lines[i] ?? '';
    const sanitized = stripInlineCommentsAndStrings(raw, language);
    const colStart = i === startLineIdx ? startCol : 0;
    for (let c = colStart; c < raw.length; c += 1) {
      const sCh = sanitized[c] ?? raw[c];
      const rCh = raw[c];
      if (sCh === '{' && rCh === '{') {
        depth += 1;
        if (depth === 1) {
          continue;
        }
      } else if (sCh === '}' && rCh === '}') {
        depth -= 1;
        if (depth === 0) {
          return { endLineIdx: i, endCol: c, bodyText: body };
        }
      }
      if (depth >= 1) {
        body += rCh;
      }
    }
    if (depth >= 1) {
      body += '\n';
    }
  }
  return null;
}

function stripAllComments(code: string, language: string): string {
  if (language === 'python') {
    return code.replace(/#.*$/gm, '');
  }
  return code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

function escapeLiteral(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function scanSec001(
  file: IndexedFile,
  lines: readonly string[],
  fileSymbols: readonly CodeSymbol[],
  out: PreScanFinding[],
): void {
  if (file.isTestFile || MOCK_OR_FIXTURE_RE.test(file.path)) {
    return;
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (isCommentLine(line, file.language)) {
      continue;
    }

    if (PRIVATE_KEY_RE.test(line)) {
      out.push(
        createFinding({
          ruleId: 'SEC-001',
          category: 'security',
          severity: 'high',
          filePath: file.path,
          fileSymbols,
          lines,
          startLine: i + 1,
          message: 'Private key block header detected in source code.',
          tag: 'pem',
        }),
      );
      continue;
    }

    if (SECRET_PREFIX_RE.test(line)) {
      out.push(
        createFinding({
          ruleId: 'SEC-001',
          category: 'security',
          severity: 'high',
          filePath: file.path,
          fileSymbols,
          lines,
          startLine: i + 1,
          message: 'Hardcoded secret or API token prefix detected in source code.',
          tag: 'prefix',
        }),
      );
      continue;
    }

    const assignMatch = SECRET_ASSIGNMENT_RE.exec(line);
    const literal = assignMatch?.[2];
    if (
      literal &&
      literal.length >= MIN_SECRET_LENGTH &&
      !PLACEHOLDER_SECRET_RE.test(literal) &&
      !literal.includes('${') &&
      shannonEntropy(literal) >= ENTROPY_THRESHOLD
    ) {
      out.push(
        createFinding({
          ruleId: 'SEC-001',
          category: 'security',
          severity: 'high',
          filePath: file.path,
          fileSymbols,
          lines,
          startLine: i + 1,
          message: `High-entropy hardcoded credential assignment detected (entropy ${shannonEntropy(literal).toFixed(2)}).`,
          tag: 'entropy',
        }),
      );
    }
  }
}

function scanSec002(
  file: IndexedFile,
  lines: readonly string[],
  fileSymbols: readonly CodeSymbol[],
  out: PreScanFinding[],
): void {
  if (file.isTestFile) {
    return;
  }
  const isBuildScript = BUILD_SCRIPT_RE.test(file.path);
  const patterns: Array<{ re: RegExp; label: string }> = [
    { re: EVAL_CALL_RE, label: 'eval()' },
    { re: NEW_FUNCTION_RE, label: 'new Function()' },
  ];
  if (file.language === 'python') {
    patterns.push({ re: PY_EXEC_RE, label: 'exec()' });
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (isCommentLine(line, file.language)) {
      continue;
    }
    const stripped = line.replace(/\/\/.*$/, '').replace(/#.*$/, '');
    let hitIndex = 0;
    for (const { re, label } of patterns) {
      re.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = re.exec(stripped)) !== null) {
        const argText = match[1] ?? '';
        if (isBuildScript && SINGLE_LITERAL_ARG_RE.test(argText)) {
          continue;
        }
        out.push(
          createFinding({
            ruleId: 'SEC-002',
            category: 'security',
            severity: 'high',
            filePath: file.path,
            fileSymbols,
            lines,
            startLine: i + 1,
            message: `Dynamic code execution via ${label} may execute untrusted input.`,
            tag: `${label}-${hitIndex}`,
          }),
        );
        hitIndex += 1;
      }
    }
  }
}

function scanSec003(
  file: IndexedFile,
  lines: readonly string[],
  fileSymbols: readonly CodeSymbol[],
  out: PreScanFinding[],
): void {
  if (file.isTestFile) {
    return;
  }
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (isCommentLine(line, file.language)) {
      continue;
    }
    if (/parameterized/i.test(line)) {
      continue;
    }

    const hasShellInterpolation =
      file.language === 'python'
        ? SHELL_PY_FSTRING_RE.test(line) || SHELL_PY_CONCAT_RE.test(line)
        : SHELL_TS_TEMPLATE_RE.test(line) || SHELL_TS_CONCAT_RE.test(line);

    if (hasShellInterpolation) {
      out.push(
        createFinding({
          ruleId: 'SEC-003',
          category: 'security',
          severity: 'critical',
          filePath: file.path,
          fileSymbols,
          lines,
          startLine: i + 1,
          message: 'Interpolated shell command execution detected; risk of command injection.',
          tag: 'shell',
        }),
      );
      continue;
    }

    const hasSqlInterpolation =
      file.language === 'python'
        ? SQL_PY_FSTRING_DQ_RE.test(line) ||
          SQL_PY_FSTRING_SQ_RE.test(line) ||
          SQL_CONCAT_DQ_RE.test(line) ||
          SQL_CONCAT_SQ_RE.test(line)
        : SQL_TEMPLATE_RE.test(line) || SQL_CONCAT_DQ_RE.test(line) || SQL_CONCAT_SQ_RE.test(line);

    if (hasSqlInterpolation) {
      out.push(
        createFinding({
          ruleId: 'SEC-003',
          category: 'security',
          severity: 'high',
          filePath: file.path,
          fileSymbols,
          lines,
          startLine: i + 1,
          message: 'String-interpolated SQL query detected; use parameterized placeholders instead.',
          tag: 'sql',
        }),
      );
    }
  }
}

function scanSec004(
  file: IndexedFile,
  lines: readonly string[],
  fileSymbols: readonly CodeSymbol[],
  out: PreScanFinding[],
): void {
  if (file.isTestFile) {
    return;
  }
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (isCommentLine(line, file.language)) {
      continue;
    }
    if (!UNSAFE_HTML_RE.test(line)) {
      continue;
    }
    const windowText = `${line}\n${lines[i + 1] ?? ''}`;
    if (windowText.includes('DOMPurify.sanitize(')) {
      continue;
    }
    out.push(
      createFinding({
        ruleId: 'SEC-004',
        category: 'security',
        severity: 'high',
        filePath: file.path,
        fileSymbols,
        lines,
        startLine: i + 1,
        message: 'Unsafe HTML injection sink detected without immediate DOMPurify.sanitize().',
        tag: 'html',
      }),
    );
  }
}

function scanSec005(
  file: IndexedFile,
  lines: readonly string[],
  fileSymbols: readonly CodeSymbol[],
  out: PreScanFinding[],
): void {
  if (file.isTestFile) {
    return;
  }
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (isCommentLine(line, file.language)) {
      continue;
    }
    const isCors = CORS_WILDCARD_RE.test(line);
    const isTls = TLS_DISABLED_RE.test(line);
    if (!isCors && !isTls) {
      continue;
    }

    const contextWindow = lines.slice(Math.max(0, i - 4), Math.min(lines.length, i + 5)).join('\n');
    if (DEV_GUARD_RE.test(contextWindow)) {
      continue;
    }

    out.push(
      createFinding({
        ruleId: 'SEC-005',
        category: 'security',
        severity: 'medium',
        filePath: file.path,
        fileSymbols,
        lines,
        startLine: i + 1,
        message: isCors
          ? 'Permissive wildcard CORS policy detected without local dev guard.'
          : 'Disabled TLS certificate verification detected without local dev guard.',
        tag: isCors ? 'cors' : 'tls',
      }),
    );
  }
}

function scanBug001(
  file: IndexedFile,
  lines: readonly string[],
  fileSymbols: readonly CodeSymbol[],
  out: PreScanFinding[],
): void {
  if (file.isTestFile) {
    return;
  }

  if (file.language === 'python') {
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i] ?? '';
      const match = /^(\s*)except\b[^:\n]*:\s*(.*)$/.exec(line);
      if (!match) {
        continue;
      }
      const baseIndent = (match[1] ?? '').length;
      const inlineBody = (match[2] ?? '').trim();
      const rawBodyParts: string[] = [];
      let endLine = i + 1;

      if (inlineBody.length > 0 && !inlineBody.startsWith('#')) {
        rawBodyParts.push(inlineBody);
      } else {
        if (inlineBody.startsWith('#')) {
          rawBodyParts.push(inlineBody);
        }
        for (let j = i + 1; j < lines.length; j += 1) {
          const next = lines[j] ?? '';
          const trimmed = next.trim();
          if (trimmed.length === 0) {
            continue;
          }
          const indent = next.length - next.trimStart().length;
          if (indent <= baseIndent && !trimmed.startsWith('#')) {
            break;
          }
          rawBodyParts.push(trimmed);
          endLine = j + 1;
        }
      }

      const rawBody = rawBodyParts.join('\n');
      const prevLine = lines[i - 1] ?? '';
      if (FEATURE_PROBE_RE.test(rawBody) || FEATURE_PROBE_RE.test(prevLine)) {
        continue;
      }
      const stripped = stripAllComments(rawBody, 'python').replace(/\b(?:pass|\.\.\.)\b/g, '').trim();
      if (stripped.length === 0) {
        out.push(
          createFinding({
            ruleId: 'BUG-001',
            category: 'bug',
            severity: 'medium',
            filePath: file.path,
            fileSymbols,
            lines,
            startLine: i + 1,
            endLine,
            message: 'Empty or pass-only except handler silently swallows errors.',
            tag: 'except',
          }),
        );
      }
    }
    return;
  }

  if (!C_STYLE_LANGUAGES.has(file.language)) {
    return;
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (isCommentLine(line, file.language)) {
      continue;
    }
    const catchMatch = /\bcatch\s*(?:\([^)]*\))?\s*\{/.exec(line);
    if (!catchMatch) {
      continue;
    }
    const braceCol = catchMatch.index + catchMatch[0].length - 1;
    const block = findMatchingBraceEnd(lines, i, braceCol, file.language);
    if (!block) {
      continue;
    }
    const prevLine = lines[i - 1] ?? '';
    if (FEATURE_PROBE_RE.test(block.bodyText) || FEATURE_PROBE_RE.test(prevLine)) {
      continue;
    }
    const codeOnly = stripAllComments(block.bodyText, file.language).trim();
    if (codeOnly.length === 0) {
      out.push(
        createFinding({
          ruleId: 'BUG-001',
          category: 'bug',
          severity: 'medium',
          filePath: file.path,
          fileSymbols,
          lines,
          startLine: i + 1,
          endLine: block.endLineIdx + 1,
          message: 'Empty or comment-only catch block silently swallows errors.',
          tag: 'catch',
        }),
      );
    }
  }
}

function collectLocalAsyncNames(content: string, language: string): Set<string> {
  const names = new Set<string>();
  if (language === 'python') {
    const re = /\basync\s+def\s+([A-Za-z_]\w*)\s*\(/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(content)) !== null) {
      if (m[1]) {
        names.add(m[1]);
      }
    }
    return names;
  }

  const fnRe = /\basync\s+function\s+([A-Za-z_$][\w$]*)\s*[<(]/g;
  const arrowRe = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*async\b/g;
  let m: RegExpExecArray | null;
  while ((m = fnRe.exec(content)) !== null) {
    if (m[1]) {
      names.add(m[1]);
    }
  }
  while ((m = arrowRe.exec(content)) !== null) {
    if (m[1]) {
      names.add(m[1]);
    }
  }
  return names;
}

function scanBug002(
  file: IndexedFile,
  content: string,
  lines: readonly string[],
  fileSymbols: readonly CodeSymbol[],
  out: PreScanFinding[],
): void {
  if (file.isTestFile) {
    return;
  }

  const asyncNames = collectLocalAsyncNames(content, file.language);

  if (JS_TS_LANGUAGES.has(file.language)) {
    const callTargets: Array<{ name: string; re: RegExp }> = [
      { name: 'fetch()', re: /(?<![.\w$])fetch\s*\(/ },
      { name: '.save()', re: /\.(?:save|send|write)\s*\(/ },
    ];
    for (const asyncName of asyncNames) {
      callTargets.push({
        name: `${asyncName}()`,
        re: new RegExp(`(?<![.\\w$])${escapeLiteral(asyncName)}\\s*\\(`),
      });
    }

    const loopBraceDepths: number[] = [];
    let braceDepth = 0;

    for (let i = 0; i < lines.length; i += 1) {
      const rawLine = lines[i] ?? '';
      const trimmed = rawLine.trim();
      const prevLine = lines[i - 1] ?? '';

      if (!isCommentLine(rawLine, file.language)) {
        const sanitized = stripInlineCommentsAndStrings(rawLine, file.language);
        if (loopBraceDepths.length > 0) {
          const isDeclaration = /^(?:export\s+)?(?:async\s+)?function\b|^(?:const|let|var)\s+\w+\s*=\s*async\b/.test(
            trimmed,
          );
          const suppressed =
            FIRE_AND_FORGET_RE.test(rawLine) ||
            FIRE_AND_FORGET_RE.test(prevLine) ||
            /\bvoid\s+/.test(sanitized) ||
            /\bawait\s+/.test(sanitized) ||
            /\breturn\s+/.test(sanitized) ||
            /\bPromise\.(?:all|allSettled|race|any)\s*\(/.test(sanitized) ||
            /\.(?:catch|then|finally)\s*\(/.test(sanitized);

          if (!isDeclaration && !suppressed) {
            for (const target of callTargets) {
              if (target.re.test(sanitized)) {
                out.push(
                  createFinding({
                    ruleId: 'BUG-002',
                    category: 'bug',
                    severity: 'medium',
                    filePath: file.path,
                    fileSymbols,
                    lines,
                    startLine: i + 1,
                    message: `Unawaited async call (${target.name}) inside loop may race or drop rejections.`,
                    tag: target.name,
                  }),
                );
              }
            }
          }
        }

        const isLoopHeader = /^\s*(?:for|while)\s*\(/.test(sanitized);
        const delta = countBraceDelta(sanitized);
        if (isLoopHeader && sanitized.includes('{')) {
          loopBraceDepths.push(braceDepth + 1);
        }
        braceDepth = Math.max(0, braceDepth + delta);
        while (
          loopBraceDepths.length > 0 &&
          braceDepth < (loopBraceDepths[loopBraceDepths.length - 1] ?? 0)
        ) {
          loopBraceDepths.pop();
        }
      }
    }
    return;
  }

  if (file.language === 'python' && asyncNames.size > 0) {
    let loopIndent: number | null = null;
    for (let i = 0; i < lines.length; i += 1) {
      const rawLine = lines[i] ?? '';
      const trimmed = rawLine.trim();
      if (trimmed.length === 0 || trimmed.startsWith('#')) {
        continue;
      }
      const indent = rawLine.length - rawLine.trimStart().length;
      if (loopIndent !== null && indent <= loopIndent) {
        loopIndent = null;
      }
      if (/^(?:for|while)\s+/.test(trimmed) && trimmed.endsWith(':')) {
        loopIndent = indent;
        continue;
      }
      if (loopIndent === null) {
        continue;
      }
      const prevLine = lines[i - 1] ?? '';
      if (
        FIRE_AND_FORGET_RE.test(rawLine) ||
        FIRE_AND_FORGET_RE.test(prevLine) ||
        /\bawait\s+/.test(rawLine) ||
        /\breturn\s+/.test(rawLine) ||
        /\bcreate_task\s*\(/.test(rawLine) ||
        /^\s*async\s+def\b/.test(rawLine)
      ) {
        continue;
      }
      for (const name of asyncNames) {
        if (new RegExp(`(?<![.\\w])${escapeLiteral(name)}\\s*\\(`).test(rawLine)) {
          out.push(
            createFinding({
              ruleId: 'BUG-002',
              category: 'bug',
              severity: 'medium',
              filePath: file.path,
              fileSymbols,
              lines,
              startLine: i + 1,
              message: `Unawaited coroutine call (${name}()) inside loop.`,
              tag: name,
            }),
          );
        }
      }
    }
  }
}

function scanBug003(
  file: IndexedFile,
  lines: readonly string[],
  fileSymbols: readonly CodeSymbol[],
  out: PreScanFinding[],
): void {
  if (file.isTestFile || !C_STYLE_LANGUAGES.has(file.language)) {
    return;
  }

  const isJsTs = JS_TS_LANGUAGES.has(file.language);

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? '';
    if (isCommentLine(rawLine, file.language)) {
      continue;
    }
    const sanitized = stripInlineCommentsAndStrings(rawLine, file.language);

    // 1. Loose equality (JS/TS only, excluding == null / != null / undefined checks)
    if (isJsTs) {
      const eqRe = /(?<![=!<>])(==|!=)(?!=)/g;
      let match: RegExpExecArray | null;
      while ((match = eqRe.exec(sanitized)) !== null) {
        const before = sanitized.slice(0, match.index);
        const after = sanitized.slice(match.index + match[0].length);
        if (/\b(?:null|undefined)\s*$/.test(before) || /^\s*(?:null|undefined)\b/.test(after)) {
          continue;
        }
        out.push(
          createFinding({
            ruleId: 'BUG-003',
            category: 'bug',
            severity: 'low',
            filePath: file.path,
            fileSymbols,
            lines,
            startLine: i + 1,
            message: `Loose equality (${match[1]}) can trigger unexpected type coercion; prefer === / !==.`,
            tag: `eq-${match.index}`,
          }),
        );
      }
    }

    // 2. Unreachable statement immediately after unconditional return/throw ending with ;
    if (/^\s*(?:return|throw)\b[^;\n]*;\s*$/.test(sanitized)) {
      for (let j = i + 1; j < lines.length; j += 1) {
        const nextRaw = lines[j] ?? '';
        const nextTrimmed = nextRaw.trim();
        if (nextTrimmed.length === 0 || isCommentLine(nextRaw, file.language)) {
          continue;
        }
        if (/^(?:\}|case\b|default\b|catch\b|finally\b|else\b|function\b)/.test(nextTrimmed)) {
          break;
        }
        out.push(
          createFinding({
            ruleId: 'BUG-003',
            category: 'bug',
            severity: 'low',
            filePath: file.path,
            fileSymbols,
            lines,
            startLine: j + 1,
            message: 'Unreachable statement immediately after return/throw.',
            tag: 'unreachable',
          }),
        );
        break;
      }
    }

    // 3. Switch missing default branch
    const switchMatch = /\bswitch\s*\(/.exec(sanitized);
    if (switchMatch) {
      const prevLines = `${lines[i - 2] ?? ''}\n${lines[i - 1] ?? ''}\n${rawLine}`;
      if (EXHAUSTIVE_RE.test(prevLines) || STATE_TABLE_RE.test(prevLines)) {
        continue;
      }
      const openBraceIdx = sanitized.indexOf('{', switchMatch.index);
      if (openBraceIdx !== -1) {
        const block = findMatchingBraceEnd(lines, i, openBraceIdx, file.language);
        if (block) {
          const sanitizedBody = stripAllComments(block.bodyText, file.language);
          if (!/\bdefault\s*:/.test(sanitizedBody)) {
            out.push(
              createFinding({
                ruleId: 'BUG-003',
                category: 'bug',
                severity: 'low',
                filePath: file.path,
                fileSymbols,
                lines,
                startLine: i + 1,
                endLine: block.endLineIdx + 1,
                message: 'Switch statement is missing a default branch.',
                tag: 'switch-default',
              }),
            );
          }
        }
      }
    }
  }
}

function scanCustomRules(
  file: IndexedFile,
  lines: readonly string[],
  fileSymbols: readonly CodeSymbol[],
  config: AuditRuleConfig,
  out: PreScanFinding[],
): void {
  for (const rule of config.customRules) {
    if (!rule.enabled) {
      continue;
    }
    const validation = validateCustomRuleRegex(rule.pattern, rule.flags);
    if (!validation.valid) {
      continue;
    }
    const perLineFlags = validation.normalizedFlags.replace(/g/g, '');
    const regex = new RegExp(rule.pattern, `${perLineFlags}g`);
    let hitsInFile = 0;

    for (let i = 0; i < lines.length && hitsInFile < MAX_CUSTOM_MATCHES_PER_FILE; i += 1) {
      const line = lines[i] ?? '';
      if (line.length > 2000) {
        continue;
      }
      regex.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = regex.exec(line)) !== null && hitsInFile < MAX_CUSTOM_MATCHES_PER_FILE) {
        out.push(
          createFinding({
            ruleId: rule.id,
            category: rule.category,
            severity: rule.severity,
            filePath: file.path,
            fileSymbols,
            lines,
            startLine: i + 1,
            message: rule.message || rule.name,
            tag: `custom-${hitsInFile}`,
          }),
        );
        hitsInFile += 1;
        if (match[0].length === 0) {
          regex.lastIndex += 1;
        }
      }
    }
  }
}

/**
 * Pure, worker-safe deterministic Stage 1 pre-scan (`US-3.26`).
 * Executes all 12 built-in rules (`SEC-001`..`ARCH-004`) plus any valid enabled
 * custom local regex rules. Contains zero `node:*` imports.
 */
export function runDeterministicPreScan(
  index: RepoIndex,
  fileContents: Record<string, string>,
  config?: Partial<AuditRuleConfig>,
): PreScanFinding[] {
  const effectiveConfig = mergeAuditRuleConfig(config);
  const isEnabled = (ruleId: string): boolean => effectiveConfig.enabledRules[ruleId] !== false;

  const symbolsByFile = new Map<string, CodeSymbol[]>();
  for (const symbol of Object.values(index.symbols)) {
    const existing = symbolsByFile.get(symbol.filePath);
    if (existing) {
      existing.push(symbol);
    } else {
      symbolsByFile.set(symbol.filePath, [symbol]);
    }
  }

  const findings: PreScanFinding[] = [];
  const sortedPaths = Object.keys(index.files).sort();

  // File-level and line-level rules
  for (const filePath of sortedPaths) {
    const file = index.files[filePath];
    if (!file) {
      continue;
    }
    const content = fileContents[filePath] ?? '';
    const lines = content === '' ? [] : content.split(/\r?\n/);
    const fileSymbols = symbolsByFile.get(filePath) ?? [];

    const allowFileSecretCheck =
      CODE_LANGUAGES.has(file.language) ||
      filePath.endsWith('.env') ||
      filePath.includes('.env.') ||
      file.language === 'toml' ||
      file.language === 'yaml';

    if (isEnabled('SEC-001') && allowFileSecretCheck) {
      scanSec001(file, lines, fileSymbols, findings);
    }

    if (CODE_LANGUAGES.has(file.language)) {
      if (isEnabled('SEC-002')) {
        scanSec002(file, lines, fileSymbols, findings);
      }
      if (isEnabled('SEC-003')) {
        scanSec003(file, lines, fileSymbols, findings);
      }
      if (isEnabled('SEC-004')) {
        scanSec004(file, lines, fileSymbols, findings);
      }
      if (isEnabled('SEC-005')) {
        scanSec005(file, lines, fileSymbols, findings);
      }
      if (isEnabled('BUG-001')) {
        scanBug001(file, lines, fileSymbols, findings);
      }
      if (isEnabled('BUG-002')) {
        scanBug002(file, content, lines, fileSymbols, findings);
      }
      if (isEnabled('BUG-003')) {
        scanBug003(file, lines, fileSymbols, findings);
      }
    }

    // ARCH-002: God file
    if (
      isEnabled('ARCH-002') &&
      !file.isTestFile &&
      !GENERATED_OR_MIGRATION_RE.test(file.path)
    ) {
      const tooManyLines = file.lineCount >= effectiveConfig.thresholds.godFileLoc;
      const tooManyExportsAndFanOut =
        file.exportNames.length > effectiveConfig.thresholds.godFileExports && file.fanOut >= 8;
      if (tooManyLines || tooManyExportsAndFanOut) {
        findings.push(
          createFinding({
            ruleId: 'ARCH-002',
            category: 'architecture',
            severity: 'medium',
            filePath: file.path,
            fileSymbols,
            lines,
            startLine: 1,
            endLine: Math.min(file.lineCount, 1),
            snippetOverride: `${file.path} (${file.lineCount} LOC, ${file.exportNames.length} exports, fanOut=${file.fanOut})`,
            message: tooManyLines
              ? `Oversized module (${file.lineCount} lines >= threshold ${effectiveConfig.thresholds.godFileLoc}). Consider splitting responsibilities.`
              : `High export/coupling module (${file.exportNames.length} exports > ${effectiveConfig.thresholds.godFileExports}, fanOut=${file.fanOut}).`,
            tag: 'god-file',
          }),
        );
      }
    }

    // ARCH-003: High cyclomatic complexity symbols
    if (isEnabled('ARCH-003') && !file.isTestFile) {
      for (const sym of fileSymbols) {
        if (sym.cyclomaticComplexity < effectiveConfig.thresholds.maxCyclomaticComplexity) {
          continue;
        }
        const tagWindow = lines
          .slice(Math.max(0, sym.startLine - 3), Math.min(lines.length, sym.startLine + 2))
          .join('\n');
        if (STATE_TABLE_RE.test(tagWindow)) {
          continue;
        }
        findings.push(
          createFinding({
            ruleId: 'ARCH-003',
            category: 'architecture',
            severity: 'medium',
            filePath: file.path,
            fileSymbols,
            lines,
            startLine: sym.startLine,
            endLine: sym.endLine,
            message: `Symbol "${sym.name}" has cyclomatic complexity ${sym.cyclomaticComplexity} (>= threshold ${effectiveConfig.thresholds.maxCyclomaticComplexity}).`,
            tag: sym.name,
          }),
        );
      }
    }

    if (effectiveConfig.customRules.length > 0) {
      scanCustomRules(file, lines, fileSymbols, effectiveConfig, findings);
    }
  }

  // ARCH-001: Runtime circular import cycles (excludes type-only cycles)
  if (isEnabled('ARCH-001')) {
    for (const cycle of index.circularCycles) {
      if (!cycle.runtimeCycle || cycle.paths.length < 2) {
        continue;
      }
      const entryPath = cycle.paths[0] ?? '';
      const entryFile = index.files[entryPath];
      const entryContent = fileContents[entryPath] ?? '';
      const entryLines = entryContent === '' ? [] : entryContent.split(/\r?\n/);
      const entrySymbols = symbolsByFile.get(entryPath) ?? [];
      const loopLabel = cycle.paths.join(' -> ');
      findings.push(
        createFinding({
          ruleId: 'ARCH-001',
          category: 'architecture',
          severity: 'high',
          filePath: entryFile?.path ?? entryPath,
          fileSymbols: entrySymbols,
          lines: entryLines,
          startLine: 1,
          snippetOverride: loopLabel,
          message: `Runtime circular import cycle detected: ${loopLabel}`,
          tag: cycle.id,
        }),
      );
    }
  }

  // ARCH-004: Probable unused exports (shares exact exclusion logic with DeadCodeExplorer)
  if (isEnabled('ARCH-004')) {
    const deadCode = findDeadCodeCandidates(index, fileContents);
    for (const candidate of deadCode.unusedExports) {
      const fileContent = fileContents[candidate.filePath] ?? '';
      const lines = fileContent === '' ? [] : fileContent.split(/\r?\n/);
      const fileSymbols = symbolsByFile.get(candidate.filePath) ?? [];
      findings.push(
        createFinding({
          ruleId: 'ARCH-004',
          category: 'architecture',
          severity: 'low',
          filePath: candidate.filePath,
          fileSymbols,
          lines,
          startLine: candidate.line,
          endLine: candidate.endLine,
          snippetOverride: candidate.snippet,
          message: `Exported symbol "${candidate.exportName}" has 0 internal cross-file references.`,
          tag: candidate.exportName,
        }),
      );
    }
  }

  findings.sort((a, b) => {
    const sevDiff = SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity];
    if (sevDiff !== 0) {
      return sevDiff;
    }
    if (a.ruleId !== b.ruleId) {
      return a.ruleId < b.ruleId ? -1 : 1;
    }
    if (a.filePath !== b.filePath) {
      return a.filePath < b.filePath ? -1 : 1;
    }
    return a.startLine - b.startLine;
  });

  return findings;
}
