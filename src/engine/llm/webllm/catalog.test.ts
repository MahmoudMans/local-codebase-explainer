import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_WEBLLM_MODEL_ID,
  WEBLLM_MODEL_CATALOG,
  checkWebGpuSupport,
  findWebLLMModelEntry,
} from './catalog';

describe('WEBLLM_MODEL_CATALOG', () => {
  it('lists curated small coding and instruct models with size, VRAM, and context metadata', () => {
    expect(WEBLLM_MODEL_CATALOG.length).toBeGreaterThanOrEqual(5);
    const defaultEntry = findWebLLMModelEntry(DEFAULT_WEBLLM_MODEL_ID);
    expect(defaultEntry).toBeDefined();

    for (const entry of WEBLLM_MODEL_CATALOG) {
      expect(entry.modelId.trim().length).toBeGreaterThan(0);
      expect(entry.displayName.trim().length).toBeGreaterThan(0);
      expect(entry.downloadSizeMb).toBeGreaterThan(0);
      expect(entry.estimatedVramGb).toBeGreaterThan(0);
      expect(entry.contextWindow).toBeGreaterThanOrEqual(2048);
      expect(entry.recommendedFor.trim().length).toBeGreaterThan(0);
    }

    expect(findWebLLMModelEntry('non-existent-model')).toBeUndefined();
  });

  it('includes unique modelIds across the catalog', () => {
    const ids = WEBLLM_MODEL_CATALOG.map((entry) => entry.modelId);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('checkWebGpuSupport', () => {
  it('returns unsupported cleanly when navigator.gpu is missing', async () => {
    const status = await checkWebGpuSupport({});
    expect(status.supported).toBe(false);
    expect(status.reason).toMatch(/webgpu/i);
  });

  it('returns unsupported cleanly when requestAdapter resolves to null', async () => {
    const requestAdapter = vi.fn().mockResolvedValue(null);
    const status = await checkWebGpuSupport({ gpu: { requestAdapter } });
    expect(requestAdapter).toHaveBeenCalledTimes(1);
    expect(status.supported).toBe(false);
    expect(status.reason).toMatch(/adapter/i);
  });

  it('returns unsupported cleanly when requestAdapter throws', async () => {
    const requestAdapter = vi.fn().mockRejectedValue(new Error('GPU blocked by policy'));
    const status = await checkWebGpuSupport({ gpu: { requestAdapter } });
    expect(status.supported).toBe(false);
    expect(status.reason).toContain('GPU blocked by policy');
  });

  it('returns supported with feature and adapter metadata when a valid adapter is present', async () => {
    const requestAdapter = vi.fn().mockResolvedValue({
      features: new Set(['shader-f16']),
      info: { vendor: 'apple', architecture: 'metal-3' },
    });
    const status = await checkWebGpuSupport({ gpu: { requestAdapter } });
    expect(status).toEqual({
      supported: true,
      hasShaderF16: true,
      adapterVendor: 'apple',
      adapterArchitecture: 'metal-3',
    });
  });

  it('handles adapters without optional info or features safely', async () => {
    const requestAdapter = vi.fn().mockResolvedValue({});
    const status = await checkWebGpuSupport({ gpu: { requestAdapter } });
    expect(status.supported).toBe(true);
    expect(status.hasShaderF16).toBe(false);
    expect(status.adapterVendor).toBeUndefined();
  });
});
