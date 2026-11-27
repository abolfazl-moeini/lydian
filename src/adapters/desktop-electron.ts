import { randomUUID } from 'node:crypto';
import type { ActionResult, SessionConfig, SessionHandle, StateQuery, StepAction, StepEvidence, TargetAdapter } from '../core/adapter.js';

export interface ElectronTransport { call(method: string, params: Record<string, unknown>): Promise<unknown>; mainStack(): Promise<string> }

export class ElectronDesktopAdapter implements TargetAdapter {
  readonly targetId = 'desktop_electron';
  constructor(private readonly transport: ElectronTransport, private readonly correlationId: string) {}
  async startSession(actorId: string, config: SessionConfig): Promise<SessionHandle> {
    await this.transport.call('connect', { target: config.targetId, correlationId: this.correlationId });
    return { id: randomUUID(), actorId, targetId: config.targetId };
  }
  async navigate(handle: SessionHandle, destination: string): Promise<void> { await this.transport.call('navigate', this.params(handle, { destination })); }
  async perform(handle: SessionHandle, action: StepAction): Promise<ActionResult> {
    const value = await this.transport.call(action.type, this.params(handle, { action }));
    return { status: 'passed', value };
  }
  async queryState(handle: SessionHandle, query: StateQuery): Promise<unknown> { return this.transport.call('query', this.params(handle, { query })); }
  async collectEvidence(handle: SessionHandle, stepId: string): Promise<StepEvidence> {
    const mainStack = await this.transport.mainStack();
    return { stepId, mainStack, correlationId: this.correlationId };
  }
  async closeSession(handle: SessionHandle): Promise<void> { await this.transport.call('disconnect', this.params(handle, {})); }
  private params(handle: SessionHandle, extra: Record<string, unknown>): Record<string, unknown> {
    return { session: handle.id, 'X-E2E-Correlation-ID': this.correlationId, ...extra };
  }
}
