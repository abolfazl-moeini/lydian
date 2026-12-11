import { describe, expect, it } from 'vitest';
import {
  convertNvidiaResponse,
  parseCanonicalResponse,
  ProviderResponseError,
} from '../../src/visual/provider-response.js';
import { buildSanitizedFrame } from '../../src/visual/frame.js';
import { minimalPng } from '../support/png.js';
import { HttpVisionProvider } from '../../src/visual/provider.js';
import { BudgetLedger } from '../../src/visual/budget.js';
import { resolveExecutionPolicy } from '../../src/visual/policy.js';
import { createVisionProvider } from '../../src/visual/factory.js';
import { parseManifest } from '../../src/core/manifest.js';
import { parseOperatorVisionConfig } from '../../src/visual/config.js';

describe('canonical provider response (VG-F03)', () => {
  it('accepts exactly one result per id, rejects missing/duplicate/unknown/extra', () => {
    const ids = ['approve', 'icon'];
    expect(parseCanonicalResponse({ results: [
      { id: 'approve', status: 'found', bbox: [10, 10, 100, 50] },
      { id: 'icon', status: 'not_found' },
    ] }, ids).results).toHaveLength(2);
    expect(() => parseCanonicalResponse({ results: [{ id: 'approve', status: 'not_found' }] }, ids)).toThrow(ProviderResponseError);
    expect(() => parseCanonicalResponse({ results: [
      { id: 'approve', status: 'not_found' }, { id: 'approve', status: 'not_found' },
    ] }, ids)).toThrow();
    expect(() => parseCanonicalResponse({ results: [
      { id: 'approve', status: 'not_found' }, { id: 'other', status: 'not_found' },
    ] }, ids)).toThrow();
    expect(() => parseCanonicalResponse({ results: [
      { id: 'approve', status: 'not_found', confidence: 0.9 }, { id: 'icon', status: 'not_found' },
    ] }, ids)).toThrow();
    expect(() => parseCanonicalResponse({ results: [
      { id: 'approve', status: 'found', bbox: [90, 10, 10, 50] }, { id: 'icon', status: 'not_found' },
    ] }, ids)).toThrow();
  });

  it('nvidia converter maps bbox_2d and only maps [0,0,0,0] with explicit absence', () => {
    const out = convertNvidiaResponse({ results: [
      { id: 'approve', bbox_2d: [10, 20, 110, 80] },
      { id: 'icon', bbox_2d: [0, 0, 0, 0], absent: true },
      { id: 'modal', bbox_2d: [0, 0, 0, 0] },
    ] }, ['approve', 'icon', 'modal']);
    expect(out.results).toEqual([
      { id: 'approve', status: 'found', bbox: [10, 20, 110, 80] },
      { id: 'icon', status: 'not_found' },
      { id: 'modal', status: 'uncertain' },
    ]);
  });
});

