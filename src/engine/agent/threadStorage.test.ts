import { beforeEach, describe, expect, it } from 'vitest';
import {
  deleteAgentThread,
  deleteRepoThreads,
  listRepoThreads,
  loadAgentThread,
  purgeAllAgentThreads,
  saveAgentThread,
  type AgentThread,
} from './index';

function makeThread(overrides: Partial<AgentThread> & { id: string; repoId: string }): AgentThread {
  return {
    title: 'Investigation',
    createdAt: 1000,
    updatedAt: 1000,
    turns: [],
    ...overrides,
  };
}

describe('threadStorage (IndexedDB)', () => {
  beforeEach(async () => {
    await purgeAllAgentThreads();
  });

  it('saves, loads, updates, and isolates threads per repoId sorted by updatedAt descending', async () => {
    const t1 = makeThread({
      id: 't1',
      repoId: 'repo-a',
      title: 'Auth flow',
      updatedAt: 1000,
      turns: [
        {
          id: 'u1',
          role: 'user',
          content: 'How does auth work?',
          createdAt: 1000,
          traceSteps: [],
        },
      ],
    });
    const t2 = makeThread({
      id: 't2',
      repoId: 'repo-a',
      title: 'DB coupling',
      updatedAt: 3000,
    });
    const t3 = makeThread({
      id: 't3',
      repoId: 'repo-b',
      title: 'Py service routes',
      updatedAt: 2000,
    });

    await saveAgentThread(t1);
    await saveAgentThread(t2);
    await saveAgentThread(t3);

    expect(await loadAgentThread('t1')).toEqual(t1);
    expect(await loadAgentThread('missing')).toBeUndefined();

    const repoAThreads = await listRepoThreads('repo-a');
    expect(repoAThreads.map((t) => t.id)).toEqual(['t2', 't1']);

    const repoBThreads = await listRepoThreads('repo-b');
    expect(repoBThreads.map((t) => t.id)).toEqual(['t3']);
  });

  it('deletes single thread, deletes one repo threads, and purges all threads', async () => {
    await saveAgentThread(makeThread({ id: 'a1', repoId: 'repo-a', updatedAt: 100 }));
    await saveAgentThread(makeThread({ id: 'a2', repoId: 'repo-a', updatedAt: 200 }));
    await saveAgentThread(makeThread({ id: 'b1', repoId: 'repo-b', updatedAt: 300 }));

    await deleteAgentThread('a1');
    expect(await loadAgentThread('a1')).toBeUndefined();
    expect((await listRepoThreads('repo-a')).map((t) => t.id)).toEqual(['a2']);

    await deleteRepoThreads('repo-a');
    expect(await listRepoThreads('repo-a')).toEqual([]);
    expect((await listRepoThreads('repo-b')).map((t) => t.id)).toEqual(['b1']);

    await saveAgentThread(makeThread({ id: 'c1', repoId: 'repo-c', updatedAt: 400 }));
    await purgeAllAgentThreads();
    expect(await listRepoThreads('repo-b')).toEqual([]);
    expect(await listRepoThreads('repo-c')).toEqual([]);
  });
});
