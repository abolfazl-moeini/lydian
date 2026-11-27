import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EvidenceBundler } from '../../src/evidence/bundler.js';

describe('EvidenceBundler', () => {
  it('writes redacted summary and telemetry atomically', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lydian-'));
    try {
      const bundle = new EvidenceBundler(root, 'run-1');
      await bundle.writeJson('summary.json', { token: 'secret' });
      await bundle.appendTelemetry({ event: 'step_done', step_id: 'one' });
      expect(await readFile(join(root, 'run-1/summary.json'), 'utf8')).not.toContain('secret');
      expect(JSON.parse((await readFile(join(root, 'run-1/telemetry.jsonl'), 'utf8')).trim()).step_id).toBe('one');
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
