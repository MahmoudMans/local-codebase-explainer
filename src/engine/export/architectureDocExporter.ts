import { generateSystemArchitectureDiagram } from '@/engine/diagrams/generators';
import {
  buildOnboardingTour,
  listTraceableEntryPoints,
  traceDataFlow,
} from '@/engine/onboarding';
import type { CodeSymbol, RepoIndex } from '@/types';

export interface ArchitectureExportResult {
  markdown: string;
  verifiedPaths: string[];
  unverifiedPaths: string[];
}

const HIGH_COMPLEXITY_THRESHOLD = 15;
const MAX_FLOW_TRACES = 3;
const MAX_LISTED_FINDINGS = 20;

function formatLineRange(startLine: number, endLine: number): string {
  return startLine === endLine ? `L${startLine}` : `L${startLine}-L${endLine}`;
}

function escapeMarkdownCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

function computeClusterBoundaryCounts(
  index: RepoIndex,
  filePaths: readonly string[],
): { fanIn: number; fanOut: number } {
  const members = new Set(filePaths);
  const incoming = new Set<string>();
  const outgoing = new Set<string>();

  for (const edge of index.edges) {
    if (edge.fromPath === edge.toPath) continue;
    const fromIn = members.has(edge.fromPath);
    const toIn = members.has(edge.toPath);
    if (!fromIn && toIn) {
      incoming.add(edge.fromPath);
    } else if (fromIn && !toIn) {
      outgoing.add(edge.toPath);
    }
  }

  return { fanIn: incoming.size, fanOut: outgoing.size };
}

/**
 * Generates a grounded single-file `ARCHITECTURE.md` matching Blueprint Section 8's
 * exact 6-part template, verifying every cited file path against `index.files`.
 */
