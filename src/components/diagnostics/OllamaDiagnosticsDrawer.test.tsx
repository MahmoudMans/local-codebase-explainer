import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { OllamaDiagnosticsDrawer } from './OllamaDiagnosticsDrawer';
import type { OllamaDiagnostics } from './types';

function makeDiagnostics(overrides: Partial<OllamaDiagnostics> = {}): OllamaDiagnostics {
  return {
    status: 'connected',
    baseUrl: 'http://localhost:11434',
    origin: 'http://localhost:5173',
    isHttpsOrigin: false,
    models: [
      {
        name: 'qwen2.5-coder:7b',
        sizeBytes: 4_700_000_000,
        parameterSize: '7.6B',
        quantization: 'Q4_K_M',
        family: 'qwen2',
        contextLength: 32768,
      },
      {
        name: 'qwen2.5-coder:3b',
        sizeBytes: 1_900_000_000,
        parameterSize: '3.1B',
        quantization: 'Q4_K_M',
      },
    ],
    runningModels: [
      {
        name: 'qwen2.5-coder:7b',
        sizeBytes: 5_000_000_000,
        sizeVramBytes: 4_500_000_000,
        expiresAt: '2026-12-26T14:00:00Z',
      },
    ],
    corsCommands: {
      macosLinux: 'OLLAMA_ORIGINS="http://localhost:5173" ollama serve',
      windowsPowerShell: '$env:OLLAMA_ORIGINS="http://localhost:5173"; ollama serve',
    },
    benchmark: {
      model: 'qwen2.5-coder:7b',
      tokensPerSec: 42.6,
      evalCount: 64,
      durationMs: 1502,
    },
    ...overrides,
  };
}

describe('OllamaDiagnosticsDrawer', () => {
  it.each([
    ['connected', 'Connected'],
    ['cors_blocked', 'CORS Blocked'],
    ['not_running', 'Ollama Not Running'],
    ['mixed_content_blocked', 'HTTPS Mixed-Content Blocked'],
  ] as const)('renders status badge for %s', (status, expectedLabel) => {
    render(
      <OllamaDiagnosticsDrawer
        open={true}
        diagnostics={makeDiagnostics({
          status,
          isHttpsOrigin: status === 'mixed_content_blocked',
        })}
        onClose={vi.fn()}
        onRecheck={vi.fn()}
      />,
    );

    expect(screen.getByText(expectedLabel)).toBeInTheDocument();
  });

  it('displays copyable CORS commands, VRAM bar, RAM-tier selector, and benchmark trigger', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const onRecheck = vi.fn();
    const onSelectModel = vi.fn();
    const onSelectRamTier = vi.fn();
    const onRunBenchmark = vi.fn();
    const onClose = vi.fn();

    render(
      <OllamaDiagnosticsDrawer
        open={true}
        diagnostics={makeDiagnostics()}
        selectedModel="qwen2.5-coder:7b"
        onClose={onClose}
        onRecheck={onRecheck}
        onSelectModel={onSelectModel}
        onSelectRamTier={onSelectRamTier}
        onRunBenchmark={onRunBenchmark}
      />,
    );

    // VRAM readout from /api/ps
    expect(screen.getByText(/90%/)).toBeInTheDocument();

    // Benchmark result card
    expect(screen.getByText(/42\.6/)).toBeInTheDocument();
    expect(screen.getByText(/64 tokens/i)).toBeInTheDocument();
    expect(screen.getByText(/1502 ms/i)).toBeInTheDocument();

    // Trigger copy macOS/Linux CORS command
    await user.click(screen.getByRole('button', { name: /copy macos\/linux command/i }));
    expect(writeText).toHaveBeenCalledWith('OLLAMA_ORIGINS="http://localhost:5173" ollama serve');
    expect(screen.getByText('Copied')).toBeInTheDocument();

    // Re-check connection
    await user.click(screen.getByRole('button', { name: /re-check connection/i }));
    expect(onRecheck).toHaveBeenCalledTimes(1);

    // Select installed model
    await user.click(screen.getByRole('button', { name: /select model qwen2\.5-coder:3b/i }));
    expect(onSelectModel).toHaveBeenCalledWith('qwen2.5-coder:3b');

    // Select RAM tier recommendation
    await user.click(screen.getByRole('button', { name: /use 32gb\+ tier/i }));
    expect(onSelectRamTier).toHaveBeenCalledWith(
      expect.objectContaining({
        tier: '32GB+',
        fastPlannerModel: 'qwen2.5-coder:3b',
        primaryModel: 'qwen2.5-coder:14b',
        recommendedNumCtx: 32768,
      }),
    );

    // Run benchmark probe
    await user.click(screen.getByRole('button', { name: /run benchmark probe/i }));
    expect(onRunBenchmark).toHaveBeenCalledWith('qwen2.5-coder:7b');

    // Close drawer
    await user.click(screen.getByRole('button', { name: /close diagnostics/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows HTTPS mixed-content guidance and Mode B/C switch buttons when isHttpsOrigin is true', async () => {
    const user = userEvent.setup();
    const onSwitchToWebLLM = vi.fn();
    const onSwitchToReplay = vi.fn();

    render(
      <OllamaDiagnosticsDrawer
        open={true}
        diagnostics={makeDiagnostics({
          status: 'mixed_content_blocked',
          origin: 'https://example.github.io',
          isHttpsOrigin: true,
        })}
        onClose={vi.fn()}
        onRecheck={vi.fn()}
        onSwitchToWebLLM={onSwitchToWebLLM}
        onSwitchToReplay={onSwitchToReplay}
      />,
    );

    expect(
      screen.getByRole('heading', { name: /https mixed-content blocking/i }),
    ).toBeInTheDocument();
    expect(screen.getByText('HTTPS Mixed-Content Blocked')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /switch to browser webllm/i }));
    expect(onSwitchToWebLLM).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: /switch to interactive replay/i }));
    expect(onSwitchToReplay).toHaveBeenCalledTimes(1);
  });
});
