import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { OllamaInstalledModel } from '@/engine/llm';
import { DualModelRoutingPanel } from './DualModelRoutingPanel';

const INSTALLED_MODELS: OllamaInstalledModel[] = [
  { name: 'qwen2.5-coder:1.5b', sizeBytes: 1_000_000_000, parameterSize: '1.5B' },
  { name: 'qwen2.5-coder:3b', sizeBytes: 1_900_000_000, parameterSize: '3.1B' },
  { name: 'qwen2.5-coder:7b', sizeBytes: 4_700_000_000, parameterSize: '7.6B' },
  { name: 'qwen2.5-coder:14b', sizeBytes: 9_000_000_000, parameterSize: '14.8B' },
];

describe('DualModelRoutingPanel', () => {
  it('toggles dual-model routing and updates planner/synthesizer dropdowns independently', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    const { rerender } = render(
      <DualModelRoutingPanel
        config={{
          enabled: false,
          plannerModel: 'qwen2.5-coder:3b',
          synthesizerModel: 'qwen2.5-coder:7b',
        }}
        defaultModel="qwen2.5-coder:7b"
        installedModels={INSTALLED_MODELS}
        onChange={onChange}
      />,
    );

    const toggle = screen.getByRole('checkbox', { name: /enable dual-model routing/i });
    expect(toggle).not.toBeChecked();
    expect(screen.getByLabelText(/fast planner \/ triage/i)).toBeDisabled();

    await user.click(toggle);
    expect(onChange).toHaveBeenCalledWith({
      enabled: true,
      plannerModel: 'qwen2.5-coder:3b',
      synthesizerModel: 'qwen2.5-coder:7b',
    });

    rerender(
      <DualModelRoutingPanel
        config={{
          enabled: true,
          plannerModel: 'qwen2.5-coder:3b',
          synthesizerModel: 'qwen2.5-coder:7b',
        }}
        defaultModel="qwen2.5-coder:7b"
        installedModels={INSTALLED_MODELS}
        onChange={onChange}
      />,
    );

    await user.selectOptions(screen.getByLabelText(/fast planner \/ triage/i), 'qwen2.5-coder:1.5b');
    expect(onChange).toHaveBeenLastCalledWith({
      enabled: true,
      plannerModel: 'qwen2.5-coder:1.5b',
      synthesizerModel: 'qwen2.5-coder:7b',
    });

    await user.selectOptions(
      screen.getByLabelText(/primary synthesis \/ patch/i),
      'qwen2.5-coder:14b',
    );
    expect(onChange).toHaveBeenLastCalledWith({
      enabled: true,
      plannerModel: 'qwen2.5-coder:3b',
      synthesizerModel: 'qwen2.5-coder:14b',
    });
  });

  it('applies 1-click RAM-tier presets cleanly', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    render(
      <DualModelRoutingPanel
        config={{
          enabled: true,
          plannerModel: 'qwen2.5-coder:3b',
          synthesizerModel: 'qwen2.5-coder:7b',
        }}
        defaultModel="qwen2.5-coder:7b"
        installedModels={INSTALLED_MODELS}
        onChange={onChange}
      />,
    );

    await user.click(screen.getByRole('button', { name: /8gb/i }));
    expect(onChange).toHaveBeenLastCalledWith({
      enabled: true,
      plannerModel: 'qwen2.5-coder:1.5b',
      synthesizerModel: 'qwen2.5-coder:3b',
    });

    await user.click(screen.getByRole('button', { name: /16gb/i }));
    expect(onChange).toHaveBeenLastCalledWith({
      enabled: true,
      plannerModel: 'qwen2.5-coder:3b',
      synthesizerModel: 'qwen2.5-coder:7b',
    });

    await user.click(screen.getByRole('button', { name: /32gb\+/i }));
    expect(onChange).toHaveBeenLastCalledWith({
      enabled: true,
      plannerModel: 'qwen2.5-coder:3b',
      synthesizerModel: 'qwen2.5-coder:14b',
    });
  });

  it('keeps missing assigned models visible with a not-installed marker', () => {
    render(
      <DualModelRoutingPanel
        config={{
          enabled: true,
          plannerModel: 'custom-planner:3b',
          synthesizerModel: 'qwen2.5-coder:14b',
        }}
        defaultModel="qwen2.5-coder:7b"
        installedModels={INSTALLED_MODELS.slice(0, 2)}
        onChange={vi.fn()}
      />,
    );

    const plannerSelect = screen.getByLabelText(/fast planner \/ triage/i);
    const synthesizerSelect = screen.getByLabelText(/primary synthesis \/ patch/i);
    expect(
      within(plannerSelect).getByRole('option', { name: /custom-planner:3b \(not installed\)/i }),
    ).toBeInTheDocument();
    expect(
      within(synthesizerSelect).getByRole('option', {
        name: /qwen2\.5-coder:14b \(not installed\)/i,
      }),
    ).toBeInTheDocument();
  });
});
