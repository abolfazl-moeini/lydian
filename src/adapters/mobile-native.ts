import { randomUUID } from 'node:crypto';
import type { ActionResult, SessionConfig, SessionHandle, StateQuery, StepAction, StepEvidence, TargetAdapter } from '../core/adapter.js';

export interface NativeDeviceTransport {
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
  logs(platform: 'android' | 'ios'): Promise<string>;
}

export class NativeMobileAdapter implements TargetAdapter {
  readonly targetId = 'mobile_native';
  constructor(private readonly device: NativeDeviceTransport, private readonly platform: 'android' | 'ios') {}
  async startSession(actorId: string, config: SessionConfig): Promise<SessionHandle> {
    const device = await this.device.call('launch', { target: config.targetId, platform: this.platform });
    return { id: randomUUID(), actorId, targetId: config.targetId, native: device };
  }
  async navigate(handle: SessionHandle, destination: string): Promise<void> { await this.device.call('navigate', { session: handle.id, destination }); }
  async perform(handle: SessionHandle, action: StepAction): Promise<ActionResult> {
    await this.device.call('perform', { session: handle.id, action });
    return { status: 'passed' };
  }
  async queryState(handle: SessionHandle, query: StateQuery): Promise<unknown> { return this.device.call('query', { session: handle.id, query }); }
  async collectEvidence(handle: SessionHandle, stepId: string): Promise<StepEvidence> {
    const logs = await this.device.logs(this.platform);
    return { stepId, logs, networkInspection: 'Limited to platform logs; full request and response capture is unavailable through this transport.' };
  }
  async closeSession(handle: SessionHandle): Promise<void> { await this.device.call('close', { session: handle.id }); }
}
