import { CoverageGapError } from './errors.js';

// Fail-closed bounds for concurrent-submit batch steps (resilience.steps.ts).
// Feature files are untrusted input: an unbounded `{int}` could turn a
// scenario into an accidental DoS against the target or the runner.
export const MAX_CONCURRENT_REQUESTS = 10;

/** Validate a concurrent batch size; out-of-range input is a coverage gap, never a pass. */
export function parseConcurrentCount(count: number): number {
  if (!Number.isInteger(count) || count < 1 || count > MAX_CONCURRENT_REQUESTS) {
    throw new CoverageGapError(
      `concurrent batch size ${String(count)} is outside the supported 1..${MAX_CONCURRENT_REQUESTS} range`,
    );
  }
  return count;
}
