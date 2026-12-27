import type { CachedRepoSummary } from '@/storage';
import type { RepoIndex } from '@/types';

export type CommandPaletteActionId =
  | 'toggle_diagram'
  | 'filter_findings'
  | 'run_blast_radius'
  | 'toggle_left_sidebar'
  | 'toggle_right_sidebar'
  | 'open_export_center'
  | 'open_settings'
  | 'open_replay'
  | 'toggle_theme'
  | 'purge_repo_cache';

export interface CommandPalettePresetItem {
  id: string;
  label: string;
  shortLabel?: string;
  description: string;
  prompt?: string;
}

export interface CommandPaletteActionItem {
  id: CommandPaletteActionId;
  label: string;
  description?: string;
  shortcut?: string;
  destructive?: boolean;
  keywords?: readonly string[];
}

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  repoIndex: RepoIndex | null;
  cachedRepos?: readonly CachedRepoSummary[];
  activeRepoId?: string | null;
  presets?: readonly CommandPalettePresetItem[];
  actions?: readonly CommandPaletteActionItem[];
  onJumpToFile: (filePath: string, startLine?: number, endLine?: number) => void;
  onSelectPreset?: (preset: CommandPalettePresetItem) => void;
  onSwitchRepo?: (repoId: string) => void;
  onRunAction?: (actionId: CommandPaletteActionId) => void;
}

export const DEFAULT_COMMAND_PALETTE_ACTIONS: readonly CommandPaletteActionItem[] = [
  {
    id: 'toggle_diagram',
    label: 'Toggle Architecture Diagram',
    description: 'Switch to or toggle the interactive Mermaid diagram canvas',
    shortcut: '⌘⇧D',
    keywords: ['mermaid', 'graph', 'architecture', 'canvas'],
  },
  {
    id: 'filter_findings',
    label: 'Filter Findings',
    description: 'Open and focus severity or category filters on the Findings Board',
    shortcut: '⌘⇧F',
    keywords: ['audit', 'security', 'bugs', 'prescan'],
  },
  {
    id: 'run_blast_radius',
    label: 'Run Blast Radius',
    description: 'Compute reverse-BFS transitive callers for the active file',
    shortcut: '⌘B',
    keywords: ['dependents', 'impact', 'callers'],
  },
  {
    id: 'toggle_left_sidebar',
    label: 'Toggle Explorer Sidebar',
    description: 'Collapse or expand the left Explorer sidebar panel',
    shortcut: '⌘[',
    keywords: ['sidebar', 'explorer', 'collapse', 'expand', 'panel', 'left'],
  },
  {
    id: 'toggle_right_sidebar',
    label: 'Toggle Agent Workbench',
    description: 'Collapse or expand the right Agent Workbench panel',
    shortcut: '⌘]',
    keywords: ['sidebar', 'agent', 'collapse', 'expand', 'panel', 'right'],
  },
  {
    id: 'open_export_center',
    label: 'Open Export Center',
    description: 'Export ARCHITECTURE.md, module docs, audit reports, or Replay JSON',
    keywords: ['markdown', 'html', 'json', 'download', 'docs'],
  },
  {
    id: 'open_settings',
    label: 'Open Settings / WebLLM',
    description: 'Configure local Ollama, dual-model routing, token budgets, or WebLLM',
    keywords: ['ollama', 'webgpu', 'diagnostics', 'models', 'budget'],
  },
  {
    id: 'open_replay',
    label: 'Open Replay Mode',
    description: 'Explore pre-recorded Mode C showcase snapshots offline',
    keywords: ['showcase', 'snapshot', 'demo'],
  },
  {
    id: 'toggle_theme',
    label: 'Toggle Theme',
    description: 'Switch between Precision Dark and WCAG AA+ Light themes',
    keywords: ['dark', 'light', 'appearance', 'contrast'],
  },
  {
    id: 'purge_repo_cache',
    label: 'Purge Repo Cache',
    description: 'Delete cached ASTs, snippets, findings, and chat threads from IndexedDB',
    destructive: true,
    keywords: ['delete', 'clear', 'indexeddb', 'storage', 'privacy'],
  },
];
