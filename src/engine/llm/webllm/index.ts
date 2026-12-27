export {
  DEFAULT_WEBLLM_MODEL_ID,
  WEBLLM_MODEL_CATALOG,
  checkWebGpuSupport,
  findWebLLMModelEntry,
} from './catalog';
export type {
  NavigatorGpuLike,
  WebGpuSupportStatus,
  WebLLMModelCatalogEntry,
} from './catalog';
export { WebLLMClient, createWebLLMClient } from './webllmClient';
export type {
  WebLLMChatEngine,
  WebLLMClientOptions,
  WebLLMClientStatus,
  WebLLMEngineFactoryResult,
  WebLLMProgressReport,
  WebLLMWorkerLike,
} from './webllmClient';
export {
  createDualModelConfigFromTier,
  createRoleAwareProvider,
  resolveModelForRole,
} from './dualModelRouting';
export type {
  DualModelRole,
  DualModelRoutingConfig,
  RamTier,
  RoleAwareLlmProvider,
  RoleAwareProviderOptions,
  RoutedModelStepRecord,
} from './dualModelRouting';
export {
  clampBudgetControls,
  createDefaultBudgetControls,
  getBudgetControlBounds,
  getTokenMeterState,
  toContextBudgetProfile,
} from './budgetPreferences';
export type {
  BudgetControlBounds,
  NumericRange,
  TokenMeterLevel,
  TokenMeterState,
  UserBudgetControls,
} from './budgetPreferences';
