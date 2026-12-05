import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseReleaseGateSpec, runReleaseGate } from '../../src/gate/runner.js';
import { checkPreflight, extractVersion } from '../../src/gate/preflight.js';
import { formatReceipt } from '../../src/gate/receipt-formatters.js';
import { allocateFreePort, composeProjectName, scanWpDebugLog } from '../../src/gate/drivers.js';
import { GATE_PRESETS } from '../../src/gate/presets.js';

describe('plan-01: preflight (clean git + SemVer sync)', () => {
  it('extracts versions from package.json, WP headers, and readme', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lydian-preflight-'));
    try {
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ version: '1.2.3' }));
      writeFileSync(join(dir, 'plugin.php'), '<?php\n/*\nPlugin Name: X\nVersion: 1.2.3\n*/');
      writeFileSync(join(dir, 'readme.txt'), 'Stable tag: 1.2.3\n');
      expect(extractVersion(join(dir, 'package.json'))).toBe('1.2.3');
      expect(extractVersion(join(dir, 'plugin.php'))).toBe('1.2.3');
      expect(extractVersion(join(dir, 'readme.txt'))).toBe('1.2.3');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails closed on version mismatch when version_files are declared', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lydian-preflight-mismatch-'));
    try {
      writeFileSync(join(dir, 'pkg.bin'), 'bytes');
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ version: '1.0.0' }));
      writeFileSync(join(dir, 'readme.txt'), 'Stable tag: 2.0.0\n');
      writeFileSync(
        join(dir, 'release-gate.yaml'),
        `schema_version: 1
project: preflight-app
artifact:
  path: "pkg.bin"
preflight:
  version_files: ["package.json", "readme.txt"]
scenarios:
  - id: "smoke"
    environment: "clean-room"
    cmd: "echo ok"
`,
      );
      await expect(runReleaseGate(join(dir, 'release-gate.yaml'))).rejects.toThrow(/out of sync/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('checkPreflight reports clean/in_sync shape', () => {
    const res = checkPreflight('/tmp', { require_clean_git: false, version_files: [] }, false);
    expect(res).toHaveProperty('clean');
    expect(res).toHaveProperty('in_sync', true);
  });
});

