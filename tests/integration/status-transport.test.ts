import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { runScenario } from '../../src/cli/run-command.js';
import { describe, expect, it } from 'vitest';
import { executeAttempt } from '../../src/cli/attempt.js';

async function tempDir(): Promise<string> {
  const { mkdtemp: mk } = await import('node:fs/promises');
  const { tmpdir: td } = await import('node:os');
  const { join: j } = await import('node:path');
  return mk(j(td(), 'lydian-attempt-'));
}

describe('status transport', () => {
  it('file says blocked + child exit 1 => blocked', async () => {
    const dir = await tempDir();
    const result = await executeAttempt(dir, 1, 'manifests/sandbox.manifest.yaml', 'features/sandbox-workflow.feature', async () => {
      const p = process.env.LYDIAN_STATUS_PATH!;
      const { writeFile } = await import('node:fs/promises');
      await writeFile(p, JSON.stringify({ status: 'blocked', steps: [] }), 'utf8');
      const err = new Error('cucumber failed') as NodeJS.ErrnoException;
      err.code = 'CHILD';
      throw err;
    });
    expect(result.status).toBe('blocked');
  });

  it('file says coverage_gap + exit 1 => coverage_gap', async () => {
    const dir = await tempDir();
    const result = await executeAttempt(dir, 1, 'manifests/sandbox.manifest.yaml', 'features/sandbox-workflow.feature', async () => {
      const p = process.env.LYDIAN_STATUS_PATH!;
      const { writeFile } = await import('node:fs/promises');
      await writeFile(p, JSON.stringify({ status: 'coverage_gap', steps: [] }), 'utf8');
      throw new Error('fail');
    });
    expect(result.status).toBe('coverage_gap');
  });

  it('file says passed but executor throws => failed', async () => {
    const dir = await tempDir();
    const result = await executeAttempt(dir, 1, 'manifests/sandbox.manifest.yaml', 'features/sandbox-workflow.feature', async () => {
      const p = process.env.LYDIAN_STATUS_PATH!;
      const { writeFile } = await import('node:fs/promises');
      await writeFile(p, JSON.stringify({ status: 'passed', steps: [] }), 'utf8');
      throw new Error('boom');
    });
    expect(result.status).toBe('failed');
  });

  it('no file + exit 0 => not_attempted', async () => {
    const dir = await tempDir();
    const result = await executeAttempt(dir, 1, 'manifests/sandbox.manifest.yaml', 'features/sandbox-workflow.feature', async () => {});
    expect(result.status).toBe('not_attempted');
  });

  it('no file + exit 1 => failed', async () => {
    const dir = await tempDir();
    const result = await executeAttempt(dir, 1, 'manifests/sandbox.manifest.yaml', 'features/sandbox-workflow.feature', async () => {
      throw new Error('fail');
    });
    expect(result.status).toBe('failed');
  });
});


describe('Accurate Tests lifecycle regressions', () => {
  it('ACCURATE-B1-FINAL-INVARIANT checks the actual final state after an earlier proof', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lydian-invariants-'));
    try {
      const state = join(dir, 'state');
      const manifest = join(dir, 'app-manifest.yaml');
      const feature = join(dir, 'invariants.feature');
      const steps = join(dir, 'invariants.steps.mjs');
      const cucumber = pathToFileURL(createRequire(import.meta.url).resolve('@cucumber/cucumber')).href;
      await writeFile(state, 'clean');
      await writeFile(manifest, JSON.stringify({
        project: 'invariants', reset_hook: 'true',
        targets: { api: { type: 'http', base_url: 'http://localhost' } },
        actors: { actor: { role: 'actor', allowed_targets: ['api'] } },
        invariants: [{ id: 'clean', command: `test "$(cat ${JSON.stringify(state)})" = clean` }],
      }));
      await writeFile(feature, 'Feature: final state\n  Scenario: later write breaks invariant\n    Given the state is proved clean\n    When a later write dirties the state\n');
      await writeFile(steps, `
import { Given, When } from ${JSON.stringify(cucumber)};
import { writeFile } from 'node:fs/promises';
Given('the state is proved clean', async function () {
  const [result] = await this.ensureInvariants();
  if (!result.passed) throw new Error('initial proof failed');
  this.proofsRun++;
  this.visited.add('/state');
});
When('a later write dirties the state', async function () {
  await writeFile(${JSON.stringify(state)}, 'dirty');
});`);
      const result = await runScenario(manifest, feature, dir, undefined, false, { stepPaths: [steps], strict: true });
      expect(result.status, result.output).toBe('failed');
      const evidence = JSON.parse(await readFile(join(dir, result.runId, 'invariants.json'), 'utf8'));
      expect(evidence.results).toEqual([expect.objectContaining({ id: 'clean', passed: false })]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
