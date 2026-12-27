import type { RepoIndex } from '@/types';

export type HeatmapMode = 'none' | 'complexity' | 'coupling' | 'findings';

export interface AnnotatedFileTreeProps {
  index: RepoIndex;
  selectedFilePath: string | null;
  highlightedPaths?: ReadonlySet<string>;
  onSelectFile: (path: string) => void;
  onPinScope?: (dirPath: string) => void;
  defaultHeatmapMode?: HeatmapMode;
  className?: string;
}
