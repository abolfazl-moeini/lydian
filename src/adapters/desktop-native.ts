import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { ActionResult, SessionConfig, SessionHandle, StateQuery, StepAction, StepEvidence, TargetAdapter } from '../core/adapter.js';

const exec = promisify(execFile);

export interface DesktopTransport {
  available: boolean;
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
  screenshot(): Promise<unknown>;
  logs(): Promise<string>;
}

export type CliRunner = (command: string, args: string[]) => Promise<{ stdout: string; stderr: string }>;

export class NativeXa11yTransport implements DesktopTransport {
  constructor(private readonly binding?: { call: DesktopTransport['call']; screenshot: DesktopTransport['screenshot']; logs: DesktopTransport['logs'] }) {}
  get available(): boolean { return Boolean(this.binding); }
  async call(method: string, params?: Record<string, unknown>): Promise<unknown> {
    if (!this.binding) throw new Error('coverage_gap: native xa11y binding unavailable');
    return this.binding.call(method, params);
  }
  async screenshot(): Promise<unknown> {
    if (!this.binding) throw new Error('coverage_gap: native xa11y binding unavailable');
    return this.binding.screenshot();
  }
  async logs(): Promise<string> { return this.binding ? this.binding.logs() : ''; }
}

export class CliXa11yTransport implements DesktopTransport {
  private readonly logBuffer: string[] = [];
  constructor(readonly available: boolean, private readonly run: CliRunner = (cmd, args) => exec(cmd, args), private readonly binary = 'xa11y') {}
  async call(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    if (!this.available) throw new Error('coverage_gap: xa11y CLI binary unavailable');
    const result = await this.run(this.binary, [method, JSON.stringify(params)]);
    if (result.stderr) this.logBuffer.push(result.stderr.trim());
    return result.stdout.trim() ? JSON.parse(result.stdout) : { ok: true };
  }
  async screenshot(): Promise<unknown> {
    const result = await this.run(this.binary, ['screenshot']);
    return result.stdout.trim();
  }
  async logs(): Promise<string> { return this.logBuffer.join('\n'); }
}

export function selectDesktopTransport(nativeTransport: DesktopTransport, cliTransport: DesktopTransport): DesktopTransport {
  return nativeTransport.available ? nativeTransport : cliTransport;
}

const ACCESSIBILITY_ERROR = /accessibility|axuielement|permission|not trusted|tcc/i;

export class DesktopNativeAdapter implements TargetAdapter {
  readonly targetId = 'desktop_native';
  private readonly transport: DesktopTransport;
  constructor(transport: DesktopTransport, fallback?: DesktopTransport) {
    this.transport = fallback ? selectDesktopTransport(transport, fallback) : transport;
  }
  async startSession(actorId: string, config: SessionConfig): Promise<SessionHandle> {
    if (!this.transport.available) throw new Error('coverage_gap: xa11y native and CLI transports unavailable');
    await this.transport.call('attach', { target: config.targetId });
    return { id: randomUUID(), actorId, targetId: config.targetId };
  }
  async navigate(handle: SessionHandle, destination: string): Promise<void> { await this.transport.call('navigate', { session: handle.id, destination }); }
  async perform(handle: SessionHandle, action: StepAction): Promise<ActionResult> {
    try { await this.transport.call(action.type, { session: handle.id, ...action }); return { status: 'passed' }; }
    catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { status: ACCESSIBILITY_ERROR.test(message) ? 'blocked' : 'failed', value: message };
    }
  }
  async queryState(handle: SessionHandle, query: StateQuery): Promise<unknown> { return this.transport.call('query', { session: handle.id, query }); }
  async collectEvidence(handle: SessionHandle, stepId: string): Promise<StepEvidence> {
    const [screenshot, logs] = await Promise.all([this.transport.screenshot(), this.transport.logs()]);
    return { stepId, screenshot, logs };
  }
  async closeSession(handle: SessionHandle): Promise<void> { await this.transport.call('detach', { session: handle.id }); }
}
