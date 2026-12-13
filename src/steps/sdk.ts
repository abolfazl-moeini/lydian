export {
  Given,
  When,
  Then,
  Before,
  After,
  BeforeAll,
  AfterAll,
  setDefaultTimeout,
  DataTable,
} from '@cucumber/cucumber';
export { LydianWorld } from './world.js';
export { ProofGate, type ProofLayer, type ProofInput, type ProofResult } from '../core/proof-gate.js';
export {
  BlockedError,
  CoverageGapError,
  OfficialStatusError,
  AssertionError,
} from '../core/errors.js';
export {
  buildVisualAudit,
  clippingFinding,
  occlusionFinding,
  modalAbsenceFinding,
  gapFinding,
  overlapFinding,
  clutterFinding,
  parseVisualAudit,
} from '../visual/rules.js';
export { resolveExecutionPolicy, parseExecutionPolicyEnv, type ExecutionPolicy } from '../visual/policy.js';
export { minGap, iou, overlapRatio, clutterRatio, isClipped, normalizedBBoxToCss } from '../visual/geometry.js';
export { auditUxBoxes, auditClutter, auditOverlapPair, auditPrimaryCtaHierarchy, auditTinyTarget } from '../visual/ux-auditor.js';
export { diffGate } from '../visual/diff-gate.js';
export { classifyFailureDiagnosis } from '../visual/failure-diagnoser.js';