function frame() {
  return buildSanitizedFrame({
    pngBytes: minimalPng(4, 4),
    viewport: { width: 4, height: 4 },
    crop: { x: 0, y: 0, width: 4, height: 4 },
    questions: [{ id: 'approve', label: 'Approve button' }],
  });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function openAi(body: unknown) {
  return { choices: [{ message: { content: typeof body === 'string' ? body : JSON.stringify(body) }, finish_reason: 'stop' }] };
}

const LIMITS = { max_calls_per_run: 10, max_cost_microusd: 0, attempt_timeout_ms: 5000, run_timeout_ms: 20000 };
const RATES = { inputMicrousdPer1m: 0, outputMicrousdPer1m: 0 };

describe('HttpVisionProvider with injected fetch (VG-F03)', () => {
  it('sends only the sanitized frame + whitelisted labels and parses canonical results', async () => {
    const seen: Array<{ url: string; body: string }> = [];
    const provider = new HttpVisionProvider({
      providerKind: 'local', model: 'stub-model', baseUrl: 'http://127.0.0.1:9/v1',
      limits: LIMITS, rates: RATES, budget: new BudgetLedger(LIMITS),
      fetchFn: async (url, init) => {
        seen.push({ url: String(url), body: String(init?.body ?? '') });
        return jsonResponse(openAi({ results: [{ id: 'approve', status: 'found', bbox: [0, 0, 500, 500] }] }));
      },
    });
    const outcome = await provider.locateBatch(frame(), [{ id: 'approve', label: 'Approve button' }], { project: 'p', environment: 'sandbox', actor: 'applicant', target: 'web' });
    expect(outcome.status).toBe('ok');
    expect(seen).toHaveLength(1);
    expect(seen[0]!.body).toContain('data:image/png;base64,');
    expect(seen[0]!.body).toContain('Approve button');
    expect(seen[0]!.body).not.toContain('CANARY');
  });

  it('rejects batches over 8 questions without any request', async () => {
    let calls = 0;
    const provider = new HttpVisionProvider({
      providerKind: 'local', model: 'm', baseUrl: 'http://127.0.0.1:9/v1',
      limits: LIMITS, rates: RATES, budget: new BudgetLedger(LIMITS),
      fetchFn: async () => { calls += 1; return jsonResponse(openAi({ results: [] })); },
    });
    const qs = Array.from({ length: 9 }, (_, i) => ({ id: `q${i}`, label: `Q${i}` }));
    const outcome = await provider.locateBatch(frame(), qs, { project: 'p', environment: 'sandbox', actor: 'a', target: 'web' });
    expect(outcome).toMatchObject({ status: 'inconclusive', reasonCode: 'batch_too_large' });
    expect(calls).toBe(0);
  });

  it('429 falls back exactly once when configured, auth errors never fall back', async () => {
    const fallbackProvider = new HttpVisionProvider({
      providerKind: 'local', model: 'fb', baseUrl: 'http://127.0.0.1:9/v1',
      limits: LIMITS, rates: RATES, budget: new BudgetLedger(LIMITS),
      fetchFn: async () => jsonResponse(openAi({ results: [{ id: 'approve', status: 'not_found' }] })),
    });
    let primaryCalls = 0;
    const primary = new HttpVisionProvider({
      providerKind: 'local', model: 'pri', baseUrl: 'http://127.0.0.1:9/v1',
      limits: LIMITS, rates: RATES, budget: new BudgetLedger(LIMITS),
      fallback: fallbackProvider, triggerOn: ['429'],
      fetchFn: async () => { primaryCalls += 1; return jsonResponse({ error: 'rate limited' }, 429); },
    });
    const outcome = await primary.locateBatch(frame(), [{ id: 'approve', label: 'Approve' }], { project: 'p', environment: 'sandbox', actor: 'a', target: 'web' });
    expect(outcome.status).toBe('ok');
    expect(primaryCalls).toBe(1);

    let fbCalls = 0;
    const fb2 = new HttpVisionProvider({
      providerKind: 'local', model: 'fb', baseUrl: 'http://127.0.0.1:9/v1',
      limits: LIMITS, rates: RATES, budget: new BudgetLedger(LIMITS),
      fetchFn: async () => { fbCalls += 1; return jsonResponse({}); },
    });
    const authPrimary = new HttpVisionProvider({
      providerKind: 'local', model: 'pri', baseUrl: 'http://127.0.0.1:9/v1',
      limits: LIMITS, rates: RATES, budget: new BudgetLedger(LIMITS),
      fallback: fb2, triggerOn: ['429', '5xx', 'timeout'],
      fetchFn: async () => jsonResponse({ error: 'nope' }, 401),
    });
    const denied = await authPrimary.locateBatch(frame(), [{ id: 'approve', label: 'Approve' }], { project: 'p', environment: 'sandbox', actor: 'a', target: 'web' });
    expect(denied).toMatchObject({ status: 'inconclusive', reasonCode: 'auth_failed' });
    expect(fbCalls).toBe(0);
  });

  it('HTTP 202 is inconclusive and invalid JSON never reaches the caller as data', async () => {
    const accepted = new HttpVisionProvider({
      providerKind: 'local', model: 'm', baseUrl: 'http://127.0.0.1:9/v1',
      limits: LIMITS, rates: RATES, budget: new BudgetLedger(LIMITS),
      fetchFn: async () => new Response('', { status: 202 }),
    });
    expect(await accepted.locateBatch(frame(), [{ id: 'approve', label: 'A' }], { project: 'p', environment: 'sandbox', actor: 'a', target: 'web' }))
      .toMatchObject({ status: 'inconclusive', reasonCode: 'accepted_async' });

    const garbled = new HttpVisionProvider({
      providerKind: 'local', model: 'm', baseUrl: 'http://127.0.0.1:9/v1',
      limits: LIMITS, rates: RATES, budget: new BudgetLedger(LIMITS),
      fetchFn: async () => jsonResponse(openAi('not json at all')),
    });
    expect(await garbled.locateBatch(frame(), [{ id: 'approve', label: 'A' }], { project: 'p', environment: 'sandbox', actor: 'a', target: 'web' }))
      .toMatchObject({ status: 'inconclusive', reasonCode: 'invalid_response' });
  });

  it('caps the provider response body instead of buffering it whole', async () => {
    const located = { results: [{ id: 'approve', status: 'found', bbox: [0, 0, 10, 10] }] };
    const oversized = JSON.stringify({
      choices: [{ message: { content: JSON.stringify(located) }, finish_reason: 'stop' }],
      padding: 'x'.repeat(1_100_000),
    });
    const provider = new HttpVisionProvider({
      providerKind: 'local', model: 'm', baseUrl: 'http://127.0.0.1:9/v1',
      limits: LIMITS, rates: RATES, budget: new BudgetLedger(LIMITS),
      fetchFn: async () => new Response(oversized, { status: 200, headers: { 'content-type': 'application/json' } }),
    });
    expect(await provider.locateBatch(frame(), [{ id: 'approve', label: 'A' }], { project: 'p', environment: 'sandbox', actor: 'a', target: 'web' }))
      .toMatchObject({ status: 'inconclusive', reasonCode: 'invalid_response' });
  });
});

describe('provider factory policy gate', () => {
  const manifest = parseManifest({
    project: 'sample', reset_hook: 'reset',
    targets: { web: { type: 'web', driver: 'playwright', base_url: 'http://localhost' } },
    actors: { user: { role: 'user', allowed_targets: ['web'] } },
    visual_grounding: {
      enabled: true, allow_cloud_vision: true,
      providers: { primary: { profile_id: 'local-stub', provider: 'local', model: 'stub' } },
      limits: { max_calls_per_run: 5, max_cost_microusd: 0, attempt_timeout_ms: 5000, run_timeout_ms: 15000 },
    },
  });
  const operator = parseOperatorVisionConfig({
    profiles: { 'local-stub': { provider: 'local', base_url: 'http://127.0.0.1:9/v1', cost_per_1m_input_microusd: 0, cost_per_1m_output_microusd: 0 } },
  });

  it('strict policy throws before any key read or request (cache cannot bypass)', () => {
    let calls = 0;
    expect(() => createVisionProvider({
      policy: resolveExecutionPolicy({ mode: 'exploratory', strict: true }),
      manifestVg: manifest.visual_grounding!,
      operator,
      env: { OPENROUTER_API_KEY: 'sk-canary', NVIDIA_API_KEY: 'nv-canary' },
      fetchFn: async () => { calls += 1; return jsonResponse({}); },
    })).toThrow(/vision_disabled/);
    expect(calls).toBe(0);
  });
});
