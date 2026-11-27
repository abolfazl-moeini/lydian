import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AsfVerifyBridge } from '../../src/integrations/asf-bridge.js';

describe('AsfVerifyBridge', () => {
  it('writes bounded verify report, defect records, and heartbeat telemetry', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lydian-asf-'));
    try {
      const bridge = new AsfVerifyBridge(root, 'run-1');
      await expect(bridge.write({ passed: true, routes: [], visited: [], errors: [], runtime_log_evidence: [] })).rejects.toThrow(/visited routes/i);
      await bridge.write({ passed: false, routes: ['/'], visited: ['/'], errors: ['failure'], runtime_log_evidence: ['console.log'] });
      await bridge.heartbeat('passed');
      expect(JSON.parse(await readFile(join(root, 'verify-report.json'), 'utf8')).passed).toBe(false);
      expect(JSON.parse(await readFile(join(root, 'defects.json'), 'utf8'))).toHaveLength(1);
      expect((await stat(join(root, 'verify-report.json'))).size).toBeLessThan(65_536);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
