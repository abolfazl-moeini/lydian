import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { startIngestServer } from '../../src/compiler/ingest-server.js';

describe('startIngestServer', () => {
  it('accepts local ZIP uploads and redacts HAR secrets before writing', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lydian-ingest-'));
    const server = await startIngestServer(0, root);
    try {
      const archive = zipSync({
        'events.json': strToU8(JSON.stringify({ events: [], screenshots: { before: Buffer.from('png').toString('base64') } })),
        'network.har': strToU8(JSON.stringify({ headers: [{ name: 'Authorization', value: 'Bearer secret' }] })),
      });
      const response = await fetch(`${server.url}/api/ingest`, { method: 'POST', body: archive });
      expect(response.status).toBe(201);
      const receipt = await response.json() as { archive_id: string };
      const saved = await readFile(join(root, receipt.archive_id, 'network.har'), 'utf8');
      expect(saved).not.toContain('secret');
      expect(await readFile(join(root, receipt.archive_id, 'before.png'), 'utf8')).toBe('png');
    } finally { await server.close(); await rm(root, { recursive: true, force: true }); }
  });
});
