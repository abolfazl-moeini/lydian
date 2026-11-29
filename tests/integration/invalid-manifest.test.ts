import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runScenario } from '../../src/cli/run-command.js';

describe('manifest configuration failures are blocked', () => {
  it('missing manifest => blocked summary instead of a thrown error', async () => {
    const out = await mkdtemp(join(tmpdir(), 'lydian-manifest-'));
    try {
      const result = await runScenario(join(out, 'missing.yaml'), 'features/sandbox-workflow.feature', out);
      expect(result.status).toBe('blocked');
      expect(result.exitCode).toBe(2);
      const summary = JSON.parse(await readFile(join(out, result.runId, 'summary.json'), 'utf8')) as { status: string };
      expect(summary.status).toBe('blocked');
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  });

  it('schema-invalid manifest => blocked', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lydian-manifest-'));
    const out = await mkdtemp(join(tmpdir(), 'lydian-out-'));
    try {
      const path = join(dir, 'bad.yaml');
      await writeFile(path, 'project: x\nreset_hook: POST /x\ntargets: {}\nactors: {}\n', 'utf8');
      const result = await runScenario(path, 'features/sandbox-workflow.feature', out);
      expect(result.status).toBe('blocked');
      expect(result.exitCode).toBe(2);
    } finally {
      await rm(dir, { recursive: true, force: true });
      await rm(out, { recursive: true, force: true });
    }
  });
});