export function generateArchitectureMarkdown(
  index: RepoIndex,
  fileContents: Record<string, string>,
): ArchitectureExportResult {
  const verifiedSet = new Set<string>();
  const unverifiedSet = new Set<string>();

  const citePath = (filePath: string): string => {
    if (Object.prototype.hasOwnProperty.call(index.files, filePath)) {
      verifiedSet.add(filePath);
    } else {
      unverifiedSet.add(filePath);
    }
    return filePath;
  };

  const formatCitation = (filePath: string, startLine: number, endLine: number): string => {
    citePath(filePath);
    return `\`${filePath}:${formatLineRange(startLine, endLine)}\``;
  };

  const allFiles = Object.values(index.files).sort((a, b) => a.path.localeCompare(b.path));
  const entryPoints = allFiles.filter((file) => file.isEntryPoint);
  const totalLines =
    index.totalLines > 0
      ? index.totalLines
      : allFiles.reduce((sum, file) => sum + file.lineCount, 0);
  const totalFiles = index.totalFiles > 0 ? index.totalFiles : allFiles.length;

  const lines: string[] = [];
  lines.push(`# Architecture Guide — ${index.name}`);
  lines.push('');
  lines.push(
    '> Generated locally from deterministic AST indexing, dependency graph analysis, and verified `file:line` references.',
  );
  lines.push('');

  // --- 1. Repository Snapshot ---
  lines.push('## 1. Repository Snapshot');
  lines.push('');
  lines.push(`- **Repository:** \`${index.name}\``);
  lines.push(`- **Total Files:** ${totalFiles}`);
  lines.push(`- **Total Lines of Code:** ${totalLines.toLocaleString('en-US')}`);
  lines.push(
    `- **Detected Frameworks:** ${
      index.frameworksDetected.length > 0 ? index.frameworksDetected.join(', ') : 'None detected'
    }`,
  );
  lines.push(
    `- **External Dependencies:** ${
      index.externalDeps.length > 0
        ? index.externalDeps.slice(0, 15).map((d) => `\`${d}\``).join(', ')
        : 'None detected'
    }`,
  );

  if (entryPoints.length > 0) {
    lines.push(
      `- **Entry Points:** ${entryPoints.map((file) => `\`${citePath(file.path)}\``).join(', ')}`,
    );
  } else {
    lines.push('- **Entry Points:** None flagged');
  }
  lines.push('');

  const langEntries = Object.entries(index.languageCounts).sort((a, b) => b[1] - a[1]);
  if (langEntries.length > 0) {
    lines.push('| Language | Files | Share |');
    lines.push('| --- | ---: | ---: |');
    const langTotal = langEntries.reduce((sum, [, count]) => sum + count, 0) || 1;
    for (const [lang, count] of langEntries) {
      const share = ((count / langTotal) * 100).toFixed(1);
      lines.push(`| ${escapeMarkdownCell(lang)} | ${count} | ${share}% |`);
    }
    lines.push('');
  }

  // --- 2. System Architecture Diagram ---
  lines.push('## 2. System Architecture Diagram');
  lines.push('');
  const archDiagram = generateSystemArchitectureDiagram(index);
  lines.push('```mermaid');
  lines.push(archDiagram.mermaidSource);
  lines.push('```');
  lines.push('');
  lines.push(
    `_Source: deterministic AST subsystem clustering (\`${archDiagram.validationStatus}\`)._`,
  );
  lines.push('');

  // --- 3. Subsystem & Module Guide ---
  lines.push('## 3. Subsystem & Module Guide');
  lines.push('');

  const symbolsByPath = new Map<string, CodeSymbol[]>();
  for (const sym of Object.values(index.symbols)) {
    const existing = symbolsByPath.get(sym.filePath);
    if (existing) {
      existing.push(sym);
    } else {
      symbolsByPath.set(sym.filePath, [sym]);
    }
  }

  if (index.subsystems.length === 0) {
    lines.push('No subsystem clusters were detected in this repository.');
    lines.push('');
  } else {
    const sortedSubsystems = [...index.subsystems].sort((a, b) => a.label.localeCompare(b.label));
    for (const cluster of sortedSubsystems) {
      const counts = computeClusterBoundaryCounts(index, cluster.filePaths);
      lines.push(`### ${cluster.label} (\`${cluster.role}\`)`);
      lines.push('');
      lines.push(
        `- **Boundary Centrality:** fanIn=${counts.fanIn}, fanOut=${counts.fanOut}, internalEdges=${cluster.internalEdgeCount}`,
      );
      if (cluster.outboundClusterIds.length > 0) {
        lines.push(
          `- **Outbound Subsystems:** ${cluster.outboundClusterIds.map((id) => `\`${id}\``).join(', ')}`,
        );
      }
      lines.push('');
      lines.push('| File | Key Exports | fanIn | fanOut |');
      lines.push('| --- | --- | ---: | ---: |');

      const keyFiles = [...cluster.filePaths]
        .sort((a, b) => {
          const fileA = index.files[a];
          const fileB = index.files[b];
          return (fileB?.hubScore ?? 0) - (fileA?.hubScore ?? 0) || a.localeCompare(b);
        })
        .slice(0, 12);

      for (const fp of keyFiles) {
        const file = index.files[fp];
        const exportsList =
          file && file.exportNames.length > 0
            ? file.exportNames.slice(0, 5).map((name) => `\`${name}\``).join(', ')
            : (symbolsByPath.get(fp) ?? [])
                .filter((s) => s.exported)
                .slice(0, 5)
                .map((s) => `\`${s.name}\``)
                .join(', ') || '—';
        lines.push(
          `| \`${citePath(fp)}\` | ${exportsList} | ${file?.fanIn ?? 0} | ${file?.fanOut ?? 0} |`,
        );
      }
      lines.push('');
    }
  }

  // --- 4. Core Request / Data Flows ---
  lines.push('## 4. Core Request / Data Flows');
  lines.push('');

  const entryCandidates = listTraceableEntryPoints(index);
  const pickedEntries: typeof entryCandidates = [];
  const seenEntryFiles = new Set<string>();
  for (const candidate of entryCandidates) {
    if (pickedEntries.length >= MAX_FLOW_TRACES) break;
    if (seenEntryFiles.has(candidate.filePath)) continue;
    seenEntryFiles.add(candidate.filePath);
    pickedEntries.push(candidate);
  }

  if (pickedEntries.length === 0) {
    lines.push('No traceable runtime entry flows were discovered in the current index.');
    lines.push('');
  } else {
    for (const entry of pickedEntries) {
      const trace = traceDataFlow(index, fileContents, {
        filePath: entry.filePath,
        symbolId: entry.symbolId,
        maxDepth: 5,
      });

      lines.push(`### Flow: ${entry.label}`);
      lines.push('');
      lines.push('```mermaid');
      lines.push(trace.sequenceDiagramMermaid);
      lines.push('```');
      lines.push('');

      for (const step of trace.steps) {
        const ref = formatCitation(step.filePath, step.startLine, step.endLine);
        const tag =
          step.cycleDetected
            ? ' *(cycle stopped)*'
            : step.kind === 'storage'
              ? ' *(storage)*'
              : step.kind === 'external'
                ? ' *(external)*'
                : '';
        lines.push(`${step.stepNumber}. ${escapeMarkdownCell(step.summary)} — ${ref}${tag}`);
      }
      lines.push('');
    }
  }

  // --- 5. Known Risks & Tech Debt Summary ---
  lines.push('## 5. Known Risks & Tech Debt Summary');
  lines.push('');

  const runtimeCycles = index.circularCycles.filter((c) => c.runtimeCycle);
  const typeOnlyCycles = index.circularCycles.filter((c) => !c.runtimeCycle);
  const highComplexitySymbols = Object.values(index.symbols)
    .filter((sym) => sym.cyclomaticComplexity >= HIGH_COMPLEXITY_THRESHOLD)
    .sort((a, b) => b.cyclomaticComplexity - a.cyclomaticComplexity || a.filePath.localeCompare(b.filePath));

  const severityCounts: Record<string, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    info: 0,
  };
  for (const finding of index.preScanFindings) {
    severityCounts[finding.severity] = (severityCounts[finding.severity] ?? 0) + 1;
  }

  lines.push(`- **Runtime circular imports:** ${runtimeCycles.length}`);
  lines.push(`- **Type-only circular imports:** ${typeOnlyCycles.length}`);
  lines.push(
    `- **High-complexity symbols (CC >= ${HIGH_COMPLEXITY_THRESHOLD}):** ${highComplexitySymbols.length}`,
  );
  lines.push(
    `- **Audit findings:** ${index.preScanFindings.length} total (critical: ${severityCounts.critical}, high: ${severityCounts.high}, medium: ${severityCounts.medium}, low: ${severityCounts.low}, info: ${severityCounts.info})`,
  );
  lines.push('');

  if (runtimeCycles.length > 0) {
    lines.push('### Runtime Circular Imports');
    lines.push('');
    for (const cycle of runtimeCycles) {
      const formattedPath = cycle.paths.map((p) => `\`${citePath(p)}\``).join(' → ');
      lines.push(`- **${cycle.id}:** ${formattedPath}`);
    }
    lines.push('');
  }

  if (typeOnlyCycles.length > 0) {
    lines.push('### Type-Only Circular Imports');
    lines.push('');
    for (const cycle of typeOnlyCycles) {
      const formattedPath = cycle.paths.map((p) => `\`${citePath(p)}\``).join(' → ');
      lines.push(`- **${cycle.id}:** ${formattedPath}`);
    }
    lines.push('');
  }

  if (highComplexitySymbols.length > 0) {
    lines.push(`### High-Complexity Functions (CC >= ${HIGH_COMPLEXITY_THRESHOLD})`);
    lines.push('');
    lines.push('| Symbol | Location | CC |');
    lines.push('| --- | --- | ---: |');
    for (const sym of highComplexitySymbols.slice(0, 15)) {
      lines.push(
        `| \`${escapeMarkdownCell(sym.name)}\` | ${formatCitation(sym.filePath, sym.startLine, sym.endLine)} | ${sym.cyclomaticComplexity} |`,
      );
    }
    lines.push('');
  }

  if (index.preScanFindings.length > 0) {
    lines.push('### Pre-Scan & Triaged Findings');
    lines.push('');
    lines.push('| Rule | Severity | Status | Location | Summary |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const finding of index.preScanFindings.slice(0, MAX_LISTED_FINDINGS)) {
      const status = finding.userState === 'dismissed' ? 'dismissed' : finding.triageStatus;
      lines.push(
        `| \`${finding.ruleId}\` | ${finding.severity} | ${status} | ${formatCitation(finding.filePath, finding.startLine, finding.endLine)} | ${escapeMarkdownCell(finding.message)} |`,
      );
    }
    if (index.preScanFindings.length > MAX_LISTED_FINDINGS) {
      lines.push('');
      lines.push(
        `_Showing ${MAX_LISTED_FINDINGS} of ${index.preScanFindings.length} findings. Use Audit Report export for the full filtered dataset._`,
      );
    }
    lines.push('');
  }

  // --- 6. New-Developer Reading Order ---
  lines.push('## 6. New-Developer Reading Order');
  lines.push('');

  const tour = buildOnboardingTour(index, fileContents, { maxSteps: 8 });
  if (tour.steps.length === 0) {
    lines.push('No non-test source files were available to build a reading order.');
    lines.push('');
  } else {
    for (const step of tour.steps) {
      const cited = `\`${citePath(step.filePath)}\``;
      const symbolPreview = step.keySymbols
        .filter((s) => s.exported)
        .slice(0, 4)
        .map((s) => `\`${s.name}\``)
        .join(', ');
      lines.push(
        `${step.stepNumber}. **${escapeMarkdownCell(step.title)}** — ${cited} (${step.lineCount} LOC, fanIn=${step.fanIn}, fanOut=${step.fanOut})`,
      );
      lines.push(`   - ${step.whyItMatters}`);
      if (symbolPreview) {
        lines.push(`   - Key symbols: ${symbolPreview}`);
      }
    }
    lines.push('');
  }

  lines.push('### Repository Glossary');
  lines.push('');
  if (tour.glossary.length === 0) {
    lines.push('No exported glossary terms were indexed.');
    lines.push('');
  } else {
    lines.push('| Term | Kind | Location | Definition |');
    lines.push('| --- | --- | --- | --- |');
    for (const entry of tour.glossary.slice(0, 25)) {
      lines.push(
        `| \`${escapeMarkdownCell(entry.term)}\` | ${entry.kind} | ${formatCitation(entry.filePath, entry.startLine, entry.endLine)} | ${escapeMarkdownCell(entry.definition)} |`,
      );
    }
    lines.push('');
  }

  return {
    markdown: `${lines.join('\n').trimEnd()}\n`,
    verifiedPaths: Array.from(verifiedSet).sort(),
    unverifiedPaths: Array.from(unverifiedSet).sort(),
  };
}
