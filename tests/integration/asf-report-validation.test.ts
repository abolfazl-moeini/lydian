import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runScenario } from '../../src/cli/run-command.js';

async function withOut(): Promise<{ out: string; cleanup(): Promise<void> }> {
  const out = await mkdtemp(join(tmpdir(), 'lydian-asf-'));
  return { out, cleanup: () => rm(out, { recursive: true, force: true }) };
}

describe('strict runtime report validation', () => {
  it('executor writes null report => coverage_gap', async () => {
    const { out, cleanup } = await withOut();
    try {
      const result = await runScenario('manifests/sandbox.manifest.yaml', 'features/sandbox-workflow.feature', out, async () => {
        const p = process.env.LYDIAN_RUNTIME_REPORT!;
        await writeFile(p, 'null', 'utf8');
      });
      expect(result.status).toBe('coverage_gap');
    } finally {
      await cleanup();
    }
  });

  it('passing report with empty visited => coverage_gap', async () => {
    const { out, cleanup } = await withOut();
    try {
      const result = await runScenario('manifests/sandbox.manifest.yaml', 'features/sandbox-workflow.feature', out, async () => {
        const p = process.env.LYDIAN_RUNTIME_REPORT!;
        await writeFile(p, JSON.stringify({ passed: true, routes: ['/'], visited: [], errors: [], runtime_log_evidence: [] }), 'utf8');
      });
      expect(result.status).toBe('coverage_gap');
    } finally {
      await cleanup();
    }
  });
});
