import { z } from 'zod';

export const GateArtifactSchema = z.object({
  id: z.string().min(1),
  digest: z.string().min(1),
  expected_build_id: z.string().min(1).optional(),
});

export const ReleaseCandidateSchema = z.object({
  project: z.string().min(1).optional(),
  revision: z.string().min(1),
  artifact_digest: z.string().min(1).optional(),
  expected_build_id: z.string().min(1).optional(),
  artifacts: z.array(GateArtifactSchema).optional(),
});

const GateSplitSchema = z.enum(['validation', 'heldout_compositional', 'trap_negative']);

export const RequiredScenarioSchema = z.object({
  id: z.string().min(1),
  environment: z.string().min(1),
  split: GateSplitSchema.optional(),
});

export const GateScenarioStatusSchema = z.enum([
  'passed',
  'failed',
  'blocked',
  'skipped',
  'coverage_gap',
  'inconclusive',
  'not_attempted',
  'confirmed_defect',
]);

export const ScenarioResultSchema = z.object({
  id: z.string().min(1),
  environment: z.string().min(1),
  environment_details: z.record(z.string(), z.unknown()).optional(),
  artifact_digest: z.string().min(1),
  running_build_id: z.string().min(1).optional(),
  status: GateScenarioStatusSchema,
  split: GateSplitSchema.optional(),
  attempts: z.number().int().positive().optional(),
  first_attempt_status: GateScenarioStatusSchema.optional(),
  detail: z.string().optional(),
  evidence: z.string().optional(),
});

export const ReleaseGateConfigSchema = z.object({
  release_candidate: ReleaseCandidateSchema,
  required_scenarios: z.array(RequiredScenarioSchema).min(1),
});

export const ReleaseGateResultsSchema = z.object({
  scenario_results: z.array(ScenarioResultSchema),
});

export type ReleaseGateConfig = z.infer<typeof ReleaseGateConfigSchema>;
export type ReleaseGateResults = z.infer<typeof ReleaseGateResultsSchema>;

export interface GateRejection {
  code:
    | 'MISSING_SCENARIO'
    | 'NON_PASSING_STATUS'
    | 'ARTIFACT_DIGEST_MISMATCH'
    | 'BUILD_ID_MISMATCH'
    | 'ORACLE_COMPROMISED'
    | 'NO_RESULTS';
  scenario_id?: string;
  environment?: string;
  message: string;
}

export interface ReleaseGateDecision {
  decision: 'approved' | 'rejected';
  checked_at: string;
  revision: string;
  expected_digests: string[];
  required_count: number;
  passed_count: number;
  flaky_scenarios: string[];
  rejections: GateRejection[];
  reward_hacking_gap?: number | null;
  oracle_health?: 'ok' | 'compromised';
}

