import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ChevronDown,
  Flame,
  GitBranch,
  MessageSquarePlus,
  Pin,
  Route,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { getTokenMeterState } from '@/engine/llm/webllm';
import type { RepoIndex, VerifiedCitation } from '@/types';
import { AgentAnswerRenderer } from './AgentAnswerRenderer';
import { CitationHealthStrip } from './CitationHealthStrip';
import {
  buildCitationDomKey,
  extractStreamingDisplayText,
  formatDurationMs,
} from './citationUtils';
import { buildContextualStarters, type ContextualStarter } from './starterUtils';
import { ToolTracePanel } from './ToolTracePanel';
import { DEFAULT_AGENT_PRESETS } from './types';
import type { AgentPreset, AgentThread, AgentTurn, GetSnippetLinesFn } from './types';

export interface AgentWorkbenchProps {
  threads: readonly AgentThread[];
  activeThreadId: string | null;
  repoName?: string;
  repoIndex?: RepoIndex | null;
  scopePath?: string | null;
  isRunning?: boolean;
  presets?: readonly AgentPreset[];
  activeModelLabel?: string;
  tokensUsed?: number;
  maxEvidenceTokens?: number;
  getSnippetLines?: GetSnippetLinesFn;
  onSelectThread: (threadId: string) => void;
  onCreateThread: () => void;
  onDeleteThread?: (threadId: string) => void;
  onSendPrompt: (
    prompt: string,
    options?: { presetId?: AgentPreset['id']; scopePath?: string },
  ) => void;
  onStopGeneration?: () => void;
  onClearScope?: () => void;
  onJumpToCitation?: (citation: VerifiedCitation) => void;
}

interface AssistantTurnCardProps {
  turn: AgentTurn;
  isStreaming: boolean;
  getSnippetLines?: GetSnippetLinesFn;
  onJumpToCitation?: (citation: VerifiedCitation) => void;
}

const STARTER_ICONS: Record<ContextualStarter['kind'], typeof Route> = {
  route: Route,
  cycle: GitBranch,
  finding: ShieldAlert,
  hotspot: Flame,
};

