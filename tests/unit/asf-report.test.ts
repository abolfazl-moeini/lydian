import { describe, expect, it } from 'vitest';
import { parseAsfReport } from '../../src/integrations/asf-report.js';

const valid = {
  passed: true,
  routes: ['/'],
  visited: ['/'],
  errors: [],
  runtime_log_evidence: [],
};

describe('parseAsfReport', () => {
  it.each([null, false, 0, [], '{}', 'x', undefined])('rejects %s', (value) => {
    expect(() => parseAsfReport(value)).toThrow();
  });

  it('rejects passing report with empty visited', () => {
    expect(() => parseAsfReport({ ...valid, visited: [] })).toThrow();
  });

  it('rejects passing report with empty routes', () => {
    expect(() => parseAsfReport({ ...valid, routes: [] })).toThrow();
  });

  it('rejects passing report with errors', () => {
    expect(() => parseAsfReport({ ...valid, errors: ['boom'] })).toThrow();
  });

  it('rejects passing report with runtime evidence', () => {
    expect(() => parseAsfReport({ ...valid, runtime_log_evidence: ['log'] })).toThrow();
  });

  it('rejects non-/ prefixed routes', () => {
    expect(() => parseAsfReport({ ...valid, routes: ['api'] })).toThrow();
  });

  it('accepts a valid passing report', () => {
    expect(parseAsfReport(valid)).toEqual(valid);
  });

  it('accepts a valid failing report', () => {
    const failing = { passed: false, routes: ['/'], visited: ['/'], errors: ['boom'], runtime_log_evidence: [] };
    expect(parseAsfReport(failing)).toEqual(failing);
  });
});
