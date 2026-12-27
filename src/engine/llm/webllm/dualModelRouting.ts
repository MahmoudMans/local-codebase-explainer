import {
  RAM_TIER_RECOMMENDATIONS,
  type LlmChatProvider,
  type StreamChatOptions,
  type StreamChatResult,
} from '@/engine/llm';

export type DualModelRole = 'planner' | 'triage' | 'synthesis' | 'patch';

export type RamTier = '8GB' | '16GB' | '32GB+';

export interface DualModelRoutingConfig {
  enabled: boolean;
  plannerModel: string;
  synthesizerModel: string;
}

export interface RoutedModelStepRecord {
  role: DualModelRole;
  modelUsed: string;
  durationMs: number;
  aborted: boolean;
  promptEvalCount?: number;
  evalCount?: number;
}

export interface RoleAwareProviderOptions {
  defaultRole?: DualModelRole;
  onModelUsed?: (record: RoutedModelStepRecord) => void;
}

export interface RoleAwareLlmProvider extends LlmChatProvider {
  forRole(role: DualModelRole): LlmChatProvider;
  chatForRole(role: DualModelRole, options: StreamChatOptions): Promise<StreamChatResult>;
  resolveModel(role: DualModelRole): string;
  getRecordedSteps(): readonly RoutedModelStepRecord[];
  clearRecordedSteps(): void;
}

/**
 * Resolves the model tag for an agent role under US-3.41 Dual-Model Routing.
 * Planner and triage steps use the fast 3B model; synthesis and patch steps use 7B–14B.
 */
export function resolveModelForRole(
  role: DualModelRole,
  defaultModel: string,
  config?: DualModelRoutingConfig,
): string {
  if (!config || !config.enabled) {
    return defaultModel;
  }
  if (role === 'planner' || role === 'triage') {
    return config.plannerModel.trim() || defaultModel;
  }
  return config.synthesizerModel.trim() || defaultModel;
}

/**
 * Builds an enabled DualModelRoutingConfig directly from Blueprint Section 5 RAM recommendations.
 */
export function createDualModelConfigFromTier(tier: RamTier): DualModelRoutingConfig {
  const matched =
    RAM_TIER_RECOMMENDATIONS.find((item) => item.tier === tier) ?? RAM_TIER_RECOMMENDATIONS[1];
  return {
    enabled: true,
    plannerModel: matched?.fastPlannerModel ?? 'qwen2.5-coder:3b',
    synthesizerModel: matched?.primaryModel ?? 'qwen2.5-coder:7b',
  };
}

/**
 * Wraps an LlmChatProvider so planner/triage calls route to plannerModel and
 * synthesis/patch calls route to synthesizerModel while recording modelUsed on every step.
 */
export function createRoleAwareProvider(
  baseProvider: LlmChatProvider,
  defaultModel: string,
  routing?: DualModelRoutingConfig,
  options: RoleAwareProviderOptions = {},
): RoleAwareLlmProvider {
  const defaultRole: DualModelRole = options.defaultRole ?? 'synthesis';
  const recordedSteps: RoutedModelStepRecord[] = [];

  const resolveModel = (role: DualModelRole, fallbackModel = defaultModel): string =>
    resolveModelForRole(role, fallbackModel, routing);

  const chatForRole = async (
    role: DualModelRole,
    chatOptions: StreamChatOptions,
  ): Promise<StreamChatResult> => {
    const fallbackModel = routing?.enabled ? defaultModel : chatOptions.model || defaultModel;
    const modelUsed = resolveModel(role, fallbackModel);
    const result = await baseProvider.chat({
      ...chatOptions,
      model: modelUsed,
    });

    const record: RoutedModelStepRecord = {
      role,
      modelUsed,
      durationMs: result.durationMs,
      aborted: result.aborted,
      ...(result.promptEvalCount !== undefined ? { promptEvalCount: result.promptEvalCount } : {}),
      ...(result.evalCount !== undefined ? { evalCount: result.evalCount } : {}),
    };
    recordedSteps.push(record);
    options.onModelUsed?.(record);

    return {
      ...result,
      model: modelUsed,
    };
  };

  return {
    mode: baseProvider.mode,
    chat(chatOptions: StreamChatOptions): Promise<StreamChatResult> {
      return chatForRole(defaultRole, chatOptions);
    },
    forRole(role: DualModelRole): LlmChatProvider {
      return {
        mode: baseProvider.mode,
        chat(chatOptions: StreamChatOptions): Promise<StreamChatResult> {
          return chatForRole(role, chatOptions);
        },
      };
    },
    chatForRole,
    resolveModel(role: DualModelRole): string {
      return resolveModel(role, defaultModel);
    },
    getRecordedSteps(): readonly RoutedModelStepRecord[] {
      return recordedSteps.map((step) => ({ ...step }));
    },
    clearRecordedSteps(): void {
      recordedSteps.length = 0;
    },
  };
}
