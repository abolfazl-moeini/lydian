import { describe, expect, it } from 'vitest';
import { parseManifest } from '../../src/core/manifest.js';
import { ProofGate } from '../../src/core/proof-gate.js';
import { lintFeatureSource, lintSteps } from '../../src/compiler/step-linter.js';
import { buildScenario } from '../../src/compiler/scenario-builder.js';
import { parseRunVisionFlags, resolveProfileTags } from '../../src/cli/index.js';
import { jsonIncludes } from '../../src/core/invariants.js';

const base = {
  project: 'p', reset_hook: 'POST /__test/reset',
  targets: {
    web: { type: 'web', driver: 'playwright', base_url: 'http://localhost' },
    api: { type: 'http', base_url: 'http://localhost/api', openapi: 'openapi.yaml' },
  },
  actors: { user: { role: 'user', allowed_targets: ['web', 'api'] } },
};

describe('B1 manifest invariants/seed/openapi', () => {
  it('parses invariants, seed profiles, reset_before_run and http openapi', () => {
    const manifest = parseManifest({
      ...base,
      reset_before_run: false,
      invariants: [
        { id: 'health', target: 'api', path: '/health', expect_json: { status: 'ok' } },
        { id: 'audit-count', command: 'echo counts', expect_status: 200 },
      ],
      seed_profiles: [
        { name: 'dirty_realistic', target: 'api', method: 'POST', path: '/__test/seed', body: { dirty: true } },
      ],
    });
    expect(manifest.reset_before_run).toBe(false);
    expect(manifest.invariants).toHaveLength(2);
    expect(manifest.seed_profiles?.[0]?.name).toBe('dirty_realistic');
    const api = manifest.targets.api;
    expect(api?.type === 'http' && api.openapi).toBe('openapi.yaml');
  });

  it('rejects invariant without path/command and unknown keys', () => {
    expect(() => parseManifest({ ...base, invariants: [{ id: 'x' }] })).toThrow();
    expect(() => parseManifest({ ...base, invariants: [{ id: 'x', path: '/a', bogus: 1 }] })).toThrow();
  });

  it('jsonIncludes does deep subset matching', () => {
    expect(jsonIncludes({ a: { b: 1, c: 2 }, d: [1, 2] }, { a: { b: 1 } })).toBe(true);
    expect(jsonIncludes([{ id: 1 }], [{ id: 1 }])).toBe(true);
    expect(jsonIncludes({ a: 1 }, { a: 2 })).toBe(false);
  });
});

describe('B1 ProofGate invariants layer', () => {
  const gate = new ProofGate();
  const clean = { uiAfterReload: true, networkClean: true, apiMatches: true, crossSessionMatches: true };

  it('passes four-layer proofs without invariants (backward compatible)', () => {
    const result = gate.verify(clean, 'spec');
    expect(result.passed).toBe(true);
    expect(result.layers).not.toHaveProperty('invariantsClean');
  });

  it('fails closed when invariantsClean is explicitly false or missing-but-required', () => {
    expect(gate.verify({ ...clean, invariantsClean: false }, 'spec').failedLayers).toContain('invariantsClean');
    expect(gate.verify({ ...clean, invariantsClean: false }, 'spec').passed).toBe(false);
    expect(gate.verify({ ...clean, invariantsClean: true }, 'spec').passed).toBe(true);
    expect(gate.verify(clean, 'spec', { requireInvariants: true }).failedLayers).toContain('invariantsClean');
  });
});

describe('B2 profile tag resolution', () => {
  it('fast profile selects @api-fast, full selects non-api-fast, explicit tags win', () => {
    expect(resolveProfileTags(parseRunVisionFlags(['--profile', 'fast']))).toBe('@api-fast');
    expect(resolveProfileTags(parseRunVisionFlags(['--profile', 'full']))).toBe('not @api-fast');
    expect(resolveProfileTags(parseRunVisionFlags(['--tags', '@smoke']))).toBe('@smoke');
    expect(resolveProfileTags(parseRunVisionFlags(['--profile', 'fast', '--tags', '@smoke']))).toBe('@smoke');
    expect(resolveProfileTags(parseRunVisionFlags([]))).toBeUndefined();
  });
});

describe('B4 feature source lint', () => {
  it('flags missing negative scenario, fixed sleep and proof-less writes', () => {
    const source = `
Feature: X
  Scenario: happy write
    Given applicant is using web target "web_portal"
    When applicant creates item "A" through the UI
    And applicant waits 3 seconds
`;
    const strict = lintFeatureSource(source, { strict: true });
    const codes = strict.issues.map((i) => i.code);
    expect(codes).toContain('missing_negative_scenario');
    expect(codes).toContain('fixed_sleep');
    expect(codes).toContain('missing_proof_step');
    expect(strict.ok).toBe(false);

    const relaxed = lintFeatureSource(source, { strict: false });
    expect(relaxed.issues.find((i) => i.code === 'missing_negative_scenario')?.severity).toBe('warning');
  });

  it('accepts a clean negative-tagged feature with proof steps', () => {
    const source = `
Feature: X
  @negative
  Scenario: denied write
    Given applicant is using web target "web_portal"
    Then applicant is denied approval for item "A" and reviewer still sees it pending
  Scenario: happy write
    Given applicant is using web target "web_portal"
    When applicant creates item "A" through the UI
    Then applicant proves item "A" after reload at API path "/api/items" and in reviewer session
`;
    const result = lintFeatureSource(source, { strict: true });
    expect(result.issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('catalog knows the new step families', () => {
    const { unmapped } = lintSteps([
      'seed profile "dirty_realistic" is loaded',
      'applicant visual rule "VG-1" checks "#btn" is clickable on "web_portal"',
    ]);
    expect(unmapped).toEqual([]);
  });
});

describe('B4 recorder quarantine', () => {
  it('recording-derived scenarios always carry @low-confidence', () => {
    const result = buildScenario('', { actors: ['applicant'], targets: ['web_portal'] }, [
      { type: 'click', label: 'Create', at: 1 },
    ]);
    expect(result.scenario.lowConfidence).toBe(true);
    expect(result.feature).toContain('@low-confidence');
    expect(result.questions.length).toBeGreaterThan(0);
  });

  it('clean text input is not quarantined', () => {
    const result = buildScenario('applicant creates item through the UI', { actors: ['applicant'], targets: ['web_portal'] });
    expect(result.scenario.lowConfidence).toBe(false);
    expect(result.feature).not.toContain('@low-confidence');
  });
});

describe('B3 concurrent batch guard', () => {
  it('accepts 1..10 and rejects 0, 11 and non-integers as coverage gaps', async () => {
    const { parseConcurrentCount } = await import('../../src/core/batch.js');
    const { CoverageGapError } = await import('../../src/core/errors.js');
    expect(parseConcurrentCount(1)).toBe(1);
    expect(parseConcurrentCount(10)).toBe(10);
    for (const bad of [0, -1, 11, 100, 1.5, Number.NaN]) {
      expect(() => parseConcurrentCount(bad)).toThrow(CoverageGapError);
    }
  });
});
