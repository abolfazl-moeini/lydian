import type { GateRunOutput } from './runner.js';

export type ReceiptFormat = 'lydian' | 'asf-v2' | 'wpdev-receipt-v2';

/** Minimal ASF v2 verify-report.json compatible with asf-v6 verify_v2.py. */
export function toAsfV2(output: GateRunOutput): Record<string, unknown> {
  const scenarios = output.scenario_results.map((scenario) => ({
    id: scenario.id,
    environment: scenario.environment,
    status: scenario.status,
    artifact_digest: scenario.artifact_digest,
    running_build_id: scenario.running_build_id,
  }));
  const passed = output.decision.decision === 'approved';
  return {
    schema_version: 2,
    passed,
    status: passed ? 'passed' : 'failed',
    release_candidate: {
      revision: output.revision,
      artifact_digest: output.artifact_digest,
      expected_build_id: output.expected_build_id,
    },
    running_build_id: output.running_build_id,
    routes: [],
    visited: [],
    scenarios,
    gate_decision: output.decision.decision,
    errors: passed ? [] : output.decision.rejections.map((rejection) => rejection.message.slice(0, 500)),
    runtime_log_evidence: [],
  };
}

/** wpdev-verification/v2 compatible receipt with mandatory clean_room_runtime gate. */
export function toWpdevReceiptV2(output: GateRunOutput): Record<string, unknown> {
  const passed = output.decision.decision === 'approved';
  return {
    schema: 'wpdev-verification/v2',
    project: output.spec_project,
    revision: output.revision,
    artifact: {
      file: output.artifact_path,
      bytes: output.artifact_bytes ?? 0,
      sha256: output.artifact_digest,
    },
    artifacts: output.artifacts.map((artifact) => ({
      id: artifact.id,
      file: artifact.path,
      sha256: artifact.digest,
    })),
    source: {
      commit: output.revision,
      dirty: output.preflight ? !output.preflight.clean : false,
    },
    gates: [
      ...output.scenario_results.map((scenario) => ({
        name: scenario.id,
        status: scenario.status === 'passed' ? 'pass' : 'fail',
        environment: scenario.environment,
        artifact_digest: scenario.artifact_digest,
        running_build_id: scenario.running_build_id,
        evidence: scenario.evidence,
      })),
      {
        name: 'clean_room_runtime',
        status: passed ? 'pass' : 'fail',
        environment: 'clean-room',
        artifact_digest: output.artifact_digest,
        running_build_id: output.running_build_id,
        evidence: output.artifact_path,
      },
    ],
    decision: passed ? 'PASS' : 'FAIL',
    checked_at: output.decision.checked_at,
    rejections: output.decision.rejections,
  };
}

export function formatReceipt(output: GateRunOutput, format: ReceiptFormat): unknown {
  switch (format) {
    case 'asf-v2':
      return toAsfV2(output);
    case 'wpdev-receipt-v2':
      return toWpdevReceiptV2(output);
    case 'lydian':
    default:
      return output;
  }
}
