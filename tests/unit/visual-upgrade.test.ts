import { describe, expect, it } from 'vitest';
import {
  PROVIDER_PRESETS,
  validateApiKeyEnvName,
  validateProviderDestination,
} from '../../src/visual/provider-registry.js';
import {
  parseOperatorVisionConfig,
  resolveProviderConfig,
  VisionConfigError,
  type OperatorVisionConfig,
} from '../../src/visual/config.js';
import { parseManifest } from '../../src/core/manifest.js';
import {
  convertCoordinateSpace,
  parseResponseWithAdapter,
  stripCodeFence,
} from '../../src/visual/response-adapters.js';
import { HttpVisionProvider } from '../../src/visual/provider.js';
import { BudgetLedger, estimateActualCostMicrousd } from '../../src/visual/budget.js';
import { cacheKeyFor } from '../../src/visual/cache.js';
import { buildSanitizedFrame } from '../../src/visual/frame.js';
import { auditUxBoxes, type UxBox } from '../../src/visual/ux-auditor.js';
import { diffGate, rgbaDiffRatio } from '../../src/visual/diff-gate.js';
import { minimalPng } from '../support/png.js';
import { resolveExecutionPolicy, forReleaseGate } from '../../src/visual/policy.js';

const rect = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

describe('VP-F01 provider registry', () => {
  it('knows all OpenAI-compatible presets with fixed cloud destinations', () => {
    for (const kind of ['nvidia', 'openrouter', 'openai', 'gemini', 'together', 'fireworks', 'groq', 'openai_compatible', 'local'] as const) {
      expect(PROVIDER_PRESETS[kind]).toBeDefined();
    }
    expect(PROVIDER_PRESETS.gemini.fixedBaseUrl).toContain('generativelanguage.googleapis.com');
    expect(PROVIDER_PRESETS.local.cloud).toBe(false);
  });

  it('rejects SSRF destinations and non-https cloud endpoints', () => {
    expect(() => validateProviderDestination('openai_compatible', 'https://10.0.0.9/v1')).toThrow(/destination|private/i);
    expect(() => validateProviderDestination('openai_compatible', 'https://169.254.1.1/v1')).toThrow();
    expect(() => validateProviderDestination('openai_compatible', 'https://192.168.1.5/v1')).toThrow();
    expect(() => validateProviderDestination('openai_compatible', 'http://api.example.com/v1')).toThrow(/https/i);
    expect(() => validateProviderDestination('openai_compatible', 'https://metrics.local/v1')).toThrow();
    expect(() => validateProviderDestination('openai_compatible', 'https://api.example.com/v1')).not.toThrow();
    expect(() => validateProviderDestination('local', 'https://api.example.com/v1')).toThrow();
    expect(() => validateProviderDestination('local', 'http://127.0.0.1:11434/v1')).not.toThrow();
    expect(() => validateProviderDestination('gemini', 'https://evil.example/v1')).toThrow();
  });

  it('rejects IPv6 loopback, link-local, unique-local and mapped-private destinations', () => {
    for (const url of ['https://[::1]/v1', 'https://[::]/v1', 'https://[fe80::1]/v1', 'https://[fd00::1]/v1', 'https://[fc00::1]/v1', 'https://[::ffff:127.0.0.1]/v1', 'https://[::ffff:10.0.0.1]/v1']) {
      expect(() => validateProviderDestination('openai_compatible', url), url).toThrow();
    }
    expect(() => validateProviderDestination('openai_compatible', 'https://[2606:4700::1111]/v1')).not.toThrow();
    expect(() => validateProviderDestination('local', 'http://[::1]:11434/v1')).not.toThrow();
    expect(() => validateProviderDestination('local', 'http://[fd00::1]:11434/v1')).toThrow();
  });

  it('validates api_key_env names by pattern', () => {
    expect(validateApiKeyEnvName('NVIDIA_API_KEY')).toBe(true);
    expect(validateApiKeyEnvName('GEMINI_API_KEY')).toBe(true);
    expect(validateApiKeyEnvName('MY_SERVICE_API_KEY')).toBe(true);
    expect(validateApiKeyEnvName('nvidia_api_key')).toBe(false);
    expect(validateApiKeyEnvName('KEY')).toBe(false);
    expect(validateApiKeyEnvName('A_API_KEY')).toBe(false);
    expect(validateApiKeyEnvName('FOO BAR_API_KEY')).toBe(false);
  });
});