describe('plan-01: multi-artifact (instrumented + distributable)', () => {
  it('builds two artifacts, digests both, approves when scenarios pass', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lydian-multi-'));
    try {
      writeFileSync(
        join(dir, 'release-gate.yaml'),
        `schema_version: 1
project: multi-app
artifacts:
  - id: "instrumented"
    build_cmd: "printf 'a' > {tmp}/a.apk"
    path: "{tmp}/a.apk"
  - id: "distributable"
    build_cmd: "printf 'b' > {tmp}/b.apk"
    path: "{tmp}/b.apk"
scenarios:
  - id: "both-present"
    environment: "mobile-distributable"
    cmd: "test -s {artifact_instrumented} && test -s {artifact_distributable}"
`,
      );
      const { exitCode, output } = await runReleaseGate(join(dir, 'release-gate.yaml'));
      expect(exitCode).toBe(0);
      expect(output.artifacts).toHaveLength(2);
      expect(output.decision.decision).toBe('approved');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('plan-01: live drivers + presets', () => {
  it('all presets still parse including wp-runtime and docker-compose', () => {
    for (const name of Object.keys(GATE_PRESETS) as Array<keyof typeof GATE_PRESETS>) {
      const spec = parseReleaseGateSpec(GATE_PRESETS[name]('sample-proj'));
      expect(spec.project).toBe('sample-proj');
      expect(spec.scenarios.length).toBeGreaterThan(0);
    }
    const wp = parseReleaseGateSpec(GATE_PRESETS['wp-plugin']('x'));
    expect(wp.clean_room.driver).toBe('wp-runtime');
    const web = parseReleaseGateSpec(GATE_PRESETS['docker-web']('x'));
    expect(web.clean_room.driver).toBe('docker-compose');
    const mobile = parseReleaseGateSpec(GATE_PRESETS['mobile']('x'));
    expect(mobile.artifacts?.map((a) => a.id)).toEqual(['instrumented', 'distributable']);
  });

  it('allocateFreePort returns a usable port and compose names are unique', async () => {
    const port = await allocateFreePort();
    expect(port).toBeGreaterThan(0);
    expect(composeProjectName('My Project!')).toMatch(/^lydian_rg_my_project__\d+$/);
  });

  it('scanWpDebugLog finds plugin fatals and ignores unrelated lines', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lydian-wplog-'));
    try {
      const log = join(dir, 'debug.log');
      writeFileSync(
        log,
        '[01-Jan] PHP Fatal error: Call to undefined function foo() in /plugins/myproj/a.php\n[01-Jan] hello world\n[01-Jan] PHP Deprecated: xyz in /plugins/other/b.php\n',
      );
      const hits = scanWpDebugLog(log, 'myproj');
      expect(hits.length).toBe(1);
      expect(hits[0]).toMatch(/Fatal error/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('wp-runtime rejects when debug.log contains a fatal', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lydian-wprun-'));
    try {
      writeFileSync(join(dir, 'pkg.bin'), 'bytes');
      // Build a real zip containing a php file so unzip succeeds
      const { spawnSync } = await import('node:child_process');
      spawnSync('sh', ['-lc', `cd ${JSON.stringify(dir)} && mkdir -p payload/wp-content && printf '<?php // ok' > payload/x.php && printf '[x] PHP Fatal error: boom in /plugins/wp-app/x.php' > payload/wp-content/debug.log && cd payload && zip -qr ../pkg.zip .`]);
      writeFileSync(join(dir, 'release-gate.yaml'), `schema_version: 1
project: wp-app
artifact:
  path: "pkg.zip"
clean_room:
  driver: "wp-runtime"
scenarios:
  - id: "smoke"
    environment: "clean-wp-runtime"
    cmd: "echo ok"
`);
      const { exitCode, output } = await runReleaseGate(join(dir, 'release-gate.yaml'));
      expect(exitCode).toBe(1);
      expect(output.decision.decision).toBe('rejected');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe('plan-01: receipt formatters', () => {
  it('emits asf-v2 and wpdev-receipt-v2 without throwing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lydian-receipt-'));
    try {
      writeFileSync(join(dir, 'pkg.bin'), 'bytes');
      writeFileSync(
        join(dir, 'release-gate.yaml'),
        `schema_version: 1
project: receipt-app
artifact:
  path: "pkg.bin"
scenarios:
  - id: "smoke"
    environment: "clean-room"
    cmd: "echo ok"
`,
      );
      const { output } = await runReleaseGate(join(dir, 'release-gate.yaml'), join(dir, 'nested', 'out', 'receipt.json'));
      const asf = formatReceipt(output, 'asf-v2') as Record<string, unknown>;
      expect(asf.schema_version).toBe(2);
      const wpdev = formatReceipt(output, 'wpdev-receipt-v2') as Record<string, unknown>;
      expect(wpdev.schema).toBe('wpdev-verification/v2');
      expect((wpdev as { artifact: { bytes: number } }).artifact.bytes).toBe(5);
      expect(Array.isArray((wpdev as { gates: unknown[] }).gates)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails closed when a declared version_file is missing and when a secondary artifact is mutated', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lydian-review-fixes-'));
    try {
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ version: '1.2.3' }));
      const pf = checkPreflight(dir, { require_clean_git: false, version_files: ['package.json', 'missing-readme.txt'] }, false);
      expect(pf.in_sync).toBe(false);

      writeFileSync(
        join(dir, 'release-gate.yaml'),
        `schema_version: 1
project: multi-mutate
artifacts:
  - id: "primary"
    build_cmd: "printf 'one' > {tmp}/p.bin"
    path: "{tmp}/p.bin"
  - id: "secondary"
    build_cmd: "printf 'two' > {tmp}/s.bin"
    path: "{tmp}/s.bin"
scenarios:
  - id: "mutate-secondary"
    environment: "clean-room"
    cmd: "printf 'tampered' > {artifact_secondary}"
`,
      );
      const { exitCode, output } = await runReleaseGate(join(dir, 'release-gate.yaml'));
      expect(exitCode).toBe(1);
      expect(output.decision.decision).toBe('rejected');
      expect(output.decision.rejections.some((r) => r.code === 'ARTIFACT_DIGEST_MISMATCH')).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
