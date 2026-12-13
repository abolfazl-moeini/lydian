import { BudgetLedger, estimateActualCostMicrousd, estimateRequestCostMicrousd, type MoneyRates, type Reservation } from './budget.js';
import { MemoryVisionCache, SingleFlight, cacheKeyFor, type VisionCache } from './cache.js';
import type { ProviderKind, ResolvedModelOptions, ResolvedVisionLimits } from './config.js';
import { SanitizedFrame } from './frame.js';
import type { ExecutionPolicy } from './policy.js';
import { visionUsable } from './policy.js';
import { parseResponseWithAdapter } from './response-adapters.js';
import {
  extractJsonContent,
  extractUsageCostMicrousd,
  extractUsageTokens,
  ProviderResponseError,
  type CanonicalResult,
  type ProviderUsageTokens,
} from './provider-response.js';

export interface VisionQuestion { id: string; label: string }
export interface LocateContext { project: string; environment: string; actor: string; target: string }
export interface LocateUsage extends ProviderUsageTokens { elapsedMs: number; costMicrousd: number }

export type LocateOutcome =
  | { status: 'ok'; results: CanonicalResult[]; provider: string; model: string; attempts: number; settledCostMicrousd: number; fromCache: boolean; usage?: LocateUsage }
  | { status: 'inconclusive'; reasonCode: string; attempts: number; provider?: string; model?: string };

/** The single operation every vision provider must implement. */
export interface VisionProvider {
  locateBatch(frame: SanitizedFrame, questions: VisionQuestion[], ctx: LocateContext): Promise<LocateOutcome>;
}

export type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

export interface HttpVisionProviderOptions {
  providerKind: ProviderKind;
  model: string;
  baseUrl: string;
  apiKey?: string;
  limits: ResolvedVisionLimits;
  rates: MoneyRates;
  budget: BudgetLedger;
  policy?: ExecutionPolicy;
  cache?: VisionCache;
  flight?: SingleFlight;
  fallback?: VisionProvider;
  triggerOn?: string[];
  requireZdr?: boolean;
  routeProvider?: string;
  fetchFn?: FetchFn;
  modelOptions?: ResolvedModelOptions;
}

const MAX_QUESTIONS = 8;
const MAX_OUTPUT_TOKENS = 1024;

function modelOptionsOf(opts: HttpVisionProviderOptions): Required<Omit<ResolvedModelOptions, 'reasoningBudget'>> & { reasoningBudget?: number } {
  const provided = opts.modelOptions;
  return {
    structuredOutput: provided?.structuredOutput ?? (opts.providerKind === 'openrouter' ? 'json_schema' : 'prompt_json'),
    responseAdapter: provided?.responseAdapter ?? (opts.providerKind === 'nvidia' ? 'nvidia-nemotron-v1' : 'canonical-v1'),
    coordinateSpace: provided?.coordinateSpace ?? 'norm_1000',
    maxOutputTokens: provided?.maxOutputTokens ?? MAX_OUTPUT_TOKENS,
    ...(provided?.reasoningBudget !== undefined ? { reasoningBudget: provided.reasoningBudget } : {}),
  };
}
export const MAX_PROVIDER_RESPONSE_BYTES = 1024 * 1024;

