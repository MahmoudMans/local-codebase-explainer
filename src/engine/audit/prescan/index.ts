export {
  BUILT_IN_PRE_SCAN_RULES,
  DEFAULT_AUDIT_RULE_THRESHOLDS,
  createDefaultAuditRuleConfig,
  mergeAuditRuleConfig,
  validateCustomRuleRegex,
  type AuditRuleConfig,
  type AuditRuleThresholds,
  type BuiltInPreScanRuleMeta,
  type CustomRegexRule,
  type RegexValidationResult,
} from './ruleConfig';
export { runDeterministicPreScan, shannonEntropy } from './runPreScan';
export {
  extractManifestEntryTargets,
  findDeadCodeCandidates,
  isExcludedEntryOrRouteFile,
  type DeadCodeReport,
  type OrphanModuleCandidate,
  type UnusedExportCandidate,
} from './deadCode';
export {
  AUDIT_RULES_DB_NAME,
  AUDIT_RULES_DB_VERSION,
  AUDIT_RULES_STORE_NAME,
  closeAuditRuleDb,
  deleteAuditRuleConfig,
  loadAuditRuleConfig,
  purgeAllAuditRuleConfigs,
  saveAuditRuleConfig,
  type SavedAuditRuleRecord,
} from './ruleStorage';
