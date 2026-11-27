import { describe, expect, it } from 'vitest';
import { buildContextPack, extractSourcePaths } from '../../src/evidence/context-pack.js';

describe('buildContextPack', () => {
  it('extracts source paths and reports missing yek as a coverage gap', async () => {
    expect(extractSourcePaths('Error at /repo/src/a.ts:4:2')).toContain('/repo/src/a.ts');
    const result = await buildContextPack('Error at /repo/src/a.ts:4:2', '/repo', '/tmp/out.md', async () => { throw new Error('yek missing'); });
    expect(result.status).toBe('coverage_gap');
  });
});
