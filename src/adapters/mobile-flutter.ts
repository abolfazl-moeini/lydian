import { randomUUID } from 'node:crypto';
import type { ActionResult, SessionConfig, SessionHandle, StateQuery, StepAction, StepEvidence, TargetAdapter } from '../core/adapter.js';
import type { McpTransport } from './mcp-client.js';

export class FlutterMobileAdapter implements TargetAdapter {
  readonly targetId = 'mobile_flutter';
  constructor(private readonly marionette: McpTransport, private readonly dart: McpTransport) {}
  async startSession(actorId: string, config: SessionConfig): Promise<SessionHandle> {
    await this.marionette.call('connect', { target: config.targetId });
    return { id: randomUUID(), actorId, targetId: config.targetId };
  }
  async navigate(handle: SessionHandle, destination: string): Promise<void> { await this.marionette.call('navigate', { session: handle.id, destination }); }
  async perform(handle: SessionHandle, action: StepAction): Promise<ActionResult> {
    try { await this.marionette.call(action.type, { session: handle.id, ...action }); return { status: 'passed' }; }
    catch (error) { return { status: 'coverage_gap', value: error instanceof Error ? error.message : String(error) }; }
  }
  async queryState(handle: SessionHandle, query: StateQuery): Promise<unknown> {
    return this.marionette.call(query.type === 'widget-tree' ? 'getWidgetTree' : query.type, { session: handle.id, ...query });
  }
  async collectEvidence(handle: SessionHandle, stepId: string): Promise<StepEvidence> {
    const [widgetTree, runtimeErrors] = await Promise.all([
      this.dart.call('get_widget_tree', { session: handle.id }),
      this.dart.call('get_runtime_errors', { session: handle.id }),
    ]);
    return { stepId, widgetTree, runtimeErrors };
  }
  async closeSession(handle: SessionHandle): Promise<void> { await this.marionette.call('disconnect', { session: handle.id }); }
}