function manifestWith(providerModel?: string) {
  return parseManifest({
    project: 'p', reset_hook: 'reset',
    targets: { web: { type: 'web', driver: 'playwright', base_url: 'http://localhost' } },
    actors: { user: { role: 'user', allowed_targets: ['web'] } },
    visual_grounding: {
      enabled: true,
      providers: {
        primary: {
          profile_id: 'nvidia-free', provider: 'nvidia',
          ...(providerModel ? { model: providerModel } : {}),
        },
      },
    },
  });
}

const operatorV2 = (): OperatorVisionConfig => parseOperatorVisionConfig({
  schema_version: 2,
  default_chain: ['nvidia-free', 'openrouter-qwen'],
  profiles: {
    'nvidia-free': {
      provider: 'nvidia',
      base_url: 'https://integrate.api.nvidia.com/v1',
      api_key_env: 'NVIDIA_API_KEY',
      default_model: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
      allowed_models: ['nvidia/nemotron-3-nano-omni-30b-a3b-reasoning', 'nvidia/nemotron-3.5-super-vl-120b-a12b'],
      model_options: { structured_output: 'prompt_json', response_adapter: 'nvidia-nemotron-v1', coordinate_space: 'norm_1000', max_output_tokens: 1024, reasoning_budget: 256 },
      cost_per_1m_input_microusd: 0,
      cost_per_1m_output_microusd: 0,
    },
    'openrouter-qwen': {
      provider: 'openrouter',
      base_url: 'https://openrouter.ai/api/v1',
      api_key_env: 'OPENROUTER_API_KEY',
      default_model: 'qwen/qwen3-vl-235b-a22b-instruct',
      allowed_models: ['qwen/qwen3-vl-235b-a22b-instruct', 'google/gemini-2.5-flash'],
      model_options: { structured_output: 'json_schema', response_adapter: 'canonical-v1', coordinate_space: 'norm_1000', max_output_tokens: 1024 },
      require_zdr: true,
      cost_per_1m_input_microusd: 200000,
      cost_per_1m_output_microusd: 880000,
    },
  },
  capture_profiles: {
    'sandbox-rtl': { origin: 'http://127.0.0.1:4173', session_kind: 'synthetic', allow_canvas_regions: ['#chart-canvas'] },
  },
});

describe('VP-F01 operator schema v2 + allowed_models', () => {
  it('parses schema_version 2 and resolves model_options', () => {
    const manifest = manifestWith();
    const resolved = resolveProviderConfig(manifest.visual_grounding!, operatorV2(), 'primary');
    expect(resolved.modelOptions).toMatchObject({
      structuredOutput: 'prompt_json',
      responseAdapter: 'nvidia-nemotron-v1',
      coordinateSpace: 'norm_1000',
      maxOutputTokens: 1024,
      reasoningBudget: 256,
    });
  });

  it('rejects a model outside allowed_models with model_not_allowed', () => {
    const manifest = manifestWith('qwen/qwen3-vl-235b-a22b-instruct');
    expect(() => resolveProviderConfig(manifest.visual_grounding!, operatorV2(), 'primary')).toThrow(VisionConfigError);
    try {
      resolveProviderConfig(manifest.visual_grounding!, operatorV2(), 'primary');
    } catch (error) {
      expect(error).toMatchObject({ code: 'model_not_allowed' });
    }
  });

  it('still parses a v1 operator config (backward compatible)', () => {
    const v1 = parseOperatorVisionConfig({
      profiles: { 'nvidia-free': { provider: 'nvidia', base_url: 'https://integrate.api.nvidia.com/v1', api_key_env: 'NVIDIA_API_KEY', cost_per_1m_input_microusd: 0, cost_per_1m_output_microusd: 0 } },
    });
    const manifest = manifestWith('nvidia/nemotron-3-nano-omni-30b-a3b-reasoning');
    const resolved = resolveProviderConfig(manifest.visual_grounding!, v1, 'primary');
    expect(resolved.modelOptions.maxOutputTokens).toBe(1024);
    expect(resolved.modelOptions.structuredOutput).toBe('prompt_json');
  });
});

