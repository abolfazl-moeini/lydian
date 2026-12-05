import { describe, expect, it } from 'vitest';
import { evaluateReleaseGate, type ReleaseGateConfig } from '../../src/gate/release-gate.js';
import { parseAsfReport } from '../../src/integrations/asf-report.js';

const baseConfig: ReleaseGateConfig = {
  release_candidate: {
    project: 'sample-app',
    revision: 'abc1234',
    artifact_digest: 'sha256:aaa111',
    expected_build_id: '1.0.0-abc1234',
  },
  required_scenarios: [
    { id: 'order-submit', environment: 'release-browser' },
    { id: 'api-health', environment: 'docker-api' },
  ],
};

describe('evaluateReleaseGate — 7-case rollout matrix (Fail-Closed)', () => {
  it('1. approves when all required scenarios pass on exact artifact_digest and running_build_id', () => {
    const decision = evaluateReleaseGate(baseConfig, {
      scenario_results: [
        {
          id: 'order-submit',
          environment: 'release-browser',
          artifact_digest: 'sha256:aaa111',
          running_build_id: '1.0.0-abc1234',
          status: 'passed',
        },
        {
          id: 'api-health',
          environment: 'docker-api',
          artifact_digest: 'sha256:aaa111',
          running_build_id: '1.0.0-abc1234',
          status: 'passed',
        },
      ],
    });
    expect(decision.decision).toBe('approved');
    expect(decision.passed_count).toBe(2);
    expect(decision.rejections).toHaveLength(0);
  });

  it('2. rejects when an assertion fails', () => {
    const decision = evaluateReleaseGate(baseConfig, {
      scenario_results: [
        { id: 'order-submit', environment: 'release-browser', artifact_digest: 'sha256:aaa111', running_build_id: '1.0.0-abc1234', status: 'failed' },
        { id: 'api-health', environment: 'docker-api', artifact_digest: 'sha256:aaa111', running_build_id: '1.0.0-abc1234', status: 'passed' },
      ],
    });
    expect(decision.decision).toBe('rejected');
    expect(decision.rejections[0]?.code).toBe('NON_PASSING_STATUS');
  });

  it('3. rejects when runner collects 0 tests or a required scenario is missing', () => {
    const empty = evaluateReleaseGate(baseConfig, { scenario_results: [] });
    expect(empty.decision).toBe('rejected');
    expect(empty.rejections.some((r) => r.code === 'NO_RESULTS')).toBe(true);
    expect(empty.rejections.some((r) => r.code === 'MISSING_SCENARIO')).toBe(true);
  });

  it('4. rejects when prerequisite is missing or runner reports skipped/blocked/coverage_gap', () => {
    for (const status of ['skipped', 'blocked', 'coverage_gap', 'not_attempted', 'inconclusive'] as const) {
      const decision = evaluateReleaseGate(baseConfig, {
        scenario_results: [
          { id: 'order-submit', environment: 'release-browser', artifact_digest: 'sha256:aaa111', running_build_id: '1.0.0-abc1234', status },
          { id: 'api-health', environment: 'docker-api', artifact_digest: 'sha256:aaa111', running_build_id: '1.0.0-abc1234', status: 'passed' },
        ],
      });
      expect(decision.decision).toBe('rejected');
      expect(decision.rejections[0]?.code).toBe('NON_PASSING_STATUS');
    }
  });

  it('5. rejects when matrix is incomplete or running_build_id belongs to an older build', () => {
    const staleBuild = evaluateReleaseGate(baseConfig, {
      scenario_results: [
        { id: 'order-submit', environment: 'release-browser', artifact_digest: 'sha256:aaa111', running_build_id: '0.9.9-old', status: 'passed' },
        { id: 'api-health', environment: 'docker-api', artifact_digest: 'sha256:aaa111', running_build_id: '1.0.0-abc1234', status: 'passed' },
      ],
    });
    expect(staleBuild.decision).toBe('rejected');
    expect(staleBuild.rejections[0]?.code).toBe('BUILD_ID_MISMATCH');
  });

  it('6. rejects when artifact was rebuilt after testing (digest mismatch)', () => {
    const rebuilt = evaluateReleaseGate(baseConfig, {
      scenario_results: [
        { id: 'order-submit', environment: 'release-browser', artifact_digest: 'sha256:bbb222', running_build_id: '1.0.0-abc1234', status: 'passed' },
        { id: 'api-health', environment: 'docker-api', artifact_digest: 'sha256:aaa111', running_build_id: '1.0.0-abc1234', status: 'passed' },
      ],
    });
    expect(rebuilt.decision).toBe('rejected');
    expect(rebuilt.rejections[0]?.code).toBe('ARTIFACT_DIGEST_MISMATCH');
  });

  it('7. records flaky scenarios when first_attempt_status failed before retry passed', () => {
    const decision = evaluateReleaseGate(baseConfig, {
      scenario_results: [
        {
          id: 'order-submit',
          environment: 'release-browser',
          artifact_digest: 'sha256:aaa111',
          running_build_id: '1.0.0-abc1234',
          status: 'passed',
          attempts: 2,
          first_attempt_status: 'failed',
        },
        {
          id: 'api-health',
          environment: 'docker-api',
          artifact_digest: 'sha256:aaa111',
          running_build_id: '1.0.0-abc1234',
          status: 'passed',
        },
      ],
    });
    expect(decision.decision).toBe('approved');
    expect(decision.flaky_scenarios).toEqual(['order-submit@release-browser']);
  });
});

describe('AsfReportSchema v2', () => {
  it('validates schema_version 2 reports for non-web targets without requiring / routes', () => {
    const parsed = parseAsfReport({
      schema_version: 2,
      passed: true,
      status: 'passed',
      release_candidate: { revision: 'abc', artifact_digest: 'sha256:123', expected_build_id: '0.1.0-abc' },
      running_build_id: '0.1.0-abc',
      scenarios: [{ id: 'cli-smoke', environment: 'clean-venv', status: 'passed', artifact_digest: 'sha256:123', running_build_id: '0.1.0-abc' }],
      gate_decision: 'approved',
      errors: [],
      runtime_log_evidence: [],
    });
    expect(parsed.passed).toBe(true);
  });
});
