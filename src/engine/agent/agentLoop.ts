import { TokenBudgetTracker, estimateTokens, getBudgetProfile } from '@/engine/budget';
import type { ChatMessage, LlmChatProvider } from '@/engine/llm';
import {
  matchesScopePrefix,
  normalizeScopePrefix,
} from '@/engine/tools';
import {
  buildCitationRepairFeedback,
  verifyExplanationGrounding,
} from '@/engine/verifier';
import {
  TOOL_JSON_SCHEMAS,
  type FindReferencesOutput,
  type GetPrescanFindingsOutput,
  type GetRepoMapOutput,
  type GrepCodeOutput,
  type ReadFileLinesOutput,
  type RepoIndex,
  type SearchSymbolsOutput,
  type ToolInputMap,
  type ToolName,
} from '@/types';
import { parseActionEnvelope } from './actionEnvelope';
import type {
  AgentTraceStep,
  AgentTurn,
  RunVerifyAndExplainParams,
} from './types';

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function generateTurnId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `turn-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function buildDefaultChecklist(question: string, scopePath?: string): string[] {
  const scopeLabel = scopePath ? ` scoped to "${scopePath}"` : '';
  const compactQ = question.trim().slice(0, 64);
  return [
    `Inspect compressed repo map${scopeLabel}`,
    `Locate relevant symbols and code paths for: ${compactQ}`,
    'Read exact line slices and trace callers/dependents',
    'Verify every file:line citation against RepoIndex',
  ];
}

function buildCompactToolDocs(): string {
  return Object.values(TOOL_JSON_SCHEMAS)
    .map((schema) => {
      const params = Object.entries(schema.parameters.properties)
        .map(([key, prop]) => {
          const isReq = schema.parameters.required?.includes(key) ?? false;
          return `${key}${isReq ? '' : '?'}: ${prop.type}`;
        })
        .join(', ');
      return `- ${schema.name}({ ${params} }): ${schema.description}`;
    })
    .join('\n');
}

function buildSystemPrompt(scopePath?: string): string {
  const scopeLine = scopePath
    ? `\nACTIVE SCOPE PIN: "${scopePath}". Keep exploration focused within this path.`
    : '';
  return [
    'You are a local, read-only codebase & architecture explainer.',
    'Always respond with ONLY a single strict JSON object matching:',
    '{ "checklist"?: string[], "tool"?: { "name": "<tool>", "args": {} }, "finalAnswer"?: string }',
    '',
    'Rules:',
    '1. Gather evidence using read-only tools before answering. Emit an investigation "checklist" early.',
    '2. Never invent file paths, symbol names, or line numbers. Read real slices with read_file_lines.',
    '3. In "finalAnswer", cite every code claim strictly as `filePath:Lstart-Lend` (e.g. `src/auth/jwt.ts:L10-L22`).',
    '4. Never propose mutating user files on disk; patches must be read-only unified diffs.',
    scopeLine,
    '',
    'Available read-only tools:',
    buildCompactToolDocs(),
  ].join('\n');
}

function applyScopeToToolArgs(
  tool: ToolName,
  args: Record<string, unknown>,
  scopePath: string | undefined,
  index: RepoIndex,
): Record<string, unknown> {
  if (!scopePath) {
    return args;
  }
  const next = { ...args };
  if (tool === 'get_repo_map') {
    next.scopePath = scopePath;
  } else if (tool === 'find_references') {
    next.scopePath = scopePath;
  } else if (tool === 'grep_code') {
    const isExactFile = Boolean(index.files[scopePath]);
    next.glob = isExactFile ? scopePath : `${scopePath}/**`;
  } else if (tool === 'list_directory_tree') {
    const requested = typeof next.path === 'string' ? next.path : undefined;
    if (!requested || !matchesScopePrefix(requested, scopePath)) {
      next.path = scopePath;
    }
  } else if (tool === 'search_symbols') {
    const requestedLimit =
      typeof next.limit === 'number' && Number.isFinite(next.limit)
        ? Math.max(0, Math.floor(next.limit))
        : 20;
    if (requestedLimit > 0) {
      next.limit = Math.max(requestedLimit * 5, 100);
    }
  }
  return next;
}

function filterToolOutputByScope(
  tool: ToolName,
  output: unknown,
  scopePath: string | undefined,
  requestedLimit?: number,
): unknown {
  if (!scopePath) {
    return output;
  }
  if (tool === 'search_symbols') {
    const data = output as SearchSymbolsOutput;
    const filtered = data.matches.filter((match) => matchesScopePrefix(match.filePath, scopePath));
    const limit = requestedLimit !== undefined ? Math.max(0, Math.floor(requestedLimit)) : 20;
    return {
      matches: filtered.slice(0, limit),
    };
  }
  if (tool === 'grep_code') {
    const data = output as GrepCodeOutput;
    return {
      hits: data.hits.filter((hit) => matchesScopePrefix(hit.filePath, scopePath)),
      truncated: data.truncated,
    };
  }
  if (tool === 'find_references') {
    const data = output as FindReferencesOutput;
    return {
      definitions: data.definitions.filter((def) => matchesScopePrefix(def.filePath, scopePath)),
      usages: data.usages.filter((usage) => matchesScopePrefix(usage.filePath, scopePath)),
    };
  }
  if (tool === 'get_prescan_findings') {
    const data = output as GetPrescanFindingsOutput;
    return {
      findings: data.findings.filter((finding) => matchesScopePrefix(finding.filePath, scopePath)),
    };
  }
  return output;
}

function countLinesRead(tool: ToolName, output: unknown): number {
  if (tool === 'read_file_lines') {
    const data = output as ReadFileLinesOutput;
    if (!data.numberedText) {
      return 0;
    }
    return data.numberedText.split(/\r?\n/).length;
  }
  if (tool === 'grep_code') {
    const data = output as GrepCodeOutput;
    return data.hits.length;
  }
  if (tool === 'get_repo_map') {
    const data = output as GetRepoMapOutput;
    if (!data.mapText) {
      return 0;
    }
    return data.mapText.split(/\r?\n/).length;
  }
  return 0;
}

function summarizeToolOutput(tool: ToolName, output: unknown, error?: string): string {
  if (error) {
    return `Error: ${error}`;
  }
  switch (tool) {
    case 'get_repo_map': {
      const data = output as GetRepoMapOutput;
      return `Included ${data.includedFiles} file(s), omitted ${data.omittedFiles}`;
    }
    case 'search_symbols': {
      const data = output as SearchSymbolsOutput;
      return `Found ${data.matches.length} symbol match(es)`;
    }
    case 'grep_code': {
      const data = output as GrepCodeOutput;
      return `Found ${data.hits.length} line hit(s)${data.truncated ? ' (truncated)' : ''}`;
    }
    case 'read_file_lines': {
      const data = output as ReadFileLinesOutput;
      return `Read ${data.filePath}:L${data.startLine}-L${data.endLine}${data.truncated ? ' (truncated)' : ''}`;
    }
    case 'read_file_skeleton': {
      const data = output as { filePath: string; lineCount: number };
      return `Read skeleton for ${data.filePath} (${data.lineCount} lines)`;
    }
    case 'list_directory_tree': {
      const data = output as { entries: unknown[] };
      return `Listed ${data.entries.length} tree entr${data.entries.length === 1 ? 'y' : 'ies'}`;
    }
    case 'get_dependencies': {
      const data = output as { nodes: unknown[]; edges: unknown[] };
      return `Found ${data.nodes.length} node(s), ${data.edges.length} outgoing edge(s)`;
    }
    case 'get_dependents': {
      const data = output as { direct: unknown[]; transitive: unknown[]; totalImpacted: number };
      return `${data.totalImpacted} impacted (${data.direct.length} direct, ${data.transitive.length} transitive)`;
    }
    case 'find_references': {
      const data = output as FindReferencesOutput;
      return `${data.definitions.length} definition(s), ${data.usages.length} usage(s)`;
    }
    case 'get_prescan_findings': {
      const data = output as { findings: unknown[] };
      return `Found ${data.findings.length} pre-scan finding(s)`;
    }
  }
}

function buildSeededHistoryMessages(history?: AgentTurn[]): ChatMessage[] {
  if (!history || history.length === 0) {
    return [];
  }
  const recent = history.slice(-6);
  return recent
    .filter((turn) => turn.content.trim().length > 0 && !turn.error)
    .map((turn) => ({
      role: turn.role,
      content: turn.role === 'assistant' ? JSON.stringify({ finalAnswer: turn.content }) : turn.content,
    }));
}

function truncateToTokenBudget(text: string, maxTokens: number): string {
  const maxChars = Math.max(0, maxTokens * 4);
  if (text.length <= maxChars) {
    return text;
  }
  return `${text.slice(0, maxChars)}\n... [truncated to stay within evidence token budget]`;
}

function getProviderForRole(
  provider: LlmChatProvider,
  role: 'planner' | 'synthesis',
): LlmChatProvider {
  const candidate = provider as LlmChatProvider & {
    forRole?: (targetRole: 'planner' | 'triage' | 'synthesis' | 'patch') => LlmChatProvider;
  };
  return typeof candidate.forRole === 'function' ? candidate.forRole(role) : provider;
}

/**
 * Executes the bounded Verify-and-Explain investigation loop (Blueprint Workflow 2,
 * US-3.14, US-3.15, US-3.17, US-3.20).
 */
