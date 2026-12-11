import { randomUUID } from 'node:crypto';
import { request, type APIRequestContext, type APIResponse } from '@playwright/test';
import type { ActionResult, SessionConfig, SessionHandle, StateQuery, StepAction, StepEvidence, TargetAdapter } from '../core/adapter.js';
import { resolveExtraHeaders } from './headers.js';

interface HttpSession {
  api: APIRequestContext;
  baseUrl: string;
  currentPath: string;
  history: Array<{ url: string; status: number; method: string }>;
}

interface HttpAdapterOptions {
  targetId?: string;
  baseUrl: string;
  correlationId?: string;
  ignoreHttpsErrors?: boolean;
  extraHeadersEnv?: Record<string, string>;
}

export class HttpPlaywrightRequestAdapter implements TargetAdapter {
  readonly targetId: string;
  private readonly baseUrl: string;
  private readonly correlationId: string;
  private readonly ignoreHttpsErrors: boolean;
  private readonly extraHeadersEnv: Record<string, string> | undefined;
  private readonly sessions = new Map<string, HttpSession>();

  constructor(options: HttpAdapterOptions) {
    this.targetId = options.targetId ?? 'http';
    this.baseUrl = options.baseUrl;
    this.correlationId = options.correlationId ?? `e2e-${randomUUID()}`;
    this.ignoreHttpsErrors = options.ignoreHttpsErrors ?? false;
    this.extraHeadersEnv = options.extraHeadersEnv;
  }

  async startSession(actorId: string, config: SessionConfig): Promise<SessionHandle> {
    const baseUrl = String(config.options?.baseUrl ?? this.baseUrl);
    const optionHeaders =
      config.options?.extraHTTPHeaders && typeof config.options.extraHTTPHeaders === 'object'
        ? (config.options.extraHTTPHeaders as Record<string, string>)
        : undefined;
    const headers = {
      'X-E2E-Correlation-ID': this.correlationId,
      ...resolveExtraHeaders(this.extraHeadersEnv, optionHeaders),
    };
    const ignoreHttps =
      typeof config.options?.ignoreHttpsErrors === 'boolean'
        ? config.options.ignoreHttpsErrors
        : this.ignoreHttpsErrors;

    const api = await request.newContext({
      baseURL: baseUrl,
      ignoreHTTPSErrors: ignoreHttps,
      extraHTTPHeaders: headers,
    });
    const session: HttpSession = { api, baseUrl, currentPath: '/', history: [] };
    const handle: SessionHandle = { id: randomUUID(), actorId, targetId: config.targetId, native: session };
    this.sessions.set(handle.id, session);
    return handle;
  }

  async navigate(handle: SessionHandle, destination: string): Promise<void> {
    const session = this.requireSession(handle);
    session.currentPath = destination;
  }

  async perform(handle: SessionHandle, action: StepAction): Promise<ActionResult> {
    const session = this.requireSession(handle);
    if (action.type === 'get' || action.type === 'post') {
      const target = String(action.path ?? session.currentPath);
      const res: APIResponse =
        action.type === 'post'
          ? await session.api.post(target, { ...(action.data !== undefined ? { data: action.data } : {}) })
          : await session.api.get(target);
      session.history.push({ url: res.url(), status: res.status(), method: action.type.toUpperCase() });
      return res.ok() ? { status: 'passed', value: res.status() } : { status: 'failed', value: res.status() };
    }
    return { status: 'coverage_gap', value: `Unsupported HTTP action: ${action.type}` };
  }

  async queryState(handle: SessionHandle, query: StateQuery): Promise<unknown> {
    const session = this.requireSession(handle);
    const targetPath = String(query.path ?? session.currentPath);
    const response = await session.api.get(targetPath);
    session.history.push({ url: response.url(), status: response.status(), method: 'GET' });

    if (query.type === 'status') {
      return response.status();
    }
    if (query.type === 'json') {
      return await response.json();
    }
    if (query.type === 'api-contains') {
      const body = await response.text();
      return response.ok() && body.includes(String(query.expected ?? ''));
    }
    throw new Error(`Unsupported HTTP state query: ${query.type}`);
  }

  async collectEvidence(handle: SessionHandle, stepId: string): Promise<StepEvidence> {
    const session = this.requireSession(handle);
    return {
      stepId,
      url: new URL(session.currentPath, session.baseUrl).toString(),
      network: [...session.history],
      console: [],
    };
  }

  async closeSession(handle: SessionHandle): Promise<void> {
    const session = this.requireSession(handle);
    try {
      await session.api.dispose();
    } finally {
      this.sessions.delete(handle.id);
    }
  }

  private requireSession(handle: SessionHandle): HttpSession {
    const session = this.sessions.get(handle.id);
    if (!session) throw new Error(`Unknown HTTP session: ${handle.id}`);
    return session;
  }
}
