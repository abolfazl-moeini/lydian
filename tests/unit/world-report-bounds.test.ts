import { describe, expect, it } from 'vitest';
import { parseAsfReport } from '../../src/integrations/asf-report.js';
import { boundReportErrors, boundReportRoutes } from '../../src/steps/report-bounds.js';

describe('LydianWorld runtime report bounds', () => {
  it('deduplicates and caps errors (<=50, <=500 chars) and routes (<=32) to satisfy AsfReportV1Schema', () => {
    const visitedSet = new Set<string>();
    for (let i = 0; i < 40; i += 1) {
      visitedSet.add(`/course-${i}`);
    }
    const rawErrors: string[] = [];
    for (let i = 0; i < 120; i += 1) {
      rawErrors.push('Failed to load resource: the server responded with a status of 404 ()');
    }
    for (let i = 0; i < 65; i += 1) {
      rawErrors.push(`Error-${i}: ${'x'.repeat(600)}`);
    }

    const routes = boundReportRoutes(visitedSet);
    const errors = boundReportErrors(rawErrors);
    const parsed = parseAsfReport({
      passed: false,
      routes,
      visited: routes,
      errors,
      runtime_log_evidence: [],
    });

    expect(parsed.errors.length).toBeLessThanOrEqual(50);
    expect(parsed.errors[0]).toBe('Failed to load resource: the server responded with a status of 404 ()');
    expect(parsed.errors.every((e) => e.length <= 500)).toBe(true);
    expect(parsed.routes.length).toBeLessThanOrEqual(32);
    expect(parsed.visited.length).toBeLessThanOrEqual(32);
  });
});
