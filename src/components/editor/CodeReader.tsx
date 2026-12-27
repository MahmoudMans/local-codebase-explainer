import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { Compartment, EditorState } from '@codemirror/state';
import {
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  lineNumbers,
} from '@codemirror/view';
import {
  AlertTriangle,
  FileCode2,
  ListTree,
  Radar,
  RefreshCw,
  Repeat2,
  Sparkles,
} from 'lucide-react';
import type { CodeSymbol, IndexedFile, PreScanFinding } from '@/types';
import {
  citationHighlightField,
  createFindingGutterExtension,
  setCitationHighlight,
  setCitationPulse,
  setGutterData,
} from './editorExtensions';
import { createEditorThemeExtensions } from './editorTheme';
import { loadLanguageExtension } from './languageExtension';
import {
  extractSelectionFromView,
  extractSelectionRange,
  findEnclosingSymbol,
} from './selectionHelpers';
import { SelectionContextMenu } from './SelectionContextMenu';
import type {
  CodeSelectionRequest,
  ExtractedSelection,
  HighlightedLineRange,
} from './types';

export interface CodeReaderProps {
  filePath: string;
  content: string;
  fileMeta?: IndexedFile;
  symbols?: readonly CodeSymbol[];
  findings?: readonly PreScanFinding[];
  isCircularMember?: boolean;
  highlightedRange?: HighlightedLineRange | null;
  scrollToLine?: number | null;
  scrollRequestKey?: number;
  theme?: 'dark' | 'light';
  outlineOpen?: boolean;
  onResyncFolder?: () => void;
  onToggleOutline?: () => void;
  onShowImpactRadius?: (filePath: string) => void;
  onSelectionAction?: (request: CodeSelectionRequest) => void;
}

interface MenuState {
  x: number;
  y: number;
  selection: ExtractedSelection;
}

function inferLanguageLabel(filePath: string, metaLanguage?: string): string {
  if (metaLanguage) {
    return metaLanguage;
  }
  const baseName = filePath.split('/').pop() ?? filePath;
  const dotIndex = baseName.lastIndexOf('.');
  if (dotIndex <= 0) {
    return 'text';
  }
  const ext = baseName.slice(dotIndex + 1).toLowerCase();
  const map: Record<string, string> = {
    ts: 'typescript',
    mts: 'typescript',
    cts: 'typescript',
    tsx: 'tsx',
    js: 'javascript',
    mjs: 'javascript',
    cjs: 'javascript',
    jsx: 'jsx',
    py: 'python',
    pyi: 'python',
    md: 'markdown',
    json: 'json',
    yaml: 'yaml',
    yml: 'yaml',
    toml: 'toml',
  };
  return map[ext] ?? ext;
}

const EMPTY_SYMBOLS: readonly CodeSymbol[] = [];
const EMPTY_FINDINGS: readonly PreScanFinding[] = [];

