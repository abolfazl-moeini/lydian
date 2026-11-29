import { CoverageGapError } from '../core/errors.js';
import type { ActionResult, SessionHandle, StepEvidence, TargetAdapter } from '../core/adapter.js';

export class UnavailableAdapter implements TargetAdapter {
  readonly targetId: string;
  private readonly reason: string;

  constructor(targetId: string, reason: string) {
    this.targetId = targetId;
    this.reason = reason;
  }

  private fail(): never {
    throw new CoverageGapError(`Target ${this.targetId} is unavailable: ${this.reason}`);
  }

  async startSession(): Promise<SessionHandle> {
    this.fail();
  }

  async navigate(): Promise<void> {
    this.fail();
  }

  async perform(): Promise<ActionResult> {
    this.fail();
  }

  async queryState(): Promise<unknown> {
    this.fail();
  }

  async collectEvidence(): Promise<StepEvidence> {
    this.fail();
  }

  async closeSession(): Promise<void> {
    this.fail();
  }
}
