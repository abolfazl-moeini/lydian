import { mkdtemp, rm, lstat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EvidenceBundler } from '../../src/evidence/bundler.js';

describe('EvidenceBundler.writeStepEvidence containment (review fix)', () => {
  it('rejects traversal step ids', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lydian-ev-'));
    try {
      const bundler = new EvidenceBundler(root, 'run1');
      await expect(bundler.writeStepEvidence('../evil', { 'a.json': {} })).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('refuses to write through a symlink', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lydian-ev-'));
    try {
      const bundler = new EvidenceBundler(root, 'run1');
      await bundler.writeStepEvidence('step1', { 'a.json': { ok: true } });
      const { symlink } = await import('node:fs/promises');
      const target = join(root, 'run1', 'steps', 'step1', 'link.json');
      await symlink('/etc/hostname', target).catch(() => {});
      const st = await lstat(target).catch(() => null);
      if (!st?.isSymbolicLink()) return;
      await expect(bundler.writeStepEvidence('step1', { 'link.json': { ok: true } })).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
