import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { buildMiniApiFixture } from '@/engine/onboarding/testFixtures';
import { BlastRadiusPanel } from './BlastRadiusPanel';

describe('BlastRadiusPanel', () => {
  it('switches hop depth 1 -> 2 -> 3 and groups direct vs transitive callers', async () => {
    const user = userEvent.setup();
    const { index } = buildMiniApiFixture();

    // Build a deterministic 3-hop chain: d -> c -> b -> a (target)
    const makeNode = (path: string) => ({
      path,
      language: 'typescript',
      sizeBytes: 100,
      lineCount: 10,
      sha256: path,
      isTestFile: false,
      isEntryPoint: path === 'src/d.ts',
      symbolIds: [],
      exportNames: [],
      importsRaw: [],
      fanIn: 1,
      fanOut: 1,
      hubScore: 0.4,
      maxFunctionComplexity: 1,
      skeletonText: '',
    });
    const chainIndex = {
      ...index,
      files: {
        'src/a.ts': makeNode('src/a.ts'),
        'src/b.ts': makeNode('src/b.ts'),
        'src/c.ts': makeNode('src/c.ts'),
        'src/d.ts': makeNode('src/d.ts'),
      },
      edges: [
        { fromPath: 'src/b.ts', toPath: 'src/a.ts', importedSymbols: ['a'], isTypeOnly: false, isCircularMember: false },
        { fromPath: 'src/c.ts', toPath: 'src/b.ts', importedSymbols: ['b'], isTypeOnly: false, isCircularMember: false },
        { fromPath: 'src/d.ts', toPath: 'src/c.ts', importedSymbols: ['c'], isTypeOnly: false, isCircularMember: false },
      ],
      circularCycles: [],
    };

    render(
      <BlastRadiusPanel
        index={chainIndex}
        activeFilePath="src/a.ts"
        onSelectFile={vi.fn()}
        onHighlightPaths={vi.fn()}
        onOpenDiagramFocus={vi.fn()}
      />,
    );

    // Hop 1: only direct caller (b.ts)
    await user.click(screen.getByRole('button', { name: /^1 hop$/i }));
    expect(screen.getByText(/direct callers — hop 1/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /src\/b\.ts/i })).toBeInTheDocument();
    expect(screen.queryByText(/transitive — hop 2/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/transitive — hop 3/i)).not.toBeInTheDocument();

    // Hop 2: adds c.ts
    await user.click(screen.getByRole('button', { name: /^2 hops$/i }));
    expect(screen.getByText(/direct callers — hop 1/i)).toBeInTheDocument();
    expect(screen.getByText(/transitive — hop 2/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /src\/c\.ts/i })).toBeInTheDocument();
    expect(screen.queryByText(/transitive — hop 3/i)).not.toBeInTheDocument();

    // Hop 3: adds d.ts
    await user.click(screen.getByRole('button', { name: /^3 hops$/i }));
    expect(screen.getByRole('button', { name: /^3 hops$/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByText(/transitive — hop 3/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /src\/d\.ts/i })).toBeInTheDocument();
  });

  it('calls onSelectFile, onHighlightPaths toggle, and onOpenDiagramFocus', async () => {
    const user = userEvent.setup();
    const onSelectFile = vi.fn();
    const onHighlightPaths = vi.fn();
    const onOpenDiagramFocus = vi.fn();
    const { index } = buildMiniApiFixture();

    render(
      <BlastRadiusPanel
        index={index}
        activeFilePath="src/db/client.ts"
        onSelectFile={onSelectFile}
        onHighlightPaths={onHighlightPaths}
        onOpenDiagramFocus={onOpenDiagramFocus}
      />,
    );

    // Click direct caller row
    const callerBtn = screen.getByRole('button', { name: /src\/auth\/jwt\.ts/i });
    await user.click(callerBtn);
    expect(onSelectFile).toHaveBeenCalledWith('src/auth/jwt.ts');

    // Toggle highlight ON and OFF
    const highlightBtn = screen.getByRole('button', { name: /highlight in tree & diagram/i });
    await user.click(highlightBtn);
    expect(highlightBtn).toHaveAttribute('aria-pressed', 'true');
    expect(onHighlightPaths).toHaveBeenLastCalledWith(
      expect.arrayContaining(['src/db/client.ts', 'src/auth/jwt.ts']),
    );

    await user.click(highlightBtn);
    expect(highlightBtn).toHaveAttribute('aria-pressed', 'false');
    expect(onHighlightPaths).toHaveBeenLastCalledWith([]);

    // Open diagram focus
    await user.click(screen.getByRole('button', { name: /view impact in diagram/i }));
    expect(onOpenDiagramFocus).toHaveBeenCalledWith('src/db/client.ts', 2);
  });

  it('updates blast radius when picking a different target file', async () => {
    const user = userEvent.setup();
    const { index } = buildMiniApiFixture();

    render(
      <BlastRadiusPanel
        index={index}
        activeFilePath="src/db/client.ts"
        onSelectFile={vi.fn()}
        onHighlightPaths={vi.fn()}
        onOpenDiagramFocus={vi.fn()}
      />,
    );

    const picker = screen.getByRole('combobox', { name: /target file/i });
    await user.selectOptions(picker, 'src/utils/legacy.ts');
    expect(screen.getByText(/no upstream callers depend on this file/i)).toBeInTheDocument();
  });

  it('syncs blast result via onBlastResultChange and displays clean hop labels', async () => {
    const user = userEvent.setup();
    const onBlastResultChange = vi.fn();
    const { index } = buildMiniApiFixture();

    render(
      <BlastRadiusPanel
        index={index}
        activeFilePath="src/db/client.ts"
        onSelectFile={vi.fn()}
        onHighlightPaths={vi.fn()}
        onOpenDiagramFocus={vi.fn()}
        onBlastResultChange={onBlastResultChange}
      />,
    );

    expect(onBlastResultChange).toHaveBeenCalledWith(
      'src/db/client.ts',
      2,
      expect.objectContaining({ totalImpacted: expect.any(Number) }),
    );
    expect(screen.getByText(/^Hop 2$/i)).toBeInTheDocument();
    expect(screen.queryByText(/2\.\.2/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^3 hops$/i }));
    expect(screen.getByText(/^Hops 2–3$/i)).toBeInTheDocument();
    expect(onBlastResultChange).toHaveBeenLastCalledWith(
      'src/db/client.ts',
      3,
      expect.objectContaining({ totalImpacted: expect.any(Number) }),
    );

    await user.selectOptions(screen.getByRole('combobox', { name: /target file/i }), 'src/utils/legacy.ts');
    expect(onBlastResultChange).toHaveBeenLastCalledWith(
      'src/utils/legacy.ts',
      3,
      expect.objectContaining({ totalImpacted: 0 }),
    );
  });

  it('syncs highlight toggle button with external highlightedPaths (e.g. Cmd/Ctrl+B) and renders an h2 heading', async () => {
    const user = userEvent.setup();
    const onHighlightPaths = vi.fn();
    const { index } = buildMiniApiFixture();

    render(
      <BlastRadiusPanel
        index={index}
        activeFilePath="src/db/client.ts"
        highlightedPaths={new Set(['src/db/client.ts', 'src/auth/jwt.ts'])}
        onSelectFile={vi.fn()}
        onHighlightPaths={onHighlightPaths}
        onOpenDiagramFocus={vi.fn()}
      />,
    );

    // Must render a level-2 heading above h3 hop groups so heading levels never skip
    expect(screen.getByRole('heading', { level: 2, name: /blast radius/i })).toBeInTheDocument();

    // Button reflects externally active highlight and clears on the very first click
    const highlightBtn = screen.getByRole('button', { name: /highlight in tree & diagram/i });
    expect(highlightBtn).toHaveAttribute('aria-pressed', 'true');

    await user.click(highlightBtn);
    expect(onHighlightPaths).toHaveBeenCalledWith([]);
  });
});
