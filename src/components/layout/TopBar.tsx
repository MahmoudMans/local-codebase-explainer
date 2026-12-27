import {
  Activity,
  ChevronDown,
  Cpu,
  Download,
  FolderGit2,
  FolderPlus,
  Moon,
  PlayCircle,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Trash2,
} from 'lucide-react';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import type { RuntimeMode } from '@/types';
import type { ConnectionStatusDot, TopBarProps } from './types';

interface PrivacyMeta {
  label: string;
  textClass: string;
  icon: ReactNode;
}

const PRIVACY_META: Record<RuntimeMode, PrivacyMeta> = {
  webllm: {
    label: 'In-Browser Only',
    textClass: 'text-status-verified',
    icon: <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
  },
  ollama: {
    label: 'Localhost Ollama',
    textClass: 'text-status-repaired',
    icon: <Cpu className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
  },
  replay: {
    label: 'Static Replay',
    textClass: 'text-ink-secondary',
    icon: <PlayCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
  },
};

const MODE_LABELS: Record<RuntimeMode, string> = {
  ollama: 'Localhost Ollama',
  webllm: 'Browser WebLLM',
  replay: 'Static Replay',
};

const MODE_SHORT_LABELS: Record<RuntimeMode, string> = {
  ollama: 'Ollama',
  webllm: 'WebLLM',
  replay: 'Replay',
};

const CONNECTION_META: Record<ConnectionStatusDot, { dotClass: string; label: string }> = {
  connected: { dotClass: 'bg-status-verified', label: 'Connected' },
  cors_blocked: { dotClass: 'bg-status-repaired', label: 'CORS blocked' },
  mixed_content_blocked: {
    dotClass: 'bg-status-repaired',
    label: 'HTTPS mixed-content blocked',
  },
  checking: { dotClass: 'bg-status-repaired', label: 'Checking connection' },
  not_running: { dotClass: 'bg-status-critical', label: 'Ollama offline' },
};

function handleMenuKeyDown(
  event: KeyboardEvent<HTMLDivElement>,
  onClose: () => void,
  triggerRef: React.RefObject<HTMLButtonElement | null>,
) {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    onClose();
    triggerRef.current?.focus();
    return;
  }

  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
    return;
  }

  const items = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>(
      'button[role^="menuitem"]:not(:disabled)',
    ),
  );
  if (items.length === 0) {
    return;
  }

  const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);
  let nextIndex = 0;
  if (event.key === 'Home') {
    nextIndex = 0;
  } else if (event.key === 'End') {
    nextIndex = items.length - 1;
  } else if (event.key === 'ArrowDown') {
    nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % items.length;
  } else if (event.key === 'ArrowUp') {
    nextIndex = currentIndex < 0 ? items.length - 1 : (currentIndex - 1 + items.length) % items.length;
  }

  event.preventDefault();
  items[nextIndex]?.focus();
}

