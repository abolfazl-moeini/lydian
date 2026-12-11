import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parseReleaseGateSpec, runReleaseGate } from '../../src/gate/runner.js';
import { createVisualServer } from '../fixtures/visual-web/server.js';

const ROOT = resolve('.');

async function gateProject(fixtureUrl: string, scenarioYaml: string) {
  const dir = await mkdtemp(join(tmpdir(), 'lydian-vg-gate-'));
  const manifestPath = join(dir, 'manifest.yaml');
  await writeFile(manifestPath, `
project: lydian-visual-sandbox
reset_hook: POST /__test/reset
targets:
  web_portal:
    type: web
    driver: playwright
    base_url: "${fixtureUrl}"
actors:
  applicant:
    role: applicant
    allowed_targets: [web_portal]
  reviewer:
    role: reviewer
    allowed_targets: [web_portal]
visual_grounding:
  enabled: true
  allow_cloud_vision: false
  capture_profiles:
    - target: web_portal
      profile_id: sandbox-rtl
  providers:
    primary:
      profile_id: local-stub
      provider: local
      model: stub-model
  limits:
    max_calls_per_run: 10
    max_cost_microusd: 0
    attempt_timeout_ms: 5000
    run_timeout_ms: 20000
`);
  const specPath = join(dir, 'release-gate.yaml');
  await writeFile(specPath, `
schema_version: 1
project: vg-gate-test
artifact:
  build_cmd: "printf '%s' '{build_id}' > {tmp}/artifact.bin"
  path: "{tmp}/artifact.bin"
clean_room:
  driver: "none"
scenarios:
${scenarioYaml}
`);
  return { dir, manifestPath, specPath };
}

describe('visual release gate (VG-G01/VG-G02/VG-G03)', () => {
  const cleanups: Array<() => Promise<void>> = [];
  afterAll(async () => { await Promise.all(cleanups.map((fn) => fn())); });

  it('shipped release-gate.yaml parses with offline install and VG scenarios', async () => {
    const spec = parseReleaseGateSpec(await readFile(join(ROOT, 'release-gate.yaml'), 'utf8'));
    expect(spec.clean_room.offline).toBe(true);
    const ids = spec.scenarios.map((s) => s.id);
    expect(ids).toContain('VG-G01-visual-geometry-positive');
    expect(ids).toContain('VG-G02-visual-rule-violation');
    expect(ids).toContain('VG-G03-vision-blocked-in-strict');
  });

  it('VG-G01: positive deterministic visual scenario passes the gate', async () => {
    const fixture = await createVisualServer();
    cleanups.push(fixture.close);
    const featurePath = join(ROOT, 'features', 'visual-geometry.feature');
    const p = await gateProject(fixture.url, `  - id: "VG-G01"
    environment: "clean-room"
    feature: "${featurePath}"
    manifest: "{root}/manifest.yaml"
    strict: false`);
    cleanups.push(() => rm(p.dir, { recursive: true, force: true }));
    const { exitCode, output } = await runReleaseGate(p.specPath);
    expect(output.scenario_results[0]?.status).toBe('passed');
    expect(exitCode).toBe(0);
    expect(output.decision.decision).toBe('approved');
  }, 180000);

  it('VG-G02: deliberate rule violation is failed with the approved rule id', async () => {
    const fixture = await createVisualServer();
    cleanups.push(fixture.close);
    const featurePath = join(ROOT, 'features', 'visual-rule-violation.feature');
    const p = await gateProject(fixture.url, `  - id: "VG-G02"
    environment: "clean-room"
    feature: "${featurePath}"
    manifest: "{root}/manifest.yaml"
    strict: false`);
    cleanups.push(() => rm(p.dir, { recursive: true, force: true }));
    const { exitCode, output } = await runReleaseGate(p.specPath);
    expect(output.scenario_results[0]?.status).toBe('failed');
    expect(output.scenario_results[0]?.detail).toContain('VG-GAP-1');
    expect(exitCode).toBe(1);
  }, 180000);

  it('VG-G03: gate forces strict even with strict:false, vision-required is coverage_gap', async () => {
    const fixture = await createVisualServer();
    cleanups.push(fixture.close);
    const featurePath = join(ROOT, 'features', 'visual-vision-required.feature');
    const p = await gateProject(fixture.url, `  - id: "VG-G03"
    environment: "clean-room"
    feature: "${featurePath}"
    manifest: "{root}/manifest.yaml"
    strict: false`);
    cleanups.push(() => rm(p.dir, { recursive: true, force: true }));
    const { exitCode, output } = await runReleaseGate(p.specPath);
    expect(output.scenario_results[0]?.status).toBe('coverage_gap');
    expect(exitCode).toBe(1);
    expect(output.decision.decision).toBe('rejected');
  }, 180000);
});
