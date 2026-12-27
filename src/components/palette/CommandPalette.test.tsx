import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { CachedRepoSummary } from '@/storage';
import type { RepoIndex } from '@/types';
import { CommandPalette, parsePathLineQuery } from './index';

function buildFixtureIndex(): RepoIndex {
  return {
    repoId: 'repo-1',
    name: 'mini-api',
    rootFingerprint: 'fp-1',
    indexedAt: 1,
    totalFiles: 3,
    totalLines: 140,
    languageCounts: { typescript: 3 },
    frameworksDetected: ['Express'],
    files: {
      'src/auth/jwt.ts': {
        path: 'src/auth/jwt.ts',
        language: 'typescript',
        sizeBytes: 1200,
        lineCount: 60,
        sha256: 'a',
        isTestFile: false,
        isEntryPoint: false,
        symbolIds: ['src/auth/jwt.ts::verifyToken::12'],
        exportNames: ['verifyToken'],
        importsRaw: [],
        fanIn: 6,
        fanOut: 1,
        hubScore: 0.9,
        maxFunctionComplexity: 4,
        skeletonText: 'export function verifyToken(raw: string)',
      },
      'src/routes/login.ts': {
        path: 'src/routes/login.ts',
        language: 'typescript',
        sizeBytes: 900,
        lineCount: 45,
        sha256: 'b',
        isTestFile: false,
        isEntryPoint: true,
        symbolIds: ['src/routes/login.ts::handleLogin::10'],
        exportNames: ['handleLogin'],
        importsRaw: ['./auth/jwt'],
        fanIn: 1,
        fanOut: 2,
        hubScore: 0.4,
        maxFunctionComplexity: 3,
        skeletonText: 'export function handleLogin(req, res)',
      },
      'src/db/client.ts': {
        path: 'src/db/client.ts',
        language: 'typescript',
        sizeBytes: 800,
        lineCount: 35,
        sha256: 'c',
        isTestFile: false,
        isEntryPoint: false,
        symbolIds: ['src/db/client.ts::findUserByEmail::8'],
        exportNames: ['findUserByEmail'],
        importsRaw: [],
        fanIn: 9,
        fanOut: 0,
        hubScore: 1,
        maxFunctionComplexity: 2,
        skeletonText: 'export function findUserByEmail(email: string)',
      },
    },
    symbols: {
      'src/auth/jwt.ts::verifyToken::12': {
        id: 'src/auth/jwt.ts::verifyToken::12',
        filePath: 'src/auth/jwt.ts',
        name: 'verifyToken',
        kind: 'function',
        signature: 'export function verifyToken(raw: string)',
        exported: true,
        startLine: 12,
        endLine: 30,
        cyclomaticComplexity: 4,
      },
      'src/routes/login.ts::handleLogin::10': {
        id: 'src/routes/login.ts::handleLogin::10',
        filePath: 'src/routes/login.ts',
        name: 'handleLogin',
        kind: 'route',
        signature: 'POST /login',
        exported: true,
        startLine: 10,
        endLine: 28,
        cyclomaticComplexity: 3,
      },
      'src/db/client.ts::findUserByEmail::8': {
        id: 'src/db/client.ts::findUserByEmail::8',
        filePath: 'src/db/client.ts',
        name: 'findUserByEmail',
        kind: 'function',
        signature: 'export function findUserByEmail(email: string)',
        exported: true,
        startLine: 8,
        endLine: 20,
        cyclomaticComplexity: 2,
      },
    },
    edges: [],
    circularCycles: [],
    subsystems: [],
    preScanFindings: [],
    externalDeps: ['express'],
  };
}

const CACHED_REPOS: CachedRepoSummary[] = [
  {
    repoId: 'repo-1',
    name: 'mini-api',
    rootFingerprint: 'fp-1',
    indexedAt: 1,
    updatedAt: 1,
    totalFiles: 3,
    totalLines: 140,
    languageCounts: { typescript: 3 },
    frameworksDetected: ['Express'],
    findingCount: 2,
  },
  {
    repoId: 'repo-2',
    name: 'py-service',
    rootFingerprint: 'fp-2',
    indexedAt: 2,
    updatedAt: 2,
    totalFiles: 8,
    totalLines: 220,
    languageCounts: { python: 8 },
    frameworksDetected: ['FastAPI'],
    findingCount: 1,
  },
];