export function CodeReader({
  filePath,
  content,
  fileMeta,
  symbols = EMPTY_SYMBOLS,
  findings = EMPTY_FINDINGS,
  isCircularMember = false,
  highlightedRange = null,
  scrollToLine = null,
  scrollRequestKey = 0,
  theme = 'dark',
  outlineOpen = false,
  onResyncFolder,
  onToggleOutline,
  onShowImpactRadius,
  onSelectionAction,
}: CodeReaderProps) {
  const editorHostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const languageCompartmentRef = useRef<Compartment | null>(null);
  const themeCompartmentRef = useRef<Compartment | null>(null);
  const contentAttrsCompartmentRef = useRef<Compartment | null>(null);
  const pulseTimerRef = useRef<number | null>(null);
  const contentRef = useRef(content);
  const latestGutterRef = useRef({ findings, isCircularMember });
  const latestHighlightRef = useRef<HighlightedLineRange | null>(
    highlightedRange && highlightedRange.filePath === filePath ? highlightedRange : null,
  );
  const activeSelectionBarBtnRef = useRef<HTMLButtonElement | null>(null);

  const [activeSelection, setActiveSelection] = useState<ExtractedSelection | null>(null);
  const [menuState, setMenuState] = useState<MenuState | null>(null);

  const languageLabel = useMemo(
    () => inferLanguageLabel(filePath, fileMeta?.language),
    [filePath, fileMeta?.language],
  );

  const activeHighlight = useMemo(
    () =>
      highlightedRange && highlightedRange.filePath === filePath
        ? highlightedRange
        : null,
    [highlightedRange, filePath],
  );

  const fileFindings = useMemo(
    () => findings.filter((item) => item.filePath === filePath),
    [findings, filePath],
  );

  latestGutterRef.current = { findings: fileFindings, isCircularMember };
  latestHighlightRef.current = activeHighlight;
  contentRef.current = content;

  useEffect(() => {
    const host = editorHostRef.current;
    if (!host) {
      return;
    }

    const languageCompartment = new Compartment();
    const themeCompartment = new Compartment();
    const contentAttrsCompartment = new Compartment();
    languageCompartmentRef.current = languageCompartment;
    themeCompartmentRef.current = themeCompartment;
    contentAttrsCompartmentRef.current = contentAttrsCompartment;

    const state = EditorState.create({
      doc: contentRef.current,
      extensions: [
        EditorView.editable.of(false),
        EditorState.readOnly.of(true),
        lineNumbers(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        createFindingGutterExtension(),
        citationHighlightField,
        languageCompartment.of([]),
        themeCompartment.of(createEditorThemeExtensions(theme)),
        contentAttrsCompartment.of(
          EditorView.contentAttributes.of({
            'aria-label': `Read-only source code for ${filePath}`,
            'data-readonly': 'true',
          }),
        ),
        EditorView.updateListener.of((update) => {
          if (update.selectionSet) {
            setActiveSelection(extractSelectionRange(update.state));
          }
        }),
      ],
    });

    const view = new EditorView({ state, parent: host });
    viewRef.current = view;

    view.dispatch({
      effects: [
        setGutterData.of(latestGutterRef.current),
        setCitationHighlight.of(latestHighlightRef.current),
      ],
    });

    return () => {
      if (pulseTimerRef.current !== null) {
        window.clearTimeout(pulseTimerRef.current);
        pulseTimerRef.current = null;
      }
      view.destroy();
      viewRef.current = null;
      languageCompartmentRef.current = null;
      themeCompartmentRef.current = null;
      contentAttrsCompartmentRef.current = null;
    };
    // Intentionally initialize EditorView once per mount and update via transactions/compartments.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    const compartment = contentAttrsCompartmentRef.current;
    if (!view || !compartment) {
      return;
    }
    view.dispatch({
      effects: compartment.reconfigure(
        EditorView.contentAttributes.of({
          'aria-label': `Read-only source code for ${filePath}`,
          'data-readonly': 'true',
        }),
      ),
    });
  }, [filePath]);

  useEffect(() => {
    const view = viewRef.current;
    const compartment = themeCompartmentRef.current;
    if (!view || !compartment) {
      return;
    }
    view.dispatch({
      effects: compartment.reconfigure(createEditorThemeExtensions(theme)),
    });
  }, [theme]);

  useEffect(() => {
    let cancelled = false;
    const view = viewRef.current;
    const compartment = languageCompartmentRef.current;
    if (!view || !compartment) {
      return;
    }

    loadLanguageExtension(languageLabel, filePath)
      .then((extension) => {
        if (cancelled || !viewRef.current || !languageCompartmentRef.current) {
          return;
        }
        viewRef.current.dispatch({
          effects: languageCompartmentRef.current.reconfigure(extension),
        });
      })
      .catch(() => {
        if (cancelled || !viewRef.current || !languageCompartmentRef.current) {
          return;
        }
        viewRef.current.dispatch({
          effects: languageCompartmentRef.current.reconfigure([]),
        });
      });

    return () => {
      cancelled = true;
    };
  }, [languageLabel, filePath]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) {
      return;
    }
    const currentDoc = view.state.doc.toString();
    const docChanged = currentDoc !== content;

    view.dispatch({
      ...(docChanged
        ? { changes: { from: 0, to: view.state.doc.length, insert: content } }
        : {}),
      effects: [
        setGutterData.of({ findings: fileFindings, isCircularMember }),
        setCitationHighlight.of(activeHighlight),
      ],
    });

    if (docChanged) {
      setActiveSelection(null);
      setMenuState(null);
    }
  }, [content, fileFindings, isCircularMember, activeHighlight]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) {
      return;
    }
    const targetLine = scrollToLine ?? activeHighlight?.startLine ?? null;
    if (targetLine === null || view.state.doc.lines === 0) {
      return;
    }
    const clampedLine = Math.max(1, Math.min(targetLine, view.state.doc.lines));
    const lineInfo = view.state.doc.line(clampedLine);

    if (pulseTimerRef.current !== null) {
      window.clearTimeout(pulseTimerRef.current);
      pulseTimerRef.current = null;
    }

    const effects = [EditorView.scrollIntoView(lineInfo.from, { y: 'center' })];
    if (activeHighlight) {
      effects.push(setCitationPulse.of(true));
      pulseTimerRef.current = window.setTimeout(() => {
        pulseTimerRef.current = null;
        viewRef.current?.dispatch({
          effects: setCitationPulse.of(false),
        });
      }, 620);
    }

    view.dispatch({ effects });

    return () => {
      if (pulseTimerRef.current !== null) {
        window.clearTimeout(pulseTimerRef.current);
        pulseTimerRef.current = null;
      }
    };
  }, [scrollToLine, scrollRequestKey, activeHighlight, filePath, content]);

  useEffect(() => {
    const handleSelectionChange = () => {
      const view = viewRef.current;
      if (!view) {
        return;
      }
      setActiveSelection(extractSelectionFromView(view));
    };

    document.addEventListener('selectionchange', handleSelectionChange);
    return () => {
      document.removeEventListener('selectionchange', handleSelectionChange);
    };
  }, []);

  const handleContextMenu = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    const view = viewRef.current;
    if (!view) {
      return;
    }
    const extracted = extractSelectionFromView(view);
    if (!extracted) {
      return;
    }
    event.preventDefault();
    setActiveSelection(extracted);
    setMenuState({
      x: event.clientX,
      y: event.clientY,
      selection: extracted,
    });
  }, []);

  const handleOpenMenuFromBar = useCallback(() => {
    const view = viewRef.current;
    const selection = view ? (extractSelectionFromView(view) ?? activeSelection) : activeSelection;
    if (!selection) {
      return;
    }
    const rect = activeSelectionBarBtnRef.current?.getBoundingClientRect();
    setMenuState({
      x: rect ? rect.left : 24,
      y: rect ? rect.bottom + 6 : 80,
      selection,
    });
  }, [activeSelection]);

  const handleCloseMenu = useCallback(() => {
    setMenuState(null);
  }, []);

  const handleSelectAction = useCallback(
    (request: CodeSelectionRequest) => {
      onSelectionAction?.(request);
    },
    [onSelectionAction],
  );

  const enclosingSymbolForMenu = useMemo(
    () =>
      menuState
        ? findEnclosingSymbol(
            symbols,
            menuState.selection.startLine,
            menuState.selection.endLine,
          )
        : undefined,
    [menuState, symbols],
  );

  const complexity = fileMeta?.maxFunctionComplexity ?? 0;
  const complexityClass =
    complexity >= 15
      ? 'font-semibold text-status-critical'
      : complexity >= 10
        ? 'font-semibold text-status-repaired'
        : 'text-ink-secondary';

  const lineCount = fileMeta?.lineCount ?? (content ? content.split('\n').length : 0);
  const pathSegments = useMemo(() => filePath.split('/'), [filePath]);
  const dirSegments = pathSegments.slice(0, -1);
  const fileName = pathSegments[pathSegments.length - 1] ?? filePath;

  const ghostToolbarBtnClass =
    'inline-flex min-h-6 shrink-0 items-center gap-1 rounded border border-transparent bg-transparent px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap text-ink-secondary transition-colors hover:bg-bg-elevated hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent @[540px]:px-2';

  return (
    <section
      aria-label={`Code reader for ${filePath}`}
      data-readonly="true"
      className="relative flex h-full min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden bg-bg-canvas text-ink-primary"
    >
      <header className="@container w-full min-w-0 shrink-0 border-b border-border-subtle bg-bg-surface">
        <div className="flex h-9 w-full min-w-0 flex-nowrap items-center justify-between gap-2 px-3">
          {/* Left: File icon + spaced breadcrumb (literal textContent stays exact filePath) + optional cycle pill */}
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <span className="inline-flex min-w-0 items-center gap-1.5" title={`${languageLabel} file`}>
              <FileCode2
                className="h-3.5 w-3.5 shrink-0 text-ink-secondary"
                aria-hidden="true"
              />
              <span
                data-testid="code-reader-breadcrumb"
                className="inline-flex min-w-0 items-baseline overflow-hidden whitespace-nowrap font-mono text-xs"
                title={filePath}
              >
                {dirSegments.length > 0 && (
                  <span className="min-w-0 shrink-[999] truncate text-ink-secondary">
                    {dirSegments.map((segment, index) => (
                      <Fragment key={`${index}-${segment}`}>
                        {index > 0 && (
                          <span className="mx-1 text-ink-secondary" aria-hidden="true">
                            /
                          </span>
                        )}
                        <span>{segment}</span>
                      </Fragment>
                    ))}
                    <span className="mx-1 text-ink-secondary" aria-hidden="true">
                      /
                    </span>
                  </span>
                )}
                <span className="min-w-0 shrink truncate font-semibold text-ink-primary">{fileName}</span>
              </span>
            </span>

            {isCircularMember && (
              <span
                className="inline-flex shrink-0 items-center gap-1 rounded border border-status-cycle/40 bg-status-cycle/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-status-cycle"
                title="This file participates in a circular import cycle"
              >
                <Repeat2 className="h-2.5 w-2.5" aria-hidden="true" />
                <span>Cycle</span>
              </span>
            )}
          </div>

          {/* Middle & Right: quiet unboxed inline metrics + ghost toolbar actions */}
          <div className="flex shrink-0 flex-nowrap items-center gap-2 @[600px]:gap-3">
            {fileMeta && (
              <div
                className="hidden shrink-0 items-center gap-1.5 whitespace-nowrap font-mono text-[11px] tabular-nums @[440px]:inline-flex"
                aria-label="File metrics"
              >
                <span
                  className="text-ink-secondary"
                  title={`${fileMeta.fanIn} ${fileMeta.fanIn === 1 ? 'file imports' : 'files import'} this module`}
                >
                  {fileMeta.fanIn} {fileMeta.fanIn === 1 ? 'caller' : 'callers'}
                </span>
                <span className="hidden text-ink-secondary @[600px]:inline" aria-hidden="true">
                  ·
                </span>
                <span
                  className="hidden text-ink-secondary @[600px]:inline"
                  title={`Imports ${fileMeta.fanOut} internal/external ${fileMeta.fanOut === 1 ? 'module' : 'modules'}`}
                >
                  {fileMeta.fanOut} {fileMeta.fanOut === 1 ? 'import' : 'imports'}
                </span>
                <span className="text-ink-secondary" aria-hidden="true">
                  ·
                </span>
                <span
                  className={`inline-flex items-center gap-1 ${complexityClass}`}
                  title="Max cyclomatic complexity in this file"
                >
                  {complexity >= 10 && (
                    <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                  )}
                  CC {complexity}
                </span>
                <span className="hidden text-ink-secondary @[600px]:inline" aria-hidden="true">
                  ·
                </span>
                <span
                  className="hidden text-ink-secondary @[600px]:inline"
                  title="Total lines of code"
                >
                  {lineCount} {lineCount === 1 ? 'line' : 'lines'}
                </span>
              </div>
            )}

            <div
              role="toolbar"
              aria-label="Code reader actions"
              className="flex shrink-0 flex-nowrap items-center gap-0.5"
            >
              {onResyncFolder && (
                <button
                  type="button"
                  onClick={onResyncFolder}
                  aria-label="Re-sync changed files"
                  title="Re-sync changed files from disk"
                  className={ghostToolbarBtnClass}
                >
                  <RefreshCw className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>Re-sync</span>
                </button>
              )}
              {onShowImpactRadius && (
                <button
                  type="button"
                  onClick={() => onShowImpactRadius(filePath)}
                  aria-label="Blast Radius"
                  title={`Compute blast radius for ${filePath}`}
                  className={ghostToolbarBtnClass}
                >
                  <Radar className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="hidden @[540px]:inline">Blast Radius</span>
                  <span className="@[540px]:hidden">Blast</span>
                </button>
              )}
              {onToggleOutline && (
                <button
                  type="button"
                  aria-pressed={outlineOpen}
                  onClick={onToggleOutline}
                  title="Toggle symbol outline panel"
                  className={`${ghostToolbarBtnClass} aria-pressed:border-accent/50 aria-pressed:bg-accent/15 aria-pressed:text-accent`}
                >
                  <ListTree className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>Outline</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </header>

      {activeSelection && (
        <div
          role="region"
          aria-label="Selected code quick actions"
          className="flex w-full min-w-0 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-bg-surface px-3 py-1 text-[11px]"
        >
          <span className="truncate font-mono text-ink-secondary tabular-nums">
            Selected{' '}
            {activeSelection.endLine > activeSelection.startLine
              ? `L${activeSelection.startLine}-L${activeSelection.endLine}`
              : `L${activeSelection.startLine}`}
          </span>
          <button
            ref={activeSelectionBarBtnRef}
            type="button"
            onClick={handleOpenMenuFromBar}
            className="inline-flex min-h-6 shrink-0 items-center gap-1 rounded border border-accent/50 bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-accent hover:bg-accent/20 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
          >
            <Sparkles className="h-3 w-3" aria-hidden="true" />
            <span>Ask about selection</span>
          </button>
        </div>
      )}

      <div
        ref={editorHostRef}
        data-testid="code-reader-editor"
        onContextMenu={handleContextMenu}
        className="min-h-0 w-full min-w-0 flex-1 overflow-hidden"
      />

      {menuState && (
        <SelectionContextMenu
          x={menuState.x}
          y={menuState.y}
          filePath={filePath}
          startLine={menuState.selection.startLine}
          endLine={menuState.selection.endLine}
          selectedText={menuState.selection.selectedText}
          enclosingSymbol={enclosingSymbolForMenu}
          onSelectAction={handleSelectAction}
          onClose={handleCloseMenu}
        />
      )}
    </section>
  );
}
