export interface SessionConfig { targetId: string; options?: Record<string, unknown> }
export interface SessionHandle { actorId: string; targetId: string; id: string; native?: unknown }
export interface StepAction { type: string; [key: string]: unknown }
export interface ActionResult { status: 'passed' | 'failed' | 'blocked' | 'coverage_gap'; value?: unknown }
export interface StateQuery { type: string; [key: string]: unknown }
export interface StepEvidence { [key: string]: unknown }

export interface TargetAdapter {
  readonly targetId: string;
  startSession(actorId: string, config: SessionConfig): Promise<SessionHandle>;
  navigate(handle: SessionHandle, destination: string): Promise<void>;
  perform(handle: SessionHandle, action: StepAction): Promise<ActionResult>;
  queryState(handle: SessionHandle, query: StateQuery): Promise<unknown>;
  collectEvidence(handle: SessionHandle, stepId: string): Promise<StepEvidence>;
  closeSession(handle: SessionHandle): Promise<void>;
}
