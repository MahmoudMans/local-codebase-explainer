import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_WEBLLM_MODEL_ID, WEBLLM_MODEL_CATALOG } from '@/engine/llm/webllm';
import { WebLLMOptInCard } from './WebLLMOptInCard';

describe('WebLLMOptInCard', () => {
  it('blocks downloading until opt-in checkbox is acknowledged and renders MB/VRAM warning', async () => {
    const user = userEvent.setup();
    const onOptInChange = vi.fn();
    const onLoadModel = vi.fn();
    const onSelectModel = vi.fn();

    const { rerender } = render(
      <WebLLMOptInCard
        webGpuStatus={{ supported: true, hasShaderF16: true, adapterVendor: 'apple' }}
        selectedModelId={DEFAULT_WEBLLM_MODEL_ID}
        loadedModelId={null}
        status="idle"
        progress={null}
        optedIn={false}
        onOptInChange={onOptInChange}
        onSelectModel={onSelectModel}
        onLoadModel={onLoadModel}
        onUnloadModel={vi.fn()}
      />,
    );

    const entry = WEBLLM_MODEL_CATALOG.find((item) => item.modelId === DEFAULT_WEBLLM_MODEL_ID)!;
    expect(screen.getByText(/WebGPU Available/i)).toBeInTheDocument();
    const warningHeading = screen.getByText(/Download Size & VRAM Warning/i);
    const warningCard = warningHeading.parentElement!;
    expect(within(warningCard).getByText(new RegExp(`${entry.downloadSizeMb}\\s*MB`, 'i'))).toBeInTheDocument();
    expect(
      within(warningCard).getByText(new RegExp(`${entry.estimatedVramGb.toFixed(1)}\\s*GB`, 'i')),
    ).toBeInTheDocument();

    const loadButton = screen.getByRole('button', { name: /load model/i });
    expect(loadButton).toBeDisabled();

    const checkbox = screen.getByRole('checkbox', {
      name: /model weights will download once and cache locally/i,
    });
    await user.click(checkbox);
    expect(onOptInChange).toHaveBeenCalledWith(true);

    // Re-render with optedIn=true
    rerender(
      <WebLLMOptInCard
        webGpuStatus={{ supported: true, hasShaderF16: true, adapterVendor: 'apple' }}
        selectedModelId={DEFAULT_WEBLLM_MODEL_ID}
        loadedModelId={null}
        status="idle"
        progress={null}
        optedIn={true}
        onOptInChange={onOptInChange}
        onSelectModel={onSelectModel}
        onLoadModel={onLoadModel}
        onUnloadModel={vi.fn()}
      />,
    );

    const enabledLoadButton = screen.getByRole('button', { name: /load model/i });
    expect(enabledLoadButton).toBeEnabled();
    await user.click(enabledLoadButton);
    expect(onLoadModel).toHaveBeenCalledWith(DEFAULT_WEBLLM_MODEL_ID);
  });

  it('disables Load Model when WebGPU is unavailable and shows reason', async () => {
    const user = userEvent.setup();
    const onRecheckWebGpu = vi.fn();

    render(
      <WebLLMOptInCard
        webGpuStatus={{ supported: false, reason: 'No WebGPU adapter found.' }}
        selectedModelId={DEFAULT_WEBLLM_MODEL_ID}
        loadedModelId={null}
        status="idle"
        progress={null}
        optedIn={true}
        onOptInChange={vi.fn()}
        onSelectModel={vi.fn()}
        onLoadModel={vi.fn()}
        onUnloadModel={vi.fn()}
        onRecheckWebGpu={onRecheckWebGpu}
      />,
    );

    expect(screen.getByText(/WebGPU Unavailable/i)).toBeInTheDocument();
    expect(screen.getByText(/No WebGPU adapter found\./i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /load model/i })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: /re-check webgpu/i }));
    expect(onRecheckWebGpu).toHaveBeenCalledTimes(1);
  });

  it('renders live download/compile progress bar, error alert, and Unload Model button', async () => {
    const user = userEvent.setup();
    const onUnloadModel = vi.fn();

    const { rerender } = render(
      <WebLLMOptInCard
        webGpuStatus={{ supported: true }}
        selectedModelId={DEFAULT_WEBLLM_MODEL_ID}
        loadedModelId={null}
        status="loading"
        progress={{ progress: 0.64, timeElapsed: 1200, text: 'Fetching shard 3/5' }}
        optedIn={true}
        onOptInChange={vi.fn()}
        onSelectModel={vi.fn()}
        onLoadModel={vi.fn()}
        onUnloadModel={onUnloadModel}
      />,
    );

    const progressBar = screen.getByRole('progressbar', { name: /model download progress/i });
    expect(progressBar).toHaveAttribute('value', '64');
    expect(progressBar).toHaveAttribute('max', '100');
    expect(screen.getByText(/64%/)).toBeInTheDocument();
    expect(screen.getByText(/Fetching shard 3\/5/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /loading/i })).toBeDisabled();

    rerender(
      <WebLLMOptInCard
        webGpuStatus={{ supported: true }}
        selectedModelId={DEFAULT_WEBLLM_MODEL_ID}
        loadedModelId={DEFAULT_WEBLLM_MODEL_ID}
        status="ready"
        progress={{ progress: 1, timeElapsed: 2000, text: 'Model ready' }}
        error="Temporary shader warning"
        optedIn={true}
        onOptInChange={vi.fn()}
        onSelectModel={vi.fn()}
        onLoadModel={vi.fn()}
        onUnloadModel={onUnloadModel}
      />,
    );

    expect(screen.getByRole('alert')).toHaveTextContent('Temporary shader warning');
    await user.click(screen.getByRole('button', { name: /unload model/i }));
    expect(onUnloadModel).toHaveBeenCalledTimes(1);
  });
});
