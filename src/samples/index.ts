import { MINI_API_SAMPLE } from './mini-api';
import { PY_SERVICE_SAMPLE } from './py-service';
import type { SampleRepoDefinition } from './types';

export type { SampleRepoDefinition, SampleRepoFile } from './types';

export const SAMPLE_REPOS: readonly SampleRepoDefinition[] = [MINI_API_SAMPLE, PY_SERVICE_SAMPLE];

export function getSampleRepo(id: string): SampleRepoDefinition | undefined {
  return SAMPLE_REPOS.find((repo) => repo.id === id);
}
