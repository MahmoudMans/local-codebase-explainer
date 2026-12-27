import { getBudgetProfile } from '@/engine/budget';
import {
  type CodeSymbol,
  type PreScanFinding,
  type RepoIndex,
} from '@/types';
import { stripJsonCodeFence } from '@/engine/agent';
import type { ReadOnlyToolExecutor } from '@/engine/tools';
import { verifyExplanationGrounding } from '@/engine/verifier';
import type {
  AuditTriageResult,
  AuditTriageSummary,
  FindingCallerContext,
  LlmTriageDecision,
  RunMultiStageAuditTriageParams,
  TriageFindingMetadata,
  TriageLlmPayload,
} from './types';

const SEVERITY_WEIGHT: Record<PreScanFinding['severity'], number> = {
  critical: 50,
  high: 35,
  medium: 20,
  low: 10,
  info: 5,
};

const STATUS_PRIORITY: Record<PreScanFinding['triageStatus'], number> = {
  confirmed: 4,
  needs_review: 3,
  pending: 2,
  false_positive: 1,
};

const SEVERITY_PRIORITY: Record<PreScanFinding['severity'], number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  info: 1,
};

const TEST_FILE_PATTERN =
  /\.(?:test|spec)\.[jt]sx?$|(?:^|\/)(?:__tests__|tests?|fixtures?|mocks?)\//i;

const VALID_DECISIONS = new Set<LlmTriageDecision>([
  'confirmed',
  'needs_review',
  'false_positive',
]);

const PATCH_FILE_HEADER_PATTERN = /^(?:---|\+\+\+)\s+[ab]\/(.+?)\s*$/;
const PATCH_HUNK_HEADER_PATTERN = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@/;

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isAbortError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === 'AbortError') {
    return true;
  }
  return error instanceof Error && error.name === 'AbortError';
}

function computeCandidateScore(finding: PreScanFinding, index: RepoIndex): number {
  const file = index.files[finding.filePath];
  const baseWeight = SEVERITY_WEIGHT[finding.severity];
  const fanInBoost = Math.min((file?.fanIn ?? 0) * 1.5, 9);
  const hubBoost = (file?.hubScore ?? 0) * 5;
  return baseWeight + fanInBoost + hubBoost;
}

/**
 * Ranks Stage 1 findings by severity weight plus file fan-in / hubScore and
 * slices to the active mode batch budget (Mode A: 25, Mode B: 8).
 */
export function rankAuditCandidates(
  findings: readonly PreScanFinding[],
  index: RepoIndex,
  maxCandidates: number,
): PreScanFinding[] {
  const limit = Math.max(0, Math.floor(maxCandidates));
  if (limit === 0 || findings.length === 0) {
    return [];
  }

  return [...findings]
    .sort((a, b) => {
      const scoreDiff = computeCandidateScore(b, index) - computeCandidateScore(a, index);
      if (scoreDiff !== 0) return scoreDiff;
      const pathDiff = compareStrings(a.filePath, b.filePath);
      if (pathDiff !== 0) return pathDiff;
      if (a.startLine !== b.startLine) return a.startLine - b.startLine;
      return compareStrings(a.id, b.id);
    })
    .slice(0, limit);
}

function findEnclosingSymbol(finding: PreScanFinding, index: RepoIndex): CodeSymbol | undefined {
  if (finding.symbolId) {
    const direct = index.symbols[finding.symbolId];
    if (direct) {
      return direct;
    }
  }

  let best: CodeSymbol | undefined;
  let bestSpan = Number.POSITIVE_INFINITY;

  for (const sym of Object.values(index.symbols)) {
    if (sym.filePath !== finding.filePath) continue;
    const overlaps = sym.startLine <= finding.endLine && finding.startLine <= sym.endLine;
    if (!overlaps) continue;
    const span = Math.max(1, sym.endLine - sym.startLine + 1);
    if (span < bestSpan) {
      bestSpan = span;
      best = sym;
    }
  }

  return best;
}

