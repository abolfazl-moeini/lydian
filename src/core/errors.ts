import type { RunStatus } from './status.js';

export class OfficialStatusError extends Error {
  constructor(
    readonly status: RunStatus,
    message: string,
  ) {
    super(message);
    this.name = 'OfficialStatusError';
  }
}

export class CoverageGapError extends OfficialStatusError {
  constructor(message: string) {
    super('coverage_gap', message);
    this.name = 'CoverageGapError';
  }
}

export class BlockedError extends OfficialStatusError {
  constructor(message: string) {
    super('blocked', message);
    this.name = 'BlockedError';
  }
}

export class AssertionError extends OfficialStatusError {
  constructor(message: string) {
    super('failed', message);
    this.name = 'AssertionError';
  }
}

export function officialStatus(error: unknown): RunStatus {
  if (error instanceof OfficialStatusError) return error.status;
  return 'failed';
}
