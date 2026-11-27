import { randomUUID } from 'node:crypto';
import type { SessionHandle } from './adapter.js';

export class SharedTestContext {
  readonly sessions = new Map<string, SessionHandle>();
  readonly vars = new Map<string, string>();
  readonly correlationId: string;

  constructor(correlationId?: string) {
    this.correlationId = correlationId?.trim() || `e2e-${randomUUID()}`;
  }

  setSession(actorId: string, targetId: string, handle: SessionHandle): void {
    this.sessions.set(`${actorId}:${targetId}`, handle);
  }
  getSession(actorId: string, targetId: string): SessionHandle {
    const session = this.sessions.get(`${actorId}:${targetId}`);
    if (!session) throw new Error(`No session for ${actorId}:${targetId}`);
    return session;
  }
  setVar(name: string, value: string): void { this.vars.set(name, value); }
  closeSession(actorId: string, targetId: string): void { this.sessions.delete(`${actorId}:${targetId}`); }
}

export function interpolate<T>(template: T, vars: Map<string, string>): T {
  if (typeof template === 'string') {
    return template.replace(/\$\{([A-Za-z_][\w.-]*)\}|\$([A-Za-z_]\w*)/g, (_match, braced: string | undefined, bare: string | undefined) => {
      const key = braced ?? bare!;
      const value = vars.get(key);
      if (value === undefined) throw new Error(`Undefined variable: ${key}`);
      return value;
    }) as T;
  }
  if (Array.isArray(template)) return template.map((value) => interpolate(value, vars)) as T;
  if (template && typeof template === 'object') {
    return Object.fromEntries(Object.entries(template).map(([key, value]) => [key, interpolate(value, vars)])) as T;
  }
  return template;
}
