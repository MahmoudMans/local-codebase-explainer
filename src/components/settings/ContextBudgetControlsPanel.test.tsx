import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { createDefaultBudgetControls } from '@/engine/llm/webllm';
import { ContextBudgetControlsPanel } from './ContextBudgetControlsPanel';

describe('ContextBudgetControlsPanel', () => {
  it('displays healthy, warning (>=85%), and ceiling (>=100%) token consumption states', () => {
    const controls = createDefaultBudgetControls('webllm');
    const { rerender } = render(
      <ContextBudgetControlsPanel
        mode="webllm"
        controls={controls}
        tokensUsed={1600}
        onChange={vi.fn()}
        onReset={vi.fn()}
      />,
    );

    expect(screen.getByText(/50%/)).toBeInTheDocument();
    expect(screen.getByText(/Within budget/i)).toBeInTheDocument();
    expect(screen.queryByText(/Approaching ceiling/i)).not.toBeInTheDocument();

    rerender(
      <ContextBudgetControlsPanel
        mode="webllm"
        controls={controls}
        tokensUsed={2720}
        onChange={vi.fn()}
        onReset={vi.fn()}
      />,
    );

    expect(screen.getByText(/85%/)).toBeInTheDocument();
    expect(screen.getByText(/Approaching ceiling/i)).toBeInTheDocument();

    rerender(
      <ContextBudgetControlsPanel
        mode="webllm"
        controls={controls}
        tokensUsed={3200}
        onChange={vi.fn()}
        onReset={vi.fn()}
      />,
    );

    expect(screen.getByText(/100%/)).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/Budget ceiling reached/i);
  });

  it('clamps numeric changes to mode caps, toggles switches, and resets to default', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onReset = vi.fn();
    const controls = createDefaultBudgetControls('webllm');

    render(
      <ContextBudgetControlsPanel
        mode="webllm"
        controls={controls}
        tokensUsed={400}
        stepsUsed={2}
        onChange={onChange}
        onReset={onReset}
      />,
    );

    const maxStepsNumber = screen.getByLabelText(/max steps value/i);
    fireEvent.change(maxStepsNumber, { target: { value: '99' } });
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ maxSteps: 5 }), // Mode B ceiling
    );

    const maxLinesNumber = screen.getByLabelText(/max lines\/read value/i);
    fireEvent.change(maxLinesNumber, { target: { value: '50' } });
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ maxLinesPerRead: 50 }),
    );

    const repoMapNumber = screen.getByLabelText(/repo map cap value/i);
    fireEvent.change(repoMapNumber, { target: { value: '600' } });
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ repoMapMaxTokens: 600 }),
    );

    await user.click(screen.getByRole('checkbox', { name: /skeleton-first/i }));
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ skeletonFirst: false }),
    );

    await user.click(screen.getByRole('checkbox', { name: /strict verification/i }));
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ strictVerification: false }),
    );

    await user.click(screen.getByRole('button', { name: /reset to mode default/i }));
    expect(onReset).toHaveBeenCalledTimes(1);
  });
});
