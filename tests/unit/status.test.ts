import { describe, expect, it } from 'vitest';
import { aggregateStatus, defectFingerprint, RunSummarySchema } from '../../src/core/status.js';

describe('run status', () => {
  it('prioritizes failures and validates summary shape', () => {
    expect(aggregateStatus(['passed', 'failed'])).toBe('failed');
    expect(aggregateStatus(['coverage_gap', 'blocked'])).toBe('blocked');
    expect(aggregateStatus(['passed'])).toBe('passed');
    expect(() => RunSummarySchema.parse({})).toThrow();
  });
  it('creates a stable fingerprint independent of object key order', () => {
    expect(defectFingerprint({ a: 1, b: 2 })).toBe(defectFingerprint({ b: 2, a: 1 }));
  });
});