describe('VP-F02 response adapters + coordinate spaces', () => {
  const questions = [
    { id: 'primary_cta', label: 'primary_cta' },
    { id: 'error_banner', label: 'error_banner' },
  ];

  it('strips an anchored code fence only', () => {
    expect(stripCodeFence('```json\n{"a":1}\n```')).toBe('{"a":1}');
    expect(stripCodeFence('{"a":1}')).toBe('{"a":1}');
    expect(stripCodeFence('prefix ```json\n{"a":1}\n```')).toContain('prefix');
  });

  it('nvidia adapter parses items shape with found=false and null bbox from recorded benchmarks', () => {
    const raw = '{"items":[{"label":"primary_cta","found":true,"bbox":[755,562,869,614]},{"label":"error_banner","found":false,"bbox":null}]}';
    const batch = parseResponseWithAdapter(JSON.parse(stripCodeFence(raw)), questions, {
      responseAdapter: 'nvidia-nemotron-v1', coordinateSpace: 'norm_1000',
    });
    expect(batch.results).toEqual([
      { id: 'primary_cta', status: 'found', bbox: [755, 562, 869, 614] },
      { id: 'error_banner', status: 'not_found' },
    ]);
  });

  it('nvidia adapter parses top-level array with bbox_2d and zero sentinel', () => {
    const raw = [
      { label: 'primary_cta', bbox_2d: [10, 20, 110, 80] },
      { label: 'error_banner', bbox_2d: [0, 0, 0, 0] },
    ];
    const batch = parseResponseWithAdapter(raw, questions, { responseAdapter: 'nvidia-nemotron-v1', coordinateSpace: 'norm_1000' });
    expect(batch.results[0]).toEqual({ id: 'primary_cta', status: 'found', bbox: [10, 20, 110, 80] });
    expect(batch.results[1]).toEqual({ id: 'error_banner', status: 'not_found' });
  });

  it('converts norm_1000_yx, norm_0_1 and pixel spaces deterministically', () => {
    expect(convertCoordinateSpace([100, 200, 300, 400], 'norm_1000_yx')).toEqual([200, 100, 400, 300]);
    expect(convertCoordinateSpace([0.1, 0.2, 0.5, 0.75], 'norm_0_1')).toEqual([100, 200, 500, 750]);
    expect(convertCoordinateSpace([128, 72, 640, 360], 'pixel', { width: 1280, height: 720 })).toEqual([100, 100, 500, 500]);
    expect(convertCoordinateSpace([10, 10, 20, 20], 'norm_1000')).toEqual([10, 10, 20, 20]);
    expect(() => convertCoordinateSpace([400, 100, 300, 200], 'norm_1000_yx')).toThrow(); // inverted after swap stays inverted -> reject
    expect(() => convertCoordinateSpace([0, 0, 0, 0], 'pixel', { width: 1280, height: 720 })).toThrow();
  });

  it('canonical adapter still enforces exact id sets', () => {
    expect(() => parseResponseWithAdapter({ results: [{ id: 'primary_cta', status: 'found', bbox: [0, 0, 10, 10] }] }, questions, {
      responseAdapter: 'canonical-v1', coordinateSpace: 'norm_1000',
    })).toThrow();
  });
});

