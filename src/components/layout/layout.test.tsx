import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { CachedRepoSummary } from '@/storage';
import { TopBar } from './TopBar';
import { WorkbenchShell } from './WorkbenchShell';

const MOCK_REPOS: CachedRepoSummary[] = [
  {
    repoId: 'repo-mini-api',
    name: 'mini-api',
    rootFingerprint: 'fp-1',
    totalFiles: 14,
    totalLines: 420,
    languageCounts: { typescript: 12, json: 2 },
    frameworksDetected: ['Express'],
    findingCount: 5,
    indexedAt: 1700000000000,
    updatedAt: 1700000001000,
  },
  {
    repoId: 'repo-py-service',
    name: 'py-service',
    rootFingerprint: 'fp-2',
    totalFiles: 10,
    totalLines: 210,
    languageCounts: { python: 9, toml: 1 },
    frameworksDetected: ['FastAPI'],
    findingCount: 4,
    indexedAt: 1700000000000,
    updatedAt: 1700000000500,
  },
];

describe('TopBar', () => {
  it('renders 5 streamlined focal points: brand, repo switcher, search trigger, unified status pill, and ghost utilities', async () => {
    const user = userEvent.setup();
    const onToggleTheme = vi.fn();
    const onOpenReplay = vi.fn();
    const onOpenDiagnostics = vi.fn();
    const onOpenQuickJump = vi.fn();
    const onOpenExport = vi.fn();
    const onOpenSettings = vi.fn();

    const { rerender } = render(
      <TopBar
        repos={MOCK_REPOS}
        activeRepoId="repo-mini-api"
        activeRepoName="mini-api"
        onSelectRepo={vi.fn()}
        onOpenImport={vi.fn()}
        onPurgeCache={vi.fn()}
        runtimeMode="webllm"
        activeModel="Qwen2.5-Coder-3B"
        onSelectMode={vi.fn()}
        connectionStatus="not_running"
        onOpenReplay={onOpenReplay}
        onOpenDiagnostics={onOpenDiagnostics}
        onOpenQuickJump={onOpenQuickJump}
        onOpenExport={onOpenExport}
        onOpenSettings={onOpenSettings}
        theme="dark"
        onToggleTheme={onToggleTheme}
      />,
    );

    expect(screen.getByText('CodeExplainer')).toBeInTheDocument();
    expect(screen.getByTestId('privacy-status-pill')).toHaveTextContent('In-Browser Only');

    const quickJumpBtn = screen.getByRole('button', { name: 'Quick Jump (Command Palette)' });
    expect(quickJumpBtn).toHaveTextContent(/Search files, symbols, or ask/i);
    await user.click(quickJumpBtn);
    expect(onOpenQuickJump).toHaveBeenCalledTimes(1);

    const modeTrigger = screen.getByRole('button', { name: /mode and model selector/i });
    expect(modeTrigger).toHaveAttribute('aria-expanded', 'false');
    expect(modeTrigger).not.toHaveAttribute('aria-controls');

    rerender(
      <TopBar
        repos={MOCK_REPOS}
        activeRepoId="repo-mini-api"
        activeRepoName="mini-api"
        onSelectRepo={vi.fn()}
        onOpenImport={vi.fn()}
        onPurgeCache={vi.fn()}
        runtimeMode="ollama"
        activeModel="qwen2.5-coder:7b"
        onSelectMode={vi.fn()}
        connectionStatus="connected"
        onOpenReplay={onOpenReplay}
        onOpenDiagnostics={onOpenDiagnostics}
        onOpenQuickJump={onOpenQuickJump}
        onOpenExport={onOpenExport}
        onOpenSettings={onOpenSettings}
        theme="dark"
        onToggleTheme={onToggleTheme}
      />,
    );
    expect(screen.getByTestId('privacy-status-pill')).toHaveTextContent('Localhost Ollama');
    expect(screen.getByText(/qwen2\.5-coder:7b/)).toBeInTheDocument();

    rerender(
      <TopBar
        repos={MOCK_REPOS}
        activeRepoId="repo-mini-api"
        activeRepoName="mini-api"
        onSelectRepo={vi.fn()}
        onOpenImport={vi.fn()}
        onPurgeCache={vi.fn()}
        runtimeMode="replay"
        activeModel={null}
        onSelectMode={vi.fn()}
        connectionStatus="cors_blocked"
        onOpenReplay={onOpenReplay}
        onOpenDiagnostics={onOpenDiagnostics}
        onOpenQuickJump={onOpenQuickJump}
        onOpenExport={onOpenExport}
        onOpenSettings={onOpenSettings}
        theme="light"
        onToggleTheme={onToggleTheme}
      />,
    );
    expect(screen.getByTestId('privacy-status-pill')).toHaveTextContent('Static Replay');

    // Standalone Replay/Diagnostics pills are folded into the unified Status & Runtime popover
    await user.click(modeTrigger);
    expect(modeTrigger).toHaveAttribute('aria-expanded', 'true');
    expect(modeTrigger).toHaveAttribute('aria-controls');
    await user.click(screen.getByRole('menuitem', { name: /open replay showcase/i }));
    expect(onOpenReplay).toHaveBeenCalledTimes(1);

    await user.click(modeTrigger);
    await user.click(screen.getByRole('menuitem', { name: /open diagnostics \(cors blocked\)/i }));
    expect(onOpenDiagnostics).toHaveBeenCalledTimes(1);

    await user.click(modeTrigger);
    await user.click(screen.getByRole('menuitem', { name: /model & budget settings/i }));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Export Center' }));
    expect(onOpenExport).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Settings' }));
    expect(onOpenSettings).toHaveBeenCalledTimes(2);

    await user.click(screen.getByRole('button', { name: /switch to dark theme/i }));
    expect(onToggleTheme).toHaveBeenCalledTimes(1);
  });

  it('opens repo switcher menu and triggers switch, import, re-sync, and 1-click purge', async () => {
    const user = userEvent.setup();
    const onSelectRepo = vi.fn();
    const onOpenImport = vi.fn();
    const onResyncFolder = vi.fn();
    const onPurgeCache = vi.fn();

    render(
      <TopBar
        repos={MOCK_REPOS}
        activeRepoId="repo-mini-api"
        activeRepoName="mini-api"
        onSelectRepo={onSelectRepo}
        onOpenImport={onOpenImport}
        onResyncFolder={onResyncFolder}
        onPurgeCache={onPurgeCache}
        runtimeMode="ollama"
        activeModel="qwen2.5-coder:7b"
        onSelectMode={vi.fn()}
        onOpenReplay={vi.fn()}
        onOpenDiagnostics={vi.fn()}
        theme="dark"
        onToggleTheme={vi.fn()}
      />,
    );

    const switcherBtn = screen.getByRole('button', { name: /repository switcher/i });
    await user.click(switcherBtn);

    const menu = screen.getByRole('menu', { name: /repositories/i });
    expect(within(menu).getByText('mini-api')).toBeInTheDocument();
    expect(within(menu).getByText('py-service')).toBeInTheDocument();

    await user.click(within(menu).getByRole('menuitem', { name: /py-service/i }));
    expect(onSelectRepo).toHaveBeenCalledWith('repo-py-service');

    await user.click(switcherBtn);
    await user.click(screen.getByRole('menuitem', { name: /open \/ import repo/i }));
    expect(onOpenImport).toHaveBeenCalledTimes(1);

    await user.click(switcherBtn);
    await user.click(screen.getByRole('menuitem', { name: /re-sync folder/i }));
    expect(onResyncFolder).toHaveBeenCalledTimes(1);

    await user.click(switcherBtn);
    await user.click(screen.getByRole('menuitem', { name: /purge cache/i }));
    expect(onPurgeCache).toHaveBeenCalledTimes(1);
  });

  it('switches runtime mode and model with full keyboard navigation in the unified status menu', async () => {
    const user = userEvent.setup();
    const onSelectMode = vi.fn();
    const onSelectModel = vi.fn();

    render(
      <TopBar
        repos={MOCK_REPOS}
        activeRepoId="repo-mini-api"
        activeRepoName="mini-api"
        onSelectRepo={vi.fn()}
        onOpenImport={vi.fn()}
        onPurgeCache={vi.fn()}
        runtimeMode="ollama"
        activeModel="qwen2.5-coder:7b"
        availableModels={['qwen2.5-coder:3b', 'qwen2.5-coder:7b']}
        onSelectMode={onSelectMode}
        onSelectModel={onSelectModel}
        onOpenReplay={vi.fn()}
        onOpenDiagnostics={vi.fn()}
        theme="dark"
        onToggleTheme={vi.fn()}
      />,
    );

    const modeTrigger = screen.getByRole('button', { name: /mode and model selector/i });
    await user.click(modeTrigger);

    await user.click(screen.getByRole('menuitemradio', { name: /browser webllm/i }));
    expect(onSelectMode).toHaveBeenCalledWith('webllm');

    await user.click(modeTrigger);
    await user.click(screen.getByRole('menuitemradio', { name: /qwen2\.5-coder:3b/i }));
    expect(onSelectModel).toHaveBeenCalledWith('qwen2.5-coder:3b');

    // Keyboard open with ArrowDown + ArrowDown/Up/Home/End/Escape
    modeTrigger.focus();
    await user.keyboard('{ArrowDown}');
    const ollamaRadio = screen.getByRole('menuitemradio', { name: /localhost ollama/i });
    expect(ollamaRadio).toHaveFocus();
    await user.keyboard('{End}');
    expect(screen.getByRole('menuitem', { name: /open replay showcase/i })).toHaveFocus();
    await user.keyboard('{Home}');
    expect(ollamaRadio).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(modeTrigger).toHaveFocus();

    // Pointer open keeps focus on trigger; Escape directly on trigger still closes cleanly
    await user.click(modeTrigger);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(modeTrigger).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });
});

