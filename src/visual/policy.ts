import { CoverageGapError } from '../core/errors.js';

// One execution policy is built at the CLI/runner entry point and carried to the
// Cucumber child process. Strict mode and the release gate always disable every
// vision trigger; direct Cucumber, missing/invalid policy and default spec runs
// fail closed. Exploratory audit, on-failure diagnosis and on-diff gating are
// separate opt-in flags that never override strict.

export type ExecutionMode = 'spec' | 'exploratory';
export type VisionAccess = 'disabled' | 'exploratory-readonly';

export interface ExecutionPolicy {
  mode: ExecutionMode;
  strict: boolean;
  visionAccess: VisionAccess;
  allowCloudVision: boolean;
  visualAudit: boolean;
  onFailureVision: boolean;
  visualOnDiff: boolean;
  visualBaseline?: string;
  reason: 'strict' | 'release-gate' | 'spec-default' | 'exploratory-readonly';
}

export interface ExecutionPolicyInput {
  mode?: ExecutionMode;
  strict?: boolean;
  allowCloudVision?: boolean;
  releaseGate?: boolean;
  visualAudit?: boolean;
  onFailureVision?: boolean;
  visualOnDiff?: boolean;
  visualBaseline?: string;
}

export const EXECUTION_POLICY_ENV = 'LYDIAN_EXECUTION_POLICY';

const disabledFlags = { visualAudit: false, onFailureVision: false, visualOnDiff: false };

export function resolveExecutionPolicy(input: ExecutionPolicyInput = {}): ExecutionPolicy {
  const strict = Boolean(input.strict || input.releaseGate);
  const mode = input.mode ?? 'spec';
  const allowCloudVision = Boolean(input.allowCloudVision);
  if (input.releaseGate) return { mode, strict: true, visionAccess: 'disabled', allowCloudVision: false, ...disabledFlags, reason: 'release-gate' };
  if (strict) return { mode, strict: true, visionAccess: 'disabled', allowCloudVision: false, ...disabledFlags, reason: 'strict' };
  const flags = {
    visualAudit: Boolean(input.visualAudit ?? mode === 'exploratory'),
    onFailureVision: Boolean(input.onFailureVision),
    visualOnDiff: Boolean(input.visualOnDiff),
    ...(input.visualOnDiff && input.visualBaseline ? { visualBaseline: input.visualBaseline } : {}),
  };
  if (mode !== 'exploratory') {
    return { mode, strict: false, visionAccess: 'disabled', allowCloudVision: flags.onFailureVision && allowCloudVision, ...flags, visualAudit: false, reason: 'spec-default' };
  }
  return { mode, strict: false, visionAccess: 'exploratory-readonly', allowCloudVision, ...flags, reason: 'exploratory-readonly' };
}

export function forReleaseGate(policy: ExecutionPolicy): ExecutionPolicy {
  const { visualBaseline: _baseline, ...rest } = policy;
  void _baseline;
  return { ...rest, strict: true, visionAccess: 'disabled', allowCloudVision: false, ...disabledFlags, reason: 'release-gate' };
}

interface RawPolicy {
  mode?: unknown; strict?: unknown; visionAccess?: unknown; allowCloudVision?: unknown;
  visualAudit?: unknown; onFailureVision?: unknown; visualOnDiff?: unknown; visualBaseline?: unknown;
}

export function parseExecutionPolicyEnv(raw: string | undefined): ExecutionPolicy {
  const disabled = (reason: ExecutionPolicy['reason'], mode: ExecutionMode = 'spec'): ExecutionPolicy =>
    ({ mode, strict: reason === 'strict' || reason === 'release-gate', visionAccess: 'disabled', allowCloudVision: false, ...disabledFlags, reason });
  if (!raw) return disabled('spec-default');
  let parsed: RawPolicy;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object') return disabled('spec-default');
    parsed = value as RawPolicy;
  } catch {
    return disabled('spec-default');
  }
  if (typeof parsed.strict !== 'boolean') return disabled('spec-default');
  const strict = parsed.strict;
  if (strict) return disabled('strict', parsed.mode === 'exploratory' ? 'exploratory' : 'spec');
  const mode = parsed.mode === 'exploratory' ? 'exploratory' as const : 'spec' as const;
  const flags = {
    visualAudit: parsed.visualAudit === true,
    onFailureVision: parsed.onFailureVision === true,
    visualOnDiff: parsed.visualOnDiff === true,
  };
  if (parsed.visionAccess !== 'exploratory-readonly' || mode !== 'exploratory') {
    // Spec runs may still carry on-failure / on-diff triggers; audit stays disabled.
    return { mode, strict: false, visionAccess: 'disabled', allowCloudVision: flags.onFailureVision && parsed.allowCloudVision === true, ...flags, visualAudit: false, reason: 'spec-default' };
  }
  return {
    mode,
    strict: false,
    visionAccess: 'exploratory-readonly',
    allowCloudVision: parsed.allowCloudVision === true,
    visualAudit: parsed.visualAudit === undefined || flags.visualAudit,
    onFailureVision: flags.onFailureVision,
    visualOnDiff: flags.visualOnDiff,
    ...(flags.visualOnDiff && typeof parsed.visualBaseline === 'string' ? { visualBaseline: parsed.visualBaseline } : {}),
    reason: 'exploratory-readonly',
  };
}

export function serializeExecutionPolicy(policy: ExecutionPolicy): string {
  return JSON.stringify({
    mode: policy.mode,
    strict: policy.strict,
    visionAccess: policy.visionAccess,
    allowCloudVision: policy.allowCloudVision,
    visualAudit: policy.visualAudit,
    onFailureVision: policy.onFailureVision,
    visualOnDiff: policy.visualOnDiff,
    visualBaseline: policy.visualBaseline,
  });
}

export function assertVisionExploratory(policy: ExecutionPolicy): void {
  if (policy.visionAccess !== 'exploratory-readonly') {
    throw new CoverageGapError(`vision_disabled:${policy.reason}`);
  }
}

/** On-failure diagnosis is usable in exploratory runs, or in spec runs that explicitly opted in. */
export function assertVisionForOnFailure(policy: ExecutionPolicy): void {
  if (policy.strict || policy.reason === 'release-gate') {
    throw new CoverageGapError(`vision_disabled:${policy.reason}`);
  }
  if (!policy.onFailureVision) {
    throw new CoverageGapError(`vision_disabled:${policy.reason}`);
  }
}

export function visionUsable(policy: ExecutionPolicy): boolean {
  return !policy.strict && policy.reason !== 'release-gate'
    && (policy.visionAccess === 'exploratory-readonly' || policy.onFailureVision);
}