function frame() {
  return buildSanitizedFrame({
    pngBytes: minimalPng(4, 4),
    viewport: { width: 4, height: 4 },
    crop: { x: 0, y: 0, width: 4, height: 4 },
    questions: [{ id: 'q1', label: 'Q1' }],
  });
}

const LIMITS = { max_calls_per_run: 10, max_cost_microusd: 50000, attempt_timeout_ms: 5000, run_timeout_ms: 20000 };
const ctx = { project: 'p', environment: 'sandbox', actor: 'a', target: 'web' };

describe('VP-F03 provider request options', () => {
  it('sends reasoning_budget, omits response_format for prompt_json, and uses model max tokens', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const provider = new HttpVisionProvider({
      providerKind: 'nvidia', model: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning', baseUrl: 'https://integrate.api.nvidia.com/v1',
      limits: LIMITS, rates: { inputMicrousdPer1m: 0, outputMicrousdPer1m: 0 }, budget: new BudgetLedger(LIMITS),
      modelOptions: { structuredOutput: 'prompt_json', responseAdapter: 'nvidia-nemotron-v1', coordinateSpace: 'norm_1000', maxOutputTokens: 2048, reasoningBudget: 256 },
      fetchFn: async (_url, init) => {
        bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ results: [{ id: 'q1', bbox_2d: [0, 0, 500, 500] }] }) }, finish_reason: 'stop' }] }), { status: 200 });
      },
    });
    const outcome = await provider.locateBatch(frame(), [{ id: 'q1', label: 'Q1' }], ctx);
    expect(outcome.status).toBe('ok');
    expect(bodies[0]).toMatchObject({ max_tokens: 2048, reasoning_budget: 256 });
    expect(bodies[0]).not.toHaveProperty('response_format');
  });

  it('sends json_object response_format when configured', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const provider = new HttpVisionProvider({
      providerKind: 'openai_compatible', model: 'gemini-2.5-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      limits: LIMITS, rates: { inputMicrousdPer1m: 0, outputMicrousdPer1m: 0 }, budget: new BudgetLedger(LIMITS),
      modelOptions: { structuredOutput: 'json_object', responseAdapter: 'canonical-v1', coordinateSpace: 'norm_1000_yx', maxOutputTokens: 1024 },
      fetchFn: async (_url, init) => {
        bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ results: [{ id: 'q1', status: 'found', bbox: [100, 100, 400, 300] }] }) }, finish_reason: 'stop' }] }), { status: 200 });
      },
    });
    const outcome = await provider.locateBatch(frame(), [{ id: 'q1', label: 'Q1' }], ctx);
    expect(outcome.status).toBe('ok');
    expect(bodies[0]!.response_format).toEqual({ type: 'json_object' });
    if (outcome.status === 'ok') {
      // yx [ymin,xmin,ymax,xmax] -> xyxy
      expect(outcome.results[0]).toMatchObject({ bbox: [100, 100, 300, 400] });
    }
  });

  it('no longer forces json_schema for every openrouter model', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const provider = new HttpVisionProvider({
      providerKind: 'openrouter', model: 'qwen/qwen3-vl-235b-a22b-instruct', baseUrl: 'https://openrouter.ai/api/v1',
      limits: LIMITS, rates: { inputMicrousdPer1m: 200000, outputMicrousdPer1m: 880000 }, budget: new BudgetLedger(LIMITS),
      modelOptions: { structuredOutput: 'prompt_json', responseAdapter: 'canonical-v1', coordinateSpace: 'norm_1000', maxOutputTokens: 1024 },
      fetchFn: async (_url, init) => {
        bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ results: [{ id: 'q1', status: 'not_found' }] }) }, finish_reason: 'stop' }] }), { status: 200 });
      },
    });
    await provider.locateBatch(frame(), [{ id: 'q1', label: 'Q1' }], ctx);
    expect(bodies[0]).not.toHaveProperty('response_format');
  });
});

