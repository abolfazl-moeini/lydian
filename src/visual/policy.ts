import { CoverageGapError } from '../core/errors.js';

// One execution policy is built at the CLI/runner entry point and carried to the
// Cucumber child process. Strict mode and the release gate always disable vision;
// direct Cucumber, missing/invalid policy and default spec runs fail closed.

export type ExecutionMode = 'spec' | 'exploratory';
export type VisionAccess = 'disabled' | 'exploratory-readonly';

export interface ExecutionPolicy {
  mode: ExecutionMode;
  strict: boolean;
  visionAccess: VisionAccess;
  allowCloudVision: boolean;
  reason: 'strict' | 'release-gate' | 'spec-default' | 'exploratory-readonly';
}

export interface ExecutionPolicyInput {
  mode?: ExecutionMode;
  strict?: boolean;
  allowCloudVision?: boolean;
  releaseGate?: boolean;
}

export const EXECUTION_POLICY_ENV = 'LYDIAN_EXECUTION_POLICY';

export function resolveExecutionPolicy(input: ExecutionPolicyInput = {}): ExecutionPolicy {
  const strict = Boolean(input.strict || input.releaseGate);
  const mode = input.mode ?? 'spec';
  const allowCloudVision = Boolean(input.allowCloudVision);
  if (input.releaseGate) return { mode, strict: true, visionAccess: 'disabled', allowCloudVision: false, reason: 'release-gate' };
  if (strict) return { mode, strict: true, visionAccess: 'disabled', allowCloudVision: false, reason: 'strict' };
  if (mode !== 'exploratory') return { mode, strict: false, visionAccess: 'disabled', allowCloudVision: false, reason: 'spec-default' };
  return { mode, strict: false, visionAccess: 'exploratory-readonly', allowCloudVision, reason: 'exploratory-readonly' };
}

export function forReleaseGate(policy: ExecutionPolicy): ExecutionPolicy {
  return { ...policy, strict: true, visionAccess: 'disabled', allowCloudVision: false, reason: 'release-gate' };
}

interface RawPolicy { mode?: unknown; strict?: unknown; visionAccess?: unknown; allowCloudVision?: unknown }

export function parseExecutionPolicyEnv(raw: string | undefined): ExecutionPolicy {
  const disabled = (reason: ExecutionPolicy['reason']): ExecutionPolicy =>
    ({ mode: 'spec', strict: false, visionAccess: 'disabled', allowCloudVision: false, reason });
  if (!raw) return disabled('spec-default');
  let parsed: RawPolicy;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object') return disabled('spec-default');
    parsed = value as RawPolicy;
  } catch {
    return disabled('spec-default');
  }
  if (parsed.mode !== 'exploratory' || parsed.strict !== false || parsed.visionAccess !== 'exploratory-readonly') {
    const strict = parsed.strict === true;
    return { mode: parsed.mode === 'exploratory' ? 'exploratory' : 'spec', strict, visionAccess: 'disabled', allowCloudVision: false, reason: strict ? 'strict' : 'spec-default' };
  }
  return {
    mode: 'exploratory',
    strict: false,
    visionAccess: 'exploratory-readonly',
    allowCloudVision: parsed.allowCloudVision === true,
    reason: 'exploratory-readonly',
  };
}

export function serializeExecutionPolicy(policy: ExecutionPolicy): string {
  return JSON.stringify({
    mode: policy.mode,
    strict: policy.strict,
    visionAccess: policy.visionAccess,
    allowCloudVision: policy.allowCloudVision,
  });
}

export function assertVisionExploratory(policy: ExecutionPolicy): void {
  if (policy.visionAccess !== 'exploratory-readonly') {
    throw new CoverageGapError(`vision_disabled:${policy.reason}`);
  }
}
