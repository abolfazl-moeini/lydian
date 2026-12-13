import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runScenario } from '../../src/cli/run-command.js';
import { writeRunStatusFile } from '../../src/core/run-status-file.js';

describe('runScenario', () => {
  it('ACCURATE-B2-FLAKY reports a pass followed by a failure as inconclusive', async () => {
    const out = await mkdtemp(join(tmpdir(), 'lydian-flaky-'));
    let runs = 0;
    try {
      const manifest = join(out, 'app-manifest.yaml');
      await writeFile(manifest, `${await readFile('manifests/sandbox.manifest.yaml', 'utf8')}\nreset_before_run: false\n`);
      const result = await runScenario(manifest, 'features/sandbox-workflow.feature', out, async () => {
        const status = ++runs === 1 ? 'passed' : 'failed';
        await writeRunStatusFile(process.env.LYDIAN_STATUS_PATH!, { status, steps: [] });
        await writeFile(process.env.LYDIAN_RUNTIME_REPORT!, JSON.stringify({
          passed: status === 'passed', routes: ['/proof'], visited: ['/proof'], errors: [], runtime_log_evidence: [],
        }));
      }, false, { checkFlaky: true });
      expect(result.status).toBe('inconclusive');
      expect(result.exitCode).not.toBe(0);
      expect(runs).toBe(2);
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  });
  it('does not report pass without a runtime proof report', async () => {
    const out = await mkdtemp(join(tmpdir(), 'lydian-run-'));
    try {
      const result = await runScenario('manifests/sandbox.manifest.yaml', 'features/sandbox-workflow.feature', out, async () => {});
      expect(result.status).toBe('coverage_gap');
      const summary = JSON.parse(await readFile(join(out, result.runId, 'summary.json'), 'utf8')) as { status: string };
      expect(summary.status).toBe('coverage_gap');
    } finally { await rm(out, { recursive: true, force: true }); }
  });

  it('blocks unresolved low-confidence features before invoking the runner', async () => {
    const out = await mkdtemp(join(tmpdir(), 'lydian-run-'));
    let invoked = false;
    try {
      const result = await runScenario('manifests/spot.manifest.yaml', 'features/spot-reference.feature', out, async () => { invoked = true; });
      expect(result.status).toBe('blocked');
      expect(invoked).toBe(false);
    } finally { await rm(out, { recursive: true, force: true }); }
  });
});
