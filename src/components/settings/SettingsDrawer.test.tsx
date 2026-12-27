import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_WEBLLM_MODEL_ID, createDefaultBudgetControls } from '@/engine/llm/webllm';
import { SettingsDrawer } from './SettingsDrawer';

describe('SettingsDrawer', () => {
  it('renders all three settings panels inside a native dialog and closes on button or Esc cancel', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();

    render(
      <SettingsDrawer
        open={true}
        mode="ollama"
        onClose={onClose}
        webllm={{
          webGpuStatus: { supported: true },
          selectedModelId: DEFAULT_WEBLLM_MODEL_ID,
          loadedModelId: null,
          status: 'idle',
          progress: null,
          optedIn: false,
          onOptInChange: vi.fn(),
          onSelectModel: vi.fn(),
          onLoadModel: vi.fn(),
          onUnloadModel: vi.fn(),
        }}
        routing={{
          config: {
            enabled: false,
            plannerModel: 'qwen2.5-coder:3b',
            synthesizerModel: 'qwen2.5-coder:7b',
          },
          defaultModel: 'qwen2.5-coder:7b',
          installedModels: [{ name: 'qwen2.5-coder:7b', sizeBytes: 4_700_000_000 }],
          onChange: vi.fn(),
        }}
        budgets={{
          mode: 'ollama',
          controls: createDefaultBudgetControls('ollama'),
          tokensUsed: 1200,
          onChange: vi.fn(),
          onReset: vi.fn(),
        }}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: /settings/i });
    expect(dialog.tagName).toBe('DIALOG');
    expect(dialog).toHaveAttribute('open');

    // All three panels are composed inside the drawer
    expect(screen.getByRole('heading', { name: /browser webllm/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /dual-model routing/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /context budgets/i })).toBeInTheDocument();

    // Native <dialog> Esc cancel event invokes onClose
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(onClose).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: /close settings/i }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('keeps the native dialog closed when open is false', () => {
    const { container } = render(
      <SettingsDrawer
        open={false}
        mode="webllm"
        onClose={vi.fn()}
        webllm={{
          webGpuStatus: null,
          selectedModelId: DEFAULT_WEBLLM_MODEL_ID,
          loadedModelId: null,
          status: 'idle',
          progress: null,
          optedIn: false,
          onOptInChange: vi.fn(),
          onSelectModel: vi.fn(),
          onLoadModel: vi.fn(),
          onUnloadModel: vi.fn(),
        }}
        routing={{
          config: {
            enabled: false,
            plannerModel: 'qwen2.5-coder:3b',
            synthesizerModel: 'qwen2.5-coder:7b',
          },
          defaultModel: 'qwen2.5-coder:7b',
          installedModels: [],
          onChange: vi.fn(),
        }}
        budgets={{
          mode: 'webllm',
          controls: createDefaultBudgetControls('webllm'),
          tokensUsed: 0,
          onChange: vi.fn(),
          onReset: vi.fn(),
        }}
      />,
    );

    const dialog = container.querySelector('dialog');
    expect(dialog).not.toBeNull();
    expect(dialog).not.toHaveAttribute('open');
  });
});