describe('WorkbenchShell', () => {
  it('renders all 4 workbench zones and switches left and center tabs', async () => {
    const user = userEvent.setup();
    const onLeftTabChange = vi.fn();
    const onCenterTabChange = vi.fn();

    render(
      <WorkbenchShell
        topBar={<div data-testid="slot-topbar">TopBar Content</div>}
        leftTree={<div data-testid="slot-tree">Tree Content</div>}
        leftFindings={<div data-testid="slot-findings">Findings Content</div>}
        leftBlast={<div data-testid="slot-blast">Blast Content</div>}
        centerCode={<div data-testid="slot-code">Code Content</div>}
        centerDiagram={<div data-testid="slot-diagram">Diagram Content</div>}
        centerDiff={<div data-testid="slot-diff">Diff Content</div>}
        centerBottomDrawer={<div data-testid="slot-drawer">Bottom Drawer Content</div>}
        rightAgent={<div data-testid="slot-agent">Agent Content</div>}
        findingsCount={7}
        blastCount={4}
        onLeftTabChange={onLeftTabChange}
        onCenterTabChange={onCenterTabChange}
      />,
    );

    expect(screen.getByTestId('slot-topbar')).toBeInTheDocument();
    expect(screen.getByTestId('slot-tree')).toBeVisible();
    expect(screen.getByTestId('slot-code')).toBeVisible();
    expect(screen.getByTestId('slot-drawer')).toBeVisible();
    expect(screen.getByTestId('slot-agent')).toBeVisible();

    const findingsTab = screen.getByRole('tab', { name: /findings/i });
    expect(findingsTab).toHaveTextContent('7');
    await user.click(findingsTab);
    expect(onLeftTabChange).toHaveBeenCalledWith('findings');
    expect(screen.getByTestId('slot-findings')).toBeVisible();

    const blastTab = screen.getByRole('tab', { name: /blast/i });
    expect(blastTab).toHaveTextContent('4');
    await user.click(blastTab);
    expect(onLeftTabChange).toHaveBeenCalledWith('blast');
    expect(screen.getByTestId('slot-blast')).toBeVisible();

    await user.click(screen.getByRole('tab', { name: /architecture diagram/i }));
    expect(onCenterTabChange).toHaveBeenCalledWith('diagram');
    expect(screen.getByTestId('slot-diagram')).toBeVisible();

    await user.click(screen.getByRole('tab', { name: /diff/i }));
    expect(onCenterTabChange).toHaveBeenCalledWith('diff');
    expect(screen.getByTestId('slot-diff')).toBeVisible();
  });

  it('supports keyboard arrow navigation within tablists', async () => {
    const user = userEvent.setup();

    render(
      <WorkbenchShell
        topBar={<div>Top</div>}
        leftTree={<div data-testid="slot-tree">Tree</div>}
        leftFindings={<div data-testid="slot-findings">Findings</div>}
        centerCode={<div data-testid="slot-code">Code</div>}
        centerDiagram={<div data-testid="slot-diagram">Diagram</div>}
        rightAgent={<div>Agent</div>}
      />,
    );

    const treeTab = screen.getByRole('tab', { name: /file tree/i });
    treeTab.focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: /findings/i })).toHaveFocus();
    expect(screen.getByRole('tab', { name: /findings/i })).toHaveAttribute('aria-selected', 'true');
  });

  it('strictly constrains tabpanel containers and uses compact tab padding for narrow sidebars', () => {
    render(
      <WorkbenchShell
        topBar={<div>Top</div>}
        leftTree={<div data-testid="slot-tree">Tree</div>}
        centerCode={<div data-testid="slot-code">Code</div>}
        rightAgent={<div>Agent</div>}
        findingsCount={0}
        blastCount={0}
      />,
    );

    const treeSlot = screen.getByTestId('slot-tree');
    const innerWrapper = treeSlot.parentElement;
    const tabPanel = innerWrapper?.parentElement;

    expect(tabPanel).toHaveAttribute('role', 'tabpanel');
    expect(tabPanel).toHaveClass('min-h-0', 'min-w-0', 'flex-1', 'overflow-hidden');
    expect(innerWrapper).toHaveClass('flex', 'h-full', 'w-full', 'min-h-0', 'min-w-0', 'flex-col', 'overflow-hidden');

    const treeTab = screen.getByRole('tab', { name: 'File Tree' });
    expect(treeTab).toHaveClass('px-1', '@[220px]:px-2', 'gap-0.5', '@[220px]:gap-1');
    const blastTab = screen.getByRole('tab', { name: 'Blast' });
    expect(blastTab).toHaveTextContent('Blast');
    expect(blastTab).not.toHaveTextContent('0');
  });

  it('collapses left and right panels into 36px vertical icon rails with direct tab expansion and zero nested asides', async () => {
    const user = userEvent.setup();
    const onLeftTabChange = vi.fn();

    render(
      <WorkbenchShell
        topBar={<div>Top</div>}
        leftTree={<div data-testid="slot-tree">Tree</div>}
        leftFindings={<div data-testid="slot-findings">Findings</div>}
        leftBlast={<div data-testid="slot-blast">Blast</div>}
        centerCode={<div data-testid="slot-code">Code</div>}
        rightAgent={<div data-testid="slot-agent">Agent</div>}
        findingsCount={5}
        blastCount={2}
        onLeftTabChange={onLeftTabChange}
      />,
    );

    expect(document.querySelectorAll('aside aside')).toHaveLength(0);

    // Collapse left Explorer panel
    const collapseLeft = screen.getByRole('button', { name: /collapse explorer panel/i });
    expect(collapseLeft).toHaveAttribute('aria-expanded', 'true');
    await user.click(collapseLeft);

    const expandLeft = screen.getByRole('button', { name: /expand explorer panel/i });
    expect(expandLeft).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('slot-tree')).not.toBeInTheDocument();
    const leftRail = expandLeft.closest('aside');
    expect(leftRail).toHaveClass('w-9');

    // Findings badge dot is rendered inside the collapsed Findings button
    const findingsRailBtn = within(leftRail!).getByRole('button', { name: /open findings/i });
    expect(findingsRailBtn.querySelector('[data-testid="findings-badge-dot"]')).toBeInTheDocument();

    // Clicking Findings icon expands and switches directly to Findings tab
    await user.click(findingsRailBtn);
    expect(onLeftTabChange).toHaveBeenCalledWith('findings');
    expect(screen.getByTestId('slot-findings')).toBeVisible();
    expect(screen.getByRole('button', { name: /collapse explorer panel/i })).toHaveAttribute(
      'aria-expanded',
      'true',
    );

    // Collapse right Agent Workbench panel
    const collapseRight = screen.getByRole('button', { name: /collapse agent workbench/i });
    expect(collapseRight).toHaveAttribute('aria-expanded', 'true');
    await user.click(collapseRight);

    const expandRight = screen.getByRole('button', { name: /expand agent workbench/i });
    expect(expandRight).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('slot-agent')).not.toBeInTheDocument();
    expect(expandRight.closest('aside')).toHaveClass('w-9');
    expect(document.querySelectorAll('aside aside')).toHaveLength(0);

    // Collapse both panels simultaneously then re-expand both
    await user.click(screen.getByRole('button', { name: /collapse explorer panel/i }));
    expect(screen.getByRole('button', { name: /expand explorer panel/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /expand agent workbench/i })).toBeInTheDocument();
    expect(document.querySelectorAll('aside aside')).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: /expand explorer panel/i }));
    await user.click(screen.getByRole('button', { name: /expand agent workbench/i }));
    expect(screen.getByTestId('slot-findings')).toBeVisible();
    expect(screen.getByTestId('slot-agent')).toBeVisible();
  });

  it('supports controlled collapsed state and Cmd/Ctrl+[ / ] shortcuts while ignoring editable fields', () => {
    const onLeftCollapsedChange = vi.fn();
    const onRightCollapsedChange = vi.fn();

    render(
      <WorkbenchShell
        topBar={<div>Top</div>}
        leftTree={<div>Tree</div>}
        centerCode={<input aria-label="Editor input" defaultValue="hello" />}
        rightAgent={<div>Agent</div>}
        leftCollapsed={false}
        onLeftCollapsedChange={onLeftCollapsedChange}
        rightCollapsed={false}
        onRightCollapsedChange={onRightCollapsedChange}
      />,
    );

    // Shortcuts must NOT hijack focus inside inputs
    const input = screen.getByRole('textbox', { name: 'Editor input' });
    input.focus();
    fireEvent.keyDown(input, { key: '[', ctrlKey: true });
    expect(onLeftCollapsedChange).not.toHaveBeenCalled();

    // Shortcuts work outside editable fields
    input.blur();
    fireEvent.keyDown(document.body, { key: '[', ctrlKey: true });
    expect(onLeftCollapsedChange).toHaveBeenCalledWith(true);

    fireEvent.keyDown(document.body, { key: ']', metaKey: true });
    expect(onRightCollapsedChange).toHaveBeenCalledWith(true);
  });

  it('skips internal Cmd/Ctrl+[ / ] listeners when enableSidebarShortcuts is false', () => {
    const onLeftCollapsedChange = vi.fn();
    const onRightCollapsedChange = vi.fn();

    render(
      <WorkbenchShell
        topBar={<div>Top</div>}
        leftTree={<div>Tree</div>}
        centerCode={<div>Code</div>}
        rightAgent={<div>Agent</div>}
        leftCollapsed={false}
        onLeftCollapsedChange={onLeftCollapsedChange}
        rightCollapsed={false}
        onRightCollapsedChange={onRightCollapsedChange}
        enableSidebarShortcuts={false}
      />,
    );

    fireEvent.keyDown(document.body, { key: '[', ctrlKey: true });
    fireEvent.keyDown(document.body, { key: ']', metaKey: true });
    expect(onLeftCollapsedChange).not.toHaveBeenCalled();
    expect(onRightCollapsedChange).not.toHaveBeenCalled();
  });
});