describe('CommandPalette', () => {
  it('parses path:line and path:Lstart-Lend jump expressions accurately', () => {
    expect(parsePathLineQuery('jwt.ts:40')).toEqual({
      pathQuery: 'jwt.ts',
      startLine: 40,
    });
    expect(parsePathLineQuery('src/auth/jwt.ts:L20-L25')).toEqual({
      pathQuery: 'src/auth/jwt.ts',
      startLine: 20,
      endLine: 25,
    });
    expect(parsePathLineQuery('src/auth/jwt.ts:20-25')).toEqual({
      pathQuery: 'src/auth/jwt.ts',
      startLine: 20,
      endLine: 25,
    });
    expect(parsePathLineQuery('verifyToken')).toBeNull();
    expect(parsePathLineQuery(':40')).toBeNull();
    expect(parsePathLineQuery('jwt.ts:0')).toBeNull();
  });

  it('supports path:line jumps and clamps line bounds to the target file', async () => {
    const user = userEvent.setup();
    const onJumpToFile = vi.fn();
    const onClose = vi.fn();

    render(
      <CommandPalette
        open
        onClose={onClose}
        repoIndex={buildFixtureIndex()}
        cachedRepos={CACHED_REPOS}
        activeRepoId="repo-1"
        onJumpToFile={onJumpToFile}
      />,
    );

    const input = screen.getByRole('combobox', { name: /quick jump/i });
    await user.type(input, 'jwt.ts:40{Enter}');

    expect(onJumpToFile).toHaveBeenCalledWith('src/auth/jwt.ts', 40, undefined);
    expect(onClose).toHaveBeenCalledTimes(1);

    // Also test range syntax with L prefix
    await user.clear(input);
    await user.type(input, 'src/auth/jwt.ts:L20-L25{Enter}');
    expect(onJumpToFile).toHaveBeenLastCalledWith('src/auth/jwt.ts', 20, 25);
  });

  it('searches AST symbols and supports ArrowDown/ArrowUp/Enter keyboard navigation with aria-activedescendant', async () => {
    const user = userEvent.setup();
    const onJumpToFile = vi.fn();
    const onClose = vi.fn();

    render(
      <CommandPalette
        open
        onClose={onClose}
        repoIndex={buildFixtureIndex()}
        cachedRepos={CACHED_REPOS}
        activeRepoId="repo-1"
        onJumpToFile={onJumpToFile}
      />,
    );

    const input = screen.getByRole('combobox', { name: /quick jump/i });
    await user.type(input, 'verify');

    const listbox = screen.getByRole('listbox');
    expect(within(listbox).getByText('verifyToken')).toBeInTheDocument();

    const initialActive = input.getAttribute('aria-activedescendant');
    expect(initialActive).toBeTruthy();

    await user.keyboard('{ArrowDown}');
    const secondActive = input.getAttribute('aria-activedescendant');
    expect(secondActive).toBeTruthy();
    expect(secondActive).not.toBe(initialActive);

    await user.keyboard('{ArrowUp}');
    expect(input.getAttribute('aria-activedescendant')).toBe(initialActive);

    await user.keyboard('{Enter}');
    expect(onJumpToFile).toHaveBeenCalledWith('src/auth/jwt.ts', 12, 30);
    expect(onClose).toHaveBeenCalled();
  });

  it('lists all 6 agent presets, cached repos, and workbench actions including Purge Repo Cache', async () => {
    const user = userEvent.setup();
    const onSelectPreset = vi.fn();
    const onSwitchRepo = vi.fn();
    const onRunAction = vi.fn();
    const onClose = vi.fn();

    render(
      <CommandPalette
        open
        onClose={onClose}
        repoIndex={buildFixtureIndex()}
        cachedRepos={CACHED_REPOS}
        activeRepoId="repo-1"
        onJumpToFile={vi.fn()}
        onSelectPreset={onSelectPreset}
        onSwitchRepo={onSwitchRepo}
        onRunAction={onRunAction}
      />,
    );

    const listbox = screen.getByRole('listbox');
    const presetsGroup = within(listbox).getByRole('group', { name: /agent presets/i });
    expect(within(presetsGroup).getAllByRole('option')).toHaveLength(6);

    const input = screen.getByRole('combobox', { name: /quick jump/i });
    await user.type(input, 'purge');
    await user.keyboard('{Enter}');
    expect(onRunAction).toHaveBeenCalledWith('purge_repo_cache');

    await user.clear(input);
    await user.type(input, 'py-service');
    await user.keyboard('{Enter}');
    expect(onSwitchRepo).toHaveBeenCalledWith('repo-2');

    await user.clear(input);
    await user.type(input, 'onboarding guide');
    await user.keyboard('{Enter}');
    expect(onSelectPreset).toHaveBeenCalledWith(expect.objectContaining({ id: 'onboarding' }));
  });

  it('closes cleanly when Escape is pressed', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();

    render(
      <CommandPalette
        open
        onClose={onClose}
        repoIndex={buildFixtureIndex()}
        onJumpToFile={vi.fn()}
      />,
    );

    const input = screen.getByRole('combobox', { name: /quick jump/i });
    input.focus();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('triggers core workbench actions (diagram, findings, blast radius, export, settings, replay, theme)', async () => {
    const user = userEvent.setup();
    const onRunAction = vi.fn();

    render(
      <CommandPalette
        open
        onClose={vi.fn()}
        repoIndex={buildFixtureIndex()}
        onJumpToFile={vi.fn()}
        onRunAction={onRunAction}
      />,
    );

    const expectedActions: Array<[string, string]> = [
      ['Toggle Architecture Diagram', 'toggle_diagram'],
      ['Filter Findings', 'filter_findings'],
      ['Run Blast Radius', 'run_blast_radius'],
      ['Toggle Explorer Sidebar', 'toggle_left_sidebar'],
      ['Toggle Agent Workbench', 'toggle_right_sidebar'],
      ['Open Export Center', 'open_export_center'],
      ['Open Settings / WebLLM', 'open_settings'],
      ['Open Replay Mode', 'open_replay'],
      ['Toggle Theme', 'toggle_theme'],
    ];

    for (const [label, actionId] of expectedActions) {
      const option = screen.getByRole('option', { name: new RegExp(label, 'i') });
      await user.click(option);
      expect(onRunAction).toHaveBeenLastCalledWith(actionId);
    }
  });
});
