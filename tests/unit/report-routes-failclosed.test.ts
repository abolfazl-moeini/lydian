import { describe, expect, it } from 'vitest';
import { boundReportRoutes } from '../../src/steps/report-bounds.js';

describe('fail-closed report routes (review fix)', () => {
  it('never fabricates a route when nothing was visited', () => {
    expect(boundReportRoutes(new Set())).toEqual([]);
  });
});