describe('VP-F04 chain fallback + token cost accounting', () => {
  it('computes actual cost from usage tokens when usage.cost is absent', () => {
    const cost = estimateActualCostMicrousd(
      { promptTokens: 1000, completionTokens: 500 },
      { inputMicrousdPer1m: 200000, outputMicrousdPer1m: 880000 },
    );
    expect(cost).toBe(Math.ceil((1000 * 200000) / 1e6) + Math.ceil((500 * 880000) / 1e6));
    expect(estimateActualCostMicrousd({ completionTokens: 100, reasoningTokens: 20 }, { inputMicrousdPer1m: 0, outputMicrousdPer1m: 1_000_000 })).toBe(100);
    expect(estimateActualCostMicrousd({ promptTokens: 10 }, { inputMicrousdPer1m: 0, outputMicrousdPer1m: 0 })).toBe(0);
    expect(() => estimateActualCostMicrousd({ promptTokens: 10, completionTokens: 5 }, {})).toThrow();
  });

  it('nvidia 429 falls through to openrouter with exact settlement and final attribution', async () => {
    const { createVisionProvider } = await import('../../src/visual/factory.js');
    const manifest = parseManifest({
      project: 'p', reset_hook: 'reset',
      targets: { web: { type: 'web', driver: 'playwright', base_url: 'http://localhost' } },
      actors: { user: { role: 'user', allowed_targets: ['web'] } },
      visual_grounding: {
        enabled: true, allow_cloud_vision: true,
        providers: {
          primary: { profile_id: 'nvidia-free', provider: 'nvidia', model: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning', trigger_on: [429, '5xx', 'timeout'] },
          fallback: { profile_id: 'openrouter-qwen', provider: 'openrouter', model: 'qwen/qwen3-vl-235b-a22b-instruct' },
        },
        limits: { max_calls_per_run: 10, max_cost_microusd: 50000, attempt_timeout_ms: 5000, run_timeout_ms: 20000 },
      },
    });
    const seen: string[] = [];
    const { provider, budget } = createVisionProvider({
      policy: resolveExecutionPolicy({ mode: 'exploratory', allowCloudVision: true }),
      manifestVg: manifest.visual_grounding,
      operator: operatorV2(),
      env: { NVIDIA_API_KEY: 'nv-x', OPENROUTER_API_KEY: 'or-x' },
      fetchFn: async (url) => {
        seen.push(String(url));
        if (String(url).includes('integrate.api.nvidia.com')) return new Response('{}', { status: 429 });
        return new Response(JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ results: [{ id: 'q1', status: 'found', bbox: [10, 10, 900, 900] }] }) }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 1000, completion_tokens: 500 },
        }), { status: 200 });
      },
    });
    const outcome = await provider.locateBatch(frame(), [{ id: 'q1', label: 'Q1' }], ctx);
    expect(outcome.status).toBe('ok');
    expect(seen).toEqual([
      'https://integrate.api.nvidia.com/v1/chat/completions',
      'https://openrouter.ai/api/v1/chat/completions',
    ]);
    const expected = Math.ceil((1000 * 200000) / 1e6) + Math.ceil((500 * 880000) / 1e6);
    expect(budget.snapshot().costSettledMicrousd).toBe(expected);
    if (outcome.status === 'ok') {
      expect(outcome.provider).toBe('openrouter');
      expect(outcome.model).toBe('qwen/qwen3-vl-235b-a22b-instruct');
      expect(outcome.settledCostMicrousd).toBe(expected);
      expect(outcome.usage).toMatchObject({ promptTokens: 1000, completionTokens: 500 });
    }
  });

  it('cache key changes with adapter/coordinate/structured/reasoning options', () => {
    const base = {
      frameDigest: 'd'.repeat(64), project: 'p', environment: 'e', actor: 'a', target: 'web',
      crop: rect(0, 0, 4, 4), provider: 'nvidia', model: 'm', questionIds: ['q1'],
    };
    const a = cacheKeyFor(base);
    expect(cacheKeyFor({ ...base, responseParams: { responseAdapter: 'canonical-v1' } })).not.toBe(a);
    expect(cacheKeyFor({ ...base, modelOptions: { coordinateSpace: 'norm_1000_yx' } } as never)).not.toBe(a);
  });

  it('walks the whole fallback chain, not just the first fallback', async () => {
    const seen: string[] = [];
    const mk = (name: string, status: number, fallback?: HttpVisionProvider) => new HttpVisionProvider({
      providerKind: 'local', model: name, baseUrl: `http://127.0.0.1:9/${name}`,
      limits: LIMITS, rates: { inputMicrousdPer1m: 0, outputMicrousdPer1m: 0 }, budget: new BudgetLedger(LIMITS),
      ...(fallback ? { fallback, triggerOn: ['429'] } : {}),
      fetchFn: async () => {
        seen.push(name);
        if (status !== 200) return new Response('{}', { status });
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ results: [{ id: 'q1', status: 'not_found' }] }) }, finish_reason: 'stop' }] }), { status: 200 });
      },
    });
    const third = mk('third', 200);
    const second = mk('second', 429, third);
    const first = mk('first', 429, second);
    const outcome = await first.locateBatch(frame(), [{ id: 'q1', label: 'Q1' }], ctx);
    expect(seen).toEqual(['first', 'second', 'third']);
    expect(outcome).toMatchObject({ status: 'ok', model: 'third' });
  });

  it('VP-F04: uses transient defaults in the operator chain and preserves cached attribution', async () => {
    const { createVisionProvider } = await import('../../src/visual/factory.js');
    const seen: string[] = [];
    const { provider } = createVisionProvider({
      policy: resolveExecutionPolicy({ mode: 'exploratory', allowCloudVision: true }),
      manifestVg: { enabled: true, allow_cloud_vision: true, limits: { max_cost_microusd: 50000 } },
      operator: { ...operatorV2(), default_chain: ['nvidia-free', 'openrouter-qwen'] },
      env: { NVIDIA_API_KEY: 'nv-x', OPENROUTER_API_KEY: 'or-x' },
      fetchFn: async (url) => {
        seen.push(String(url));
        if (String(url).includes('nvidia.com')) return new Response(null, { status: 429 });
        return Response.json({ choices: [{ message: { content: '{"results":[{"id":"q1","status":"not_found"}]}' }, finish_reason: 'stop' }] });
      },
    });
    const questions = [{ id: 'q1', label: 'Q1' }];
    expect(await provider.locateBatch(frame(), questions, ctx)).toMatchObject({ status: 'ok', provider: 'openrouter' });
    expect(await provider.locateBatch(frame(), questions, ctx)).toMatchObject({
      status: 'ok', provider: 'openrouter', model: 'qwen/qwen3-vl-235b-a22b-instruct', fromCache: true,
    });
    expect(seen).toHaveLength(2);
    await provider.locateBatch(frame(), [{ id: 'q1', label: 'Different target' }], ctx);
    expect(seen).toHaveLength(4);
  });

  it('reserves the executing member cost: a free head cannot authorize a paid fallback', async () => {
    const ledger = new BudgetLedger({ max_calls_per_run: 10, max_cost_microusd: 100 });
    let fallbackCalls = 0;
    const fallback = new HttpVisionProvider({
      providerKind: 'local', model: 'paid', baseUrl: 'http://127.0.0.1:9/paid',
      limits: LIMITS, rates: { inputMicrousdPer1m: 200000, outputMicrousdPer1m: 880000 }, budget: ledger,
      fetchFn: async () => { fallbackCalls += 1; return new Response('{}', { status: 200 }); },
    });
    const primary = new HttpVisionProvider({
      providerKind: 'local', model: 'free', baseUrl: 'http://127.0.0.1:9/free',
      limits: LIMITS, rates: { inputMicrousdPer1m: 0, outputMicrousdPer1m: 0 }, budget: ledger,
      fallback, triggerOn: ['429'],
      fetchFn: async () => new Response('{}', { status: 429 }),
    });
    const outcome = await primary.locateBatch(frame(), [{ id: 'q1', label: 'Q1' }], ctx);
    expect(outcome).toMatchObject({ status: 'inconclusive', reasonCode: 'budget_exhausted' });
    expect(fallbackCalls).toBe(0);
  });

  it('one chain ledger keeps the lowest member cap', async () => {
    const { createVisionProvider } = await import('../../src/visual/factory.js');
    const manifest = parseManifest({
      project: 'p', reset_hook: 'reset',
      targets: { web: { type: 'web', driver: 'playwright', base_url: 'http://localhost' } },
      actors: { user: { role: 'user', allowed_targets: ['web'] } },
      visual_grounding: {
        enabled: true,
        providers: {
          primary: { profile_id: 'loose', provider: 'local', model: 'mA' },
          fallback: { profile_id: 'tight', provider: 'local', model: 'mB' },
        },
      },
    });
    const operator = parseOperatorVisionConfig({
      profiles: {
        loose: { provider: 'local', base_url: 'http://127.0.0.1:9/v1', cost_per_1m_input_microusd: 0, cost_per_1m_output_microusd: 0, limits: { max_cost_microusd: 50000 } },
        tight: { provider: 'local', base_url: 'http://127.0.0.1:9/v1', cost_per_1m_input_microusd: 0, cost_per_1m_output_microusd: 0, limits: { max_cost_microusd: 100 } },
      },
    });
    const { budget } = createVisionProvider({
      policy: resolveExecutionPolicy({ mode: 'exploratory' }),
      manifestVg: manifest.visual_grounding,
      operator,
    });
    expect(budget.reserve(200)).toBeNull(); // the tighter member cap (100) governs the run
  });
});

