import {
  FolderTree,
  GitBranch,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { useCallback, useEffect, useId, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels';
import type { CenterZoneTab, LeftZoneTab, WorkbenchShellProps } from './types';

interface TabDescriptor<T extends string> {
  id: T;
  label: string;
  compactLabel?: string;
  compactSpacing?: boolean;
  count?: number;
}

function handleTabListKeyDown<T extends string>(
  event: KeyboardEvent<HTMLDivElement>,
  tabs: readonly TabDescriptor<T>[],
  activeTab: T,
  onSelect: (tab: T) => void,
  tabIdPrefix: string,
) {
  const index = tabs.findIndex((t) => t.id === activeTab);
  if (index < 0) {
    return;
  }

  let nextIndex: number | null = null;
  if (event.key === 'ArrowRight') {
    nextIndex = (index + 1) % tabs.length;
  } else if (event.key === 'ArrowLeft') {
    nextIndex = (index - 1 + tabs.length) % tabs.length;
  } else if (event.key === 'Home') {
    nextIndex = 0;
  } else if (event.key === 'End') {
    nextIndex = tabs.length - 1;
  }

  if (nextIndex === null) {
    return;
  }

  const nextTab = tabs[nextIndex];
  if (!nextTab) {
    return;
  }

  event.preventDefault();
  onSelect(nextTab.id);
  document.getElementById(`${tabIdPrefix}-${nextTab.id}`)?.focus();
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable ||
    Boolean(target.closest('[contenteditable="true"]'))
  );
}

function EmptySlot({ label }: { label: string }) {
  return (
    <div className="flex h-full w-full min-w-0 items-center justify-center overflow-x-hidden overflow-y-auto p-4 text-xs text-ink-secondary">
      {label}
    </div>
  );
}

interface ZoneTabBarProps<T extends string> {
  ariaLabel: string;
  tabs: readonly TabDescriptor<T>[];
  activeTab: T;
  onSelect: (tab: T) => void;
  tabIdPrefix: string;
  trailingAction?: ReactNode;
}

function ZoneTabBar<T extends string>({
  ariaLabel,
  tabs,
  activeTab,
  onSelect,
  tabIdPrefix,
  trailingAction,
}: ZoneTabBarProps<T>) {
  return (
    <div className="flex h-9 min-w-0 shrink-0 items-stretch border-b border-border-subtle bg-bg-surface">
      <div
        role="tablist"
        aria-label={ariaLabel}
        onKeyDown={(e) => handleTabListKeyDown(e, tabs, activeTab, onSelect, tabIdPrefix)}
        className="flex min-w-0 flex-1 flex-nowrap items-stretch overflow-x-auto px-0.5"
      >
        {tabs.map((tab) => {
          const selected = tab.id === activeTab;
          return (
            <button
              key={tab.id}
              id={`${tabIdPrefix}-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-label={tab.compactLabel && tab.count === undefined ? tab.label : undefined}
              tabIndex={selected ? 0 : -1}
              onClick={() => onSelect(tab.id)}
              className={`ce-tab-indicator inline-flex shrink-0 items-center whitespace-nowrap focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${
                tab.compactSpacing
                  ? 'gap-0.5 px-1 text-[10px] @[220px]:gap-1 @[220px]:px-2 @[220px]:text-[11px]'
                  : 'gap-1 px-2 text-[11px]'
              } ${
                selected
                  ? 'font-medium text-ink-primary'
                  : 'text-ink-secondary hover:bg-bg-elevated/60 hover:text-ink-primary'
              }`}
            >
              {tab.compactLabel ? (
                <>
                  <span className="hidden @[220px]:inline">{tab.label}</span>
                  <span className="@[220px]:hidden">{tab.compactLabel}</span>
                </>
              ) : (
                <span>{tab.label}</span>
              )}
              {tab.count !== undefined && (
                <span
                  className={`rounded border px-1 font-mono text-[10px] leading-tight tabular-nums ${
                    selected
                      ? 'border-accent/40 bg-accent/10 text-accent'
                      : 'border-border-subtle bg-bg-elevated text-ink-secondary'
                  }`}
                >
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {trailingAction && (
        <div className="flex shrink-0 items-center px-1">{trailingAction}</div>
      )}
    </div>
  );
}

function TabPanelContainer({
  labelledBy,
  hidden,
  children,
}: {
  labelledBy: string;
  hidden: boolean;
  children: ReactNode;
}) {
  return (
    <div
      role="tabpanel"
      aria-labelledby={labelledBy}
      hidden={hidden}
      className="min-h-0 min-w-0 w-full flex-1 overflow-hidden"
    >
      {!hidden && (
        <div className="flex h-full w-full min-h-0 min-w-0 flex-col overflow-hidden">
          {children}
        </div>
      )}
    </div>
  );
}

export function WorkbenchShell({
  topBar,
  leftTree,
  leftFindings,
  leftBlast,
  centerCode,
  centerDiagram,
  centerAudit,
  centerExplore,
  centerDiff,
  centerBottomDrawer,
  rightAgent,
  activeLeftTab: controlledLeftTab,
  onLeftTabChange,
  activeCenterTab: controlledCenterTab,
  onCenterTabChange,
  findingsCount = 0,
  blastCount,
  leftCollapsed: controlledLeftCollapsed,
  onLeftCollapsedChange,
  rightCollapsed: controlledRightCollapsed,
  onRightCollapsedChange,
  enableSidebarShortcuts = true,
  className = '',
}: WorkbenchShellProps) {
  const [internalLeftTab, setInternalLeftTab] = useState<LeftZoneTab>('tree');
  const [internalCenterTab, setInternalCenterTab] = useState<CenterZoneTab>('code');
  const [internalLeftCollapsed, setInternalLeftCollapsed] = useState(false);
  const [internalRightCollapsed, setInternalRightCollapsed] = useState(false);
  const idPrefix = useId();

  const leftTab = controlledLeftTab ?? internalLeftTab;
  const centerTab = controlledCenterTab ?? internalCenterTab;
  const leftCollapsed = controlledLeftCollapsed ?? internalLeftCollapsed;
  const rightCollapsed = controlledRightCollapsed ?? internalRightCollapsed;

  const setLeftTab = useCallback(
    (tab: LeftZoneTab) => {
      if (controlledLeftTab === undefined) {
        setInternalLeftTab(tab);
      }
      onLeftTabChange?.(tab);
    },
    [controlledLeftTab, onLeftTabChange],
  );

  const setCenterTab = useCallback(
    (tab: CenterZoneTab) => {
      if (controlledCenterTab === undefined) {
        setInternalCenterTab(tab);
      }
      onCenterTabChange?.(tab);
    },
    [controlledCenterTab, onCenterTabChange],
  );

  const setLeftCollapsed = useCallback(
    (collapsed: boolean) => {
      if (controlledLeftCollapsed === undefined) {
        setInternalLeftCollapsed(collapsed);
      }
      onLeftCollapsedChange?.(collapsed);
    },
    [controlledLeftCollapsed, onLeftCollapsedChange],
  );

  const setRightCollapsed = useCallback(
    (collapsed: boolean) => {
      if (controlledRightCollapsed === undefined) {
        setInternalRightCollapsed(collapsed);
      }
      onRightCollapsedChange?.(collapsed);
    },
    [controlledRightCollapsed, onRightCollapsedChange],
  );

  useEffect(() => {
    if (!enableSidebarShortcuts) {
      return;
    }

    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (
        !(event.metaKey || event.ctrlKey) ||
        event.altKey ||
        event.shiftKey ||
        isEditableTarget(event.target)
      ) {
        return;
      }
      if (event.key === '[') {
        event.preventDefault();
        setLeftCollapsed(!leftCollapsed);
      } else if (event.key === ']') {
        event.preventDefault();
        setRightCollapsed(!rightCollapsed);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [enableSidebarShortcuts, leftCollapsed, rightCollapsed, setLeftCollapsed, setRightCollapsed]);

  const leftTabs: TabDescriptor<LeftZoneTab>[] = [
    { id: 'tree', label: 'File Tree', compactLabel: 'Files', compactSpacing: true },
    { id: 'findings', label: 'Findings', count: findingsCount, compactSpacing: true },
    {
      id: 'blast',
      label: 'Blast',
      compactSpacing: true,
      ...(blastCount !== undefined && blastCount > 0 ? { count: blastCount } : {}),
    },
  ];

  const centerTabs: TabDescriptor<CenterZoneTab>[] = [
    { id: 'code', label: 'Code Reader' },
    { id: 'diagram', label: 'Architecture Diagram' },
    { id: 'audit', label: 'Audit', ...(findingsCount > 0 ? { count: findingsCount } : {}) },
    { id: 'explore', label: 'Explore' },
    { id: 'diff', label: 'Diff' },
  ];

  const leftTabIdPrefix = `${idPrefix}-left-tab`;
  const centerTabIdPrefix = `${idPrefix}-center-tab`;

  const centerTabPanels = (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden bg-bg-canvas">
      <ZoneTabBar
        ariaLabel="Workspace views"
        tabs={centerTabs}
        activeTab={centerTab}
        onSelect={setCenterTab}
        tabIdPrefix={centerTabIdPrefix}
      />
      <TabPanelContainer labelledBy={`${centerTabIdPrefix}-code`} hidden={centerTab !== 'code'}>
        {centerCode}
      </TabPanelContainer>
      <TabPanelContainer
        labelledBy={`${centerTabIdPrefix}-diagram`}
        hidden={centerTab !== 'diagram'}
      >
        {centerDiagram ?? <EmptySlot label="Architecture Diagram view unavailable" />}
      </TabPanelContainer>
      <TabPanelContainer
        labelledBy={`${centerTabIdPrefix}-audit`}
        hidden={centerTab !== 'audit'}
      >
        {centerAudit ?? <EmptySlot label="Audit view unavailable" />}
      </TabPanelContainer>
      <TabPanelContainer
        labelledBy={`${centerTabIdPrefix}-explore`}
        hidden={centerTab !== 'explore'}
      >
        {centerExplore ?? <EmptySlot label="Explore view unavailable" />}
      </TabPanelContainer>
      <TabPanelContainer labelledBy={`${centerTabIdPrefix}-diff`} hidden={centerTab !== 'diff'}>
        {centerDiff ?? <EmptySlot label="Manual Diff view unavailable" />}
      </TabPanelContainer>
    </div>
  );

  const openLeftRailTab = (tab: LeftZoneTab) => {
    setLeftTab(tab);
    setLeftCollapsed(false);
  };

  return (
    <div
      className={`flex h-full w-full flex-col overflow-hidden bg-bg-canvas text-ink-primary ${className}`}
    >
      {/* Zone 1: Top bar */}
      {topBar}

      {/* Zones 2–4: Collapsible 36px Icon Rails + Resizable PanelGroup */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {leftCollapsed && (
          <aside
            aria-label="Explorer"
            className="flex w-9 shrink-0 flex-col items-center gap-1 border-r border-border-subtle bg-bg-surface py-1.5"
          >
            <button
              type="button"
              onClick={() => setLeftCollapsed(false)}
              aria-label="Expand Explorer panel"
              aria-expanded={false}
              title="Expand Explorer (⌘[)"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-secondary transition-colors hover:bg-bg-elevated hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
            >
              <PanelLeftOpen className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            <span className="my-0.5 h-px w-5 bg-border-subtle" aria-hidden="true" />

            <button
              type="button"
              onClick={() => openLeftRailTab('tree')}
              aria-label="Open File Tree"
              title="File Tree"
              className={`inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-bg-elevated hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${
                leftTab === 'tree' ? 'bg-bg-elevated text-accent' : 'text-ink-secondary'
              }`}
            >
              <FolderTree className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => openLeftRailTab('findings')}
              aria-label={findingsCount > 0 ? `Open Findings (${findingsCount})` : 'Open Findings'}
              title={findingsCount > 0 ? `Findings (${findingsCount})` : 'Findings'}
              className={`relative inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-bg-elevated hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${
                leftTab === 'findings' ? 'bg-bg-elevated text-accent' : 'text-ink-secondary'
              }`}
            >
              <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
              {findingsCount > 0 && (
                <span
                  data-testid="findings-badge-dot"
                  className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-status-critical"
                  aria-hidden="true"
                />
              )}
            </button>

            <button
              type="button"
              onClick={() => openLeftRailTab('blast')}
              aria-label={
                blastCount !== undefined && blastCount > 0
                  ? `Open Blast Radius (${blastCount})`
                  : 'Open Blast Radius'
              }
              title={
                blastCount !== undefined && blastCount > 0
                  ? `Blast Radius (${blastCount})`
                  : 'Blast Radius'
              }
              className={`inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-bg-elevated hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${
                leftTab === 'blast' ? 'bg-bg-elevated text-accent' : 'text-ink-secondary'
              }`}
            >
              <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </aside>
        )}

        <PanelGroup
          direction="horizontal"
          autoSaveId="ce-workbench-horizontal"
          className="min-h-0 min-w-0 flex-1"
        >
          {!leftCollapsed && (
            <>
              <Panel id="explorer" defaultSize={22} minSize={14} maxSize={40} order={1}>
                <aside
                  aria-label="Explorer"
                  className="@container flex h-full w-full min-w-0 flex-col overflow-hidden bg-bg-surface"
                >
                  <ZoneTabBar
                    ariaLabel="Explorer views"
                    tabs={leftTabs}
                    activeTab={leftTab}
                    onSelect={setLeftTab}
                    tabIdPrefix={leftTabIdPrefix}
                    trailingAction={
                      <button
                        type="button"
                        onClick={() => setLeftCollapsed(true)}
                        aria-label="Collapse Explorer panel"
                        aria-expanded={true}
                        title="Collapse Explorer (⌘[)"
                        className="inline-flex h-6 w-6 items-center justify-center rounded text-ink-secondary transition-colors hover:bg-bg-elevated hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                      >
                        <PanelLeftClose className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    }
                  />
                  <TabPanelContainer
                    labelledBy={`${leftTabIdPrefix}-tree`}
                    hidden={leftTab !== 'tree'}
                  >
                    {leftTree}
                  </TabPanelContainer>
                  <TabPanelContainer
                    labelledBy={`${leftTabIdPrefix}-findings`}
                    hidden={leftTab !== 'findings'}
                  >
                    {leftFindings ?? <EmptySlot label="No findings loaded" />}
                  </TabPanelContainer>
                  <TabPanelContainer
                    labelledBy={`${leftTabIdPrefix}-blast`}
                    hidden={leftTab !== 'blast'}
                  >
                    {leftBlast ?? <EmptySlot label="Select a file and run Blast Radius (⌘B)" />}
                  </TabPanelContainer>
                </aside>
              </Panel>

              <PanelResizeHandle
                aria-label="Resize explorer panel"
                className="relative w-1 shrink-0 cursor-col-resize bg-transparent before:pointer-events-none before:absolute before:inset-y-0 before:left-1/2 before:w-px before:-translate-x-1/2 before:bg-border-subtle before:transition-colors hover:before:w-0.5 hover:before:bg-accent focus-visible:outline-2 focus-visible:outline-accent focus-visible:before:w-0.5 focus-visible:before:bg-accent"
              />
            </>
          )}

          <Panel id="workspace" defaultSize={50} minSize={28} order={2}>
            <main className="flex h-full w-full min-w-0 flex-col overflow-hidden bg-bg-canvas">
              {centerBottomDrawer ? (
                <PanelGroup
                  direction="vertical"
                  autoSaveId="ce-workbench-center-vertical"
                  className="h-full"
                >
                  <Panel id="workspace-main" defaultSize={70} minSize={30} order={1}>
                    {centerTabPanels}
                  </Panel>
                  <PanelResizeHandle
                    aria-label="Resize bottom drawer"
                    className="relative h-1 shrink-0 cursor-row-resize bg-transparent before:pointer-events-none before:absolute before:inset-x-0 before:top-1/2 before:h-px before:-translate-y-1/2 before:bg-border-subtle before:transition-colors hover:before:h-0.5 hover:before:bg-accent focus-visible:outline-2 focus-visible:outline-accent focus-visible:before:h-0.5 focus-visible:before:bg-accent"
                  />
                  <Panel id="workspace-drawer" defaultSize={30} minSize={15} order={2}>
                    <section
                      aria-label="Inspector drawer"
                      className="h-full overflow-auto border-t border-border-subtle bg-bg-surface"
                    >
                      {centerBottomDrawer}
                    </section>
                  </Panel>
                </PanelGroup>
              ) : (
                centerTabPanels
              )}
            </main>
          </Panel>

          {!rightCollapsed && (
            <>
              <PanelResizeHandle
                aria-label="Resize agent workbench panel"
                className="relative w-1 shrink-0 cursor-col-resize bg-transparent before:pointer-events-none before:absolute before:inset-y-0 before:left-1/2 before:w-px before:-translate-x-1/2 before:bg-border-subtle before:transition-colors hover:before:w-0.5 hover:before:bg-accent focus-visible:outline-2 focus-visible:outline-accent focus-visible:before:w-0.5 focus-visible:before:bg-accent"
              />

              <Panel id="agent" defaultSize={28} minSize={18} maxSize={45} order={3}>
                <aside
                  aria-label="Agent Workbench"
                  className="flex h-full w-full min-w-0 flex-col overflow-hidden bg-bg-surface"
                >
                  <div className="flex h-9 shrink-0 items-center justify-between border-b border-border-subtle bg-bg-surface px-2.5">
                    <span className="inline-flex min-w-0 items-center gap-1.5 text-[11px] font-medium text-ink-primary">
                      <Sparkles className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
                      <span className="truncate">Agent</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setRightCollapsed(true)}
                      aria-label="Collapse Agent Workbench"
                      aria-expanded={true}
                      title="Collapse Agent Workbench (⌘])"
                      className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-ink-secondary transition-colors hover:bg-bg-elevated hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                    >
                      <PanelRightClose className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  <div className="min-h-0 flex-1 overflow-hidden">{rightAgent}</div>
                </aside>
              </Panel>
            </>
          )}
        </PanelGroup>

        {rightCollapsed && (
          <aside
            aria-label="Agent Workbench"
            className="flex w-9 shrink-0 flex-col items-center gap-2 border-l border-border-subtle bg-bg-surface py-1.5"
          >
            <button
              type="button"
              onClick={() => setRightCollapsed(false)}
              aria-label="Expand Agent Workbench"
              aria-expanded={false}
              title="Expand Agent Workbench (⌘])"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-secondary transition-colors hover:bg-bg-elevated hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
            >
              <PanelRightOpen className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <span className="h-px w-5 bg-border-subtle" aria-hidden="true" />
            <Sparkles className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
            <span
              aria-hidden="true"
              className="select-none text-[10px] font-medium tracking-wider text-ink-secondary uppercase [writing-mode:vertical-rl] rotate-180"
            >
              Agent
            </span>
          </aside>
        )}
      </div>
    </div>
  );
}
