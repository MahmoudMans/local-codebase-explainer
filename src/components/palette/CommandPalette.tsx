import {
  Braces,
  Command,
  FileCode2,
  FolderGit2,
  GitBranch,
  PanelLeft,
  PanelRight,
  Radar,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { AGENT_PRESETS } from '@/engine/agent';
import { clampLineRange, fuzzyScore, parsePathLineQuery, scoreSearchItem } from './fuzzyMatch';
import {
  DEFAULT_COMMAND_PALETTE_ACTIONS,
  type CommandPaletteActionItem,
  type CommandPalettePresetItem,
  type CommandPaletteProps,
} from './types';

type PaletteGroupKey = 'line_jump' | 'files' | 'symbols' | 'presets' | 'repos' | 'actions';

interface PaletteOption {
  id: string;
  group: PaletteGroupKey;
  score: number;
  label: string;
  subtitle?: string;
  badge?: string;
  shortcut?: string;
  destructive?: boolean;
  icon: ReactNode;
  onExecute: () => void;
}

const GROUP_META: ReadonlyArray<{ key: PaletteGroupKey; label: string }> = [
  { key: 'line_jump', label: 'Jump to Line' },
  { key: 'files', label: 'Files' },
  { key: 'symbols', label: 'Symbols' },
  { key: 'presets', label: 'Agent Presets' },
  { key: 'repos', label: 'Cached Repos' },
  { key: 'actions', label: 'Workbench Actions' },
];

const MAX_FILES_DEFAULT = 8;
const MAX_FILES_SEARCH = 15;
const MAX_SYMBOLS_DEFAULT = 8;
const MAX_SYMBOLS_SEARCH = 20;

function iconForAction(action: CommandPaletteActionItem): ReactNode {
  if (action.id === 'purge_repo_cache') {
    return <Trash2 className="h-3.5 w-3.5 shrink-0 text-status-critical" aria-hidden="true" />;
  }
  if (action.id === 'toggle_diagram') {
    return <GitBranch className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />;
  }
  if (action.id === 'run_blast_radius') {
    return <Radar className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />;
  }
  if (action.id === 'toggle_left_sidebar') {
    return <PanelLeft className="h-3.5 w-3.5 shrink-0 text-ink-secondary" aria-hidden="true" />;
  }
  if (action.id === 'toggle_right_sidebar') {
    return <PanelRight className="h-3.5 w-3.5 shrink-0 text-ink-secondary" aria-hidden="true" />;
  }
  return <Command className="h-3.5 w-3.5 shrink-0 text-ink-secondary" aria-hidden="true" />;
}

export function CommandPalette({
  open,
  onClose,
  repoIndex,
  cachedRepos = [],
  activeRepoId = null,
  presets = AGENT_PRESETS,
  actions = DEFAULT_COMMAND_PALETTE_ACTIONS,
  onJumpToFile,
  onSelectPreset,
  onSwitchRepo,
  onRunAction,
}: CommandPaletteProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const closingFromPropRef = useRef(false);
  const onCloseRef = useRef(onClose);

  const titleId = useId();
  const listboxId = useId();
  const optionPrefix = useId();

  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (document.activeElement instanceof HTMLElement && !dialog.contains(document.activeElement)) {
        previousFocusRef.current = document.activeElement;
      }
      setQuery('');
      setActiveIndex(0);
      if (typeof dialog.showModal === 'function') {
        if (!dialog.open) {
          dialog.showModal();
        }
      } else {
        dialog.setAttribute('open', '');
      }
      inputRef.current?.focus();
    } else {
      if (typeof dialog.close === 'function') {
        if (dialog.open) {
          closingFromPropRef.current = true;
          dialog.close();
        }
      } else {
        dialog.removeAttribute('open');
      }
      if (previousFocusRef.current && previousFocusRef.current.isConnected) {
        previousFocusRef.current.focus();
        previousFocusRef.current = null;
      }
      if (document.activeElement instanceof HTMLElement && dialog.contains(document.activeElement)) {
        document.activeElement.blur();
      }
    }
  }, [open]);

  // Native cancel/close + light-dismiss fallback for browsers without closedby="any".
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = '';
      if (closingFromPropRef.current) {
        closingFromPropRef.current = false;
        return;
      }
      onCloseRef.current();
    };

    const handleCancel = (event: Event) => {
      event.preventDefault();
      onCloseRef.current();
    };

    dialog.addEventListener('close', handleClose);
    dialog.addEventListener('cancel', handleCancel);

    const supportsClosedBy =
      typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype;
    if (supportsClosedBy) {
      return () => {
        dialog.removeEventListener('close', handleClose);
        dialog.removeEventListener('cancel', handleCancel);
      };
    }

    let pressedOutside = false;
    const isOutside = (event: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };

    const handlePointerDown = (event: PointerEvent) => {
      pressedOutside = dialog.open && isOutside(event);
    };
    const handlePointerUp = (event: PointerEvent) => {
      if (pressedOutside && dialog.open && isOutside(event)) {
        onCloseRef.current();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', handlePointerDown);
    dialog.addEventListener('pointerup', handlePointerUp);
    return () => {
      dialog.removeEventListener('close', handleClose);
      dialog.removeEventListener('cancel', handleCancel);
      dialog.removeEventListener('pointerdown', handlePointerDown);
      dialog.removeEventListener('pointerup', handlePointerUp);
    };
  }, []);

  const { groupedSections, orderedOptions } = useMemo(() => {
    const trimmed = query.trim();
    const pathLine = parsePathLineQuery(trimmed);
    const allOptions: PaletteOption[] = [];

    const closeAndRun = (fn: () => void) => {
      fn();
      onClose();
    };

    const files = repoIndex ? Object.values(repoIndex.files) : [];

    // 1. Direct path:line jump options when query matches `path:line` or `path:Lstart-Lend`.
    if (pathLine && files.length > 0) {
      const matches: Array<{ file: (typeof files)[number]; score: number }> = [];
      for (const file of files) {
        const baseName = file.path.split('/').pop() ?? file.path;
        const baseScore = fuzzyScore(pathLine.pathQuery, baseName);
        const pathScore = fuzzyScore(pathLine.pathQuery, file.path);
        const best = Math.max(baseScore ?? -1, pathScore ?? -1);
        if (best >= 0) {
          matches.push({ file, score: best + (baseScore !== null ? 50 : 0) });
        }
      }
      matches.sort(
        (a, b) =>
          b.score - a.score ||
          b.file.fanIn - a.file.fanIn ||
          a.file.path.localeCompare(b.file.path),
      );
      for (const { file, score } of matches.slice(0, MAX_FILES_SEARCH)) {
        const clamped = clampLineRange(pathLine.startLine, pathLine.endLine, file.lineCount);
        const lineLabel =
          clamped.endLine !== undefined
            ? `L${clamped.startLine}-L${clamped.endLine}`
            : `L${clamped.startLine}`;
        allOptions.push({
          id: `${optionPrefix}-line-${file.path}`,
          group: 'line_jump',
          score,
          label: `${file.path}:${lineLabel}`,
          subtitle: `${file.language} · ${file.lineCount} lines · fanIn=${file.fanIn}`,
          badge: lineLabel,
          icon: <FileCode2 className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />,
          onExecute: () =>
            closeAndRun(() => onJumpToFile(file.path, clamped.startLine, clamped.endLine)),
        });
      }
    }

    // 2. Files
    if (!pathLine && files.length > 0) {
      const scoredFiles: Array<{ file: (typeof files)[number]; score: number }> = [];
      for (const file of files) {
        if (!trimmed) {
          scoredFiles.push({ file, score: file.hubScore * 100 + file.fanIn });
        } else {
          const baseName = file.path.split('/').pop() ?? file.path;
          const best = scoreSearchItem(trimmed, [baseName, file.path], file.language);
          if (best !== null) {
            scoredFiles.push({ file, score: best });
          }
        }
      }
      scoredFiles.sort(
        (a, b) =>
          b.score - a.score ||
          b.file.fanIn - a.file.fanIn ||
          a.file.path.localeCompare(b.file.path),
      );
      const limit = trimmed ? MAX_FILES_SEARCH : MAX_FILES_DEFAULT;
      for (const { file, score } of scoredFiles.slice(0, limit)) {
        allOptions.push({
          id: `${optionPrefix}-file-${file.path}`,
          group: 'files',
          score,
          label: file.path,
          subtitle: `${file.language} · fanIn=${file.fanIn}`,
          badge: file.language,
          icon: <FileCode2 className="h-3.5 w-3.5 shrink-0 text-ink-secondary" aria-hidden="true" />,
          onExecute: () => closeAndRun(() => onJumpToFile(file.path, 1, undefined)),
        });
      }
    }

    // 3. AST Symbols
    if (!pathLine && repoIndex) {
      const symbolList = Object.values(repoIndex.symbols);
      const scoredSymbols: Array<{ sym: (typeof symbolList)[number]; score: number }> = [];
      for (const sym of symbolList) {
        if (!trimmed) {
          if (sym.exported || sym.kind === 'route') {
            scoredSymbols.push({ sym, score: sym.cyclomaticComplexity });
          }
        } else {
          const best = scoreSearchItem(trimmed, [sym.name], `${sym.kind} ${sym.filePath}`);
          if (best !== null) {
            scoredSymbols.push({ sym, score: best + 25 });
          }
        }
      }
      scoredSymbols.sort(
        (a, b) =>
          b.score - a.score ||
          a.sym.name.localeCompare(b.sym.name) ||
          a.sym.startLine - b.sym.startLine,
      );
      const limit = trimmed ? MAX_SYMBOLS_SEARCH : MAX_SYMBOLS_DEFAULT;
      for (const { sym, score } of scoredSymbols.slice(0, limit)) {
        allOptions.push({
          id: `${optionPrefix}-sym-${sym.id}`,
          group: 'symbols',
          score,
          label: sym.name,
          subtitle: `${sym.filePath}:${sym.startLine}`,
          badge: sym.kind,
          icon: <Braces className="h-3.5 w-3.5 shrink-0 text-status-verified" aria-hidden="true" />,
          onExecute: () => closeAndRun(() => onJumpToFile(sym.filePath, sym.startLine, sym.endLine)),
        });
      }
    }

    // 4. 6 Agent Presets
    if (!pathLine) {
      const scoredPresets: Array<{ preset: CommandPalettePresetItem; score: number }> = [];
      for (const preset of presets) {
        if (!trimmed) {
          scoredPresets.push({ preset, score: 0 });
        } else {
          const best = scoreSearchItem(
            trimmed,
            [preset.label, preset.shortLabel ?? '', preset.id],
            preset.description,
          );
          if (best !== null) scoredPresets.push({ preset, score: best });
        }
      }
      scoredPresets.sort((a, b) => b.score - a.score);
      for (const { preset, score } of scoredPresets) {
        allOptions.push({
          id: `${optionPrefix}-preset-${preset.id}`,
          group: 'presets',
          score,
          label: preset.label,
          subtitle: preset.description,
          badge: 'preset',
          icon: <Sparkles className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />,
          onExecute: () => closeAndRun(() => onSelectPreset?.(preset)),
        });
      }
    }

    // 5. Cached Repos
    if (!pathLine && cachedRepos.length > 0) {
      const scoredRepos: Array<{ repo: (typeof cachedRepos)[number]; score: number }> = [];
      for (const repo of cachedRepos) {
        if (!trimmed) {
          scoredRepos.push({ repo, score: repo.indexedAt });
        } else {
          const best = scoreSearchItem(trimmed, [repo.name, repo.repoId]);
          if (best !== null) scoredRepos.push({ repo, score: best });
        }
      }
      scoredRepos.sort((a, b) => b.score - a.score);
      for (const { repo, score } of scoredRepos) {
        const isActive = repo.repoId === activeRepoId;
        allOptions.push({
          id: `${optionPrefix}-repo-${repo.repoId}`,
          group: 'repos',
          score,
          label: repo.name,
          subtitle: `${repo.totalFiles} files · ${repo.findingCount} findings`,
          badge: isActive ? 'active' : 'switch',
          icon: <FolderGit2 className="h-3.5 w-3.5 shrink-0 text-ink-secondary" aria-hidden="true" />,
          onExecute: () => closeAndRun(() => onSwitchRepo?.(repo.repoId)),
        });
      }
    }

    // 6. Workbench Actions
    if (!pathLine) {
      const scoredActions: Array<{ action: CommandPaletteActionItem; score: number }> = [];
      for (const action of actions) {
        if (!trimmed) {
          scoredActions.push({ action, score: 0 });
        } else {
          const best = scoreSearchItem(
            trimmed,
            [action.label, ...(action.keywords ?? [])],
            action.description,
          );
          if (best !== null) scoredActions.push({ action, score: best });
        }
      }
      scoredActions.sort((a, b) => b.score - a.score);
      for (const { action, score } of scoredActions) {
        allOptions.push({
          id: `${optionPrefix}-action-${action.id}`,
          group: 'actions',
          score,
          label: action.label,
          ...(action.description ? { subtitle: action.description } : {}),
          ...(action.shortcut ? { shortcut: action.shortcut } : {}),
          ...(action.destructive ? { destructive: true } : {}),
          icon: iconForAction(action),
          onExecute: () => closeAndRun(() => onRunAction?.(action.id)),
        });
      }
    }

    const rawSections = GROUP_META.map((meta) => {
      const opts = allOptions.filter((opt) => opt.group === meta.key);
      const maxScore = opts.reduce((max, opt) => Math.max(max, opt.score), -Infinity);
      return { key: meta.key, label: meta.label, opts, maxScore };
    }).filter((section) => section.opts.length > 0);

    if (trimmed && !pathLine) {
      rawSections.sort((a, b) => b.maxScore - a.maxScore);
    }

    const flattened: PaletteOption[] = [];
    const sections = rawSections.map((section) => ({
      key: section.key,
      label: section.label,
      items: section.opts.map((option) => {
        const index = flattened.length;
        flattened.push(option);
        return { option, index };
      }),
    }));

    return { groupedSections: sections, orderedOptions: flattened };
  }, [
    actions,
    activeRepoId,
    cachedRepos,
    onClose,
    onJumpToFile,
    onRunAction,
    onSelectPreset,
    onSwitchRepo,
    optionPrefix,
    presets,
    query,
    repoIndex,
  ]);

  const safeActiveIndex =
    orderedOptions.length > 0 ? Math.min(activeIndex, orderedOptions.length - 1) : -1;
  const activeOption = safeActiveIndex >= 0 ? orderedOptions[safeActiveIndex] : undefined;

  useEffect(() => {
    if (!open || !activeOption) return;
    const el = document.getElementById(activeOption.id);
    el?.scrollIntoView?.({ block: 'nearest' });
  }, [activeOption, open]);

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!open) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }

    if (orderedOptions.length === 0) return;

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % orderedOptions.length);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((prev) => (prev - 1 + orderedOptions.length) % orderedOptions.length);
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      setActiveIndex(0);
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      setActiveIndex(orderedOptions.length - 1);
      return;
    }
    if (event.key === 'Enter' && activeOption) {
      event.preventDefault();
      activeOption.onExecute();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="mx-auto mt-16 w-full max-w-xl flex-col overflow-hidden rounded-md border border-border-subtle bg-bg-surface p-0 text-ink-primary overscroll-contain open:flex backdrop:overflow-hidden backdrop:bg-bg-canvas/75 backdrop:backdrop-blur-[2px]"
    >
      <h2 id={titleId} className="sr-only">
        Quick Jump Command Palette
      </h2>

      {/* Search input header */}
      <div className="flex items-center gap-2 border-b border-border-subtle bg-bg-surface px-3 py-2.5">
        <Search className="h-4 w-4 shrink-0 text-ink-secondary" aria-hidden="true" />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-label="Quick jump files, symbols, presets, repos, or actions"
          aria-expanded="true"
          aria-autocomplete="list"
          aria-controls={listboxId}
          {...(activeOption ? { 'aria-activedescendant': activeOption.id } : {})}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={handleKeyDown}
          placeholder="Jump to file, symbol, path:line (e.g. jwt.ts:40), preset, or action…"
          className="h-7 min-w-0 flex-1 bg-transparent font-mono text-xs text-ink-primary placeholder:font-sans placeholder:text-ink-secondary focus:outline-none"
        />
        <button
          type="button"
          onClick={onClose}
          aria-label="Close command palette"
          className="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded border border-border-subtle bg-bg-elevated text-ink-secondary hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-accent"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      {/* Results listbox */}
      <div
        id={listboxId}
        role="listbox"
        aria-label="Command palette results"
        className="max-h-96 overflow-y-auto p-1.5"
      >
        {groupedSections.length === 0 ? (
          <p className="px-3 py-8 text-center text-xs text-ink-secondary">
            No matching files, symbols, presets, or actions for &ldquo;{query}&rdquo;.
          </p>
        ) : (
          groupedSections.map((section) => {
            const headingId = `${optionPrefix}-group-${section.key}`;
            return (
              <div
                key={section.key}
                role="group"
                aria-labelledby={headingId}
                className="mb-1.5 last:mb-0"
              >
                <div
                  id={headingId}
                  className="px-2 py-1 text-[10px] font-semibold tracking-wider text-ink-secondary uppercase"
                >
                  {section.label}
                </div>
                <div className="space-y-0.5">
                  {section.items.map(({ option, index }) => {
                    const isSelected = index === safeActiveIndex;
                    return (
                      <div
                        key={option.id}
                        id={option.id}
                        role="option"
                        aria-selected={isSelected}
                        onMouseMove={() => setActiveIndex(index)}
                        onClick={() => option.onExecute()}
                        className={`flex cursor-pointer items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-xs ${
                          isSelected
                            ? 'border-accent/60 bg-bg-elevated text-ink-primary outline-2 outline-offset-[-2px] outline-accent/70'
                            : 'border-transparent text-ink-primary hover:bg-bg-elevated/70'
                        }`}
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          {option.icon}
                          <div className="min-w-0 flex-1">
                            <div
                              className={`truncate font-mono text-[11px] font-medium ${
                                option.destructive ? 'text-status-critical' : 'text-ink-primary'
                              }`}
                            >
                              {option.label}
                            </div>
                            {option.subtitle && (
                              <div className="truncate text-[10px] text-ink-secondary tabular-nums">
                                {option.subtitle}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {option.badge && (
                            <span
                              className={`rounded border px-1 py-0.5 font-mono text-[9px] uppercase tabular-nums ${
                                option.destructive
                                  ? 'border-status-critical/40 bg-status-critical/10 text-status-critical'
                                  : 'border-border-subtle bg-bg-canvas text-ink-secondary'
                              }`}
                            >
                              {option.badge}
                            </span>
                          )}
                          {option.shortcut && (
                            <kbd className="rounded border border-border-subtle bg-bg-canvas px-1 py-0.5 font-mono text-[10px] text-ink-secondary">
                              {option.shortcut}
                            </kbd>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Footer keyboard hints */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border-subtle bg-bg-canvas px-3 py-1.5 text-[10px] text-ink-secondary">
        <div className="flex items-center gap-2.5 font-mono">
          <span>
            <kbd className="rounded border border-border-subtle bg-bg-surface px-1 py-0.5">↑↓</kbd>{' '}
            navigate
          </span>
          <span>
            <kbd className="rounded border border-border-subtle bg-bg-surface px-1 py-0.5">↵</kbd>{' '}
            jump / run
          </span>
          <span>
            <kbd className="rounded border border-border-subtle bg-bg-surface px-1 py-0.5">esc</kbd>{' '}
            close
          </span>
        </div>
        <span className="font-mono tabular-nums">
          {orderedOptions.length} {orderedOptions.length === 1 ? 'result' : 'results'}
        </span>
      </div>
    </dialog>
  );
}
