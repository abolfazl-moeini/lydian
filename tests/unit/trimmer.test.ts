import { describe, expect, it } from 'vitest';
import { trimEvidence } from '../../src/evidence/trimmer.js';

describe('trimEvidence', () => {
  it('keeps protected failures and linked requests within budget', () => {
    const events = [
      { id: 'error', message: '500', protected: true },
      { id: 'request', linkedRequestId: 'error' },
      ...Array.from({ length: 100 }, (_, id) => ({ id: `noise-${id}`, message: 'repeat' })),
    ];
    const result = trimEvidence(events, 'L3', 512);
    expect(result.events.some((event) => event.id === 'error')).toBe(true);
    expect(result.events.some((event) => event.id === 'request')).toBe(true);
    expect(JSON.stringify(result).length).toBeLessThanOrEqual(512);
  });
});
