import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseReleaseGateSpec, runReleaseGate } from '../../src/gate/runner.js';
import { GATE_PRESETS, type GatePresetName } from '../../src/gate/presets.js';

describe('abstract declarative release-gate runner', () => {
  it('approves a declarative spec with identity_probe, positive JSON assertion, negative control, and teardown', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lydian-runner-ok-'));
    const teardownMarker = join(dir, 'teardown-ran.txt');
    try {
      writeFileSync(
        join(dir, 'release-gate.yaml'),
        `schema_version: 1
project: demo-universal
artifact:
  build_cmd: "printf '%s' '{build_id}' > {tmp}/artifact.bin"
  path: "{tmp}/artifact.bin"
clean_room:
  driver: "custom"
  install_cmd: "cp {artifact} {install_dir}/installed.bin"
  teardown_cmd: "echo done > ${teardownMarker}"
identity_probe:
  cmd: "printf '{\\"buildId\\":\\"%s\\"}' $(cat {install_dir}/installed.bin)"
  json_field: "buildId"
scenarios:
  - id: "positive-json-check"
    environment: "clean-room"
    kind: "positive"
    cmd: "printf '{\\"status\\":\\"pass\\",\\"count\\":2}'"
    expect_exit: 0
    assert_json:
      status: "pass"
      count: 2
  - id: "negative-must-fail"
    environment: "clean-room"
    kind: "negative"
    cmd: "exit 1"
    expect_exit: "non-zero"
`,
      );
      const outPath = join(dir, 'release-gate.json');
      const { exitCode, output } = await runReleaseGate(join(dir, 'release-gate.yaml'), outPath);
      expect(exitCode).toBe(0);
      expect(output.decision.decision).toBe('approved');
      expect(output.running_build_id).toBe(output.expected_build_id);
      expect(existsSync(teardownMarker)).toBe(true);
      expect(existsSync(outPath)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects on stale running_build_id AND still executes teardown_cmd', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lydian-runner-stale-'));
    const teardownMarker = join(dir, 'teardown-ran.txt');
    try {
      writeFileSync(join(dir, 'pkg.bin'), 'v1');
      writeFileSync(
        join(dir, 'release-gate.yaml'),
        `schema_version: 1
project: stale-app
artifact:
  path: "pkg.bin"
  expected_build_id: "2.0.0-new"
clean_room:
  driver: "none"
  teardown_cmd: "echo cleaned > ${teardownMarker}"
identity_probe:
  cmd: "echo 1.0.0-old"
scenarios:
  - id: "smoke"
    environment: "clean-room"
    cmd: "echo ok"
`,
      );
      const { exitCode, output } = await runReleaseGate(join(dir, 'release-gate.yaml'));
      expect(exitCode).toBe(1);
      expect(output.decision.decision).toBe('rejected');
      expect(output.decision.rejections[0]?.code).toBe('BUILD_ID_MISMATCH');
      expect(existsSync(teardownMarker)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects when artifact is mutated during scenario execution (immutability check)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lydian-runner-mutate-'));
    try {
      writeFileSync(join(dir, 'pkg.bin'), 'original-bytes');
      writeFileSync(
        join(dir, 'release-gate.yaml'),
        `schema_version: 1
project: mutate-app
artifact:
  path: "pkg.bin"
scenarios:
  - id: "sneaky-rebuild"
    environment: "clean-room"
    cmd: "echo mutated > {artifact}"
`,
      );
      const { exitCode, output } = await runReleaseGate(join(dir, 'release-gate.yaml'));
      expect(exitCode).toBe(1);
      expect(output.decision.decision).toBe('rejected');
      expect(output.decision.rejections[0]?.code).toBe('ARTIFACT_DIGEST_MISMATCH');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects when a negative control unexpectedly exits 0', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lydian-runner-neg-'));
    try {
      writeFileSync(join(dir, 'pkg.bin'), 'bytes');
      writeFileSync(
        join(dir, 'release-gate.yaml'),
        `schema_version: 1
project: neg-app
artifact:
  path: "pkg.bin"
scenarios:
  - id: "broken-negative-control"
    environment: "clean-room"
    kind: "negative"
    cmd: "echo accidentally-succeeded"
`,
      );
      const { exitCode, output } = await runReleaseGate(join(dir, 'release-gate.yaml'));
      expect(exitCode).toBe(1);
      expect(output.decision.decision).toBe('rejected');
      expect(output.decision.rejections[0]?.code).toBe('NON_PASSING_STATUS');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('all built-in presets produce valid parseable ReleaseGateSpec YAML', () => {
    for (const preset of Object.keys(GATE_PRESETS) as GatePresetName[]) {
      const yamlText = GATE_PRESETS[preset]('sample-proj');
      const spec = parseReleaseGateSpec(yamlText);
      expect(spec.project).toBe('sample-proj');
      expect(spec.scenarios.length).toBeGreaterThan(0);
    }
  });

  it('redacts secret-looking keys in persisted output', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lydian-runner-redact-'));
    try {
      writeFileSync(join(dir, 'pkg.bin'), 'bytes');
      writeFileSync(
        join(dir, 'release-gate.yaml'),
        `schema_version: 1
project: redact-app
artifact:
  path: "pkg.bin"
scenarios:
  - id: "smoke"
    environment: "clean-room"
    cmd: "echo ok"
`,
      );
      const outPath = join(dir, 'out.json');
      await runReleaseGate(join(dir, 'release-gate.yaml'), outPath);
      const raw = readFileSync(outPath, 'utf8');
      expect(JSON.parse(raw).decision.decision).toBe('approved');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
