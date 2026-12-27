import {
  buildFindingTriageKey,
  type LocalTriageDecision,
  type LocalTriageEntry,
} from '@/engine/audit/triage';
import type { PreScanFinding, RepoIndex } from '@/types';

export interface AuditReportFilters {
  severities?: readonly PreScanFinding['severity'][];
  categories?: readonly PreScanFinding['category'][];
  languages?: readonly string[];
  triageStatuses?: readonly PreScanFinding['triageStatus'][];
  directoryPrefix?: string;
  includeDismissed?: boolean;
  includeFalsePositives?: boolean;
}

export interface AuditReportOptions {
  filters?: AuditReportFilters;
  triageEntries?: readonly LocalTriageEntry[];
  generatedAt?: number;
  title?: string;
}

export interface AnnotatedAuditFinding extends PreScanFinding {
  language: string;
  localDecision?: LocalTriageDecision;
  localNote?: string;
  effectiveStatus:
    | 'Confirmed'
    | 'Dismissed'
    | 'Deferred'
    | 'Reviewed'
    | 'Needs Review'
    | 'Deterministic Pre-Scan';
}

export interface AuditReportSummary {
  total: number;
  bySeverity: Record<PreScanFinding['severity'], number>;
  byCategory: Record<PreScanFinding['category'], number>;
  byLocalDecision: Record<'confirmed' | 'false_positive' | 'deferred' | 'reviewed' | 'untriaged', number>;
}

const SEVERITY_ORDER: Record<PreScanFinding['severity'], number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  info: 1,
};

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeMarkdownCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

function normalizeDirPrefix(prefix?: string): string {
  if (!prefix) return '';
  return prefix
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '');
}

function formatLineRange(startLine: number, endLine: number): string {
  return startLine === endLine ? `L${startLine}` : `L${startLine}-L${endLine}`;
}

export function prepareAuditReportData(
  index: RepoIndex,
  findings: readonly PreScanFinding[],
  options: AuditReportOptions = {},
): {
  title: string;
  generatedAtIso: string;
  activeFilters: AuditReportFilters;
  summary: AuditReportSummary;
  findings: AnnotatedAuditFinding[];
} {
  const filters = options.filters ?? {};
  const triageEntries = options.triageEntries ?? [];
  const triageByKey = new Map<string, LocalTriageEntry>();
  for (const entry of triageEntries) {
    const existing = triageByKey.get(entry.key);
    if (!existing || entry.updatedAt >= existing.updatedAt) {
      triageByKey.set(entry.key, entry);
    }
  }

  const severitySet =
    filters.severities && filters.severities.length > 0 ? new Set(filters.severities) : null;
  const categorySet =
    filters.categories && filters.categories.length > 0 ? new Set(filters.categories) : null;
  const languageSet =
    filters.languages && filters.languages.length > 0
      ? new Set(filters.languages.map((l) => l.toLowerCase()))
      : null;
  const triageStatusSet =
    filters.triageStatuses && filters.triageStatuses.length > 0
      ? new Set(filters.triageStatuses)
      : null;
  const explicitlyRequestingFalsePositives = triageStatusSet?.has('false_positive') ?? false;
  const dirPrefix = normalizeDirPrefix(filters.directoryPrefix);
  const includeDismissed = explicitlyRequestingFalsePositives || (filters.includeDismissed ?? true);
  const includeFalsePositives =
    explicitlyRequestingFalsePositives || (filters.includeFalsePositives ?? includeDismissed);

  const annotated: AnnotatedAuditFinding[] = [];

  for (const finding of findings) {
    const key = buildFindingTriageKey(finding, index);
    const localEntry = triageByKey.get(key);
    const language = index.files[finding.filePath]?.language ?? 'unknown';

    let effectiveStatus: AnnotatedAuditFinding['effectiveStatus'] = 'Deterministic Pre-Scan';
    if (localEntry?.decision === 'false_positive' || finding.triageStatus === 'false_positive' || finding.userState === 'dismissed') {
      effectiveStatus = 'Dismissed';
    } else if (localEntry?.decision === 'confirmed' || finding.triageStatus === 'confirmed') {
      effectiveStatus = 'Confirmed';
    } else if (localEntry?.decision === 'deferred') {
      effectiveStatus = 'Deferred';
    } else if (localEntry?.decision === 'reviewed' || finding.userState === 'reviewed') {
      effectiveStatus = 'Reviewed';
    } else if (finding.triageStatus === 'needs_review') {
      effectiveStatus = 'Needs Review';
    }

    if (severitySet && !severitySet.has(finding.severity)) continue;
    if (categorySet && !categorySet.has(finding.category)) continue;
    if (languageSet && !languageSet.has(language.toLowerCase())) continue;
    if (triageStatusSet && !triageStatusSet.has(finding.triageStatus)) continue;
    if (dirPrefix && finding.filePath !== dirPrefix && !finding.filePath.startsWith(`${dirPrefix}/`)) {
      continue;
    }

    const isDismissed = effectiveStatus === 'Dismissed';
    const isFalsePositive =
      localEntry?.decision === 'false_positive' || finding.triageStatus === 'false_positive';
    if (!includeDismissed && isDismissed) continue;
    if (!includeFalsePositives && isFalsePositive) continue;

    annotated.push({
      ...finding,
      language,
      ...(localEntry ? { localDecision: localEntry.decision } : {}),
      ...(localEntry?.note ? { localNote: localEntry.note } : {}),
      effectiveStatus,
    });
  }

  annotated.sort((a, b) => {
    const sevDiff = SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity];
    if (sevDiff !== 0) return sevDiff;
    const pathCmp = a.filePath.localeCompare(b.filePath);
    if (pathCmp !== 0) return pathCmp;
    return a.startLine - b.startLine || a.ruleId.localeCompare(b.ruleId);
  });

  const summary: AuditReportSummary = {
    total: annotated.length,
    bySeverity: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
    byCategory: { security: 0, bug: 0, performance: 0, architecture: 0 },
    byLocalDecision: {
      confirmed: 0,
      false_positive: 0,
      deferred: 0,
      reviewed: 0,
      untriaged: 0,
    },
  };

  for (const item of annotated) {
    summary.bySeverity[item.severity] += 1;
    summary.byCategory[item.category] += 1;
    if (item.localDecision) {
      summary.byLocalDecision[item.localDecision] += 1;
    } else if (item.effectiveStatus === 'Confirmed') {
      summary.byLocalDecision.confirmed += 1;
    } else if (item.effectiveStatus === 'Dismissed') {
      summary.byLocalDecision.false_positive += 1;
    } else {
      summary.byLocalDecision.untriaged += 1;
    }
  }

  return {
    title: options.title?.trim() || `Audit Report — ${index.name}`,
    generatedAtIso: new Date(options.generatedAt ?? Date.now()).toISOString(),
    activeFilters: filters,
    summary,
    findings: annotated,
  };
}

