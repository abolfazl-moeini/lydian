import { describe, expect, it } from 'vitest';
import { runDoctor } from '../../src/cli/doctor.js';

describe('runDoctor', () => {
  it('supports injected probes and rejects invalid manifests with code 2', async () => {
    const report = await runDoctor(async (name) => ({ name, available: true }));
    expect(report.exitCode).toBe(0);
    expect(report.checks.find((item) => item.name === 'node')?.available).toBe(true);
    expect((await runDoctor(async (name) => ({ name, available: true }), '/missing/manifest.yaml')).exitCode).toBe(2);
  });
});
