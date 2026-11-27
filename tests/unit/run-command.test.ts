import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runScenario } from '../../src/cli/run-command.js';

describe('runScenario', () => {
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
