import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
import { enrichRepoGraph } from '@/engine/graph';
import { buildMiniApiFixture } from '@/engine/onboarding/testFixtures';
import type { RepoIndex } from '@/types';
import { ManualDiffExplorer } from './ManualDiffExplorer';

function makeZipFile(name: string, files: Record<string, string>): File {
  const zipped = zipSync(
    Object.fromEntries(Object.entries(files).map(([path, content]) => [path, strToU8(content)])),
  );
  return new File([zipped], name, { type: 'application/zip' });
}

describe('ManualDiffExplorer', () => {
  it('renders offline privacy badge, loads sample diff, inspects hotspots, jumps to caller, and checks review items', async () => {
    const user = userEvent.setup();
    const { index, fileContents } = buildMiniApiFixture();
    const onOpenFile = vi.fn();
    const onIndexSnapshot = vi.fn();

    render(
      <ManualDiffExplorer
        index={index}
        fileContents={fileContents}
        onOpenFile={onOpenFile}
        onIndexSnapshot={onIndexSnapshot}
      />,
    );

    expect(screen.getByText(/100% local · offline diff analysis/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /load sample diff/i }));
    await user.click(screen.getByRole('button', { name: /analyze diff/i }));

    expect(screen.getByText(/risk hotspots/i)).toBeInTheDocument();
    expect(screen.getByText(/^HIGH$/)).toBeInTheDocument();
    expect(screen.getByText(/^SIGNATURE CHANGED$/)).toBeInTheDocument();

    const jumpButtons = screen.getAllByRole('button', { name: /jump to caller/i });
    expect(jumpButtons.length).toBeGreaterThan(0);
    await user.click(jumpButtons[0]!);
    expect(onOpenFile).toHaveBeenCalled();

    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes.length).toBeGreaterThan(0);
    expect(screen.getByText(new RegExp(`0\\s*/\\s*${checkboxes.length}\\s+reviewed`, 'i'))).toBeInTheDocument();
    await user.click(checkboxes[0]!);
    expect(screen.getByText(new RegExp(`1\\s*/\\s*${checkboxes.length}\\s+reviewed`, 'i'))).toBeInTheDocument();
  });

  it('analyzes a pasted local git diff touching verifyToken', async () => {
    const user = userEvent.setup();
    const { index, fileContents } = buildMiniApiFixture();
    const onOpenFile = vi.fn();

    const jwtLines = (fileContents['src/auth/jwt.ts'] ?? '').split('\n');
    const verifyLineIdx = jwtLines.findIndex((line) => line.includes('export function verifyToken'));
    const verifyLineNum = verifyLineIdx + 1;
    const rawDiff = [
      'diff --git a/src/auth/jwt.ts b/src/auth/jwt.ts',
      '--- a/src/auth/jwt.ts',
      '+++ b/src/auth/jwt.ts',
      `@@ -${verifyLineNum - 1},3 +${verifyLineNum - 1},3 @@`,
      ` ${jwtLines[verifyLineIdx - 1] ?? ''}`,
      `-${jwtLines[verifyLineIdx] ?? ''}`,
      '+export function verifyToken(raw: string, strict: boolean): TokenPayload | null {',
      ` ${jwtLines[verifyLineIdx + 1] ?? ''}`,
    ].join('\n');

    render(
      <ManualDiffExplorer
        index={index}
        fileContents={fileContents}
        onOpenFile={onOpenFile}
        onIndexSnapshot={vi.fn()}
      />,
    );

    const textarea = screen.getByRole('textbox', { name: /git diff/i });
    await user.click(textarea);
    await user.paste(rawDiff);
    await user.click(screen.getByRole('button', { name: /analyze diff/i }));

    expect(screen.getAllByText('verifyToken').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/src\/routes\/orders\.ts/).length).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: /open file.*src\/auth\/jwt\.ts/i }));
    expect(onOpenFile).toHaveBeenCalledWith('src/auth/jwt.ts');
  });

  it('supports Before vs After snapshot comparison via mocked onIndexSnapshot on uploaded ZIPs', async () => {
    const user = userEvent.setup();
    const { index: beforeIndex, fileContents: beforeContents } = buildMiniApiFixture();
    const afterContents = {
      ...beforeContents,
      'src/auth/jwt.ts': (beforeContents['src/auth/jwt.ts'] ?? '').replace(
        'export function verifyToken(raw: string): TokenPayload | null {',
        'export function verifyToken(raw: string, strict?: boolean): TokenPayload | null {',
      ),
    };
    const afterSymbols = { ...beforeIndex.symbols };
    for (const [id, sym] of Object.entries(afterSymbols)) {
      if (sym.name === 'verifyToken') {
        afterSymbols[id] = {
          ...sym,
          signature: 'export function verifyToken(raw: string, strict?: boolean): TokenPayload | null',
          cyclomaticComplexity: sym.cyclomaticComplexity + 1,
        };
      }
    }
    const enrichedAfter = enrichRepoGraph(beforeIndex.files, [
      ...beforeIndex.edges,
      {
        fromPath: 'src/db/client.ts',
        toPath: 'src/routes/orders.ts',
        importedSymbols: ['handleCreateOrder'],
        isTypeOnly: false,
        isCircularMember: false,
      },
    ]);
    const afterIndex: RepoIndex = {
      ...beforeIndex,
      repoId: 'repo-after',
      rootFingerprint: 'fp-after',
      files: enrichedAfter.files,
      symbols: afterSymbols,
      edges: enrichedAfter.edges,
      circularCycles: enrichedAfter.circularCycles,
      subsystems: enrichedAfter.subsystems,
    };

    const onIndexSnapshot = vi.fn().mockImplementation(async (payload: { name: string }) => {
      if (payload.name.includes('before')) {
        return { index: beforeIndex, fileContents: beforeContents };
      }
      return { index: afterIndex, fileContents: afterContents };
    });

    render(
      <ManualDiffExplorer
        index={beforeIndex}
        fileContents={beforeContents}
        onOpenFile={vi.fn()}
        onIndexSnapshot={onIndexSnapshot}
      />,
    );

    await user.click(screen.getByRole('tab', { name: /compare snapshots/i }));

    const beforeInput = screen.getByLabelText(/upload before snapshot zip/i);
    const afterInput = screen.getByLabelText(/upload after snapshot zip/i);

    await user.upload(beforeInput, makeZipFile('mini-api-before.zip', { 'src/index.ts': 'export const a = 1;\n' }));
    await user.upload(afterInput, makeZipFile('mini-api-after.zip', { 'src/index.ts': 'export const a = 2;\n' }));

    await waitFor(() => {
      expect(onIndexSnapshot).toHaveBeenCalledTimes(2);
    });

    await waitFor(() => {
      expect(screen.getByText(/architectural coupling delta/i)).toBeInTheDocument();
    });
    expect(screen.getByRole('heading', { name: /new circular dependencies/i })).toBeInTheDocument();
    expect(screen.getAllByText(/src\/routes\/orders\.ts/).length).toBeGreaterThan(0);
  });

  it('supports read-only folder snapshot picking via showDirectoryPicker with mode: read', async () => {
    const user = userEvent.setup();
    const { index: beforeIndex, fileContents: beforeContents } = buildMiniApiFixture();
    const onIndexSnapshot = vi.fn().mockResolvedValue({
      index: beforeIndex,
      fileContents: beforeContents,
    });

    const mockHandle = {
      kind: 'directory' as const,
      name: 'local-after-snap',
      async *values() {
        yield {
          kind: 'file' as const,
          name: 'index.ts',
          getFile: async () => ({
            size: 18,
            lastModified: 1,
            arrayBuffer: async () => new TextEncoder().encode('export const x=1;\n').buffer,
          }),
        };
      },
    };
    const showDirectoryPicker = vi.fn().mockResolvedValue(mockHandle);
    Object.defineProperty(window, 'showDirectoryPicker', {
      configurable: true,
      value: showDirectoryPicker,
    });

    try {
      render(
        <ManualDiffExplorer
          index={beforeIndex}
          fileContents={beforeContents}
          onOpenFile={vi.fn()}
          onIndexSnapshot={onIndexSnapshot}
        />,
      );

      await user.click(screen.getByRole('tab', { name: /compare snapshots/i }));
      await user.click(screen.getByRole('button', { name: /use active repo/i }));

      const folderButtons = screen.getAllByRole('button', { name: /select folder/i });
      await user.click(folderButtons[1]!);

      await waitFor(() => {
        expect(showDirectoryPicker).toHaveBeenCalledWith({ mode: 'read' });
        expect(onIndexSnapshot).toHaveBeenCalledWith(
          expect.objectContaining({ name: 'local-after-snap' }),
        );
      });
    } finally {
      Reflect.deleteProperty(window, 'showDirectoryPicker');
    }
  });

  it('computes snapshot comparison reliably when Before and After ZIPs index concurrently', async () => {
    const user = userEvent.setup();
    const { index: beforeIndex, fileContents: beforeContents } = buildMiniApiFixture();
    const afterContents: Record<string, string> = {
      ...beforeContents,
      'src/auth/jwt.ts': beforeContents['src/auth/jwt.ts']!.replace(
        'export function verifyToken(raw: string): TokenPayload | null {',
        'export function verifyToken(raw: string, strict?: boolean): TokenPayload | null {',
      ),
    };
    const afterIndex: RepoIndex = {
      ...beforeIndex,
      repoId: 'repo-after-concurrent',
      rootFingerprint: 'fp-after-concurrent',
    };

    let resolveBefore!: (value: { index: RepoIndex; fileContents: Record<string, string> }) => void;
    let resolveAfter!: (value: { index: RepoIndex; fileContents: Record<string, string> }) => void;
    const beforePromise = new Promise<{ index: RepoIndex; fileContents: Record<string, string> }>(
      (resolve) => {
        resolveBefore = resolve;
      },
    );
    const afterPromise = new Promise<{ index: RepoIndex; fileContents: Record<string, string> }>(
      (resolve) => {
        resolveAfter = resolve;
      },
    );

    const onIndexSnapshot = vi.fn().mockImplementation((payload: { name: string }) => {
      return payload.name.includes('before') ? beforePromise : afterPromise;
    });

    render(
      <ManualDiffExplorer
        index={beforeIndex}
        fileContents={beforeContents}
        onOpenFile={vi.fn()}
        onIndexSnapshot={onIndexSnapshot}
      />,
    );

    await user.click(screen.getByRole('tab', { name: /compare snapshots/i }));

    const beforeInput = screen.getByLabelText(/upload before snapshot zip/i);
    const afterInput = screen.getByLabelText(/upload after snapshot zip/i);

    await user.upload(
      beforeInput,
      makeZipFile('concurrent-before.zip', { 'src/index.ts': 'export const a = 1;\n' }),
    );
    await user.upload(
      afterInput,
      makeZipFile('concurrent-after.zip', { 'src/index.ts': 'export const a = 2;\n' }),
    );

    await waitFor(() => {
      expect(onIndexSnapshot).toHaveBeenCalledTimes(2);
    });

    // Resolve both while both closures originated from the initial null-snapshot render
    resolveAfter({ index: afterIndex, fileContents: afterContents });
    resolveBefore({ index: beforeIndex, fileContents: beforeContents });

    await waitFor(() => {
      expect(screen.getByText(/architectural coupling delta/i)).toBeInTheDocument();
    });
  });

  it('discards stale in-flight snapshot results when a side is cleared or replaced before resolution', async () => {
    const user = userEvent.setup();
    const { index: baseIndex, fileContents: baseContents } = buildMiniApiFixture();
    const staleIndex: RepoIndex = {
      ...baseIndex,
      repoId: 'repo-stale',
      name: 'stale-snapshot',
    };
    const freshIndex: RepoIndex = {
      ...baseIndex,
      repoId: 'repo-fresh',
      name: 'fresh-snapshot',
    };

    const resolvers: Array<
      (value: { index: RepoIndex; fileContents: Record<string, string> }) => void
    > = [];
    const onIndexSnapshot = vi.fn().mockImplementation(
      () =>
        new Promise<{ index: RepoIndex; fileContents: Record<string, string> }>((resolve) => {
          resolvers.push(resolve);
        }),
    );

    render(
      <ManualDiffExplorer
        index={baseIndex}
        fileContents={baseContents}
        onOpenFile={vi.fn()}
        onIndexSnapshot={onIndexSnapshot}
      />,
    );

    await user.click(screen.getByRole('tab', { name: /compare snapshots/i }));
    const beforeInput = screen.getByLabelText(/upload before snapshot zip/i);

    // 1. Start first upload, then replace it with a second upload on the same side before first resolves
    await user.upload(
      beforeInput,
      makeZipFile('first-stale.zip', { 'src/index.ts': 'export const v = 1;\n' }),
    );
    await waitFor(() => expect(resolvers.length).toBe(1));

    await user.upload(
      beforeInput,
      makeZipFile('second-fresh.zip', { 'src/index.ts': 'export const v = 2;\n' }),
    );
    await waitFor(() => expect(resolvers.length).toBe(2));

    // Resolve fresh upload first, then resolve stale upload afterward
    resolvers[1]!({ index: freshIndex, fileContents: baseContents });
    await waitFor(() => {
      expect(screen.getByText('second-fresh.zip')).toBeInTheDocument();
    });

    resolvers[0]!({ index: staleIndex, fileContents: baseContents });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByText('second-fresh.zip')).toBeInTheDocument();
    expect(screen.queryByText('first-stale.zip')).not.toBeInTheDocument();

    // 2. Start third upload on Before side, then click Clear before it resolves -> must stay cleared
    await user.upload(
      beforeInput,
      makeZipFile('third-cleared.zip', { 'src/index.ts': 'export const v = 3;\n' }),
    );
    await waitFor(() => expect(resolvers.length).toBe(3));

    const clearBeforeBtn = screen.getByRole('button', { name: /clear before snapshot/i });
    await user.click(clearBeforeBtn);
    expect(screen.queryByText('second-fresh.zip')).not.toBeInTheDocument();

    resolvers[2]!({ index: staleIndex, fileContents: baseContents });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText('third-cleared.zip')).not.toBeInTheDocument();
  });
});
