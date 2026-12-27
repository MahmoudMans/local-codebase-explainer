import type { CircularCycle } from './repo';

export interface DiffImpactReport {
  changedFiles: Array<{
    path: string;
    changeType: 'added' | 'modified' | 'deleted' | 'renamed';
    linesAdded: number;
    linesRemoved: number;
    modifiedSymbols: Array<{
      symbolId: string;
      name: string;
      exported: boolean;
      signatureChanged: boolean;
    }>;
  }>;
  impactedDependents: Array<{ path: string; hop: number; reason: string }>;
  newCircularCycles: CircularCycle[];
  riskHotspots: Array<{ filePath: string; reason: string; severity: 'high' | 'medium' | 'low' }>;
  manualReviewChecklist: string[];
}
