export interface WebLLMModelCatalogEntry {
  modelId: string;
  displayName: string;
  downloadSizeMb: number;
  estimatedVramGb: number;
  contextWindow: number;
  recommendedFor: string;
}

export interface WebGpuSupportStatus {
  supported: boolean;
  reason?: string;
  hasShaderF16?: boolean;
  adapterVendor?: string;
  adapterArchitecture?: string;
}

interface GpuAdapterInfoLike {
  vendor?: string;
  architecture?: string;
}

interface GpuAdapterLike {
  features?: { has(feature: string): boolean };
  info?: GpuAdapterInfoLike;
}

interface GpuLike {
  requestAdapter?: () => Promise<GpuAdapterLike | null>;
}

export interface NavigatorGpuLike {
  gpu?: GpuLike;
}

/**
 * Default browser coding model for Mode B opt-in WebGPU inference.
 */
export const DEFAULT_WEBLLM_MODEL_ID = 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC';

/**
 * Curated browser-runnable models verified against @mlc-ai/web-llm@0.2.89 prebuiltAppConfig.
 * VRAM figures reflect prebuiltAppConfig vram_required_MB converted to GB (rounded to 0.1 GB).
 */
export const WEBLLM_MODEL_CATALOG: readonly WebLLMModelCatalogEntry[] = [
  {
    modelId: 'Qwen2.5-Coder-0.5B-Instruct-q4f16_1-MLC',
    displayName: 'Qwen2.5-Coder 0.5B Instruct (q4f16)',
    downloadSizeMb: 370,
    estimatedVramGb: 0.9,
    contextWindow: 4096,
    recommendedFor: 'Fastest download for low-VRAM laptops and quick small-repo demos',
  },
  {
    modelId: 'Llama-3.2-1B-Instruct-q4f16_1-MLC',
    displayName: 'Llama 3.2 1B Instruct (q4f16)',
    downloadSizeMb: 680,
    estimatedVramGb: 0.9,
    contextWindow: 4096,
    recommendedFor: 'Lightweight general Q&A and onboarding summaries',
  },
  {
    modelId: 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC',
    displayName: 'Qwen2.5-Coder 1.5B Instruct (q4f16)',
    downloadSizeMb: 950,
    estimatedVramGb: 1.6,
    contextWindow: 4096,
    recommendedFor: 'Balanced coding explanations on mid-range WebGPU devices',
  },
  {
    modelId: 'SmolLM2-1.7B-Instruct-q4f16_1-MLC',
    displayName: 'SmolLM2 1.7B Instruct (q4f16)',
    downloadSizeMb: 1050,
    estimatedVramGb: 1.8,
    contextWindow: 4096,
    recommendedFor: 'Compact instruct model on devices with shader-f16 support',
  },
  {
    modelId: 'Llama-3.2-3B-Instruct-q4f16_1-MLC',
    displayName: 'Llama 3.2 3B Instruct (q4f16)',
    downloadSizeMb: 1850,
    estimatedVramGb: 2.3,
    contextWindow: 4096,
    recommendedFor: 'Richer prose synthesis for architecture walkthroughs',
  },
  {
    modelId: 'Qwen2.5-Coder-3B-Instruct-q4f16_1-MLC',
    displayName: 'Qwen2.5-Coder 3B Instruct (q4f16)',
    downloadSizeMb: 1950,
    estimatedVramGb: 2.5,
    contextWindow: 4096,
    recommendedFor: 'Best coding accuracy in Mode B (4 GB+ VRAM recommended)',
  },
  {
    modelId: 'Phi-3.5-mini-instruct-q4f16_1-MLC',
    displayName: 'Phi 3.5 Mini Instruct (q4f16)',
    downloadSizeMb: 2250,
    estimatedVramGb: 3.7,
    contextWindow: 4096,
    recommendedFor: 'Higher-capacity reasoning on desktop GPUs (6 GB+ VRAM recommended)',
  },
];

export function findWebLLMModelEntry(modelId: string): WebLLMModelCatalogEntry | undefined {
  return WEBLLM_MODEL_CATALOG.find((entry) => entry.modelId === modelId);
}

/**
 * Safely probes browser WebGPU availability without throwing in jsdom, SSR,
 * or non-WebGPU browsers.
 */
export async function checkWebGpuSupport(
  nav?: NavigatorGpuLike,
): Promise<WebGpuSupportStatus> {
  const targetNav =
    nav ?? (typeof navigator !== 'undefined' ? (navigator as unknown as NavigatorGpuLike) : undefined);

  const gpu = targetNav?.gpu;
  if (!gpu || typeof gpu.requestAdapter !== 'function') {
    return {
      supported: false,
      reason:
        'WebGPU is not available in this browser. Use a Chromium/Safari/Firefox version with WebGPU enabled, Mode A (Local Ollama), or Mode C (Replay).',
    };
  }

  try {
    const adapter = await gpu.requestAdapter();
    if (!adapter) {
      return {
        supported: false,
        reason: 'No compatible WebGPU adapter was detected on this device.',
      };
    }

    const hasShaderF16 =
      typeof adapter.features?.has === 'function' ? adapter.features.has('shader-f16') : false;
    const vendor =
      typeof adapter.info?.vendor === 'string' && adapter.info.vendor.trim().length > 0
        ? adapter.info.vendor.trim()
        : undefined;
    const architecture =
      typeof adapter.info?.architecture === 'string' &&
      adapter.info.architecture.trim().length > 0
        ? adapter.info.architecture.trim()
        : undefined;

    return {
      supported: true,
      hasShaderF16,
      ...(vendor ? { adapterVendor: vendor } : {}),
      ...(architecture ? { adapterArchitecture: architecture } : {}),
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      supported: false,
      reason: `WebGPU probe failed: ${message}`,
    };
  }
}
