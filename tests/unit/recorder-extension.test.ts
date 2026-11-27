import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

describe('local recorder extension', () => {
  it('has a local-only upload origin and no cloud sharing integrations', async () => {
    const manifest = JSON.parse(await readFile('recorder-extension/manifest.json', 'utf8')) as { permissions: string[]; host_permissions: string[] };
    const source = await readFile('recorder-extension/src/sidepanel.js', 'utf8');
    expect(manifest.permissions).toContain('debugger');
    expect(manifest.host_permissions).toEqual(['http://127.0.0.1/*']);
    expect(source).not.toMatch(/proofline\.sh|cloudflare|github\.com/i);
  });
});
