import { EditorView } from '@codemirror/view';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { CodeSymbol, IndexedFile, PreScanFinding } from '@/types';
import { CodeReader } from './CodeReader';
import { CodeWorkspace } from './CodeWorkspace';
import { createEditorThemeExtensions } from './editorTheme';

beforeAll(() => {
  // jsdom lacks DOM range client rect measurements required by CodeMirror 6 layout.
  if (!Range.prototype.getClientRects) {
    Range.prototype.getClientRects = () =>
      ({
        length: 0,
        item: () => null,
        [Symbol.iterator]: function* iterator() {
          // empty rect list
        },
      }) as DOMRectList;
  }
  if (!Range.prototype.getBoundingClientRect) {
    Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
  }
  if (!HTMLElement.prototype.scrollIntoView) {
    HTMLElement.prototype.scrollIntoView = () => {};
  }
});

const SAMPLE_CODE = [
  "import { decode } from 'jwt-lite';",
  '',
  'export function verifyToken(raw: string) {',
  '  const secret = process.env.JWT_SECRET;',
  '  if (!secret) return null;',
  '  return decode(raw, secret);',
  '}',
].join('\n');

const SAMPLE_FILE_META: IndexedFile = {
  path: 'src/auth/jwt.ts',
  language: 'typescript',
  sizeBytes: SAMPLE_CODE.length,
  lineCount: 7,
  sha256: 'abc123',
  isTestFile: false,
  isEntryPoint: false,
  symbolIds: ['src/auth/jwt.ts::verifyToken::3'],
  exportNames: ['verifyToken'],
  importsRaw: ['jwt-lite'],
  fanIn: 6,
  fanOut: 2,
  hubScore: 0.72,
  maxFunctionComplexity: 11,
  skeletonText: 'export function verifyToken(raw: string)',
};

const SAMPLE_SYMBOLS: CodeSymbol[] = [
  {
    id: 'src/auth/jwt.ts::verifyToken::3',
    filePath: 'src/auth/jwt.ts',
    name: 'verifyToken',
    kind: 'function',
    signature: 'export function verifyToken(raw: string)',
    exported: true,
    startLine: 3,
    endLine: 7,
    cyclomaticComplexity: 11,
  },
];

const SAMPLE_FINDINGS: PreScanFinding[] = [
  {
    id: 'f-1',
    ruleId: 'SEC-001',
    category: 'security',
    severity: 'high',
    filePath: 'src/auth/jwt.ts',
    symbolId: 'src/auth/jwt.ts::verifyToken::3',
    startLine: 4,
    endLine: 4,
    snippet: 'const secret = process.env.JWT_SECRET;',
    message: 'Check secret handling fallback',
    triageStatus: 'pending',
  },
  {
    id: 'f-2',
    ruleId: 'ARCH-003',
    category: 'architecture',
    severity: 'medium',
    filePath: 'src/auth/jwt.ts',
    startLine: 3,
    endLine: 7,
    snippet: 'export function verifyToken(raw: string)',
    message: 'Elevated complexity',
    triageStatus: 'needs_review',
  },
];