describe('VP-F05 ux auditor (pure math)', () => {
  const viewport = { width: 1280, height: 720 };

  it('flags above-the-fold clutter past 40% without double counting overlaps', () => {
    const banners: UxBox[] = [
      { id: 'b1', role: 'banner', rect: rect(0, 0, 1280, 120) },
      { id: 'b2', role: 'banner', rect: rect(0, 60, 1280, 120) },
      { id: 'b3', role: 'banner', rect: rect(0, 180, 1280, 120) },
      { id: 'b4', role: 'banner', rect: rect(0, 244, 1280, 120) },
    ];
    const findings = auditUxBoxes({ boxes: banners, viewport, ruleId: 'UX-CLUTTER', level: 'advisory' });
    const clutter = findings.find((f) => f.kind === 'clutter');
    expect(clutter).toMatchObject({ outcome: 'advisory', reason_code: 'clutter_above_maximum' });
    expect(clutter!.value).toBeCloseTo(364 / 720, 3); // union 0..364, ~50.6%
  });

  it('flags discount widget overlapping a course card and touching targets', () => {
    const findings = auditUxBoxes({
      boxes: [
        { id: 'card', role: 'card', rect: rect(100, 100, 300, 200) },
        { id: 'widget', role: 'popup', rect: rect(350, 250, 120, 80) },
      ],
      viewport, ruleId: 'UX-OVERLAP', level: 'advisory',
    });
    expect(findings.some((f) => f.kind === 'overlap' && f.reason_code === 'overlap_above_maximum')).toBe(true);
    const touching = auditUxBoxes({
      boxes: [
        { id: 'card', role: 'card', rect: rect(100, 100, 300, 200) },
        { id: 'widget', role: 'popup', rect: rect(400, 250, 120, 80) },
      ],
      viewport, ruleId: 'UX-TOUCH', level: 'advisory',
    });
    expect(touching).toContainEqual(expect.objectContaining({ kind: 'gap', reason_code: 'gap_below_minimum', value: 0 }));
  });

  it('flags primary CTA smaller than secondary and outside above-the-fold', () => {
    const findings = auditUxBoxes({
      boxes: [
        { id: 'cta', role: 'primary_cta', rect: rect(100, 600, 80, 30) },
        { id: 'sec', role: 'secondary_cta', rect: rect(300, 200, 200, 60) },
      ],
      viewport, ruleId: 'UX-CTA', level: 'advisory',
    });
    expect(findings.some((f) => f.kind === 'primary-cta-hierarchy')).toBe(true);
  });

  it('flags tiny icon targets under 24px and stays quiet for a clean page', () => {
    const dirty = auditUxBoxes({
      boxes: [{ id: 'dismiss', role: 'icon', rect: rect(10, 10, 14, 14) }],
      viewport, ruleId: 'UX-TINY', level: 'advisory',
    });
    expect(dirty.some((f) => f.reason_code === 'tiny_target_below_minimum')).toBe(true);

    const clean = auditUxBoxes({
      boxes: [
        { id: 'cta', role: 'primary_cta', rect: rect(100, 100, 200, 48) },
        { id: 'sec', role: 'secondary_cta', rect: rect(320, 100, 120, 48) },
        { id: 'modal', role: 'absent_modal', rect: null },
      ],
      viewport, ruleId: 'UX-CLEAN', level: 'advisory',
    });
    expect(clean.every((f) => f.outcome === 'passed')).toBe(true);
  });

  it('flags a modal that was expected absent but is rendered', () => {
    const findings = auditUxBoxes({
      boxes: [{ id: 'modal', role: 'absent_modal', rect: rect(0, 0, 1280, 720), status: 'found' }],
      viewport, ruleId: 'UX-MODAL', level: 'advisory',
    });
    expect(findings.some((f) => f.kind === 'modal-absence' && f.reason_code === 'modal_present' && f.outcome === 'advisory')).toBe(true);
    const clean = auditUxBoxes({
      boxes: [{ id: 'modal', role: 'absent_modal', rect: null, status: 'not_found' }],
      viewport, ruleId: 'UX-MODAL', level: 'advisory',
    });
    expect(clean.some((f) => f.kind === 'modal-absence' && f.reason_code === 'modal_absent' && f.outcome === 'passed')).toBe(true);
  });
});