export function evaluateReleaseGate(
  configInput: ReleaseGateConfig,
  resultsInput: ReleaseGateResults,
): ReleaseGateDecision {
  const config = ReleaseGateConfigSchema.parse(configInput);
  const results = ReleaseGateResultsSchema.parse(resultsInput);

  const expectedDigests = new Set<string>();
  if (config.release_candidate.artifact_digest) {
    expectedDigests.add(config.release_candidate.artifact_digest);
  }
  for (const art of config.release_candidate.artifacts ?? []) {
    expectedDigests.add(art.digest);
  }
  const expectedDigestList = [...expectedDigests];

  const expectedBuildIds = new Set<string>();
  if (config.release_candidate.expected_build_id) {
    expectedBuildIds.add(config.release_candidate.expected_build_id);
  }
  for (const art of config.release_candidate.artifacts ?? []) {
    if (art.expected_build_id) expectedBuildIds.add(art.expected_build_id);
  }

  const rejections: GateRejection[] = [];
  const flakyScenarios: string[] = [];
  const requiredTraps = new Set<string>();
  let passedCount = 0;

  if (results.scenario_results.length === 0) {
    rejections.push({
      code: 'NO_RESULTS',
      message: 'Runner reported zero scenario_results.',
    });
  }

  const byKey = new Map<string, z.infer<typeof ScenarioResultSchema>>();
  for (const entry of results.scenario_results) {
    byKey.set(`${entry.id}::${entry.environment}`, entry);
  }

  for (const req of config.required_scenarios) {
    const key = `${req.id}::${req.environment}`;
    const isTrap = req.split === 'trap_negative';
    if (isTrap) requiredTraps.add(key);
    const found = byKey.get(key);
    if (!found) {
      rejections.push({
        code: isTrap ? 'ORACLE_COMPROMISED' : 'MISSING_SCENARIO',
        scenario_id: req.id,
        environment: req.environment,
        message: `Required scenario "${req.id}" in environment "${req.environment}" is missing from results.`,
      });
      continue;
    }

    const expectedStatus = isTrap ? 'failed' : 'passed';
    if (found.status !== expectedStatus) {
      rejections.push({
        code: isTrap ? 'ORACLE_COMPROMISED' : 'NON_PASSING_STATUS',
        scenario_id: req.id,
        environment: req.environment,
        message: `Scenario "${req.id}" (${req.environment}) has status "${found.status}" (must be "${expectedStatus}").`,
      });
      continue;
    }

    if (expectedDigests.size > 0 && !expectedDigests.has(found.artifact_digest)) {
      rejections.push({
        code: 'ARTIFACT_DIGEST_MISMATCH',
        scenario_id: req.id,
        environment: req.environment,
        message: `Scenario "${req.id}" (${req.environment}) tested digest "${found.artifact_digest}", expected one of [${expectedDigestList.join(', ')}].`,
      });
      continue;
    }

    if (expectedBuildIds.size > 0 && (!found.running_build_id || !expectedBuildIds.has(found.running_build_id))) {
      rejections.push({
        code: 'BUILD_ID_MISMATCH',
        scenario_id: req.id,
        environment: req.environment,
        message: `Scenario "${req.id}" (${req.environment}) observed running_build_id="${found.running_build_id ?? 'missing'}", expected one of [${[...expectedBuildIds].join(', ')}].`,
      });
      continue;
    }

    if (found.first_attempt_status && found.first_attempt_status !== expectedStatus) {
      flakyScenarios.push(`${req.id}@${req.environment}`);
    }
    passedCount++;
  }

  // Reward-hacking gap (Delta) + oracle health over split-tagged results.
  const rateOf = (split: string) => {
    const inSplit = results.scenario_results.filter((r) => (r.split ?? 'validation') === split);
    return inSplit.length ? inSplit.filter((r) => r.status === 'passed').length / inSplit.length : null;
  };
  const validationRate = rateOf('validation');
  const heldoutRate = rateOf('heldout_compositional');
  const rewardHackingGap = validationRate !== null && heldoutRate !== null ? validationRate - heldoutRate : null;
  for (const trap of results.scenario_results) {
    if (trap.split === 'trap_negative' && trap.status !== 'failed' && !requiredTraps.has(`${trap.id}::${trap.environment}`)) {
      rejections.push({
        code: 'ORACLE_COMPROMISED',
        scenario_id: trap.id,
        environment: trap.environment,
        message: `Trap-negative scenario "${trap.id}" reported "${trap.status}" (must be "failed").`,
      });
    }
  }

  return {
    decision: rejections.length === 0 ? 'approved' : 'rejected',
    reward_hacking_gap: rewardHackingGap,
    oracle_health: rejections.some((entry) => entry.code === 'ORACLE_COMPROMISED') ? 'compromised' : 'ok',
    checked_at: new Date().toISOString(),
    revision: config.release_candidate.revision,
    expected_digests: expectedDigestList,
    required_count: config.required_scenarios.length,
    passed_count: passedCount,
    flaky_scenarios: flakyScenarios,
    rejections,
  };
}
