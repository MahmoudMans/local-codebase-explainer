import type {
  IndexBudgetEstimate,
  IngestedRepo,
  IngestionFilterOptions,
  ReadOnlyDirectoryHandle,
} from '@/engine/ingestion';
import type { AnalysisProgressEvent, RawRepoFile } from '@/types';

export type IngestionSourceTab = 'folder' | 'zip' | 'snippet' | 'samples';

export interface IngestionProgress {
  stage: AnalysisProgressEvent['stage'];
  completed: number;
  total: number;
  currentFile?: string;
}

export interface SampleDefectMeta {
  tags: string[];
  highlightSummary: string;
}

export const SAMPLE_DEFECT_META: Record<string, SampleDefectMeta> = {
  'mini-api': {
    tags: ['SEC-001', 'SEC-003', 'ARCH-001', 'ARCH-003', 'BUG-001', 'BUG-002', 'ARCH-004'],
    highlightSummary: '3-file runtime cycle, type-only cycle, SQL interpolation, hardcoded secret, CC≥15',
  },
  'py-service': {
    tags: ['SEC-001', 'SEC-003', 'ARCH-001', 'ARCH-003', 'BUG-001', 'ARCH-004'],
    highlightSummary: 'FastAPI routes, SQL f-string, runtime import cycle, empty except: pass, CC≥15',
  },
};

export interface PreIndexBudgetViewProps {
  repoName: string;
  rawFiles: RawRepoFile[];
  filterOptions: IngestionFilterOptions;
  onFilterOptionsChange: (next: IngestionFilterOptions) => void;
  gitignoreContents?: Array<{ baseDir: string; content: string }>;
  onIndexRepo: (filteredFiles: RawRepoFile[], budget: IndexBudgetEstimate) => void;
  onBack?: () => void;
  isResync?: boolean;
  isIndexing?: boolean;
  progress?: IngestionProgress | null;
  error?: string | null;
}

export interface ConfirmIndexPayload {
  repo: IngestedRepo;
  files: RawRepoFile[];
  budget: IndexBudgetEstimate;
  filterOptions: IngestionFilterOptions;
  isResync: boolean;
  /** Strictly read-only in-memory handle for manual Re-Sync Folder (`US-3.03`). Never persisted. */
  directoryHandle?: ReadOnlyDirectoryHandle;
}

export interface IngestionModalProps {
  open: boolean;
  onClose: () => void;
  onIngested?: (repo: IngestedRepo) => void;
  onConfirmIndex: (payload: ConfirmIndexPayload) => void | Promise<void>;
  initialTab?: IngestionSourceTab;
  initialRepo?: IngestedRepo | null;
  initialZipFile?: File | null;
  isResync?: boolean;
  isIndexing?: boolean;
  progress?: IngestionProgress | null;
  error?: string | null;
}