function buildNumberedContextWindow(
  content: string | undefined,
  finding: PreScanFinding,
  paddingLines = 12,
  maxLines = 60,
): string {
  if (content === undefined) {
    return `${finding.startLine}| ${finding.snippet}`;
  }
  const lines = content.split(/\r?\n/);
  if (lines.length === 0) {
    return `${finding.startLine}| ${finding.snippet}`;
  }

  const start = Math.max(1, finding.startLine - paddingLines);
  const rawEnd = Math.min(lines.length, finding.endLine + paddingLines);
  const end = Math.min(rawEnd, start + maxLines - 1);

  const output: string[] = [];
  for (let lineNo = start; lineNo <= end; lineNo += 1) {
    output.push(`${lineNo}| ${lines[lineNo - 1] ?? ''}`);
  }
  return output.join('\n');
}

/**
 * Gathers Stage 2 contextual evidence around a finding: enclosing AST symbol,
 * bounded line-numbered snippet, 1-hop callers via `get_dependents`, symbol
 * usages via `find_references`, and `isTestFile` classification.
 */
export async function gatherCallerContext(
  finding: PreScanFinding,
  index: RepoIndex,
  fileContents: Record<string, string>,
  toolExecutor: ReadOnlyToolExecutor,
): Promise<FindingCallerContext> {
  const fileMeta = index.files[finding.filePath];
  const enclosingSymbol = findEnclosingSymbol(finding, index);
  const codeContext = buildNumberedContextWindow(fileContents[finding.filePath], finding);
  const isTestFile = Boolean(fileMeta?.isTestFile) || TEST_FILE_PATTERN.test(finding.filePath);

  let callers: string[] = [];
  try {
    const depResult = await toolExecutor.executeTool('get_dependents', {
      filePath: finding.filePath,
      depth: 1,
    });
    callers = depResult.output.direct;
  } catch {
    callers = [];
  }

  let symbolUsages: Array<{ filePath: string; line: number; snippet: string }> = [];
  if (enclosingSymbol) {
    try {
      const refResult = await toolExecutor.executeTool('find_references', {
        symbolName: enclosingSymbol.name,
        limit: 8,
      });
      symbolUsages = refResult.output.usages;
    } catch {
      symbolUsages = [];
    }
  }

  return {
    finding,
    ...(enclosingSymbol ? { enclosingSymbol } : {}),
    codeContext,
    callers,
    symbolUsages,
    isTestFile,
    fanIn: fileMeta?.fanIn ?? 0,
    fanOut: fileMeta?.fanOut ?? 0,
    hubScore: fileMeta?.hubScore ?? 0,
  };
}

