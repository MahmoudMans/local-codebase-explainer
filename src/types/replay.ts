import type { CircularCycle, DependencyEdge, PreScanFinding, SubsystemCluster } from './repo';

export interface ReplaySnapshot {
  schemaVersion: 1;
  repoName: string;
  repoSummary: string;
  generatedWithModel: string; // e.g. "qwen2.5-coder:7b (local Ollama)"
  languageCounts: Record<string, number>;
  subsystems: SubsystemCluster[];
  edges: DependencyEdge[];
  circularCycles: CircularCycle[];
  diagrams: Array<{
    id: string;
    title: string;
    kind: string;
    mermaid: string;
    nodeMap: Record<string, string[]>;
  }>;
  sampleFiles: Record<string, string>; // Redacted/curated snippets for verified jump links
  findings: PreScanFinding[];
  recordedTurns: Array<{
    question: string;
    traceSteps: Array<{ tool: string; args: unknown; summary: string; durationMs: number }>;
    answerMarkdown: string;
    verifiedCitations: Array<{
      label: string;
      filePath: string;
      startLine: number;
      endLine: number;
      status: 'verified' | 'repaired';
    }>;
  }>;
}
