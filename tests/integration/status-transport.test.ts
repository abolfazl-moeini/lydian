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
