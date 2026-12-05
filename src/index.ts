export { runScenario, type RunResult, type ScenarioExecutor } from './cli/run-command.js';
export { runDoctor, type DoctorCheck, type DoctorReport } from './cli/doctor.js';
export {
  evaluateReleaseGate,
  ReleaseGateConfigSchema,
  ReleaseGateResultsSchema,
  type ReleaseGateConfig,
  type ReleaseGateResults,
  type ReleaseGateDecision,
  type GateRejection,
} from './gate/release-gate.js';
export {
  runReleaseGate,
  parseReleaseGateSpec,
  ReleaseGateSpecSchema,
  GateScenarioSpecSchema,
  ArtifactSpecSchema,
  CleanRoomDriverSchema,
  type ReleaseGateSpec,
  type GateRunOutput,
  type GateArtifactOutput,
} from './gate/runner.js';
export { GATE_PRESETS, GATE_PRESET_NAMES, type GatePresetName } from './gate/presets.js';
export { checkPreflight, assertPreflight, extractVersion, PreflightSpecSchema, type PreflightSpec } from './gate/preflight.js';
export {
  allocateFreePort,
  composeProjectName,
  defaultBaseUrl,
  scanWpDebugLog,
  type LiveDriverOptions,
} from './gate/drivers.js';
export { formatReceipt, toAsfV2, toWpdevReceiptV2, type ReceiptFormat } from './gate/receipt-formatters.js';
export { AsfVerifyBridge } from './integrations/asf-bridge.js';
export { parseAsfReport, AsfReportSchema, type AsfReport } from './integrations/asf-report.js';
export { getBuildInfo, type BuildInfo } from './core/build-info.js';
export {
  OfficialStatusError,
  CoverageGapError,
  BlockedError,
  AssertionError,
  officialStatus,
} from './core/errors.js';
export { LydianWorld } from './steps/world.js';
export { RUN_STATUSES, RunStatusSchema, RunSummarySchema, aggregateStatus, defectFingerprint, type RunStatus } from './core/status.js';
