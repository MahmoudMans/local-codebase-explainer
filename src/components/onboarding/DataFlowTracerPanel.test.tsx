import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { buildMiniApiFixture } from '@/engine/onboarding/testFixtures';
import { DataFlowTracerPanel } from './DataFlowTracerPanel';

describe('DataFlowTracerPanel', () => {
  it('lists detected routes and traces selected handler with verified step jumps', async () => {
    const user = userEvent.setup();
    const onJumpToLocation = vi.fn();
    const { index, fileContents } = buildMiniApiFixture();

    render(
      <DataFlowTracerPanel
        index={index}
        fileContents={fileContents}
        onJumpToLocation={onJumpToLocation}
      />,
    );

    const entrySelect = screen.getByRole('combobox', { name: /entry point/i });
    const ordersOption = Array.from(entrySelect.querySelectorAll('option')).find((opt) =>
      opt.textContent?.includes('handleCreateOrder'),
    );
    expect(ordersOption).toBeDefined();

    await user.selectOptions(entrySelect, ordersOption!.value);

    const jumpButtons = screen.getAllByRole('button', { name: /src\/services\/orderService\.ts:L\d+/i });
    expect(jumpButtons.length).toBeGreaterThanOrEqual(1);
    await user.click(jumpButtons[0]!);
    expect(onJumpToLocation).toHaveBeenCalledWith(
      'src/services/orderService.ts',
      expect.any(Number),
      expect.any(Number),
    );
  });

  it('toggles inline numbered code snippet peeks per step', async () => {
    const user = userEvent.setup();
    const { index, fileContents } = buildMiniApiFixture();

    render(
      <DataFlowTracerPanel
        index={index}
        fileContents={fileContents}
        activeFilePath="src/routes/login.ts"
        onJumpToLocation={vi.fn()}
      />,
    );

    const peekButtons = screen.getAllByRole('button', { name: /peek code/i });
    expect(peekButtons.length).toBeGreaterThanOrEqual(1);
    expect(peekButtons[0]).toHaveAttribute('aria-expanded', 'false');

    await user.click(peekButtons[0]!);
    expect(peekButtons[0]).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: /hide code/i })).toBeInTheDocument();
  });

  it('toggles Mermaid sequence preview card and fires onOpenDiagram', async () => {
    const user = userEvent.setup();
    const onOpenDiagram = vi.fn();
    const { index, fileContents } = buildMiniApiFixture();

    render(
      <DataFlowTracerPanel
        index={index}
        fileContents={fileContents}
        onJumpToLocation={vi.fn()}
        onOpenDiagram={onOpenDiagram}
      />,
    );

    const toggleBtn = screen.getByRole('button', { name: /show sequence mermaid/i });
    await user.click(toggleBtn);
    expect(screen.getByText(/sequenceDiagram/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /open in diagram canvas/i }));
    expect(onOpenDiagram).toHaveBeenCalledWith(
      expect.stringContaining('sequenceDiagram'),
      expect.any(String),
      expect.stringMatching(/^src\//),
    );
  });

  it('passes the dropdown-selected entryFilePath to onOpenDiagram', async () => {
    const user = userEvent.setup();
    const onOpenDiagram = vi.fn();
    const { index, fileContents } = buildMiniApiFixture();

    render(
      <DataFlowTracerPanel
        index={index}
        fileContents={fileContents}
        activeFilePath="src/routes/login.ts"
        onJumpToLocation={vi.fn()}
        onOpenDiagram={onOpenDiagram}
      />,
    );

    const entrySelect = screen.getByRole('combobox', { name: /entry point/i });
    const ordersOption = Array.from(entrySelect.querySelectorAll('option')).find((opt) =>
      opt.textContent?.includes('handleCreateOrder'),
    );
    expect(ordersOption).toBeDefined();
    await user.selectOptions(entrySelect, ordersOption!.value);

    await user.click(screen.getByRole('button', { name: /show sequence mermaid/i }));
    await user.click(screen.getByRole('button', { name: /open in diagram canvas/i }));

    expect(onOpenDiagram).toHaveBeenCalledWith(
      expect.stringContaining('sequenceDiagram'),
      expect.any(String),
      'src/routes/orders.ts',
    );
  });
});