function parseTriagePayload(
  rawText: string,
): { ok: true; payload: TriageLlmPayload } | { ok: false; error: string } {
  const cleaned = stripJsonCodeFence(rawText);
  if (!cleaned) {
    return { ok: false, error: 'Empty response' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }

  if (!isPlainObject(parsed)) {
    return { ok: false, error: 'Root value must be a JSON object' };
  }

  const statusRaw = parsed.status;
  if (typeof statusRaw !== 'string' || !VALID_DECISIONS.has(statusRaw as LlmTriageDecision)) {
    return {
      ok: false,
      error: '"status" must be "confirmed", "needs_review", or "false_positive"',
    };
  }

  const confidenceRaw = parsed.confidence;
  const confidence =
    typeof confidenceRaw === 'number' && Number.isFinite(confidenceRaw)
      ? Math.min(1, Math.max(0, confidenceRaw))
      : 0.5;

  const explanationRaw = parsed.explanation;
  if (typeof explanationRaw !== 'string' || explanationRaw.trim().length === 0) {
    return { ok: false, error: '"explanation" must be a non-empty string' };
  }

  const suggestedPatchDiff =
    typeof parsed.suggestedPatchDiff === 'string' && parsed.suggestedPatchDiff.trim().length > 0
      ? parsed.suggestedPatchDiff
      : undefined;

  return {
    ok: true,
    payload: {
      status: statusRaw as LlmTriageDecision,
      confidence,
      explanation: explanationRaw.trim(),
      ...(suggestedPatchDiff ? { suggestedPatchDiff } : {}),
    },
  };
}

function buildStage2Prompt(
  context: FindingCallerContext,
  compact: boolean,
): { system: string; user: string } {
  const system = [
    'You are a careful security and code-quality triage reviewer.',
    'Analyze the finding using the enclosing symbol, local code context, 1-hop callers, and test-file tag.',
    'Cite exact file paths and line numbers using backticked `path/to/file.ext:Lstart-Lend` syntax.',
    'Reply with ONLY a single strict JSON object matching:',
    '{ "status": "confirmed" | "needs_review" | "false_positive", "confidence": 0.0-1.0, "explanation": string, "suggestedPatchDiff"?: string }',
    'Rules: Mark test fixtures / dummy secrets / sanitized paths as "false_positive". Mark ambiguous dynamic paths as "needs_review". Only emit suggestedPatchDiff as a unified diff preview (never assume disk writes).',
  ].join('\n');

  const lines: string[] = [
    `Finding ID: ${context.finding.id}`,
    `Rule: ${context.finding.ruleId} (${context.finding.category}, ${context.finding.severity})`,
    `Location: \`${context.finding.filePath}:L${context.finding.startLine}-L${context.finding.endLine}\``,
    `Message: ${context.finding.message}`,
    `isTestFile: ${context.isTestFile ? 'true' : 'false'} | fanIn=${context.fanIn} | hubScore=${context.hubScore.toFixed(2)}`,
    context.enclosingSymbol
      ? `Enclosing symbol: \`${context.enclosingSymbol.name}\` (${context.enclosingSymbol.signature})`
      : 'Enclosing symbol: none',
  ];

  if (!compact) {
    lines.push(
      context.callers.length > 0
        ? `1-hop callers: ${context.callers.slice(0, 10).join(', ')}`
        : '1-hop callers: none',
    );
    if (context.symbolUsages.length > 0) {
      lines.push(
        'Symbol usages:',
        ...context.symbolUsages
          .slice(0, 6)
          .map((u) => `- ${u.filePath}:L${u.line}: ${u.snippet.trim()}`),
      );
    }
  } else {
    lines.push(
      `1-hop callers count: ${context.callers.length}`,
    );
  }

  lines.push('Code context:', context.codeContext);

  return { system, user: lines.join('\n') };
}

function verifyPatchDiffTargets(diff: string | undefined, index: RepoIndex): {
  valid: boolean;
  reason?: string;
} {
  if (!diff) {
    return { valid: true };
  }

  const lines = diff.split(/\r?\n/);
  let currentFile: string | undefined;
  let sawTargetFile = false;

  for (const line of lines) {
    const headerMatch = PATCH_FILE_HEADER_PATTERN.exec(line);
    if (headerMatch && headerMatch[1]) {
      const targetPath = headerMatch[1].trim();
      if (targetPath === '/dev/null') {
        currentFile = undefined;
        continue;
      }
      if (!index.files[targetPath]) {
        return {
          valid: false,
          reason: `Patch target "${targetPath}" does not exist in RepoIndex.`,
        };
      }
      currentFile = targetPath;
      sawTargetFile = true;
      continue;
    }

    const hunkMatch = PATCH_HUNK_HEADER_PATTERN.exec(line);
    if (hunkMatch && currentFile) {
      const file = index.files[currentFile];
      const oldStart = Number.parseInt(hunkMatch[1] ?? '0', 10);
      if (file && oldStart > Math.max(1, file.lineCount) + 5) {
        return {
          valid: false,
          reason: `Patch hunk line ${oldStart} exceeds "${currentFile}" (${file.lineCount} lines).`,
        };
      }
    }
  }

  if (!sawTargetFile) {
    return {
      valid: false,
      reason: 'Suggested patch diff did not include valid "--- a/" or "+++ b/" file headers.',
    };
  }

  return { valid: true };
}

function rangesOverlap(a: PreScanFinding, b: PreScanFinding): boolean {
  return a.startLine <= b.endLine && b.startLine <= a.endLine;
}

function mergeTwoFindings(
  primary: PreScanFinding,
  secondary: PreScanFinding,
  primaryMeta: TriageFindingMetadata | undefined,
  secondaryMeta: TriageFindingMetadata | undefined,
): { merged: PreScanFinding; metadata?: TriageFindingMetadata } {
  const statusChoice =
    STATUS_PRIORITY[secondary.triageStatus] > STATUS_PRIORITY[primary.triageStatus]
      ? secondary.triageStatus
      : primary.triageStatus;
  const severityChoice =
    SEVERITY_PRIORITY[secondary.severity] > SEVERITY_PRIORITY[primary.severity]
      ? secondary.severity
      : primary.severity;

  const explanations = [primary.llmExplanation, secondary.llmExplanation]
    .filter((value): value is string => typeof value === 'string' && value.trim().length > 0);
  const uniqueExplanations = [...new Set(explanations)];

  const merged: PreScanFinding = {
    ...primary,
    severity: severityChoice,
    startLine: Math.min(primary.startLine, secondary.startLine),
    endLine: Math.max(primary.endLine, secondary.endLine),
    triageStatus: statusChoice,
    ...(uniqueExplanations.length > 0 ? { llmExplanation: uniqueExplanations.join(' | ') } : {}),
    ...(primary.suggestedPatchDiff ?? secondary.suggestedPatchDiff
      ? { suggestedPatchDiff: primary.suggestedPatchDiff ?? secondary.suggestedPatchDiff }
      : {}),
  };

  if (!primaryMeta && !secondaryMeta) {
    return { merged };
  }

  return {
    merged,
    metadata: {
      confidence: Math.max(primaryMeta?.confidence ?? 0, secondaryMeta?.confidence ?? 0),
      groundingVerified:
        (primaryMeta?.groundingVerified ?? 0) + (secondaryMeta?.groundingVerified ?? 0),
      groundingRepaired:
        (primaryMeta?.groundingRepaired ?? 0) + (secondaryMeta?.groundingRepaired ?? 0),
      groundingUnverified:
        (primaryMeta?.groundingUnverified ?? 0) + (secondaryMeta?.groundingUnverified ?? 0),
      patchTargetVerified:
        (primaryMeta?.patchTargetVerified ?? true) && (secondaryMeta?.patchTargetVerified ?? true),
      mergedCount: (primaryMeta?.mergedCount ?? 1) + (secondaryMeta?.mergedCount ?? 1),
      isTestFile: Boolean(primaryMeta?.isTestFile || secondaryMeta?.isTestFile),
    },
  };
}

function summarizeFindings(
  findings: readonly PreScanFinding[],
  triagedCount: number,
  deduplicatedCount: number,
  unverifiedCitations: number,
  aborted: boolean,
): AuditTriageSummary {
  let confirmed = 0;
  let needsReview = 0;
  let falsePositive = 0;
  let pending = 0;

  for (const finding of findings) {
    switch (finding.triageStatus) {
      case 'confirmed':
        confirmed += 1;
        break;
      case 'needs_review':
        needsReview += 1;
        break;
      case 'false_positive':
        falsePositive += 1;
        break;
      case 'pending':
        pending += 1;
        break;
    }
  }

  return {
    totalInput: findings.length + deduplicatedCount,
    triagedCount,
    confirmed,
    needsReview,
    falsePositive,
    pending,
    deduplicatedCount,
    unverifiedCitations,
    aborted,
  };
}

/**
 * Executes the Stage 2 & Stage 3 multi-stage audit triage pipeline:
 * 1. Ranks candidates by severity + fanIn hubScore within Mode A/B batch cap.
 * 2. Stage 2: sends each candidate with enclosing symbol & 1-hop caller context
 *    to the local LLM (with 1 malformed-JSON repair nudge).
 * 3. Stage 3: self-critique deduplicating overlapping `(filePath, ruleId, lineRange)`
 *    findings and verifying cited file:line references + patch targets via
 *    `verifyExplanationGrounding`.
 */
export async function runMultiStageAuditTriage(
  params: RunMultiStageAuditTriageParams,
): Promise<AuditTriageResult> {
  const {
    findings,
    index,
    fileContents,
    toolExecutor,
    llmProvider,
    model,
    mode,
    budgetOverrides,
    signal,
    onProgress,
  } = params;

  const workingFindings = new Map<string, PreScanFinding>(
    findings.map((f) => [f.id, { ...f }]),
  );
  const metadataByFindingId: Record<string, TriageFindingMetadata> = {};

  if (mode === 'replay' || findings.length === 0) {
    const unmodified = findings.map((f) => ({ ...f }));
    return {
      findings: unmodified,
      summary: summarizeFindings(unmodified, 0, 0, 0, false),
      metadataByFindingId,
    };
  }

  const budget = getBudgetProfile(mode, budgetOverrides);
  const candidates = rankAuditCandidates(findings, index, budget.auditBatchSize);

  onProgress?.({
    stage: 'rank',
    completed: 0,
    total: candidates.length,
    message: `Selected ${candidates.length} highest-priority candidate(s) for Stage 2 triage.`,
  });

  let triagedCount = 0;
  let aborted = Boolean(signal?.aborted);
  const compactPrompt = mode === 'webllm';

  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    if (!candidate) continue;
    if (signal?.aborted) {
      aborted = true;
      break;
    }

    onProgress?.({
      stage: 'stage2_triage',
      completed: i,
      total: candidates.length,
      currentFindingId: candidate.id,
      message: `Analyzing ${candidate.ruleId} at ${candidate.filePath}:L${candidate.startLine}`,
    });

    const context = await gatherCallerContext(candidate, index, fileContents, toolExecutor);
    if (signal?.aborted) {
      aborted = true;
      break;
    }

    const prompt = buildStage2Prompt(context, compactPrompt);
    let payload: TriageLlmPayload | null = null;
    let lastError = 'No valid response returned.';

    try {
      const firstResult = await llmProvider.chat({
        model,
        messages: [
          { role: 'system', content: prompt.system },
          { role: 'user', content: prompt.user },
        ],
        numCtx: compactPrompt ? 4096 : 16384,
        temperature: 0.1,
        format: 'json',
        ...(signal ? { signal } : {}),
      });

      if (firstResult.aborted) {
        aborted = true;
        break;
      }

      const firstParse = parseTriagePayload(firstResult.content);
      if (firstParse.ok) {
        payload = firstParse.payload;
      } else {
        if (signal?.aborted) {
          aborted = true;
          break;
        }
        lastError = firstParse.error;
        const repairResult = await llmProvider.chat({
          model,
          messages: [
            { role: 'system', content: prompt.system },
            { role: 'user', content: prompt.user },
            { role: 'assistant', content: firstResult.content },
            {
              role: 'user',
              content: `Previous response was invalid JSON (${firstParse.error}). Reply with ONLY valid JSON: {"status":"confirmed"|"needs_review"|"false_positive","confidence":0.0-1.0,"explanation":"...","suggestedPatchDiff"?: "..."}`,
            },
          ],
          numCtx: compactPrompt ? 4096 : 16384,
          temperature: 0,
          format: 'json',
          ...(signal ? { signal } : {}),
        });

        if (repairResult.aborted) {
          aborted = true;
          break;
        }

        const repairParse = parseTriagePayload(repairResult.content);
        if (repairParse.ok) {
          payload = repairParse.payload;
        } else {
          lastError = repairParse.error;
        }
      }
    } catch (err: unknown) {
      if (signal?.aborted || isAbortError(err)) {
        aborted = true;
        break;
      }
      lastError = err instanceof Error ? err.message : String(err);
    }

    if (payload) {
      workingFindings.set(candidate.id, {
        ...candidate,
        triageStatus: payload.status,
        llmExplanation: payload.explanation,
        ...(payload.suggestedPatchDiff ? { suggestedPatchDiff: payload.suggestedPatchDiff } : {}),
      });
      metadataByFindingId[candidate.id] = {
        confidence: payload.confidence,
        groundingVerified: 0,
        groundingRepaired: 0,
        groundingUnverified: 0,
        patchTargetVerified: true,
        mergedCount: 1,
        isTestFile: context.isTestFile,
      };
    } else {
      workingFindings.set(candidate.id, {
        ...candidate,
        triageStatus: 'needs_review',
        llmExplanation: `Automated triage could not parse model output (${lastError}). Manual review recommended.`,
      });
      metadataByFindingId[candidate.id] = {
        confidence: 0,
        groundingVerified: 0,
        groundingRepaired: 0,
        groundingUnverified: 0,
        patchTargetVerified: false,
        mergedCount: 1,
        isTestFile: context.isTestFile,
      };
    }

    triagedCount += 1;

    if (signal?.aborted) {
      aborted = true;
      break;
    }
  }

  onProgress?.({
    stage: 'stage3_verify',
    completed: triagedCount,
    total: candidates.length,
    message: 'Deduplicating overlapping findings and verifying citations & patch targets.',
  });

  // Stage 3a: Grounding verification & self-critique pass per triaged finding
  let unverifiedCitations = 0;
  for (const [findingId, finding] of workingFindings) {
    const meta = metadataByFindingId[findingId];
    if (!meta || finding.triageStatus === 'pending') {
      continue;
    }

    const explanationText = finding.llmExplanation ?? '';
    const grounding = verifyExplanationGrounding(explanationText, index);
    const patchCheck = verifyPatchDiffTargets(finding.suggestedPatchDiff, index);

    meta.groundingVerified = grounding.verified;
    meta.groundingRepaired = grounding.repaired;
    meta.groundingUnverified = grounding.unverified;
    meta.patchTargetVerified = patchCheck.valid;
    unverifiedCitations += grounding.unverified;

    const notes: string[] = [];
    let nextStatus = finding.triageStatus;

    if (grounding.unverified > 0 && nextStatus === 'confirmed') {
      nextStatus = 'needs_review';
      notes.push(
        `Self-critique: downgraded from confirmed because ${grounding.unverified} cited reference(s) could not be verified.`,
      );
    }

    if (!patchCheck.valid) {
      if (nextStatus === 'confirmed') {
        nextStatus = 'needs_review';
      }
      notes.push(`Patch check: ${patchCheck.reason ?? 'Unverified patch target.'}`);
    }

    if (nextStatus === 'confirmed' && meta.confidence < 0.5) {
      nextStatus = 'needs_review';
      notes.push('Self-critique: low confidence score (< 0.50); marked for manual review.');
    }

    const updatedExplanation =
      notes.length > 0 ? `${explanationText} (${notes.join(' ')})`.trim() : explanationText;

    workingFindings.set(findingId, {
      ...finding,
      triageStatus: nextStatus,
      ...(updatedExplanation ? { llmExplanation: updatedExplanation } : {}),
    });
  }

  // Stage 3b: Merge/deduplicate overlapping findings sharing (filePath, ruleId, overlapping line range)
  const ordered = findings
    .map((orig) => workingFindings.get(orig.id))
    .filter((f): f is PreScanFinding => f !== undefined);

  const deduped: PreScanFinding[] = [];
  let deduplicatedCount = 0;

  for (const current of ordered) {
    const existingIdx = deduped.findIndex(
      (item) =>
        item.filePath === current.filePath &&
        item.ruleId === current.ruleId &&
        rangesOverlap(item, current),
    );

    if (existingIdx === -1) {
      deduped.push(current);
      continue;
    }

    const existing = deduped[existingIdx];
    if (!existing) {
      deduped.push(current);
      continue;
    }

    const { merged, metadata } = mergeTwoFindings(
      existing,
      current,
      metadataByFindingId[existing.id],
      metadataByFindingId[current.id],
    );
    deduped[existingIdx] = merged;
    if (metadata) {
      metadataByFindingId[merged.id] = metadata;
    }
    delete metadataByFindingId[current.id];
    deduplicatedCount += 1;
  }

  const summary = summarizeFindings(
    deduped,
    triagedCount,
    deduplicatedCount,
    unverifiedCitations,
    aborted,
  );

  onProgress?.({
    stage: 'complete',
    completed: triagedCount,
    total: candidates.length,
    message: aborted
      ? `Stopped early with ${triagedCount} finding(s) triaged.`
      : `Completed triage: ${summary.confirmed} confirmed, ${summary.needsReview} needs review, ${summary.falsePositive} suppressed.`,
  });

  return {
    findings: deduped,
    summary,
    metadataByFindingId,
  };
}
