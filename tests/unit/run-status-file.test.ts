import { describe, expect, it } from 'vitest';
import { readRunStatusFile, writeRunStatusFile } from '../../src/core/run-status-file.js';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('run-status-file', () => {
  it('round-trips a valid status file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lydian-status-'));
    const path = join(dir, 'status.json');
    const value = { status: 'blocked' as const, steps: [] };
    await writeRunStatusFile(path, value);
    const raw = await readFile(path, 'utf8');
    expect(raw).toContain('blocked');
    const back = await readRunStatusFile(path);
    expect(back).toEqual(value);
  });

  it('returns undefined for invalid JSON', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lydian-status-'));
    const path = join(dir, 'status.json');
    await writeFile(path, 'not-json', 'utf8');
    await expect(readRunStatusFile(path)).resolves.toBeUndefined();
  });

  it('returns undefined for unknown status', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lydian-status-'));
    const path = join(dir, 'status.json');
    await writeFile(path, JSON.stringify({ status: 'nope', steps: [] }), 'utf8');
    await expect(readRunStatusFile(path)).resolves.toBeUndefined();
  });

  it('returns undefined for extra fields', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lydian-status-'));
    const path = join(dir, 'status.json');
    await writeFile(path, JSON.stringify({ status: 'passed', steps: [], extra: 1 }), 'utf8');
    await expect(readRunStatusFile(path)).resolves.toBeUndefined();
  });
});