export async function runVerifyAndExplainAgent(
  params: RunVerifyAndExplainParams,
): Promise<AgentTurn> {
  const startMs = nowMs();
  const createdAt = params.createdAt ?? Date.now();
  const turnId = params.turnId ?? generateTurnId();
  const budget = getBudgetProfile(params.mode, params.budgetOverrides);
  const tracker = new TokenBudgetTracker(budget);
  const normalizedScope = normalizeScopePrefix(params.scopePath, 'agent');
  const emit = params.onEvent;
  const plannerModel = params.plannerModel ?? params.model;
  const synthesizerModel = params.synthesizerModel ?? params.model;
  const plannerProvider = getProviderForRole(params.llmProvider, 'planner');
  const synthesizerProvider = getProviderForRole(params.llmProvider, 'synthesis');
  const skeletonFirst = params.skeletonFirst ?? true;
  const strictVerification = params.strictVerification ?? true;
  const hasDistinctSynthesizer = synthesizerModel !== plannerModel;

  let checklist = buildDefaultChecklist(params.question, normalizedScope);
  const traceSteps: AgentTraceStep[] = [];
  let totalTokens = 0;
  let draftAnswer = '';
  let finalModelUsed = plannerModel;
  let repairedOnce = false;
  let stopped = false;
  let error: string | undefined;

  const finalizeTurn = (
    citationHealth?: AgentTurn['citationHealth'],
  ): AgentTurn => {
    const turn: AgentTurn = {
      id: turnId,
      role: 'assistant',
      content: draftAnswer,
      createdAt,
      ...(normalizedScope ? { scopePath: normalizedScope } : {}),
      ...(params.presetId ? { presetId: params.presetId } : {}),
      modelUsed: finalModelUsed,
      checklist,
      traceSteps,
      ...(citationHealth ? { citationHealth } : {}),
      repairedOnce,
      totalTokens,
      durationMs: Math.max(0, Math.round(nowMs() - startMs)),
      stopped,
      ...(error ? { error } : {}),
    };
    emit?.({ type: 'done', turn });
    return turn;
  };

  // Emit initial visible investigation checklist immediately
  emit?.({ type: 'checklist', checklist });

  if (params.signal?.aborted) {
    stopped = true;
    return finalizeTurn();
  }

  let initialMapSection = '';
  if (skeletonFirst) {
    // Inject initial scoped compressed repo map
    const mapArgs: ToolInputMap['get_repo_map'] = {
      ...(normalizedScope ? { scopePath: normalizedScope } : {}),
      maxTokens: budget.repoMapMaxTokens,
    };
    emit?.({
      type: 'step_start',
      step: 1,
      tool: 'get_repo_map',
      args: mapArgs as Record<string, unknown>,
    });

    const mapExecution = await params.toolExecutor.executeTool('get_repo_map', mapArgs);
    const mapTokens = estimateTokens(mapExecution.output.mapText);
    totalTokens += mapTokens;
    tracker.reserveEvidenceTokens(mapTokens, 'get_repo_map');

    const mapTraceStep: AgentTraceStep = {
      step: 1,
      tool: 'get_repo_map',
      args: mapArgs as Record<string, unknown>,
      summary: summarizeToolOutput('get_repo_map', mapExecution.output),
      linesRead: countLinesRead('get_repo_map', mapExecution.output),
      tokensUsed: mapTokens,
      durationMs: mapExecution.durationMs,
      modelUsed: plannerModel,
    };
    traceSteps.push(mapTraceStep);
    emit?.({ type: 'step_complete', traceStep: mapTraceStep });

    if (params.signal?.aborted) {
      stopped = true;
      return finalizeTurn();
    }

    initialMapSection = [
      'Initial compressed repo map (skeleton-first):',
      mapExecution.output.mapText || '(no matching files in scope)',
    ].join('\n');
  }

  const messages: ChatMessage[] = [
    { role: 'system', content: buildSystemPrompt(normalizedScope) },
    ...buildSeededHistoryMessages(params.history),
    {
      role: 'user',
      content: [
        `Question: ${params.question}`,
        normalizedScope ? `Scope restriction: ${normalizedScope}` : '',
        '',
        initialMapSection ||
          'Skeleton-first pre-map is disabled; call read-only tools directly as needed.',
      ]
        .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''))
        .join('\n'),
    },
  ];

  let malformedJsonRetries = 0;
  let toolIterations = 0;

  while (toolIterations < budget.maxSteps) {
    if (params.signal?.aborted) {
      stopped = true;
      break;
    }

    const chatResult = await plannerProvider.chat({
      model: plannerModel,
      messages,
      ...(params.numCtx !== undefined ? { numCtx: params.numCtx } : {}),
      temperature: params.temperature ?? 0.1,
      format: 'json',
      ...(params.signal ? { signal: params.signal } : {}),
      onToken: (delta) => emit?.({ type: 'token', delta, phase: 'draft' }),
    });

    totalTokens += estimateTokens(chatResult.content);

    if (chatResult.aborted || params.signal?.aborted) {
      stopped = true;
      break;
    }

    const parsed = parseActionEnvelope(chatResult.content);
    if (!parsed.ok) {
      if (malformedJsonRetries < 1) {
        malformedJsonRetries += 1;
        emit?.({
          type: 'repair_start',
          reason: 'malformed_json',
          attempt: malformedJsonRetries,
          feedback: parsed.repairNudge,
        });
        messages.push({ role: 'assistant', content: chatResult.content });
        messages.push({ role: 'user', content: parsed.repairNudge });
        continue;
      }
      error = `Model returned invalid JSON action envelope after retry: ${parsed.error}`;
      break;
    }

    const { envelope } = parsed;
    if (envelope.checklist && envelope.checklist.length > 0) {
      checklist = envelope.checklist;
      emit?.({ type: 'checklist', checklist });
    }

    if (envelope.tool) {
      toolIterations += 1;
      const stepNum = traceSteps.length + 1;
      const toolName = envelope.tool.name;
      const requestedSearchLimit =
        toolName === 'search_symbols' &&
        typeof envelope.tool.args.limit === 'number' &&
        Number.isFinite(envelope.tool.args.limit)
          ? envelope.tool.args.limit
          : undefined;
      const scopedArgs = applyScopeToToolArgs(
        toolName,
        envelope.tool.args,
        normalizedScope,
        params.index,
      );

      emit?.({ type: 'step_start', step: stepNum, tool: toolName, args: scopedArgs });

      const stepStart = nowMs();
      let serializedOutput = '';
      let linesRead = 0;
      let toolError: string | undefined;
      let filteredOutput: unknown;

      try {
        const result = await params.toolExecutor.executeTool(
          toolName,
          scopedArgs as ToolInputMap[typeof toolName],
        );
        filteredOutput = filterToolOutputByScope(
          toolName,
          result.output,
          normalizedScope,
          requestedSearchLimit,
        );
        linesRead = countLinesRead(toolName, filteredOutput);
        serializedOutput = JSON.stringify(filteredOutput);
      } catch (err: unknown) {
        toolError = err instanceof Error ? err.message : String(err);
        serializedOutput = JSON.stringify({ error: toolError });
      }

      const rawOutputTokens = estimateTokens(serializedOutput);
      const boundedOutput =
        rawOutputTokens > tracker.remainingTokens
          ? truncateToTokenBudget(serializedOutput, tracker.remainingTokens)
          : serializedOutput;
      const consumedTokens = estimateTokens(boundedOutput);
      totalTokens += consumedTokens;

      if (tracker.remainingSteps > 0) {
        tracker.recordStep(Math.min(consumedTokens, tracker.remainingTokens), toolName);
      }

      const traceStep: AgentTraceStep = {
        step: stepNum,
        tool: toolName,
        args: scopedArgs,
        summary: summarizeToolOutput(toolName, filteredOutput, toolError),
        linesRead,
        tokensUsed: consumedTokens,
        durationMs: Math.max(0, Math.round(nowMs() - stepStart)),
        modelUsed: chatResult.model || plannerModel,
        ...(toolError ? { error: toolError } : {}),
      };
      traceSteps.push(traceStep);
      emit?.({ type: 'step_complete', traceStep });

      messages.push({ role: 'assistant', content: chatResult.content });
      messages.push({
        role: 'user',
        content: `[TOOL_RESULT: ${toolName}]\n${boundedOutput}`,
      });

      if (tracker.isExhausted()) {
        break;
      }
      continue;
    }

    if (envelope.finalAnswer !== undefined) {
      draftAnswer = envelope.finalAnswer;
      finalModelUsed = chatResult.model || plannerModel;
      break;
    }

    // Checklist-only response: prompt for next action without burning tool iteration limit indefinitely
    toolIterations += 1;
    messages.push({ role: 'assistant', content: chatResult.content });
    messages.push({
      role: 'user',
      content:
        'Checklist recorded. Now call a read-only tool (`{ "tool": { "name": "...", "args": {} } }`) or provide `{ "finalAnswer": "..." }`.',
    });
  }

  // Dual-model synthesis handoff (US-3.41): when planner and synthesizer models differ and
  // evidence was gathered (via repo map or tool calls), let the stronger synthesizer craft the final answer.
  if (
    !stopped &&
    !error &&
    draftAnswer.length > 0 &&
    hasDistinctSynthesizer &&
    (toolIterations > 0 || traceSteps.length > 0)
  ) {
    messages.push({ role: 'assistant', content: JSON.stringify({ finalAnswer: draftAnswer }) });
    messages.push({
      role: 'user',
      content:
        'Using the gathered read-only tool evidence above, synthesize a thorough, accurate final answer strictly as `{ "finalAnswer": "..." }` with exact `filePath:Lstart-Lend` citations.',
    });
    const synthResult = await synthesizerProvider.chat({
      model: synthesizerModel,
      messages,
      ...(params.numCtx !== undefined ? { numCtx: params.numCtx } : {}),
      temperature: params.temperature ?? 0.1,
      format: 'json',
      ...(params.signal ? { signal: params.signal } : {}),
      onToken: (delta) => emit?.({ type: 'token', delta, phase: 'draft' }),
    });
    totalTokens += estimateTokens(synthResult.content);
    if (synthResult.aborted || params.signal?.aborted) {
      stopped = true;
    } else {
      const synthParsed = parseActionEnvelope(synthResult.content);
      if (synthParsed.ok && synthParsed.envelope.finalAnswer !== undefined) {
        draftAnswer = synthParsed.envelope.finalAnswer;
        finalModelUsed = synthResult.model || synthesizerModel;
      }
    }
  }

  // If maxSteps or evidence ceiling was reached without a finalAnswer, request one synthesis turn
  if (!stopped && !error && draftAnswer.length === 0) {
    messages.push({
      role: 'user',
      content:
        'Investigation step or evidence budget reached. Synthesize your best grounded answer now strictly as `{ "finalAnswer": "..." }` with exact `filePath:Lstart-Lend` citations from the evidence gathered.',
    });
    const synthResult = await synthesizerProvider.chat({
      model: synthesizerModel,
      messages,
      ...(params.numCtx !== undefined ? { numCtx: params.numCtx } : {}),
      temperature: params.temperature ?? 0.1,
      format: 'json',
      ...(params.signal ? { signal: params.signal } : {}),
      onToken: (delta) => emit?.({ type: 'token', delta, phase: 'draft' }),
    });
    totalTokens += estimateTokens(synthResult.content);
    if (synthResult.aborted || params.signal?.aborted) {
      stopped = true;
    } else {
      const synthParsed = parseActionEnvelope(synthResult.content);
      if (synthParsed.ok && synthParsed.envelope.finalAnswer !== undefined) {
        draftAnswer = synthParsed.envelope.finalAnswer;
        finalModelUsed = synthResult.model || synthesizerModel;
      } else {
        error = 'Agent reached investigation budget without producing a valid final answer.';
      }
    }
  }

  if (stopped) {
    return finalizeTurn();
  }

  if (error || draftAnswer.length === 0) {
    return finalizeTurn();
  }

  // Deterministic citation & AST grounding verification + max 1 targeted repair turn (when strictVerification is enabled)
  let citationHealth = verifyExplanationGrounding(draftAnswer, params.index);
  if (strictVerification && citationHealth.unverified > 0 && !params.signal?.aborted) {
    const repairFeedback = buildCitationRepairFeedback(citationHealth);
    if (repairFeedback) {
      emit?.({
        type: 'repair_start',
        reason: 'citation_verification',
        attempt: 1,
        feedback: repairFeedback,
      });

      messages.push({ role: 'assistant', content: JSON.stringify({ finalAnswer: draftAnswer }) });
      messages.push({
        role: 'user',
        content: `${repairFeedback}\nReply strictly as \`{ "finalAnswer": "..." }\`.`,
      });

      const repairResult = await synthesizerProvider.chat({
        model: synthesizerModel,
        messages,
        ...(params.numCtx !== undefined ? { numCtx: params.numCtx } : {}),
        temperature: params.temperature ?? 0.1,
        format: 'json',
        ...(params.signal ? { signal: params.signal } : {}),
        onToken: (delta) => emit?.({ type: 'token', delta, phase: 'repair' }),
      });
      totalTokens += estimateTokens(repairResult.content);

      if (repairResult.aborted || params.signal?.aborted) {
        stopped = true;
        return finalizeTurn(citationHealth);
      }

      repairedOnce = true;
      const repairedParsed = parseActionEnvelope(repairResult.content);
      if (repairedParsed.ok && repairedParsed.envelope.finalAnswer !== undefined) {
        draftAnswer = repairedParsed.envelope.finalAnswer;
        finalModelUsed = repairResult.model || synthesizerModel;
        citationHealth = verifyExplanationGrounding(draftAnswer, params.index);
      }
    }
  }

  emit?.({ type: 'citation_health', citationHealth, repairedOnce });
  return finalizeTurn(citationHealth);
}