/** Read a provider body with a hard cap so an untrusted response cannot exhaust memory. */
async function readBoundedText(response: Response, maxBytes = MAX_PROVIDER_RESPONSE_BYTES): Promise<string> {
  const declared = Number(response.headers.get('content-length') ?? Number.NaN);
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new ProviderResponseError('invalid_response', 'provider response exceeds the size cap');
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) throw new ProviderResponseError('invalid_response', 'provider response exceeds the size cap');
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export class HttpVisionProvider implements VisionProvider {
  private readonly opts: HttpVisionProviderOptions;
  private readonly cache: VisionCache;
  private readonly flight: SingleFlight;

  constructor(opts: HttpVisionProviderOptions) {
    this.opts = opts;
    this.cache = opts.cache ?? new MemoryVisionCache();
    this.flight = opts.flight ?? new SingleFlight();
  }

  async locateBatch(frame: SanitizedFrame, questions: VisionQuestion[], ctx: LocateContext): Promise<LocateOutcome> {
    const inconclusive = (reasonCode: string, attempts = 0): LocateOutcome =>
      ({ status: 'inconclusive', reasonCode, attempts, provider: this.opts.providerKind, model: this.opts.model });
    if (this.opts.policy && !visionUsable(this.opts.policy)) return inconclusive('vision_disabled');
    if (!(frame instanceof SanitizedFrame)) return inconclusive('unsanitized_frame');
    if (questions.length === 0 || questions.length > MAX_QUESTIONS) return inconclusive('batch_too_large');
    const excluded = new Set(frame.excludedQuestionIds);
    const active = questions.filter((q) => !excluded.has(q.id));
    if (active.length === 0) return inconclusive('no_coverage');
    const chain = this.chainMembers();
    const key = cacheKeyFor({
      frameDigest: frame.digest, project: ctx.project, environment: ctx.environment,
      actor: ctx.actor, target: ctx.target, crop: frame.crop,
      provider: this.opts.providerKind, model: this.opts.model,
      questionIds: active.map((q) => q.id),
      modelOptions: modelOptionsOf(this.opts),
      responseParams: {
        questions: active.map(({ id, label }) => ({ id, label })).sort((a, b) => a.id.localeCompare(b.id)),
        chain: chain.map(({ opts }) => ({
          provider: opts.providerKind, model: opts.model, baseUrl: opts.baseUrl,
          settings: modelOptionsOf(opts), triggerOn: opts.triggerOn ?? [],
          requireZdr: Boolean(opts.requireZdr), routeProvider: opts.routeProvider ?? null,
        })),
      },
    });
    const readCached = async () => {
      const cached = await this.cache.get(key).catch(() => null);
      const member = chain.find(({ opts }) => opts.providerKind === cached?.source && opts.model === cached?.model);
      if (cached && member) return this.ok(cached.response.results, 0, 0, true, excluded, questions, member);
      return null;
    };
    const cached = await readCached();
    if (cached) return cached;
    try {
      return await this.flight.run(key, async () => {
        const again = await readCached();
        if (again) return again;
        return this.sendWithRetries(frame, active, key, excluded, questions, chain);
      });
    } catch {
      return inconclusive('provider_error');
    }
  }

  private ok(results: CanonicalResult[], attempts: number, settled: number, fromCache: boolean, excluded: Set<string>, all: VisionQuestion[], member: HttpVisionProvider = this, usage?: LocateUsage): LocateOutcome {
    const merged = [...results];
    for (const q of all) {
      if (excluded.has(q.id)) merged.push({ id: q.id, status: 'uncertain' });
    }
    return {
      status: 'ok', results: merged, provider: member.opts.providerKind, model: member.opts.model,
      attempts, settledCostMicrousd: settled, fromCache,
      ...(usage ? { usage } : {}),
    };
  }

  private chainMembers(): HttpVisionProvider[] {
    const chain = [this as HttpVisionProvider];
    for (let current = this.opts.fallback; current instanceof HttpVisionProvider && !chain.includes(current); current = current.opts.fallback) {
      chain.push(current);
    }
    return chain;
  }

  private buildPrompt(questions: VisionQuestion[], frame: SanitizedFrame, space: ResolvedModelOptions['coordinateSpace']): string {
    const lines = questions.map((q) => `- id: ${q.id}, target: ${q.label}`).join('\n');
    const coordinates = {
      norm_1000: '[x1,y1,x2,y2] in 0..1000',
      norm_1000_yx: '[y1,x1,y2,x2] in 0..1000',
      norm_0_1: '[x1,y1,x2,y2] in 0..1',
      pixel: `[x1,y1,x2,y2] in pixels within ${frame.width}x${frame.height}`,
    }[space];
    return [
      'Locate each target in the image. Reply with JSON only:',
      '{"results":[{"id":"...","status":"found","bbox":[x1,y1,x2,y2]},{"id":"...","status":"not_found"}]}',
      `Use bbox coordinates ${coordinates}, measured from the top-left. Exactly one result per id.`,
      'Targets:', lines,
    ].join('\n');
  }

  private async sendWithRetries(
    frame: SanitizedFrame,
    active: VisionQuestion[],
    cacheKey: string,
    excluded: Set<string>,
    all: VisionQuestion[],
    chain: HttpVisionProvider[],
  ): Promise<LocateOutcome> {
    const runDeadline = Date.now() + Math.min(...chain.map(({ opts }) => opts.limits.run_timeout_ms));
    let attempts = 0;
    let retried = false;

    const attemptOnce = async (provider: HttpVisionProvider): Promise<
      | { ok: CanonicalResult[]; settled: number; usage: LocateUsage }
      | { fail: string; trigger?: string }
    > => {
      const startedAt = Date.now();
      const memberOptions = modelOptionsOf(provider.opts);
      const prompt = this.buildPrompt(active, frame, memberOptions.coordinateSpace);
      let estimate: number;
      try {
        // Reserve the worst-case cost of THIS member: chain members can have
        // different rates, so the head's estimate must not authorize a paid fallback.
        estimate = estimateRequestCostMicrousd({
          imageWidth: frame.width, imageHeight: frame.height, promptChars: prompt.length,
          maxOutputTokens: memberOptions.maxOutputTokens, reasoningTokens: memberOptions.reasoningBudget ?? 0,
          rates: provider.opts.rates,
        });
      } catch {
        return { fail: 'unknown_rate' };
      }
      const reservation: Reservation | null = provider.opts.budget.reserve(estimate);
      if (!reservation) return { fail: 'budget_exhausted' };
      attempts += 1;
      const remaining = runDeadline - Date.now();
      if (remaining <= 0) { provider.opts.budget.abandon(reservation); return { fail: 'timeout', trigger: 'timeout' }; }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Math.min(provider.opts.limits.attempt_timeout_ms, remaining));
      let response: Response;
      try {
        response = await provider.doFetch(frame, prompt, controller.signal);
      } catch (error) {
        clearTimeout(timer);
        provider.opts.budget.abandon(reservation);
        const timed = (error as Error)?.name === 'AbortError';
        return timed ? { fail: 'timeout', trigger: 'timeout' } : { fail: 'network_error' };
      }
      if (!response.ok || response.status === 202) {
        clearTimeout(timer);
        void response.body?.cancel().catch(() => {});
      }
      if (response.status === 202) { provider.opts.budget.abandon(reservation); return { fail: 'accepted_async' }; }
      if (response.status === 401 || response.status === 403) { provider.opts.budget.abandon(reservation); return { fail: 'auth_failed' }; }
      if (response.status === 429 || response.status >= 500) {
        provider.opts.budget.abandon(reservation);
        return { fail: `http_${response.status}`, trigger: response.status === 429 ? '429' : '5xx' };
      }
      if (!response.ok) { provider.opts.budget.abandon(reservation); return { fail: 'policy_rejected' }; }
      let raw: unknown;
      try {
        raw = JSON.parse(await readBoundedText(response)) as unknown;
      } catch {
        provider.opts.budget.abandon(reservation);
        return controller.signal.aborted ? { fail: 'timeout', trigger: 'timeout' } : { fail: 'invalid_response' };
      } finally {
        clearTimeout(timer);
      }
      try {
        const json = extractJsonContent(raw);
        const batch = parseResponseWithAdapter(json, active, {
          responseAdapter: memberOptions.responseAdapter,
          coordinateSpace: memberOptions.coordinateSpace,
          imageSize: { width: frame.width, height: frame.height },
        });
        const tokens = extractUsageTokens(raw);
        let actual = extractUsageCostMicrousd(raw);
        if (actual === null && (tokens.promptTokens !== undefined && tokens.completionTokens !== undefined)) {
          try { actual = estimateActualCostMicrousd(tokens, provider.opts.rates); } catch { actual = null; }
        }
        actual ??= reservation.estimatedMicrousd;
        provider.opts.budget.settle(reservation, actual);
        return {
          ok: batch.results,
          settled: actual,
          usage: { ...tokens, elapsedMs: Date.now() - startedAt, costMicrousd: actual },
        };
      } catch (error) {
        provider.opts.budget.abandon(reservation);
        if (error instanceof ProviderResponseError) {
          if (error.code === 'incomplete_response') return { fail: 'incomplete_response', trigger: 'incomplete_response' };
          if (error.code === 'policy_rejected') return { fail: 'policy_rejected' };
        }
        return { fail: 'invalid_response' };
      }
    };

    let index = 0;
    for (;;) {
      const current = chain[index]!;
      const result = await attemptOnce(current);
      if ('ok' in result) {
        const outcome = this.ok(result.ok, attempts, result.settled, false, excluded, all, current, result.usage);
        if (!result.ok.some((entry) => entry.status === 'uncertain')) {
          await this.cache.set(cacheKey, { response: { results: result.ok }, source: current.opts.providerKind, model: current.opts.model }).catch(() => {});
        }
        return outcome;
      }
      const reason = result.fail;
      if (reason === 'accepted_async' || reason === 'auth_failed' || reason === 'invalid_response' || reason === 'policy_rejected' || reason === 'budget_exhausted' || reason === 'unknown_rate') {
        return { status: 'inconclusive', reasonCode: reason, attempts, provider: current.opts.providerKind, model: current.opts.model };
      }
      const triggered = result.trigger !== undefined && current.opts.triggerOn?.includes(result.trigger);
      if (index + 1 < chain.length && triggered && Date.now() < runDeadline) {
        retried = true;
        index += 1;
        continue;
      }
      if (!retried && Date.now() < runDeadline) {
        retried = true;
        continue;
      }
      return { status: 'inconclusive', reasonCode: reason, attempts, provider: current.opts.providerKind, model: current.opts.model };
    }
  }

  private async doFetch(frame: SanitizedFrame, prompt: string, signal: AbortSignal): Promise<Response> {
    const fetchFn: FetchFn = this.opts.fetchFn ?? ((url, init) => fetch(url, { ...init, redirect: 'error' }));
    const options = modelOptionsOf(this.opts);
    const body: Record<string, unknown> = {
      model: this.opts.model,
      temperature: 0,
      max_tokens: options.maxOutputTokens,
      ...(options.reasoningBudget !== undefined ? { reasoning_budget: options.reasoningBudget } : {}),
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: `data:${frame.mime};base64,${Buffer.from(frame.bytes).toString('base64')}` } },
        ],
      }],
    };
    if (options.structuredOutput === 'json_schema') {
      body.response_format = {
        type: 'json_schema',
        json_schema: {
          name: 'locate_batch',
          strict: true,
          schema: {
            type: 'object',
            additionalProperties: false,
            required: ['results'],
            properties: {
              results: {
                type: 'array',
                items: {
                  anyOf: [
                    { type: 'object', additionalProperties: false, required: ['id', 'status', 'bbox'], properties: { id: { type: 'string' }, status: { const: 'found' }, bbox: { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4 } } },
                    { type: 'object', additionalProperties: false, required: ['id', 'status'], properties: { id: { type: 'string' }, status: { enum: ['not_found', 'uncertain'] } } },
                  ],
                },
              },
            },
          },
        },
      };
    } else if (options.structuredOutput === 'json_object') {
      body.response_format = { type: 'json_object' };
    }
    if (this.opts.providerKind === 'openrouter') {
      const route: Record<string, unknown> = { allow_fallbacks: false, require_parameters: true, data_collection: 'deny' };
      if (this.opts.routeProvider) route.only = [this.opts.routeProvider];
      if (this.opts.requireZdr) route.zdr = true;
      body.provider = route;
    }
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (this.opts.apiKey) headers.authorization = `Bearer ${this.opts.apiKey}`;
    return fetchFn(`${this.opts.baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    });
  }
}
