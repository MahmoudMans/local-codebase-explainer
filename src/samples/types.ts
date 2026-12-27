export interface SampleRepoFile {
  path: string;
  content: string;
}

export interface SampleRepoDefinition {
  id: string;
  name: string;
  description: string;
  languages: string[];
  files: SampleRepoFile[];
}
