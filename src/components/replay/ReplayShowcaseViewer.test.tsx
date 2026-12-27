import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { buildSanitizedReplaySnapshot } from '@/engine/replay';
import { buildMiniApiFixture } from '@/engine/onboarding/testFixtures';
import { MINI_API_REPLAY_SNAPSHOT } from '@/samples/miniApiReplaySnapshot';
import { ReplayShowcaseViewer } from './index';

const MOCK_SVG = (id: string) =>
  `<svg id="${id}" viewBox="0 0 600 300" xmlns="http://www.w3.org/2000/svg"><g class="node" id="flowchart-n_auth-1"><rect width="120" height="40" /><text>Authentication</text></g></svg>`;

describe('ReplayShowcaseViewer', () => {
  it('loads bundled MINI_API_REPLAY_SNAPSHOT with model badge and HTTPS mixed-content notice', () => {
    render(
      <ReplayShowcaseViewer
        initialSnapshot={MINI_API_REPLAY_SNAPSHOT}
        isHttpsOrigin={true}
        renderMermaidFn={async (id) => ({ svg: MOCK_SVG(id) })}
      />,
    );

    expect(screen.getByText(/Static Replay · Zero Setup/i)).toBeInTheDocument();
    expect(screen.getByText(/qwen2\.5-coder:7b \(local Ollama\)/)).toBeInTheDocument();
    expect(screen.getByText(/HTTPS Mixed-Content Notice/i)).toBeInTheDocument();
    expect(screen.getByText(/http:\/\/localhost:11434/)).toBeInTheDocument();
    expect(screen.getByText(/How does authentication work end to end/i)).toBeInTheDocument();
  });

  it('jumps to and highlights the exact line range in the Snippet Reader when clicking a verified citation', async () => {
    const user = userEvent.setup();
    render(
      <ReplayShowcaseViewer
        initialSnapshot={MINI_API_REPLAY_SNAPSHOT}
        isHttpsOrigin={false}
        renderMermaidFn={async (id) => ({ svg: MOCK_SVG(id) })}
      />,
    );

    // Click citation `src/auth/jwt.ts:L5`
    const citationButtons = screen.getAllByRole('button', { name: /src\/auth\/jwt\.ts:L5/i });
    await user.click(citationButtons[0]!);

    expect(screen.getByTestId('replay-snippet-filepath')).toHaveTextContent('src/auth/jwt.ts');
    const highlightedLine = screen.getByTestId('replay-snippet-line-5');
    expect(highlightedLine).toHaveAttribute('data-highlighted', 'true');
    expect(highlightedLine).toHaveTextContent('[REDACTED:API_KEY]');

    // Also test a multi-line range citation (`src/db/client.ts:L19-L23`)
    const sqlButtons = screen.getAllByRole('button', { name: /src\/db\/client\.ts:L19-L23/i });
    await user.click(sqlButtons[0]!);

    expect(screen.getByTestId('replay-snippet-filepath')).toHaveTextContent('src/db/client.ts');
    expect(screen.getByTestId('replay-snippet-line-19')).toHaveAttribute('data-highlighted', 'true');
    expect(screen.getByTestId('replay-snippet-line-20')).toHaveAttribute('data-highlighted', 'true');
    expect(screen.getByTestId('replay-snippet-line-23')).toHaveAttribute('data-highlighted', 'true');
    expect(screen.getByTestId('replay-snippet-line-18')).toHaveAttribute('data-highlighted', 'false');
  });

  it('renders Mermaid diagrams safely via DOMParser and supports clicking mapped nodes', async () => {
    const user = userEvent.setup();
    const renderMock = vi.fn(async (id: string) => ({ svg: MOCK_SVG(id) }));

    render(
      <ReplayShowcaseViewer
        initialSnapshot={MINI_API_REPLAY_SNAPSHOT}
        renderMermaidFn={renderMock}
      />,
    );

    await user.click(screen.getByRole('tab', { name: /Diagrams/i }));

    await waitFor(() => {
      expect(renderMock).toHaveBeenCalled();
    });

    const node = await screen.findByLabelText(/Inspect Authentication/i);
    await user.click(node);

    // Mapped file list should expose src/auth/jwt.ts button and open it in snippet reader
    const mappedFileBtn = await screen.findByRole('button', { name: /Open src\/auth\/jwt\.ts/i });
    await user.click(mappedFileBtn);
    expect(screen.getByTestId('replay-snippet-filepath')).toHaveTextContent('src/auth/jwt.ts');
  });

  it('imports a sanitized exported ReplaySnapshot JSON file cleanly and rejects invalid JSON', async () => {
    const user = userEvent.setup();
    const { index, fileContents } = buildMiniApiFixture();
    const exported = buildSanitizedReplaySnapshot({
      index,
      fileContents,
      threads: [],
      generatedWithModel: 'codellama:7b (custom export)',
      repoSummary: 'Custom exported snapshot summary.',
    });

    render(
      <ReplayShowcaseViewer
        initialSnapshot={MINI_API_REPLAY_SNAPSHOT}
        renderMermaidFn={async (id) => ({ svg: MOCK_SVG(id) })}
      />,
    );

    const fileInput = screen.getByLabelText(/Import \.json Snapshot/i);
    const validFile = new File([exported.jsonString], 'snapshot.json', {
      type: 'application/json',
    });
    await user.upload(fileInput, validFile);

    await waitFor(() => {
      expect(screen.getByText(/codellama:7b \(custom export\)/)).toBeInTheDocument();
    });
    expect(screen.getByText(/Custom exported snapshot summary\./)).toBeInTheDocument();

    // Reject wrong schemaVersion
    const badFile = new File([JSON.stringify({ schemaVersion: 99 })], 'bad.json', {
      type: 'application/json',
    });
    await user.upload(fileInput, badFile);
    expect(await screen.findByRole('alert')).toHaveTextContent(/schemaVersion/i);

    // Reload bundled mini-api showcase
    await user.click(screen.getByRole('button', { name: /Load Bundled mini-api Showcase/i }));
    expect(screen.getByText(/qwen2\.5-coder:7b \(local Ollama\)/)).toBeInTheDocument();
  });

  it('shows Findings and Curated Files tabs and calls onExit when clicking Exit Replay', async () => {
    const user = userEvent.setup();
    const onExit = vi.fn();

    render(
      <ReplayShowcaseViewer
        initialSnapshot={MINI_API_REPLAY_SNAPSHOT}
        onExit={onExit}
        renderMermaidFn={async (id) => ({ svg: MOCK_SVG(id) })}
      />,
    );

    await user.click(screen.getByRole('tab', { name: /Findings/i }));
    expect(screen.getByText('SEC-001')).toBeInTheDocument();
    expect(screen.getByText('SEC-003')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /Curated Files/i }));
    await user.click(screen.getByRole('button', { name: /src\/services\/pricingEngine\.ts/i }));
    expect(screen.getByTestId('replay-snippet-filepath')).toHaveTextContent(
      'src/services/pricingEngine.ts',
    );

    await user.click(screen.getByRole('button', { name: /Exit Replay/i }));
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it('exposes clean landmark structure and keyboard arrow navigation across Replay tabs', async () => {
    const user = userEvent.setup();
    render(
      <ReplayShowcaseViewer
        theme="light"
        renderMermaidFn={vi.fn(async () => ({ svg: '<svg viewBox="0 0 100 50"></svg>' }))}
      />,
    );

    expect(screen.getByRole('main')).toBeInTheDocument();
    const tablist = screen.getByRole('tablist', { name: /Replay sections/i });
    expect(tablist.tagName).toBe('DIV');

    const qaTab = screen.getByRole('tab', { name: /Recorded Q&A/i });
    qaTab.focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: /Diagrams/i })).toHaveAttribute('aria-selected', 'true');
  });

  it('does not auto-scroll the snippet reader on initial mount, but scrolls on explicit citation jump', async () => {
    const user = userEvent.setup();
    const scrollIntoViewMock = vi.fn();
    const originalScrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoViewMock;

    try {
      render(
        <ReplayShowcaseViewer
          initialSnapshot={MINI_API_REPLAY_SNAPSHOT}
          isHttpsOrigin={false}
          renderMermaidFn={async (id) => ({ svg: MOCK_SVG(id) })}
        />,
      );

      // Initial mount must NOT scroll the viewport down to the snippet reader (prevents mobile top cut-off)
      expect(scrollIntoViewMock).not.toHaveBeenCalled();

      // Clicking a verified citation DOES scroll the targeted line into view
      const citationButtons = screen.getAllByRole('button', { name: /src\/auth\/jwt\.ts:L5/i });
      await user.click(citationButtons[0]!);
      expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
    } finally {
      Element.prototype.scrollIntoView = originalScrollIntoView;
    }
  });

  it('uses compact responsive height on the mobile diagram container without excessive blank space', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <ReplayShowcaseViewer
        initialSnapshot={MINI_API_REPLAY_SNAPSHOT}
        isHttpsOrigin={false}
        renderMermaidFn={async (id) => ({ svg: MOCK_SVG(id) })}
      />,
    );

    await user.click(screen.getByRole('tab', { name: /Diagrams/i }));
    await waitFor(() => {
      expect(container.querySelector('svg[id^="ce-replay-mermaid-"]')).not.toBeNull();
    });
    const mountBox = container.querySelector('svg[id^="ce-replay-mermaid-"]')?.parentElement;
    expect(mountBox?.className).toContain('min-h-[120px]');
    expect(mountBox?.className).toContain('@3xl:min-h-[220px]');
  });
});
