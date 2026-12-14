// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

export const FORMAT_VERSION = 1 as const;

export {
  evaluate,
  type RequiredGroup,
  type RequiredState,
  requiredFields,
} from "./evaluate";
export { canonicalJson, ruleSetHash, ruleSetsHashes } from "./hash";
export {
  isBehind,
  isLiveRules,
  type LiveRules,
  liveRules,
  type RecoverOptions,
  recoverStaleRules,
  rulesFromDocument,
  rulesHeader,
  type WatchOptions,
  watchRules,
} from "./live";
export { parseRuleSet } from "./parse";
export {
  type AcceptHash,
  applyRulesPinning,
  checkRules,
  hashToByteSequence,
  parseRulesHeader,
  RULES_CURRENT_HEADER,
  RULES_HEADER,
  RULES_STATUS_HEADER,
  type RulesCheck,
  type RulesCheckOptions,
  type RulesMode,
  type RulesPinningOptions,
  type RulesPinningResult,
  rulesHeaderValue,
  rulesStatusValue,
  STALE_RULES_TYPE,
  type StaleRulesProblem,
  staleRulesProblem,
} from "./pinning";
export { isStaleRules, type StaleRules, staleRulesFrom } from "./server-errors";
export * from "./types";
