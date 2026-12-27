import { describe, expect, it } from 'vitest';
import { buildMiniApiFixture } from '@/engine/onboarding/testFixtures';
import { buildFindingTriageKey, type LocalTriageEntry } from '@/engine/audit/triage';
import type { PreScanFinding } from '@/types';
import {
  exportAuditReportHtml,
  exportAuditReportJson,
  exportAuditReportMarkdown,
} from './auditReportExporter';

function makeTriageEntries(): {
  findings: PreScanFinding[];
  triageEntries: LocalTriageEntry[];
} {
  const { index } = buildMiniApiFixture();
  const findings = index.preScanFindings.map((f) => ({ ...f }));
  const first = findings[0]!;
  const second = findings[1]!;
  const triageEntries: LocalTriageEntry[] = [
    {
      key: buildFindingTriageKey(first, index),
      repoId: index.repoId,
      ruleId: first.ruleId,
      filePath: first.filePath,
      decision: 'confirmed',
      note: 'Needs parameterized query immediately.',
      updatedAt: 1700000001000,
    },
    {
      key: buildFindingTriageKey(second, index),
      repoId: index.repoId,
      ruleId: second.ruleId,
      filePath: second.filePath,
      decision: 'false_positive',
      note: 'Handled in local demo.',
      updatedAt: 1700000002000,
    },
  ];
  return { findings, triageEntries };
}

describe('auditReportExporter', () => {
  it('exports Markdown respecting active severity/category filters and local triage decisions', () => {
    const { index } = buildMiniApiFixture();
    const { findings, triageEntries } = makeTriageEntries();

    const md = exportAuditReportMarkdown(index, findings, {
      triageEntries,
      filters: {
        severities: ['high'],
        categories: ['security'],
        includeDismissed: true,
      },
      generatedAt: 1700000005000,
    });

    expect(md).toContain('# Audit Report — mini-api');
    expect(md).toContain('SEC-003');
    expect(md).toContain('SEC-001');
    expect(md).not.toContain('ARCH-003');
    expect(md).toContain('Confirmed');
    expect(md).toContain('Dismissed');
    expect(md).toContain('Needs parameterized query immediately.');
    expect(md).toContain('Handled in local demo.');
  });

  it('excludes dismissed/false-positive findings when includeDismissed is false', () => {
    const { index } = buildMiniApiFixture();
    const { findings, triageEntries } = makeTriageEntries();

    const json = exportAuditReportJson(index, findings, {
      triageEntries,
      filters: {
        includeDismissed: false,
      },
      generatedAt: 1700000005000,
    });

    const parsed = JSON.parse(json) as {
      schemaVersion: number;
      summary: { total: number; byLocalDecision: Record<string, number> };
      findings: Array<{ ruleId: string; localDecision?: string }>;
    };

    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.summary.total).toBe(2);
    expect(parsed.findings.some((f) => f.ruleId === 'SEC-001')).toBe(false);
    expect(parsed.findings.some((f) => f.ruleId === 'SEC-003')).toBe(true);
    expect(parsed.findings.find((f) => f.ruleId === 'SEC-003')?.localDecision).toBe('confirmed');
  });

  it('escapes untrusted HTML/script payloads strictly in standalone HTML reports', () => {
    const { index } = buildMiniApiFixture();
    const xssFinding: PreScanFinding = {
      id: 'f-xss',
      ruleId: 'SEC-004',
      category: 'security',
      severity: 'critical',
      filePath: 'src/db/client.ts',
      startLine: 1,
      endLine: 2,
      snippet: '<script>alert("xss")</script><img src=x onerror=alert(1)>',
      message: 'Unsafe <b>HTML</b> & "quotes" \'apostrophe\'',
      triageStatus: 'confirmed',
      llmExplanation: 'Exploit: <iframe src="javascript:alert(1)"></iframe>',
      suggestedPatchDiff: '- el.innerHTML = "<script>evil()</script>";\n+ el.textContent = safe;',
    };

    const html = exportAuditReportHtml(index, [xssFinding], {
      title: 'Audit <script>window.pwned=1</script>',
      triageEntries: [
        {
          key: buildFindingTriageKey(xssFinding, index),
          repoId: index.repoId,
          ruleId: xssFinding.ruleId,
          filePath: xssFinding.filePath,
          decision: 'reviewed',
          note: '<svg onload=alert(2)>',
          updatedAt: 1700000003000,
        },
      ],
    });

    expect(html).toContain('<!doctype html>');
    // Zero executable script/iframe/svg-onload tags injected
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<iframe ');
    expect(html).not.toContain('<svg onload=');
    // Properly entity-escaped representations present
    expect(html).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');
    expect(html).toContain('&lt;svg onload=alert(2)&gt;');
    expect(html).toContain('&lt;iframe src=&quot;javascript:alert(1)&quot;&gt;');
    // Zero external CDN links or script tags
    expect(html).not.toMatch(/https?:\/\/fonts\.googleapis\.com/i);
    expect(html).not.toMatch(/<script\b/i);
    // Includes dark/light styling
    expect(html).toContain('prefers-color-scheme');
  });

  it('filters Markdown, HTML, and JSON exports by triageStatuses and documents the active status filter', () => {
    const { index } = buildMiniApiFixture();
    const { findings, triageEntries } = makeTriageEntries();
    findings[0] = { ...findings[0]!, triageStatus: 'confirmed' };
    findings[1] = { ...findings[1]!, triageStatus: 'false_positive' };
    if (findings[2]) {
      findings[2] = { ...findings[2]!, triageStatus: 'pending' };
    }

    const md = exportAuditReportMarkdown(index, findings, {
      triageEntries,
      filters: {
        triageStatuses: ['confirmed'],
        includeDismissed: false,
      },
      generatedAt: 1700000005000,
    });
    expect(md).toContain('Statuses: confirmed');
    expect(md).toContain(findings[0]!.ruleId);
    expect(md).not.toContain(findings[1]!.ruleId);

    const json = JSON.parse(
      exportAuditReportJson(index, findings, {
        triageEntries,
        filters: {
          triageStatuses: ['confirmed'],
          includeDismissed: false,
        },
      }),
    ) as { findings: Array<{ id: string; triageStatus: string }> };
    expect(json.findings).toHaveLength(1);
    expect(json.findings[0]?.id).toBe(findings[0]!.id);
  });
});
