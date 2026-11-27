import { describe, expect, it } from 'vitest';
import { summarizeJsonShape } from '../../src/evidence/shape-summary.js';

describe('summarizeJsonShape', () => {
  it('compresses long arrays while preserving key types', () => {
    const summary = summarizeJsonShape(Array.from({ length: 200 }, (_, id) => ({ id, status: 'ok' })));
    expect(summary).toContain('Array(200)');
    expect(summary).toContain('id: number');
    expect(summary).toContain('status: string');
  });
});