function AssistantTurnCard({
  turn,
  isStreaming,
  getSnippetLines,
  onJumpToCitation,
}: AssistantTurnCardProps) {
  const cardRef = useRef<HTMLElement>(null);
  const streamingView = extractStreamingDisplayText(turn.content, isStreaming);

  const handleFocusCitation = (citation: VerifiedCitation) => {
    const key = buildCitationDomKey(citation);
    const buttons = cardRef.current?.querySelectorAll<HTMLButtonElement>('[data-citation-key]') ?? [];
    for (const button of buttons) {
      if (button.dataset.citationKey === key) {
        if (typeof button.scrollIntoView === 'function') {
          button.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        button.focus();
        return;
      }
    }
    onJumpToCitation?.(citation);
  };

  return (
    <article
      ref={cardRef}
      className="space-y-2.5 rounded-md border border-border-subtle bg-bg-surface p-3"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-ink-secondary">
        <div className="flex flex-wrap items-center gap-1.5">
          <Sparkles className="h-3 w-3 text-accent" aria-hidden="true" />
          <span className="font-semibold tracking-wide text-ink-primary uppercase">Agent</span>
          {turn.modelUsed && (
            <span
              data-testid="turn-model-badge"
              className="rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary"
            >
              {turn.modelUsed}
            </span>
          )}
          {turn.presetId && (
            <span className="rounded border border-border-subtle bg-bg-elevated px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary">
              {turn.presetId}
            </span>
          )}
          {turn.scopePath && (
            <span className="rounded border border-accent/40 bg-accent/10 px-1.5 py-0.5 font-mono text-[10px] text-accent">
              {turn.scopePath}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 font-mono tabular-nums">
          {isStreaming && (
            <span className="inline-flex items-center gap-1 text-accent">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" aria-hidden="true" />
              Streaming…
            </span>
          )}
          {turn.stopped && (
            <span className="rounded border border-status-repaired/40 bg-status-repaired/10 px-1.5 py-0.5 text-status-repaired">
              Stopped
            </span>
          )}
          {typeof turn.totalTokens === 'number' && (
            <span>{turn.totalTokens.toLocaleString()} tok</span>
          )}
          {typeof turn.durationMs === 'number' && (
            <span>{formatDurationMs(turn.durationMs)}</span>
          )}
        </div>
      </header>

      {turn.citationHealth && (
        <CitationHealthStrip
          summary={turn.citationHealth}
          onFocusCitation={handleFocusCitation}
        />
      )}

      {(turn.traceSteps.length > 0 || (turn.checklist && turn.checklist.length > 0) || isStreaming) && (
        <ToolTracePanel
          traceSteps={turn.traceSteps}
          checklist={turn.checklist}
          totalTokens={turn.totalTokens}
          durationMs={turn.durationMs}
          repairedOnce={turn.repairedOnce}
          isStreaming={isStreaming}
        />
      )}

      {streamingView.displayText ? (
        <AgentAnswerRenderer
          content={streamingView.displayText}
          citationHealth={turn.citationHealth}
          disableCitations={isStreaming && !turn.citationHealth}
          getSnippetLines={getSnippetLines}
          onJumpToCitation={onJumpToCitation}
        />
      ) : (
        isStreaming &&
        streamingView.isStructuredEnvelope && (
          <p className="m-0 inline-flex items-center gap-1.5 rounded border border-border-subtle bg-bg-elevated px-2.5 py-1.5 text-[11px] text-ink-secondary">
            <span
              className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent motion-reduce:animate-none"
              aria-hidden="true"
            />
            <span>Investigating codebase &amp; verifying symbols…</span>
          </p>
        )
      )}

      {turn.error && (
        <div
          role="alert"
          className="flex items-start gap-1.5 rounded border border-status-critical/40 bg-status-critical/10 px-2.5 py-2 text-[11px] text-status-critical"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{turn.error}</span>
        </div>
      )}
    </article>
  );
}

export function AgentWorkbench({
  threads,
  activeThreadId,
  repoName,
  repoIndex,
  scopePath,
  isRunning = false,
  presets = DEFAULT_AGENT_PRESETS,
  activeModelLabel,
  tokensUsed,
  maxEvidenceTokens,
  getSnippetLines,
  onSelectThread,
  onCreateThread,
  onDeleteThread,
  onSendPrompt,
  onStopGeneration,
  onClearScope,
  onJumpToCitation,
}: AgentWorkbenchProps) {
  const [draft, setDraft] = useState('');
  const [presetsOpen, setPresetsOpen] = useState(false);
  const presetsWrapRef = useRef<HTMLDivElement>(null);
  const presetsTriggerRef = useRef<HTMLButtonElement>(null);
  const presetsMenuRef = useRef<HTMLDivElement>(null);

  const threadSelectId = useId();
  const composerId = useId();
  const presetsTriggerId = useId();
  const presetsMenuId = useId();

  const activeThread = useMemo(
    () => threads.find((thread) => thread.id === activeThreadId) ?? threads[0] ?? null,
    [activeThreadId, threads],
  );

  const hasTurns = Boolean(activeThread && activeThread.turns.length > 0);
  const lastTurnId = activeThread?.turns[activeThread.turns.length - 1]?.id ?? null;

  const contextualStarters = useMemo(
    () => (hasTurns ? [] : buildContextualStarters(repoIndex)),
    [hasTurns, repoIndex],
  );

  const tokenMeter = useMemo(() => {
    if (maxEvidenceTokens === undefined || maxEvidenceTokens <= 0) {
      return null;
    }
    const safeUsed =
      typeof tokensUsed === 'number' && Number.isFinite(tokensUsed)
        ? Math.max(0, Math.round(tokensUsed))
        : 0;
    return {
      used: safeUsed,
      max: maxEvidenceTokens,
      state: getTokenMeterState(safeUsed, maxEvidenceTokens),
    };
  }, [maxEvidenceTokens, tokensUsed]);

  const showTokenMeter = tokenMeter !== null && (isRunning || tokenMeter.used > 0);

  useEffect(() => {
    if (!hasTurns && presetsOpen) {
      setPresetsOpen(false);
    }
  }, [hasTurns, presetsOpen]);

  useEffect(() => {
    if (!presetsOpen) {
      return;
    }
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && !presetsWrapRef.current?.contains(target)) {
        setPresetsOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setPresetsOpen(false);
        presetsTriggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [presetsOpen]);

  const focusMenuItem = (index: number) => {
    const items = presetsMenuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)');
    if (!items || items.length === 0) {
      return;
    }
    const normalized = ((index % items.length) + items.length) % items.length;
    items[normalized]?.focus();
  };

  const submitDraft = () => {
    const trimmed = draft.trim();
    if (!trimmed || isRunning) {
      return;
    }
    const options = scopePath ? { scopePath } : {};
    onSendPrompt(trimmed, options);
    setDraft('');
  };

  const handlePresetClick = (preset: AgentPreset) => {
    setPresetsOpen(false);
    if (isRunning) {
      return;
    }
    onSendPrompt(preset.prompt, {
      presetId: preset.id,
      ...(scopePath ? { scopePath } : {}),
    });
  };

  const handleStarterClick = (starter: ContextualStarter) => {
    if (isRunning) {
      return;
    }
    onSendPrompt(starter.prompt, {
      scopePath: scopePath ?? starter.scopePath,
    });
  };

  return (
    <div
      role="region"
      aria-label="Agent workbench"
      className="flex h-full min-h-0 flex-col bg-bg-canvas text-ink-primary"
    >
      {/* Multi-thread switcher bar */}
      <div className="flex items-center gap-1.5 border-b border-border-subtle bg-bg-surface px-2.5 py-2">
        <label htmlFor={threadSelectId} className="sr-only">
          Conversation thread
        </label>
        <select
          id={threadSelectId}
          value={activeThread?.id ?? ''}
          onChange={(event) => {
            if (event.target.value) {
              onSelectThread(event.target.value);
            }
          }}
          disabled={threads.length === 0}
          className="min-w-0 flex-1 rounded border border-border-subtle bg-bg-elevated px-2 py-1 text-xs text-ink-primary focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60"
        >
          {threads.length === 0 ? (
            <option value="">No threads yet</option>
          ) : (
            threads.map((thread) => (
              <option key={thread.id} value={thread.id}>
                {thread.title}
              </option>
            ))
          )}
        </select>

        <button
          type="button"
          onClick={onCreateThread}
          aria-label="New thread"
          title="New thread"
          className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded border border-border-subtle bg-bg-elevated text-ink-secondary hover:bg-bg-canvas hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-accent"
        >
          <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
        </button>

        {onDeleteThread && activeThread && (
          <button
            type="button"
            onClick={() => onDeleteThread(activeThread.id)}
            aria-label="Delete thread"
            title="Delete active thread"
            className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded border border-border-subtle bg-bg-elevated text-ink-secondary hover:border-status-critical/50 hover:text-status-critical focus-visible:outline-2 focus-visible:outline-accent"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Presets (empty thread only) & active scope pin */}
      {(!hasTurns || scopePath) && (
        <div className="space-y-2 border-b border-border-subtle bg-bg-surface px-2.5 py-2">
          {!hasTurns && (
            <div
              role="group"
              aria-label="Investigation presets"
              className="flex flex-wrap gap-1"
            >
              {presets.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  disabled={isRunning}
                  title={preset.description}
                  onClick={() => handlePresetClick(preset)}
                  className="cursor-pointer rounded border border-border-subtle bg-bg-elevated px-2 py-0.5 text-[11px] font-medium text-ink-primary hover:border-accent/60 hover:text-accent focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          )}

          {scopePath && (
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex min-w-0 items-center gap-1 rounded border border-accent/40 bg-accent/10 px-2 py-0.5 font-mono text-[11px] text-accent">
                <Pin className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="truncate">Scoped to: {scopePath}</span>
                {onClearScope && (
                  <button
                    type="button"
                    onClick={onClearScope}
                    aria-label="Clear scope pin"
                    className="ml-0.5 inline-flex cursor-pointer items-center rounded p-0.5 text-accent hover:bg-accent/20 focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                )}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Status announcement (low noise — only transitions, never every token) */}
      <div role="status" aria-live="polite" className="sr-only">
        {isRunning ? 'Agent investigation running' : ''}
      </div>

      {/* Scrollable conversation timeline */}
      <div
        aria-label="Agent conversation"
        className="flex-1 space-y-2.5 overflow-y-auto p-2.5"
      >
        {!hasTurns ? (
          <div className="space-y-3 rounded-md border border-dashed border-border-subtle bg-bg-surface p-4">
            <div className="text-center">
              <p className="m-0 text-xs font-medium text-ink-primary">
                {repoName ? `Ask about ${repoName}` : 'Ask about this repository'}
              </p>
              <p className="m-0 mt-1 text-[11px] leading-relaxed text-ink-secondary">
                {contextualStarters.length > 0
                  ? 'Start from a grounded prompt below or pick a preset above. Every citation is verified against the AST index.'
                  : 'Pick one of the 6 presets above or ask a targeted question. Every file path and line range is verified deterministically against the AST index.'}
              </p>
            </div>

            {contextualStarters.length > 0 && (
              <div
                role="group"
                aria-label="Suggested prompts for this repository"
                className="flex flex-col gap-1.5"
              >
                {contextualStarters.map((starter) => {
                  const Icon = STARTER_ICONS[starter.kind];
                  return (
                    <button
                      key={starter.id}
                      type="button"
                      disabled={isRunning}
                      onClick={() => handleStarterClick(starter)}
                      className="flex w-full cursor-pointer items-start gap-2 rounded-md border border-border-subtle bg-bg-elevated px-2.5 py-2 text-left text-[11px] text-ink-primary transition-colors hover:border-accent hover:text-accent focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium">{starter.label}</span>
                        <span className="mt-0.5 block truncate font-mono text-[10px] text-ink-secondary">
                          {starter.scopePath}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          activeThread?.turns.map((turn) => {
            if (turn.role === 'user') {
              return (
                <article
                  key={turn.id}
                  className="rounded-md border border-border-subtle bg-bg-elevated px-3 py-2 text-xs"
                >
                  <div className="mb-1 flex flex-wrap items-center gap-1.5 text-[10px] text-ink-secondary">
                    <span className="font-semibold tracking-wide text-ink-primary uppercase">You</span>
                    {turn.scopePath && (
                      <span className="rounded border border-border-subtle bg-bg-surface px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary">
                        {turn.scopePath}
                      </span>
                    )}
                  </div>
                  <p className="m-0 whitespace-pre-wrap break-words leading-relaxed text-ink-primary">
                    {turn.content}
                  </p>
                </article>
              );
            }

            return (
              <AssistantTurnCard
                key={turn.id}
                turn={turn}
                isStreaming={isRunning && turn.id === lastTurnId}
                getSnippetLines={getSnippetLines}
                onJumpToCitation={onJumpToCitation}
              />
            );
          })
        )}
      </div>

      {/* Composer */}
      <div className="border-t border-border-subtle bg-bg-surface p-2.5">
        {showTokenMeter && tokenMeter && (
          <div
            data-testid="agent-token-meter"
            className="ce-float-in mb-2 space-y-1 rounded-md border border-border-subtle bg-bg-canvas px-2 py-1.5"
          >
            <div className="flex items-center justify-between gap-2 text-[10px]">
              <span className="font-mono text-ink-secondary tabular-nums">
                {tokenMeter.used.toLocaleString()} / {tokenMeter.max.toLocaleString()} tok (
                {tokenMeter.state.percent}%)
              </span>
              {tokenMeter.state.level === 'ceiling' ? (
                <span
                  role="alert"
                  className="inline-flex items-center gap-1 rounded border border-status-critical/40 bg-status-critical/10 px-1.5 py-0.5 font-medium text-status-critical"
                >
                  <ShieldAlert className="h-2.5 w-2.5" aria-hidden="true" />
                  Budget ceiling reached
                </span>
              ) : tokenMeter.state.level === 'warning' ? (
                <span
                  role="status"
                  className="inline-flex items-center gap-1 rounded border border-status-repaired/40 bg-status-repaired/10 px-1.5 py-0.5 font-medium text-status-repaired"
                >
                  <AlertTriangle className="h-2.5 w-2.5" aria-hidden="true" />
                  Approaching ceiling
                </span>
              ) : null}
            </div>
            <div
              role="progressbar"
              aria-label="Evidence token budget"
              aria-valuemin={0}
              aria-valuemax={tokenMeter.max}
              aria-valuenow={Math.min(tokenMeter.used, tokenMeter.max)}
              className="h-1 w-full overflow-hidden rounded bg-bg-elevated"
            >
              <div
                className={`h-full transition-[width] duration-150 ${
                  tokenMeter.state.level === 'ceiling'
                    ? 'bg-status-critical'
                    : tokenMeter.state.level === 'warning'
                      ? 'bg-status-repaired'
                      : 'bg-status-verified'
                }`}
                style={{ width: `${tokenMeter.state.percent}%` }}
              />
            </div>
          </div>
        )}

        <label htmlFor={composerId} className="sr-only">
          Ask the codebase agent
        </label>
        <textarea
          id={composerId}
          rows={2}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key === 'Enter' &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              submitDraft();
            }
          }}
          placeholder={
            scopePath
              ? `Ask scoped to ${scopePath}…`
              : 'Ask how a flow works, trace callers, or audit a file…'
          }
          className="w-full resize-none rounded-md border border-border-subtle bg-bg-canvas px-2.5 py-1.5 text-xs text-ink-primary placeholder:text-ink-secondary focus-visible:outline-2 focus-visible:outline-accent"
        />

        <div className="mt-1.5 flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2 text-[10px] text-ink-secondary">
            {hasTurns && (
              <div ref={presetsWrapRef} className="relative shrink-0">
                <button
                  ref={presetsTriggerRef}
                  id={presetsTriggerId}
                  type="button"
                  disabled={isRunning}
                  aria-haspopup="menu"
                  aria-expanded={presetsOpen}
                  aria-controls={presetsOpen ? presetsMenuId : undefined}
                  onClick={() => setPresetsOpen((prev) => !prev)}
                  onKeyDown={(event) => {
                    if (event.key === 'ArrowDown') {
                      event.preventDefault();
                      setPresetsOpen(true);
                      window.requestAnimationFrame(() => focusMenuItem(0));
                    }
                  }}
                  className="inline-flex cursor-pointer items-center gap-1 rounded border border-border-subtle bg-bg-elevated px-2 py-0.5 text-[11px] font-medium text-ink-primary hover:border-accent hover:text-accent focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span>Presets</span>
                  <ChevronDown className="h-3 w-3" aria-hidden="true" />
                </button>

                {presetsOpen && (
                  <div
                    ref={presetsMenuRef}
                    id={presetsMenuId}
                    role="menu"
                    aria-labelledby={presetsTriggerId}
                    onKeyDown={(event) => {
                      const items = Array.from(
                        event.currentTarget.querySelectorAll<HTMLButtonElement>(
                          '[role="menuitem"]:not(:disabled)',
                        ),
                      );
                      const currentIdx = items.indexOf(document.activeElement as HTMLButtonElement);
                      if (event.key === 'ArrowDown') {
                        event.preventDefault();
                        focusMenuItem(currentIdx + 1);
                      } else if (event.key === 'ArrowUp') {
                        event.preventDefault();
                        focusMenuItem(currentIdx <= 0 ? items.length - 1 : currentIdx - 1);
                      } else if (event.key === 'Home') {
                        event.preventDefault();
                        focusMenuItem(0);
                      } else if (event.key === 'End') {
                        event.preventDefault();
                        focusMenuItem(items.length - 1);
                      }
                    }}
                    className="ce-popover-surface ce-float-in absolute bottom-full left-0 z-30 mb-1.5 w-60 rounded-md p-1"
                  >
                    {presets.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        role="menuitem"
                        disabled={isRunning}
                        onClick={() => handlePresetClick(preset)}
                        className="flex w-full cursor-pointer flex-col items-start gap-0.5 rounded px-2 py-1.5 text-left text-[11px] text-ink-primary hover:bg-bg-canvas hover:text-accent focus-visible:bg-bg-canvas focus-visible:text-accent focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <span className="font-medium">{preset.label}</span>
                        <span className="text-[10px] leading-snug text-ink-secondary">
                          {preset.description}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <span className="min-w-0 truncate">
              {activeModelLabel ? (
                <span className="font-mono">{activeModelLabel}</span>
              ) : (
                <span>Enter to send • Shift+Enter newline</span>
              )}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {isRunning && onStopGeneration && (
              <button
                type="button"
                aria-label="Stop generation"
                onClick={onStopGeneration}
                className="inline-flex cursor-pointer items-center gap-1 rounded border border-status-critical/50 bg-status-critical/10 px-2.5 py-1 text-[11px] font-medium text-status-critical hover:bg-status-critical/20 focus-visible:outline-2 focus-visible:outline-accent"
              >
                <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                Stop
              </button>
            )}
            <button
              type="button"
              onClick={submitDraft}
              disabled={isRunning || !draft.trim()}
              className="inline-flex cursor-pointer items-center gap-1 rounded border border-accent bg-accent px-2.5 py-1 text-[11px] font-medium text-bg-canvas hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Send className="h-3 w-3" aria-hidden="true" />
              Send
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
