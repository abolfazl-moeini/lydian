import { BudgetLedger, estimateRequestCostMicrousd, type MoneyRates, type Reservation } from './budget.js';
import { MemoryVisionCache, SingleFlight, cacheKeyFor, type VisionCache } from './cache.js';
import type { ProviderKind, ResolvedVisionLimits } from './config.js';
import { SanitizedFrame } from './frame.js';
import type { ExecutionPolicy } from './policy.js';
import { assertVisionExploratory } from './policy.js';
import {
  convertNvidiaResponse,
  extractJsonContent,
  extractUsageCostMicrousd,
  parseCanonicalResponse,
  ProviderResponseError,
  type CanonicalResult,
} from './provider-response.js';

export interface VisionQuestion { id: string; label: string }
export interface LocateContext { project: string; environment: string; actor: string; target: string }
export type LocateOutcome =
  | { status: 'ok'; results: CanonicalResult[]; provider: string; model: string; attempts: number; settledCostMicrousd: number; fromCache: boolean }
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
}

const MAX_QUESTIONS = 8;
const MAX_OUTPUT_TOKENS = 1024;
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
    if (this.opts.policy) {
      try { assertVisionExploratory(this.opts.policy); } catch { return inconclusive('vision_disabled'); }
    }
    if (!(frame instanceof SanitizedFrame)) return inconclusive('unsanitized_frame');
    if (questions.length === 0 || questions.length > MAX_QUESTIONS) return inconclusive('batch_too_large');
    const excluded = new Set(frame.excludedQuestionIds);
    const active = questions.filter((q) => !excluded.has(q.id));
    if (active.length === 0) return inconclusive('no_coverage');
    const key = cacheKeyFor({
      frameDigest: frame.digest, project: ctx.project, environment: ctx.environment,
      actor: ctx.actor, target: ctx.target, crop: frame.crop,
      provider: this.opts.providerKind, model: this.opts.model,
      questionIds: active.map((q) => q.id),
    });
    const cached = await this.cache.get(key).catch(() => null);
    if (cached) return this.ok(cached.response.results, 0, 0, true, excluded, questions);
    try {
      return await this.flight.run(key, async () => {
        const again = await this.cache.get(key).catch(() => null);
        if (again) return this.ok(again.response.results, 0, 0, true, excluded, questions);
        return this.sendWithRetries(frame, active, ctx, key, excluded, questions);
      });
    } catch {
      return inconclusive('provider_error');
    }
  }

  private ok(results: CanonicalResult[], attempts: number, settled: number, fromCache: boolean, excluded: Set<string>, all: VisionQuestion[]): LocateOutcome {
    const merged = [...results];
    for (const q of all) {
      if (excluded.has(q.id)) merged.push({ id: q.id, status: 'uncertain' });
    }
    return { status: 'ok', results: merged, provider: this.opts.providerKind, model: this.opts.model, attempts, settledCostMicrousd: settled, fromCache };
  }

  private buildPrompt(questions: VisionQuestion[]): string {
    const lines = questions.map((q) => `- id: ${q.id}, target: ${q.label}`).join('\n');
    return [
      'Locate each target in the image. Reply with JSON only:',
      '{"results":[{"id":"...","status":"found","bbox":[x1,y1,x2,y2]},{"id":"...","status":"not_found"}]}',
      'bbox coordinates are integers in 0..1000 measured from the top-left. Exactly one result per id.',
      'Targets:', lines,
    ].join('\n');
  }

  private async sendWithRetries(
    frame: SanitizedFrame,
    active: VisionQuestion[],
    ctx: LocateContext,
    cacheKey: string,
    excluded: Set<string>,
    all: VisionQuestion[],
  ): Promise<LocateOutcome> {
    const prompt = this.buildPrompt(active);
    let estimate: number;
    try {
      estimate = estimateRequestCostMicrousd({
        imageWidth: frame.width, imageHeight: frame.height, promptChars: prompt.length,
        maxOutputTokens: MAX_OUTPUT_TOKENS, rates: this.opts.rates,
      });
    } catch {
      return { status: 'inconclusive', reasonCode: 'unknown_rate', attempts: 0, provider: this.opts.providerKind, model: this.opts.model };
    }
    const runDeadline = Date.now() + this.opts.limits.run_timeout_ms;
    let attempts = 0;
    let retried = false;

    const attemptOnce = async (provider: HttpVisionProvider): Promise<
      | { ok: CanonicalResult[]; settled: number }
      | { fail: string; trigger?: string }
    > => {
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
      clearTimeout(timer);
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
        return { fail: 'invalid_response' };
      }
      try {
        const json = extractJsonContent(raw);
        const batch = provider.opts.providerKind === 'nvidia'
          ? convertNvidiaResponse(json, active.map((q) => q.id))
          : parseCanonicalResponse(json, active.map((q) => q.id));
        const actual = extractUsageCostMicrousd(raw) ?? estimate;
        provider.opts.budget.settle(reservation, actual);
        return { ok: batch.results, settled: actual };
      } catch (error) {
        provider.opts.budget.abandon(reservation);
        const code = error instanceof ProviderResponseError ? (error.code === 'incomplete_response' ? 'incomplete_response' : 'invalid_response') : 'invalid_response';
        return { fail: code };
      }
    };

    const chain: HttpVisionProvider[] = [
      this,
      ...(this.opts.fallback instanceof HttpVisionProvider ? [this.opts.fallback] : []),
    ];
    let useFallback = false;
    for (;;) {
      const current = (useFallback ? chain[1] : chain[0])!;
      const result = await attemptOnce(current);
      if ('ok' in result) {
        const outcome = this.ok(result.ok, attempts, result.settled, false, excluded, all);
        if (!result.ok.some((entry) => entry.status === 'uncertain')) {
          await this.cache.set(cacheKey, { response: { results: result.ok }, source: this.opts.providerKind }).catch(() => {});
        }
        return outcome;
      }
      const reason = result.fail;
      if (reason === 'accepted_async' || reason === 'auth_failed' || reason === 'invalid_response' || reason === 'incomplete_response' || reason === 'policy_rejected' || reason === 'budget_exhausted') {
        return { status: 'inconclusive', reasonCode: reason, attempts, provider: current.opts.providerKind, model: current.opts.model };
      }
      const triggered = result.trigger !== undefined && current.opts.triggerOn?.includes(result.trigger);
      if (!useFallback && chain.length > 1 && triggered && !retried) {
        retried = true; // fallback consumes the single retry slot
        useFallback = true;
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
    const body: Record<string, unknown> = {
      model: this.opts.model,
      temperature: 0,
      max_tokens: MAX_OUTPUT_TOKENS,
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: `data:${frame.mime};base64,${Buffer.from(frame.bytes).toString('base64')}` } },
        ],
      }],
    };
    if (this.opts.providerKind === 'openrouter') {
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