describe('VP-F06 diff gate', () => {
  it('identical frames never call the model; a moved banner does', () => {
    const a = new Uint8Array(4 * 4 * 4).fill(10);
    const b = new Uint8Array(a);
    expect(rgbaDiffRatio(a, b, 4, 4)).toBe(0);
    expect(diffGate({ currentBytes: a, baselineBytes: new Uint8Array(a) })).toMatchObject({ callModel: false, reason: 'skipped_unchanged_baseline' });

    const c = new Uint8Array(a);
    c.fill(200, 0, 16); // first row changed
    expect(rgbaDiffRatio(a, c, 4, 4)).toBeGreaterThan(0.001);
    expect(diffGate({ currentBytes: Buffer.from(c), baselineBytes: Buffer.from(a) }).callModel).toBe(true);
    expect(diffGate({ currentBytes: Buffer.from(a), baselineBytes: null }).callModel).toBe(true);
  });

  it('strict policy disables every vision trigger flag', () => {
    const policy = resolveExecutionPolicy({ mode: 'exploratory', strict: true, allowCloudVision: true, onFailureVision: true, visualOnDiff: true });
    expect(policy.visionAccess).toBe('disabled');
    expect(policy.onFailureVision).toBe(false);
    expect(policy.visualOnDiff).toBe(false);
    expect(forReleaseGate(resolveExecutionPolicy({ mode: 'exploratory', onFailureVision: true })).onFailureVision).toBe(false);
  });
});