describe('CodeReader', () => {
  it('renders clean 1-row breadcrumb path with literal DOM textContent, quiet inline metrics with tooltips, cycle badge, and read-only CodeMirror content', async () => {
    render(
      <CodeReader
        filePath="src/auth/jwt.ts"
        content={SAMPLE_CODE}
        fileMeta={SAMPLE_FILE_META}
        symbols={SAMPLE_SYMBOLS}
        findings={SAMPLE_FINDINGS}
        isCircularMember
        theme="dark"
      />,
    );

    const breadcrumb = screen.getByTestId('code-reader-breadcrumb');
    expect(breadcrumb.textContent).toBe('src/auth/jwt.ts');
    expect(breadcrumb.getAttribute('title')).toBe('src/auth/jwt.ts');
    const separators = breadcrumb.querySelectorAll('[aria-hidden="true"]');
    expect(separators.length).toBe(2);
    for (const sep of separators) {
      expect(sep.textContent).toBe('/');
      expect(sep).toHaveClass('mx-1');
    }

    // Quiet human-readable metrics with plain-English tooltips and no boxed borders
    const callersMetric = screen.getByText('6 callers');
    expect(callersMetric).toHaveAttribute('title', '6 files import this module');
    expect(callersMetric).not.toHaveClass('border');

    const importsMetric = screen.getByText('2 imports');
    expect(importsMetric).toHaveAttribute('title', 'Imports 2 internal/external modules');
    expect(importsMetric).not.toHaveClass('border');

    const ccMetric = screen.getByText('CC 11');
    expect(ccMetric).toHaveAttribute('title', 'Max cyclomatic complexity in this file');
    expect(ccMetric).toHaveClass('text-status-repaired');
    expect(ccMetric).not.toHaveClass('border');

    const linesMetric = screen.getByText('7 lines');
    expect(linesMetric).toHaveAttribute('title', 'Total lines of code');
    expect(linesMetric).not.toHaveClass('border');

    expect(screen.getByText(/cycle/i)).toBeInTheDocument();

    const cmContent = await screen.findByText(/export function verifyToken/);
    expect(cmContent).toBeInTheDocument();

    const editable = document.querySelector('.cm-content');
    expect(editable).not.toBeNull();
    expect(editable?.getAttribute('contenteditable')).toBe('false');
  });

  it('uses critical accent on CC >= 15 and calm secondary ink on CC < 10', () => {
    const { rerender } = render(
      <CodeReader
        filePath="src/auth/jwt.ts"
        content={SAMPLE_CODE}
        fileMeta={{ ...SAMPLE_FILE_META, fanIn: 1, fanOut: 1, lineCount: 1, maxFunctionComplexity: 16 }}
      />,
    );

    expect(screen.getByText('1 caller')).toHaveAttribute('title', '1 file imports this module');
    expect(screen.getByText('1 import')).toHaveAttribute('title', 'Imports 1 internal/external module');
    expect(screen.getByText('1 line')).toHaveAttribute('title', 'Total lines of code');
    expect(screen.getByText('CC 16')).toHaveClass('text-status-critical');

    rerender(
      <CodeReader
        filePath="src/auth/jwt.ts"
        content={SAMPLE_CODE}
        fileMeta={{ ...SAMPLE_FILE_META, maxFunctionComplexity: 3 }}
      />,
    );

    expect(screen.getByText('CC 3')).toHaveClass('text-ink-secondary');
  });

  it('renders gutter markers for findings and circular import status', async () => {
    render(
      <CodeReader
        filePath="src/auth/jwt.ts"
        content={SAMPLE_CODE}
        fileMeta={SAMPLE_FILE_META}
        findings={SAMPLE_FINDINGS}
        isCircularMember
      />,
    );

    await waitFor(() => {
      const findingMarkers = document.querySelectorAll('.cm-ce-finding-marker');
      expect(findingMarkers.length).toBeGreaterThanOrEqual(2);
    });

    const secMarker = document.querySelector('[data-finding-rule="SEC-001"]');
    expect(secMarker).not.toBeNull();
    expect(secMarker?.getAttribute('title')).toContain('SEC-001');
    expect(secMarker?.getAttribute('title')).toContain('Check secret handling fallback');

    const cycleMarker = document.querySelector('.cm-ce-cycle-marker');
    expect(cycleMarker).not.toBeNull();
    expect(cycleMarker?.getAttribute('title')).toMatch(/circular/i);
  });

  it('applies verified, repaired, and unverified citation line highlight classes', async () => {
    const { rerender } = render(
      <CodeReader
        filePath="src/auth/jwt.ts"
        content={SAMPLE_CODE}
        fileMeta={SAMPLE_FILE_META}
        highlightedRange={{
          filePath: 'src/auth/jwt.ts',
          startLine: 4,
          endLine: 5,
          status: 'verified',
          label: 'Verified citation',
        }}
      />,
    );

    await waitFor(() => {
      expect(document.querySelectorAll('.cm-ce-cite-verified').length).toBe(2);
    });

    rerender(
      <CodeReader
        filePath="src/auth/jwt.ts"
        content={SAMPLE_CODE}
        fileMeta={SAMPLE_FILE_META}
        highlightedRange={{
          filePath: 'src/auth/jwt.ts',
          startLine: 3,
          endLine: 3,
          status: 'repaired',
        }}
      />,
    );

    await waitFor(() => {
      expect(document.querySelectorAll('.cm-ce-cite-repaired').length).toBe(1);
    });

    rerender(
      <CodeReader
        filePath="src/auth/jwt.ts"
        content={SAMPLE_CODE}
        fileMeta={SAMPLE_FILE_META}
        highlightedRange={{
          filePath: 'src/auth/jwt.ts',
          startLine: 6,
          endLine: 6,
          status: 'unverified',
        }}
      />,
    );

    await waitFor(() => {
      expect(document.querySelectorAll('.cm-ce-cite-unverified').length).toBe(1);
    });
  });

  it('wires optional Re-sync, Blast Radius, and Outline ghost toolbar buttons cleanly', async () => {
    const user = userEvent.setup();
    const onResyncFolder = vi.fn();
    const onShowImpactRadius = vi.fn();
    const onToggleOutline = vi.fn();

    const { rerender } = render(
      <CodeReader
        filePath="src/auth/jwt.ts"
        content={SAMPLE_CODE}
        fileMeta={SAMPLE_FILE_META}
        outlineOpen
        onShowImpactRadius={onShowImpactRadius}
        onToggleOutline={onToggleOutline}
      />,
    );

    expect(screen.queryByRole('button', { name: /re-sync/i })).not.toBeInTheDocument();

    rerender(
      <CodeReader
        filePath="src/auth/jwt.ts"
        content={SAMPLE_CODE}
        fileMeta={SAMPLE_FILE_META}
        outlineOpen
        onResyncFolder={onResyncFolder}
        onShowImpactRadius={onShowImpactRadius}
        onToggleOutline={onToggleOutline}
      />,
    );

    const toolbar = screen.getByRole('toolbar', { name: 'Code reader actions' });
    const resyncBtn = within(toolbar).getByRole('button', { name: /re-sync/i });
    const blastBtn = within(toolbar).getByRole('button', { name: /blast radius/i });
    const outlineBtn = within(toolbar).getByRole('button', { name: /outline/i });

    expect(resyncBtn).toHaveAttribute('title', 'Re-sync changed files from disk');
    expect(resyncBtn).not.toHaveAttribute('aria-pressed');
    expect(blastBtn).not.toHaveAttribute('aria-pressed');
    expect(outlineBtn).toHaveAttribute('aria-pressed', 'true');

    await user.click(resyncBtn);
    await user.click(blastBtn);
    await user.click(outlineBtn);

    expect(onResyncFolder).toHaveBeenCalledTimes(1);
    expect(onShowImpactRadius).toHaveBeenCalledWith('src/auth/jwt.ts');
    expect(onToggleOutline).toHaveBeenCalledTimes(1);
  });

  it('triggers a 600ms citation-jump arrival pulse, clears it after 620ms, resets timer on re-trigger, and cleans up on unmount', () => {
    vi.useFakeTimers();
    try {
      const { rerender, unmount } = render(
        <CodeReader
          filePath="src/auth/jwt.ts"
          content={SAMPLE_CODE}
          fileMeta={SAMPLE_FILE_META}
          highlightedRange={{
            filePath: 'src/auth/jwt.ts',
            startLine: 4,
            endLine: 5,
            status: 'verified',
          }}
          scrollToLine={4}
          scrollRequestKey={1}
        />,
      );

      expect(document.querySelectorAll('.cm-ce-cite-verified.cm-ce-cite-pulse').length).toBe(2);

      // Re-trigger at 400ms resets the 620ms clear timer
      act(() => {
        vi.advanceTimersByTime(400);
      });
      expect(document.querySelectorAll('.cm-ce-cite-pulse').length).toBe(2);

      rerender(
        <CodeReader
          filePath="src/auth/jwt.ts"
          content={SAMPLE_CODE}
          fileMeta={SAMPLE_FILE_META}
          highlightedRange={{
            filePath: 'src/auth/jwt.ts',
            startLine: 4,
            endLine: 5,
            status: 'verified',
          }}
          scrollToLine={4}
          scrollRequestKey={2}
        />,
      );

      act(() => {
        vi.advanceTimersByTime(400);
      });
      // Still pulsing because timer restarted on scrollRequestKey change
      expect(document.querySelectorAll('.cm-ce-cite-pulse').length).toBe(2);

      act(() => {
        vi.advanceTimersByTime(220);
      });
      expect(document.querySelectorAll('.cm-ce-cite-pulse').length).toBe(0);
      // Persistent highlight remains after transient pulse finishes
      expect(document.querySelectorAll('.cm-ce-cite-verified').length).toBe(2);

      // Trigger again and unmount before timer elapses (must not throw)
      rerender(
        <CodeReader
          filePath="src/auth/jwt.ts"
          content={SAMPLE_CODE}
          fileMeta={SAMPLE_FILE_META}
          highlightedRange={{
            filePath: 'src/auth/jwt.ts',
            startLine: 3,
            endLine: 3,
            status: 'repaired',
          }}
          scrollToLine={3}
          scrollRequestKey={3}
        />,
      );
      expect(document.querySelectorAll('.cm-ce-cite-repaired.cm-ce-cite-pulse').length).toBe(1);
      unmount();
      act(() => {
        vi.advanceTimersByTime(700);
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('emits ceCitePulse keyframes and reduced-motion override in both dark and light editor themes', () => {
    const collectRules = (item: unknown): string[] => {
      if (Array.isArray(item)) {
        return item.flatMap(collectRules);
      }
      if (item && typeof item === 'object' && 'value' in item) {
        const value = (item as { value?: { getRules?: () => string } }).value;
        if (typeof value?.getRules === 'function') {
          return [value.getRules()];
        }
      }
      return [];
    };

    for (const mode of ['dark', 'light'] as const) {
      const rules = collectRules(createEditorThemeExtensions(mode)).join('\n');
      expect(rules).toContain('@keyframes ceCitePulse');
      expect(rules).toContain('ceCitePulse 600ms');
      expect(rules).toContain('@media (prefers-reduced-motion: reduce)');
      expect(rules).toContain('animation: none');
    }
  });

  it('opens SelectionContextMenu on right-click over selected code with exact line bounds and enclosing symbol', async () => {
    const user = userEvent.setup();
    const onSelectionAction = vi.fn();

    render(
      <CodeReader
        filePath="src/auth/jwt.ts"
        content={SAMPLE_CODE}
        fileMeta={SAMPLE_FILE_META}
        symbols={SAMPLE_SYMBOLS}
        onSelectionAction={onSelectionAction}
      />,
    );

    await screen.findByText(/export function verifyToken/);
    const editorHost = screen.getByTestId('code-reader-editor');

    const targetLine = await waitFor(() => {
      const line = Array.from(document.querySelectorAll('.cm-line')).find((el) =>
        el.textContent?.includes('if (!secret) return null;'),
      );
      expect(line).toBeDefined();
      return line!;
    });
    const range = document.createRange();
    range.selectNodeContents(targetLine);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    fireEvent(document, new Event('selectionchange'));

    fireEvent.contextMenu(editorHost, { clientX: 150, clientY: 180 });

    const menu = await screen.findByRole('menu', { name: /code selection actions/i });
    expect(menu).toBeInTheDocument();
    expect(within(menu).getByText('L5')).toBeInTheDocument();
    expect(within(menu).getByText('verifyToken')).toBeInTheDocument();

    await user.click(within(menu).getByRole('menuitem', { name: /spot edge cases/i }));

    expect(onSelectionAction).toHaveBeenCalledTimes(1);
    expect(onSelectionAction).toHaveBeenCalledWith({
      action: 'spot_edge_cases',
      filePath: 'src/auth/jwt.ts',
      startLine: 5,
      endLine: 5,
      selectedText: '  if (!secret) return null;',
      enclosingSymbol: SAMPLE_SYMBOLS[0],
    });
  });

  it('updates CodeMirror content aria-label when switching files and preserves data-readonly', async () => {
    const { rerender } = render(
      <CodeReader
        filePath="src/index.ts"
        content="export const ready = true;"
      />,
    );

    await screen.findByText(/export const ready = true;/);
    const initialContent = document.querySelector('.cm-content');
    expect(initialContent).toHaveAttribute('aria-label', 'Read-only source code for src/index.ts');
    expect(initialContent).toHaveAttribute('data-readonly', 'true');

    rerender(
      <CodeReader
        filePath="src/auth/jwt.ts"
        content={SAMPLE_CODE}
        fileMeta={SAMPLE_FILE_META}
      />,
    );

    await waitFor(() => {
      const updatedContent = document.querySelector('.cm-content');
      expect(updatedContent).toHaveAttribute('aria-label', 'Read-only source code for src/auth/jwt.ts');
      expect(updatedContent).toHaveAttribute('data-readonly', 'true');
    });
  });

  it('applies horizontal containment classes on section, editor host, and CodeMirror root', async () => {
    render(
      <CodeReader
        filePath="src/auth/jwt.ts"
        content={SAMPLE_CODE}
        fileMeta={SAMPLE_FILE_META}
      />,
    );

    await screen.findByText(/export function verifyToken/);
    const region = screen.getByRole('region', { name: 'Code reader for src/auth/jwt.ts' });
    expect(region).toHaveClass('min-w-0', 'w-full', 'overflow-hidden');

    const header = region.querySelector('header');
    expect(header).toHaveClass('@container', 'min-w-0', 'w-full', 'shrink-0');
    const headerRow = header?.firstElementChild;
    expect(headerRow).toHaveClass('flex', 'h-9', 'w-full', 'min-w-0', 'flex-nowrap');

    const editorHost = screen.getByTestId('code-reader-editor');
    expect(editorHost).toHaveClass('min-w-0', 'w-full', 'overflow-hidden');

    const cmEditor = editorHost.querySelector('.cm-editor');
    expect(cmEditor).not.toBeNull();
    const cmStyle = window.getComputedStyle(cmEditor as Element);
    expect(cmStyle.width).toBe('100%');
    expect(cmStyle.maxWidth).toBe('100%');
    expect(['0', '0px']).toContain(cmStyle.minWidth);
  });
});

describe('CodeWorkspace', () => {
  it('renders an empty state when no file is selected', () => {
    render(<CodeWorkspace filePath={null} content={null} />);
    expect(screen.getByText(/select a file to inspect/i)).toBeInTheDocument();
  });

  it('pairs CodeReader with collapsible SymbolOutline and jumps on symbol click', async () => {
    const user = userEvent.setup();

    render(
      <CodeWorkspace
        filePath="src/auth/jwt.ts"
        content={SAMPLE_CODE}
        fileMeta={SAMPLE_FILE_META}
        symbols={SAMPLE_SYMBOLS}
        findings={SAMPLE_FINDINGS}
      />,
    );

    expect(screen.getByTestId('code-reader-breadcrumb').textContent).toBe('src/auth/jwt.ts');
    expect(screen.getByRole('complementary', { name: /symbol outline/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /jump to function verifyToken/i }));
    await waitFor(() => {
      expect(document.querySelectorAll('.cm-ce-cite-unverified').length).toBeGreaterThanOrEqual(1);
    });

    await user.click(screen.getByRole('button', { name: /^outline$/i }));
    expect(screen.queryByRole('complementary', { name: /symbol outline/i })).not.toBeInTheDocument();
  });

  it('overrides prior SymbolOutline localJump when a newer same-file citation scroll arrives', async () => {
    const user = userEvent.setup();
    const scrollSpy = vi.spyOn(EditorView, 'scrollIntoView');

    try {
      const { rerender } = render(
        <CodeWorkspace
          filePath="src/auth/jwt.ts"
          content={SAMPLE_CODE}
          fileMeta={SAMPLE_FILE_META}
          symbols={SAMPLE_SYMBOLS}
          findings={SAMPLE_FINDINGS}
          highlightedRange={null}
          scrollToLine={null}
        />,
      );

      // Click symbol in outline -> localJump targets verifyToken (line 3)
      await user.click(screen.getByRole('button', { name: /jump to function verifyToken/i }));
      await waitFor(() => {
        expect(document.querySelectorAll('.cm-ce-cite-unverified').length).toBeGreaterThanOrEqual(1);
      });

      scrollSpy.mockClear();

      // Now jump to line 7 in the SAME file via external citation highlight + scrollToLine
      const line7Offset = SAMPLE_CODE.split('\n')
        .slice(0, 6)
        .reduce((sum, line) => sum + line.length + 1, 0);

      rerender(
        <CodeWorkspace
          filePath="src/auth/jwt.ts"
          content={SAMPLE_CODE}
          fileMeta={SAMPLE_FILE_META}
          symbols={SAMPLE_SYMBOLS}
          findings={SAMPLE_FINDINGS}
          highlightedRange={{
            filePath: 'src/auth/jwt.ts',
            startLine: 7,
            endLine: 7,
            status: 'verified',
          }}
          scrollToLine={7}
        />,
      );

      await waitFor(() => {
        expect(scrollSpy).toHaveBeenCalledWith(line7Offset, { y: 'center' });
        expect(document.querySelectorAll('.cm-ce-cite-verified').length).toBeGreaterThanOrEqual(1);
      });
    } finally {
      scrollSpy.mockRestore();
    }
  });

  it('uses container-query responsive layout with @lg:flex-row on a descendant of @container', () => {
    const { container } = render(
      <CodeWorkspace
        filePath="src/auth/jwt.ts"
        content={SAMPLE_CODE}
        fileMeta={SAMPLE_FILE_META}
        symbols={SAMPLE_SYMBOLS}
        outlineOpen
      />,
    );

    const workspaceRoot = container.firstElementChild;
    expect(workspaceRoot).toHaveClass('@container', 'w-full', 'min-w-0', 'overflow-hidden');
    expect(workspaceRoot).not.toHaveClass('@lg:flex-row');

    const layoutContainer = workspaceRoot?.firstElementChild;
    expect(layoutContainer).not.toBeNull();
    expect(layoutContainer).not.toBe(workspaceRoot);
    expect(layoutContainer).toHaveClass(
      'flex',
      'h-full',
      'min-h-0',
      'w-full',
      'min-w-0',
      'flex-col',
      'overflow-hidden',
      '@lg:flex-row',
    );

    const outlineWrapper = screen.getByRole('complementary', { name: /symbol outline/i }).parentElement;
    expect(outlineWrapper?.parentElement).toBe(layoutContainer);
    expect(outlineWrapper).toHaveClass(
      'shrink-0',
      '@lg:h-full',
      '@lg:max-h-none',
      '@lg:w-56',
      '@lg:border-t-0',
      '@2xl:w-64',
    );
  });

  it('forwards optional onResyncFolder from CodeWorkspace to CodeReader', async () => {
    const user = userEvent.setup();
    const onResyncFolder = vi.fn();

    render(
      <CodeWorkspace
        filePath="src/auth/jwt.ts"
        content={SAMPLE_CODE}
        fileMeta={SAMPLE_FILE_META}
        symbols={SAMPLE_SYMBOLS}
        onResyncFolder={onResyncFolder}
      />,
    );

    await user.click(screen.getByRole('button', { name: /re-sync/i }));
    expect(onResyncFolder).toHaveBeenCalledTimes(1);
  });

  it('truncates long basenames gracefully with ellipsis instead of hard-clipping and delays inline metrics until 440px', () => {
    render(
      <CodeReader
        filePath="src/services/notificationService.ts"
        content={SAMPLE_CODE}
        fileMeta={SAMPLE_FILE_META}
        isCircularMember
      />,
    );

    const breadcrumb = screen.getByTestId('code-reader-breadcrumb');
    expect(breadcrumb.textContent).toBe('src/services/notificationService.ts');
    const filenameSpan = screen.getByText('notificationService.ts');
    expect(filenameSpan.className).toContain('truncate');
    expect(filenameSpan.className).not.toContain('shrink-0');

    const metrics = screen.getByLabelText('File metrics');
    expect(metrics.className).toContain('@[440px]:inline-flex');
  });
});
