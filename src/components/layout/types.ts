import type { ReactNode } from 'react';
import type { CachedRepoSummary } from '@/storage';
import type { RuntimeMode } from '@/types';

export type LeftZoneTab = 'tree' | 'findings' | 'blast';
export type CenterZoneTab = 'code' | 'diagram' | 'audit' | 'explore' | 'diff';
export type ThemeMode = 'dark' | 'light';
export type ConnectionStatusDot =
  | 'connected'
  | 'cors_blocked'
  | 'not_running'
  | 'mixed_content_blocked'
  | 'checking';

export interface TopBarProps {
  repos: CachedRepoSummary[];
  activeRepoId: string | null;
  activeRepoName: string | null;
  onSelectRepo: (repoId: string) => void;
  onOpenImport: () => void;
  onResyncFolder?: () => void;
  onPurgeCache: () => void;
  runtimeMode: RuntimeMode;
  activeModel: string | null;
  availableModels?: string[];
  onSelectMode: (mode: RuntimeMode) => void;
  onSelectModel?: (model: string) => void;
  connectionStatus?: ConnectionStatusDot;
  onOpenReplay: () => void;
  onOpenDiagnostics: () => void;
  onOpenExport?: () => void;
  onOpenSettings?: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onOpenQuickJump?: () => void;
}

export interface WorkbenchShellProps {
  topBar: ReactNode;
  leftTree: ReactNode;
  leftFindings?: ReactNode;
  leftBlast?: ReactNode;
  centerCode: ReactNode;
  centerDiagram?: ReactNode;
  centerAudit?: ReactNode;
  centerExplore?: ReactNode;
  centerDiff?: ReactNode;
  centerBottomDrawer?: ReactNode;
  rightAgent: ReactNode;
  activeLeftTab?: LeftZoneTab;
  onLeftTabChange?: (tab: LeftZoneTab) => void;
  activeCenterTab?: CenterZoneTab;
  onCenterTabChange?: (tab: CenterZoneTab) => void;
  findingsCount?: number;
  blastCount?: number;
  leftCollapsed?: boolean;
  onLeftCollapsedChange?: (collapsed: boolean) => void;
  rightCollapsed?: boolean;
  onRightCollapsedChange?: (collapsed: boolean) => void;
  /** Enable built-in `Cmd/Ctrl+[` and `Cmd/Ctrl+]` listeners (disable when centralized in `useKeyboardShortcuts`). */
  enableSidebarShortcuts?: boolean;
  className?: string;
}