function describeFilters(filters: AuditReportFilters): string[] {
  const parts: string[] = [];
  if (filters.severities && filters.severities.length > 0) {
    parts.push(`Severities: ${filters.severities.join(', ')}`);
  }
  if (filters.categories && filters.categories.length > 0) {
    parts.push(`Categories: ${filters.categories.join(', ')}`);
  }
  if (filters.languages && filters.languages.length > 0) {
    parts.push(`Languages: ${filters.languages.join(', ')}`);
  }
  if (filters.triageStatuses && filters.triageStatuses.length > 0) {
    parts.push(`Statuses: ${filters.triageStatuses.join(', ')}`);
  }
  if (filters.directoryPrefix?.trim()) {
    parts.push(`Directory: ${normalizeDirPrefix(filters.directoryPrefix)}`);
  }
  if (filters.includeDismissed === false) {
    parts.push('Dismissed/False Positives: hidden');
  }
  return parts.length > 0 ? parts : ['All findings included'];
}

/**
 * Exports filtered and locally triaged findings as clean Markdown (`US-3.39`).
 */
export function exportAuditReportMarkdown(
  index: RepoIndex,
  findings: readonly PreScanFinding[],
  options: AuditReportOptions = {},
): string {
  const data = prepareAuditReportData(index, findings, options);
  const lines: string[] = [];

  lines.push(`# ${data.title}`);
  lines.push('');
  lines.push(`- **Repository:** \`${index.name}\``);
  lines.push(`- **Generated:** ${data.generatedAtIso}`);
  lines.push(`- **Active Filters:** ${describeFilters(data.activeFilters).join(' · ')}`);
  lines.push(`- **Total Findings:** ${data.summary.total}`);
  lines.push('');
  lines.push('## Summary');
  lines.push('');
  lines.push('| Severity | Count | | Status | Count |');
  lines.push('| --- | ---: | --- | --- | ---: |');
  lines.push(
    `| Critical | ${data.summary.bySeverity.critical} | | Confirmed | ${data.summary.byLocalDecision.confirmed} |`,
  );
  lines.push(
    `| High | ${data.summary.bySeverity.high} | | Dismissed / False Positive | ${data.summary.byLocalDecision.false_positive} |`,
  );
  lines.push(
    `| Medium | ${data.summary.bySeverity.medium} | | Deferred | ${data.summary.byLocalDecision.deferred} |`,
  );
  lines.push(
    `| Low | ${data.summary.bySeverity.low} | | Reviewed | ${data.summary.byLocalDecision.reviewed} |`,
  );
  lines.push(
    `| Info | ${data.summary.bySeverity.info} | | Untriaged | ${data.summary.byLocalDecision.untriaged} |`,
  );
  lines.push('');

  lines.push('## Findings');
  lines.push('');

  if (data.findings.length === 0) {
    lines.push('No findings match the active filters.');
    return `${lines.join('\n')}\n`;
  }

  for (const item of data.findings) {
    const loc = `${item.filePath}:${formatLineRange(item.startLine, item.endLine)}`;
    lines.push(`### [${item.severity.toUpperCase()}] \`${item.ruleId}\` — ${loc}`);
    lines.push('');
    lines.push(`- **Category:** ${item.category}`);
    lines.push(`- **Status:** ${item.effectiveStatus}`);
    lines.push(`- **Message:** ${escapeMarkdownCell(item.message)}`);
    if (item.llmExplanation) {
      lines.push(`- **Contextual Analysis:** ${escapeMarkdownCell(item.llmExplanation)}`);
    }
    if (item.localNote) {
      lines.push(`- **Local Triage Note:** ${escapeMarkdownCell(item.localNote)}`);
    }
    lines.push('');
    lines.push('```');
    lines.push(item.snippet);
    lines.push('```');
    if (item.suggestedPatchDiff) {
      lines.push('');
      lines.push('_Read-only suggested patch preview:_');
      lines.push('');
      lines.push('```diff');
      lines.push(item.suggestedPatchDiff);
      lines.push('```');
    }
    lines.push('');
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

/**
 * Exports a self-contained, dark/light styled standalone HTML audit report (`US-3.39`).
 * Strictly entity-escapes every dynamic string — zero scripts, zero CDNs, zero XSS.
 */
export function exportAuditReportHtml(
  index: RepoIndex,
  findings: readonly PreScanFinding[],
  options: AuditReportOptions = {},
): string {
  const data = prepareAuditReportData(index, findings, options);
  const filterBadges = describeFilters(data.activeFilters)
    .map((label) => `<span class="chip">${escapeHtml(label)}</span>`)
    .join('');

  const cardsHtml =
    data.findings.length === 0
      ? '<div class="empty">No findings match the active filters.</div>'
      : data.findings
          .map((item) => {
            const loc = `${item.filePath}:${formatLineRange(item.startLine, item.endLine)}`;
            const explanationHtml = item.llmExplanation
              ? `<p class="detail"><strong>Contextual Analysis:</strong> ${escapeHtml(item.llmExplanation)}</p>`
              : '';
            const noteHtml = item.localNote
              ? `<p class="detail note"><strong>Local Triage Note:</strong> ${escapeHtml(item.localNote)}</p>`
              : '';
            const patchHtml = item.suggestedPatchDiff
              ? `<div class="patch-wrap"><div class="code-label">Read-only patch preview</div><pre class="code diff"><code>${escapeHtml(item.suggestedPatchDiff)}</code></pre></div>`
              : '';
            return `<article class="finding sev-${escapeHtml(item.severity)}">
  <header class="finding-head">
    <div class="finding-title">
      <span class="badge sev-badge-${escapeHtml(item.severity)}">${escapeHtml(item.severity.toUpperCase())}</span>
      <code class="rule">${escapeHtml(item.ruleId)}</code>
      <span class="loc">${escapeHtml(loc)}</span>
    </div>
    <div class="finding-meta">
      <span class="chip">${escapeHtml(item.category)}</span>
      <span class="chip status-${escapeHtml(item.effectiveStatus.toLowerCase().replace(/\s+/g, '-'))}">${escapeHtml(item.effectiveStatus)}</span>
    </div>
  </header>
  <p class="msg">${escapeHtml(item.message)}</p>
  ${explanationHtml}
  ${noteHtml}
  <pre class="code"><code>${escapeHtml(item.snippet)}</code></pre>
  ${patchHtml}
</article>`;
          })
          .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(data.title)}</title>
  <style>
    :root {
      color-scheme: dark light;
      --bg: #0b0e14;
      --surface: #11161f;
      --elevated: #161c27;
      --border: #252d3d;
      --ink: #e6edf3;
      --muted: #93a1b5;
      --crit: #f87171;
      --med: #fbbf24;
      --ok: #34d399;
      --accent: #60a5fa;
    }
    @media (prefers-color-scheme: light) {
      :root {
        --bg: #f8fafc;
        --surface: #ffffff;
        --elevated: #f1f5f9;
        --border: #cbd5e1;
        --ink: #0f172a;
        --muted: #475569;
        --crit: #b91c1c;
        --med: #b45309;
        --ok: #047857;
        --accent: #1d4ed8;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 24px;
      background: var(--bg);
      color: var(--ink);
      font: 14px/1.5 ui-sans-serif, system-ui, -apple-system, sans-serif;
    }
    main { max-width: 1000px; margin: 0 auto; }
    header.report-head {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 20px;
      margin-bottom: 16px;
    }
    h1 { margin: 0 0 8px; font-size: 20px; }
    .meta { color: var(--muted); font-size: 12px; margin-bottom: 12px; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .chip {
      border: 1px solid var(--border);
      background: var(--elevated);
      color: var(--muted);
      border-radius: 4px;
      padding: 2px 8px;
      font-size: 11px;
    }
    .stats {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
      gap: 8px;
      margin-bottom: 16px;
    }
    .stat {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 10px 12px;
    }
    .stat-label { font-size: 11px; color: var(--muted); text-transform: uppercase; }
    .stat-val { font-size: 20px; font-weight: 600; font-variant-numeric: tabular-nums; }
    .finding {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 14px 16px;
      margin-bottom: 12px;
    }
    .finding-head {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      margin-bottom: 8px;
    }
    .finding-title, .finding-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    .badge {
      border-radius: 4px;
      padding: 2px 6px;
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.04em;
      border: 1px solid var(--border);
    }
    .sev-badge-critical, .sev-badge-high { color: var(--crit); border-color: var(--crit); }
    .sev-badge-medium { color: var(--med); border-color: var(--med); }
    .status-confirmed { color: var(--ok); border-color: var(--ok); }
    .rule, .loc, .code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
    }
    .rule { background: var(--elevated); padding: 1px 6px; border-radius: 4px; border: 1px solid var(--border); }
    .loc { color: var(--accent); word-break: break-all; }
    .msg { margin: 6px 0; font-weight: 500; }
    .detail { margin: 6px 0; font-size: 13px; color: var(--muted); }
    .note { border-left: 2px solid var(--accent); padding-left: 8px; }
    .code {
      margin: 8px 0 0;
      padding: 10px 12px;
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 4px;
      overflow-x: auto;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .code-label { margin-top: 10px; font-size: 11px; color: var(--muted); text-transform: uppercase; }
    .empty {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 24px;
      text-align: center;
      color: var(--muted);
    }
    @media print {
      body { padding: 0; background: #fff; color: #000; }
      .finding { break-inside: avoid; }
    }
  </style>
</head>
<body>
  <main>
    <header class="report-head">
      <h1>${escapeHtml(data.title)}</h1>
      <div class="meta">Repository: <strong>${escapeHtml(index.name)}</strong> &middot; Generated: ${escapeHtml(data.generatedAtIso)} &middot; Read-only local audit report</div>
      <div class="chips">${filterBadges}</div>
    </header>
    <section class="stats" aria-label="Audit summary">
      <div class="stat"><div class="stat-label">Total</div><div class="stat-val">${data.summary.total}</div></div>
      <div class="stat"><div class="stat-label">Critical</div><div class="stat-val">${data.summary.bySeverity.critical}</div></div>
      <div class="stat"><div class="stat-label">High</div><div class="stat-val">${data.summary.bySeverity.high}</div></div>
      <div class="stat"><div class="stat-label">Medium</div><div class="stat-val">${data.summary.bySeverity.medium}</div></div>
      <div class="stat"><div class="stat-label">Confirmed</div><div class="stat-val">${data.summary.byLocalDecision.confirmed}</div></div>
      <div class="stat"><div class="stat-label">Dismissed</div><div class="stat-val">${data.summary.byLocalDecision.false_positive}</div></div>
    </section>
    <section aria-label="Findings list">
      ${cardsHtml}
    </section>
  </main>
</body>
</html>
`;
}

/**
 * Exports filtered and locally triaged findings as structured JSON (`US-3.39`).
 */
export function exportAuditReportJson(
  index: RepoIndex,
  findings: readonly PreScanFinding[],
  options: AuditReportOptions = {},
): string {
  const data = prepareAuditReportData(index, findings, options);
  return JSON.stringify(
    {
      schemaVersion: 1,
      title: data.title,
      generatedAt: data.generatedAtIso,
      repo: {
        repoId: index.repoId,
        name: index.name,
        totalFiles: index.totalFiles,
        totalLines: index.totalLines,
      },
      activeFilters: data.activeFilters,
      summary: data.summary,
      findings: data.findings,
    },
    null,
    2,
  );
}
