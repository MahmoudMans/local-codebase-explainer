export interface DiagramArtifact {
  id: string;
  title: string;
  kind: 'system_architecture' | 'dependency_graph' | 'sequence' | 'data_model';
  mermaidSource: string;
  validationStatus: 'llm_valid' | 'llm_repaired' | 'ast_fallback';
  repairAttempts: number;
  nodeBindings: Record<
    string,
    {
      label: string;
      role?: string;
      filePaths: string[];
      fanIn: number;
      fanOut: number;
      findingCount: number;
    }
  >;
}