export function TopBar({
  repos,
  activeRepoId,
  activeRepoName,
  onSelectRepo,
  onOpenImport,
  onResyncFolder,
  onPurgeCache,
  runtimeMode,
  activeModel,
  availableModels = [],
  onSelectMode,
  onSelectModel,
  connectionStatus = 'not_running',
  onOpenReplay,
  onOpenDiagnostics,
  onOpenExport,
  onOpenSettings,
  theme,
  onToggleTheme,
  onOpenQuickJump,
}: TopBarProps) {
  const [openMenu, setOpenMenu] = useState<'repo' | 'mode' | null>(null);
  const repoTriggerRef = useRef<HTMLButtonElement | null>(null);
  const modeTriggerRef = useRef<HTMLButtonElement | null>(null);
  const repoContainerRef = useRef<HTMLDivElement | null>(null);
  const modeContainerRef = useRef<HTMLDivElement | null>(null);
  const focusFirstMenuItemRef = useRef<'repo' | 'mode' | null>(null);
  const repoMenuId = useId();
  const modeMenuId = useId();

  useEffect(() => {
    if (!openMenu) {
      return;
    }

    if (focusFirstMenuItemRef.current === openMenu) {
      focusFirstMenuItemRef.current = null;
      const menuEl = document.getElementById(openMenu === 'repo' ? repoMenuId : modeMenuId);
      const firstItem = menuEl?.querySelector<HTMLButtonElement>(
        'button[role^="menuitem"]:not(:disabled)',
      );
      firstItem?.focus();
    }

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      const container = openMenu === 'repo' ? repoContainerRef.current : modeContainerRef.current;
      if (container && !container.contains(target)) {
        setOpenMenu(null);
      }
    };

    const handleFocusIn = (event: FocusEvent) => {
      const target = event.target as Node;
      const container = openMenu === 'repo' ? repoContainerRef.current : modeContainerRef.current;
      if (container && !container.contains(target)) {
        setOpenMenu(null);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('focusin', handleFocusIn);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('focusin', handleFocusIn);
    };
  }, [modeMenuId, openMenu, repoMenuId]);

  const handleTriggerKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    menu: 'repo' | 'mode',
  ) => {
    if (event.key === 'Escape' && openMenu === menu) {
      event.preventDefault();
      event.stopPropagation();
      setOpenMenu(null);
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (openMenu === menu) {
        const menuEl = document.getElementById(menu === 'repo' ? repoMenuId : modeMenuId);
        menuEl
          ?.querySelector<HTMLButtonElement>('button[role^="menuitem"]:not(:disabled)')
          ?.focus();
      } else {
        focusFirstMenuItemRef.current = menu;
        setOpenMenu(menu);
      }
    }
  };

  const privacy = PRIVACY_META[runtimeMode];
  const connection = CONNECTION_META[connectionStatus];
  const displayModeText =
    runtimeMode === 'replay'
      ? 'Static Replay'
      : `${MODE_SHORT_LABELS[runtimeMode]}: ${activeModel ?? 'No model'}`;

  return (
    <header className="flex min-h-11 w-full max-w-full shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1.5 border-b border-border-subtle bg-bg-surface px-2.5 py-1.5 text-xs text-ink-primary sm:flex-nowrap sm:px-3">
      {/* Focal point 1: Brand mark & compact Repo Switcher */}
      <div className="flex min-w-0 shrink-0 items-center gap-1.5 sm:gap-2">
        <div className="flex shrink-0 items-center gap-1.5 pr-0.5">
          <svg
            viewBox="0 0 24 24"
            className="h-5 w-5 text-accent"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <rect x="3" y="4" width="7" height="6" rx="1" />
            <rect x="14" y="4" width="7" height="6" rx="1" />
            <rect x="8.5" y="14" width="7" height="6" rx="1" />
            <path d="M6.5 10v2a2 2 0 0 0 2 2h7a2 2 0 0 0 2-2v-2" />
            <path d="M12 10v4" />
          </svg>
          <span className="font-semibold tracking-tight text-ink-primary">CodeExplainer</span>
        </div>

        <span
          className="hidden h-4 w-px shrink-0 bg-border-subtle sm:inline-block"
          aria-hidden="true"
        />

        <div ref={repoContainerRef} className="relative min-w-0">
          <button
            ref={repoTriggerRef}
            type="button"
            aria-haspopup="menu"
            aria-expanded={openMenu === 'repo'}
            aria-controls={openMenu === 'repo' ? repoMenuId : undefined}
            onClick={() => setOpenMenu((prev) => (prev === 'repo' ? null : 'repo'))}
            onKeyDown={(event) => handleTriggerKeyDown(event, 'repo')}
            className={`inline-flex h-7 max-w-full items-center gap-1.5 rounded-md border px-2 text-xs text-ink-primary transition-colors hover:border-border-subtle hover:bg-bg-elevated focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
              openMenu === 'repo'
                ? 'border-accent/60 bg-bg-elevated'
                : 'border-transparent bg-transparent'
            }`}
          >
            <FolderGit2 className="h-3.5 w-3.5 shrink-0 text-ink-secondary" aria-hidden="true" />
            <span className="sr-only">Repository switcher: </span>
            <span className="max-w-24 truncate font-mono font-medium sm:max-w-36">
              {activeRepoName ?? 'No repo loaded'}
            </span>
            <ChevronDown className="h-3 w-3 shrink-0 text-ink-secondary" aria-hidden="true" />
          </button>

          {openMenu === 'repo' && (
            <div
              id={repoMenuId}
              role="menu"
              aria-label="Repositories"
              onKeyDown={(e) => handleMenuKeyDown(e, () => setOpenMenu(null), repoTriggerRef)}
              className="ce-popover-surface ce-float-in absolute left-0 top-full z-40 mt-1.5 w-64 max-w-[calc(100vw-1rem)] rounded-md py-1"
            >
              {repos.length > 0 ? (
                <div className="max-h-56 overflow-y-auto">
                  {repos.map((repo) => {
                    const isActive = repo.repoId === activeRepoId;
                    return (
                      <button
                        key={repo.repoId}
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          onSelectRepo(repo.repoId);
                          setOpenMenu(null);
                        }}
                        className={`flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-bg-canvas focus-visible:bg-bg-canvas focus-visible:outline-none ${
                          isActive ? 'font-medium text-accent' : 'text-ink-primary'
                        }`}
                      >
                        <span className="truncate font-mono">{repo.name}</span>
                        <span className="shrink-0 font-mono text-[11px] text-ink-secondary tabular-nums">
                          {repo.totalFiles}f · {repo.findingCount}!
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="px-2.5 py-1.5 text-[11px] text-ink-secondary">No cached repos</p>
              )}

              <hr aria-hidden="true" className="my-1 border-border-subtle" />

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenu(null);
                  onOpenImport();
                }}
                className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs text-ink-primary transition-colors hover:bg-bg-canvas focus-visible:bg-bg-canvas focus-visible:outline-none"
              >
                <FolderPlus className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
                Open / Import Repo...
              </button>

              {onResyncFolder && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenMenu(null);
                    onResyncFolder();
                  }}
                  className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs text-ink-primary transition-colors hover:bg-bg-canvas focus-visible:bg-bg-canvas focus-visible:outline-none"
                >
                  <RefreshCw className="h-3.5 w-3.5 shrink-0 text-ink-secondary" aria-hidden="true" />
                  Re-Sync Folder
                </button>
              )}

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenu(null);
                  onPurgeCache();
                }}
                className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs text-status-critical transition-colors hover:bg-bg-canvas focus-visible:bg-bg-canvas focus-visible:outline-none"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                Purge Cache
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Focal point 2: Centered Quick Jump search bar */}
      {onOpenQuickJump && (
        <div className="min-w-0 sm:flex sm:flex-1 sm:justify-center sm:px-2">
          <button
            type="button"
            onClick={onOpenQuickJump}
            aria-label="Quick Jump (Command Palette)"
            className="inline-flex h-7 w-auto items-center justify-between gap-2 rounded-md border border-border-subtle bg-bg-canvas px-2.5 text-[11px] text-ink-secondary transition-colors hover:border-accent/60 hover:bg-bg-elevated hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:w-full sm:max-w-md"
          >
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden truncate lg:inline">Search files, symbols, or ask…</span>
              <span className="hidden truncate sm:inline lg:hidden">Search…</span>
            </span>
            <kbd className="hidden shrink-0 rounded border border-border-subtle bg-bg-surface px-1 font-mono text-[10px] text-ink-secondary sm:inline">
              ⌘K
            </kbd>
          </button>
        </div>
      )}

      {/* Focal points 3 & 4: Unified Status & Runtime Pill + Ghost Utilities */}
      <div className="flex min-w-0 shrink-0 items-center gap-1">
        {/* Unified Status & Runtime Pill */}
        <div ref={modeContainerRef} className="relative min-w-0">
          <button
            ref={modeTriggerRef}
            type="button"
            aria-haspopup="menu"
            aria-expanded={openMenu === 'mode'}
            aria-controls={openMenu === 'mode' ? modeMenuId : undefined}
            onClick={() => setOpenMenu((prev) => (prev === 'mode' ? null : 'mode'))}
            onKeyDown={(event) => handleTriggerKeyDown(event, 'mode')}
            className={`inline-flex h-7 max-w-full items-center gap-1.5 rounded-md border bg-bg-elevated px-2 text-[11px] text-ink-primary transition-colors hover:border-accent/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
              openMenu === 'mode' ? 'border-accent/60' : 'border-border-subtle'
            }`}
          >
            <span className="sr-only">Mode and model selector: </span>
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${connection.dotClass}`}
              title={connection.label}
              aria-hidden="true"
            />
            <span className="sr-only">({connection.label}) </span>
            {runtimeMode !== 'replay' && (
              <>
                <span className="hidden max-w-28 truncate font-mono text-ink-primary md:inline md:max-w-36 lg:max-w-52 xl:max-w-64">
                  {displayModeText}
                </span>
                <span
                  className="hidden h-3 w-px shrink-0 bg-border-subtle md:inline-block"
                  aria-hidden="true"
                />
              </>
            )}
            <span
              data-testid="privacy-status-pill"
              className={`inline-flex items-center gap-1 font-medium whitespace-nowrap ${privacy.textClass}`}
            >
              {privacy.icon}
              <span>{privacy.label}</span>
            </span>
            <ChevronDown className="h-3 w-3 shrink-0 text-ink-secondary" aria-hidden="true" />
          </button>

          {openMenu === 'mode' && (
            <div
              id={modeMenuId}
              role="menu"
              aria-label="Runtime mode and model"
              onKeyDown={(e) => handleMenuKeyDown(e, () => setOpenMenu(null), modeTriggerRef)}
              className="ce-popover-surface ce-float-in absolute right-0 top-full z-40 mt-1.5 w-72 max-w-[calc(100vw-1rem)] rounded-md py-1"
            >
              <div role="group" aria-label="Runtime modes">
                <p className="px-2.5 py-1 text-[10px] font-semibold tracking-wider text-ink-secondary uppercase">
                  Runtime Mode
                </p>
                {(['ollama', 'webllm', 'replay'] as const).map((mode) => {
                  const checked = mode === runtimeMode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      role="menuitemradio"
                      aria-checked={checked}
                      onClick={() => {
                        onSelectMode(mode);
                        setOpenMenu(null);
                      }}
                      className={`flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-bg-canvas focus-visible:bg-bg-canvas focus-visible:outline-none ${
                        checked ? 'font-medium text-accent' : 'text-ink-primary'
                      }`}
                    >
                      <span>{MODE_LABELS[mode]}</span>
                      <span className="font-mono text-[11px]" aria-hidden="true">
                        {checked ? '✓' : ''}
                      </span>
                    </button>
                  );
                })}
              </div>

              {runtimeMode !== 'replay' && availableModels.length > 0 && onSelectModel && (
                <>
                  <hr aria-hidden="true" className="my-1 border-border-subtle" />
                  <div role="group" aria-label="Available models">
                    <p className="px-2.5 py-1 text-[10px] font-semibold tracking-wider text-ink-secondary uppercase">
                      Models
                    </p>
                    {availableModels.map((model) => {
                      const checked = model === activeModel;
                      return (
                        <button
                          key={model}
                          type="button"
                          role="menuitemradio"
                          aria-checked={checked}
                          onClick={() => {
                            onSelectModel(model);
                            setOpenMenu(null);
                          }}
                          className={`flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left font-mono text-[11px] transition-colors hover:bg-bg-canvas focus-visible:bg-bg-canvas focus-visible:outline-none ${
                            checked ? 'font-medium text-accent' : 'text-ink-primary'
                          }`}
                        >
                          <span className="truncate">{model}</span>
                          <span aria-hidden="true">{checked ? '✓' : ''}</span>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              <hr aria-hidden="true" className="my-1 border-border-subtle" />

              <div role="group" aria-label="Runtime actions">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenMenu(null);
                    onOpenDiagnostics();
                  }}
                  className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs text-ink-primary transition-colors hover:bg-bg-canvas focus-visible:bg-bg-canvas focus-visible:outline-none"
                >
                  <span className="inline-flex min-w-0 items-center gap-2">
                    <Activity className="h-3.5 w-3.5 shrink-0 text-ink-secondary" aria-hidden="true" />
                    <span className="truncate">Open Diagnostics ({connection.label})</span>
                  </span>
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${connection.dotClass}`}
                    aria-hidden="true"
                  />
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenMenu(null);
                    onOpenReplay();
                  }}
                  className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs text-ink-primary transition-colors hover:bg-bg-canvas focus-visible:bg-bg-canvas focus-visible:outline-none"
                >
                  <PlayCircle className="h-3.5 w-3.5 shrink-0 text-ink-secondary" aria-hidden="true" />
                  <span>Open Replay Showcase</span>
                </button>

                {onOpenSettings && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpenMenu(null);
                      onOpenSettings();
                    }}
                    className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs text-ink-primary transition-colors hover:bg-bg-canvas focus-visible:bg-bg-canvas focus-visible:outline-none"
                  >
                    <SlidersHorizontal
                      className="h-3.5 w-3.5 shrink-0 text-ink-secondary"
                      aria-hidden="true"
                    />
                    <span>Model &amp; Budget Settings</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Ghost Utility Icons (quiet at rest) */}
        <div className="flex items-center gap-0.5 pl-0.5">
          {onOpenExport && (
            <button
              type="button"
              disabled={!activeRepoId}
              onClick={onOpenExport}
              aria-label="Export Center"
              title={!activeRepoId ? 'Load a repository to open Export Center' : 'Export Center'}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-transparent bg-transparent px-2 text-xs text-ink-secondary transition-colors hover:border-border-subtle hover:bg-bg-elevated hover:text-ink-primary disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden xl:inline">Export</span>
            </button>
          )}

          {onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              aria-label="Settings"
              title="Settings"
              className="inline-flex h-7 items-center gap-1 rounded-md border border-transparent bg-transparent px-2 text-xs text-ink-secondary transition-colors hover:border-border-subtle hover:bg-bg-elevated hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <Settings className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden xl:inline">Settings</span>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-transparent bg-transparent text-ink-secondary transition-colors hover:border-border-subtle hover:bg-bg-elevated hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            {theme === 'dark' ? (
              <Sun className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Moon className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
    </header>
  );
}
