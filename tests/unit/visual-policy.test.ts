import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseManifest } from '../../src/core/manifest.js';
import {
  parseOperatorVisionConfig,
  resolveCaptureProfile,
  resolveProviderConfig,
  validateProviderBaseUrl,
  VisionConfigError,
} from '../../src/visual/config.js';
import {
  forReleaseGate,
  parseExecutionPolicyEnv,
  resolveExecutionPolicy,
} from '../../src/visual/policy.js';
import { BudgetLedger, estimateRequestCostMicrousd, VisionBudgetError } from '../../src/visual/budget.js';
import { DiskVisionCache, MemoryVisionCache, cacheKeyFor } from '../../src/visual/cache.js';
import { buildSanitizedFrame } from '../../src/visual/frame.js';
import { minimalPng } from '../support/png.js';

const baseManifest = {
  project: 'sample',
  reset_hook: 'reset',
  targets: {
    web: { type: 'web', driver: 'playwright', base_url: 'http://localhost' },
    mobile: { type: 'mobile_flutter', driver: 'marionette_mcp' },
  },
  actors: { user: { role: 'user', allowed_targets: ['web'] } },
};

const vgManifest = {
  ...baseManifest,
  visual_grounding: {
    enabled: true,
    allow_cloud_vision: false,
    capture_profiles: [{ target: 'web', profile_id: 'sandbox-rtl' }],
    providers: {
      primary: { profile_id: 'nvidia-free', provider: 'nvidia', model: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning' },
      fallback: { profile_id: 'openrouter-qwen', provider: 'openrouter', model: 'qwen/qwen3-vl-235b-a22b-instruct', trigger_on: [429, '5xx', 'timeout'] },
    },
    limits: { max_calls_per_run: 10, max_cost_microusd: 50000, attempt_timeout_ms: 15000, run_timeout_ms: 60000 },
  },
};

const operator = parseOperatorVisionConfig({
  profiles: {
    'nvidia-free': {
      provider: 'nvidia',
      base_url: 'https://integrate.api.nvidia.com/v1',
      api_key_env: 'NVIDIA_API_KEY',
      default_model: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
      cost_per_1m_input_microusd: 0,
      cost_per_1m_output_microusd: 0,
    },
    'openrouter-qwen': {
      provider: 'openrouter',
      base_url: 'https://openrouter.ai/api/v1',
      api_key_env: 'OPENROUTER_API_KEY',
      default_model: 'qwen/qwen3-vl-235b-a22b-instruct',
      cost_per_1m_input_microusd: 200000,
      cost_per_1m_output_microusd: 880000,
      require_zdr: true,
    },
  },
  capture_profiles: {
    'sandbox-rtl': {
      origin: 'http://127.0.0.1:4173',
      path_prefix: '/',
      session_kind: 'synthetic',
      sensitive_selectors: ['input[type="password"]', '#secret'],
      keep_selectors: ['#approve-btn'],
    },
  },
});

describe('visual manifest and operator config (VG-F02)', () => {
  it('accepts the plan example shape and an old manifest without visual_grounding', () => {
    expect(parseManifest(vgManifest).visual_grounding?.enabled).toBe(true);
    expect(parseManifest(baseManifest).visual_grounding).toBeUndefined();
  });

  it('rejects strict/cloud/cache/token escapes in the manifest (.strict)', () => {
    const withVg = (vg: unknown) => ({ ...baseManifest, visual_grounding: vg });
    expect(() => parseManifest(withVg({ enabled: true, allow_in_strict: true }))).toThrow();
    expect(() => parseManifest(withVg({ enabled: true, providers: { primary: { profile_id: 'x', provider: 'nvidia', base_url: 'https://evil.example/v1' } } }))).toThrow();
    expect(() => parseManifest(withVg({ enabled: true, providers: { primary: { profile_id: 'x', provider: 'nvidia', api_key_env: 'NVIDIA_API_KEY' } } }))).toThrow();
    expect(() => parseManifest(withVg({ enabled: true, cache_path: '/tmp/cache' }))).toThrow();
    expect(() => parseManifest(withVg({ enabled: true, providers: { primary: { profile_id: 'x', provider: 'nvidia', token: 'abc' } } }))).toThrow();
  });

  it('cross-validates capture profiles against web targets', () => {
    expect(() => parseManifest({ ...baseManifest, visual_grounding: { capture_profiles: [{ target: 'missing', profile_id: 'p' }] } })).toThrow(/unknown target/i);
    expect(() => parseManifest({ ...baseManifest, visual_grounding: { capture_profiles: [{ target: 'mobile', profile_id: 'p' }] } })).toThrow(/web/i);
  });

  it('resolves effective provider: manifest limits win as ceilings, model from manifest', () => {
    const manifest = parseManifest(vgManifest);
    const primary = resolveProviderConfig(manifest.visual_grounding!, operator, 'primary');
    expect(primary.provider).toBe('nvidia');
    expect(primary.model).toContain('nemotron-3-nano-omni');
    expect(primary.baseUrl).toBe('https://integrate.api.nvidia.com/v1');
    expect(primary.apiKeyEnv).toBe('NVIDIA_API_KEY');
    expect(primary.limits.max_cost_microusd).toBe(50000);
    const fallback = resolveProviderConfig(manifest.visual_grounding!, operator, 'fallback');
    expect(fallback.rates.inputMicrousdPer1m).toBe(200000);
    expect(fallback.triggerOn).toEqual(['429', '5xx', 'timeout']);
  });

  it('rejects provider mismatch, unapproved cloud destinations and missing profile', () => {
    const manifest = parseManifest(vgManifest);
    const badOp = parseOperatorVisionConfig({
      profiles: { 'nvidia-free': { provider: 'openrouter', base_url: 'https://openrouter.ai/api/v1', api_key_env: 'OPENROUTER_API_KEY' } },
    });
    expect(() => resolveProviderConfig(manifest.visual_grounding!, badOp, 'primary')).toThrow(VisionConfigError);
    expect(() => validateProviderBaseUrl('nvidia', 'https://integrate.api.nvidia.com/v1')).not.toThrow();
    expect(() => validateProviderBaseUrl('nvidia', 'https://evil.example/v1')).toThrow();
    expect(() => validateProviderBaseUrl('openrouter', 'http://10.0.0.5/v1')).toThrow();
    expect(() => validateProviderBaseUrl('openrouter', 'http://169.254.1.1/v1')).toThrow();
    expect(() => validateProviderBaseUrl('local', 'http://127.0.0.1:9999/v1')).not.toThrow();
    expect(() => resolveCaptureProfile(operator, 'nope')).toThrow();
    expect(resolveCaptureProfile(operator, 'sandbox-rtl').sensitive_selectors).toContain('#secret');
  });
});

describe('execution policy', () => {
  it('strict and release-gate always disable vision, regardless of manifest/env', () => {
    expect(resolveExecutionPolicy({ mode: 'exploratory', strict: true }).visionAccess).toBe('disabled');
    expect(forReleaseGate(resolveExecutionPolicy({ mode: 'exploratory' })).visionAccess).toBe('disabled');
    expect(resolveExecutionPolicy({ mode: 'spec' }).visionAccess).toBe('disabled');
    expect(resolveExecutionPolicy({ mode: 'spec' }).reason).toBe('spec-default');
  });

  it('exploratory (non-strict) is the only readonly vision mode', () => {
    const p = resolveExecutionPolicy({ mode: 'exploratory', allowCloudVision: true });
    expect(p.visionAccess).toBe('exploratory-readonly');
    expect(p.allowCloudVision).toBe(true);
  });

  it('missing or invalid env policy fails closed (direct cucumber)', () => {
    expect(parseExecutionPolicyEnv(undefined).visionAccess).toBe('disabled');
    expect(parseExecutionPolicyEnv('not json{').visionAccess).toBe('disabled');
    expect(parseExecutionPolicyEnv('null').visionAccess).toBe('disabled');
    expect(parseExecutionPolicyEnv('true').visionAccess).toBe('disabled');
    expect(parseExecutionPolicyEnv('{"mode":"exploratory","strict":true,"visionAccess":"exploratory-readonly"}').visionAccess).toBe('disabled');
    expect(parseExecutionPolicyEnv('{"mode":"exploratory","strict":false,"visionAccess":"exploratory-readonly","allowCloudVision":false}').visionAccess).toBe('exploratory-readonly');
  });
});

describe('budget reservation', () => {
  it('reserves atomically: concurrent reserves cannot overrun calls or cost', async () => {
    const ledger = new BudgetLedger({ max_calls_per_run: 3, max_cost_microusd: 100 });
    const attempts = await Promise.all(
      Array.from({ length: 10 }, async () => {
        await Promise.resolve();
        return ledger.reserve(40) !== null;
      }),
    );
    expect(attempts.filter(Boolean)).toHaveLength(2); // 2*40 <= 100, third would exceed cost
    expect(ledger.snapshot().callsReserved).toBe(2);
  });

  it('unknown rates block the paid path; priced estimate uses the versioned formula', () => {
    expect(() => estimateRequestCostMicrousd({ imageWidth: 1000, imageHeight: 1000, promptChars: 400, maxOutputTokens: 1024, rates: {} })).toThrow(VisionBudgetError);
    const free = estimateRequestCostMicrousd({
      imageWidth: 1280, imageHeight: 720, promptChars: 400, maxOutputTokens: 1024,
      rates: { inputMicrousdPer1m: 0, outputMicrousdPer1m: 0 },
    });
    expect(free).toBe(0);
    const paid = estimateRequestCostMicrousd({
      imageWidth: 1000, imageHeight: 1000, promptChars: 4000, maxOutputTokens: 1024,
      rates: { inputMicrousdPer1m: 200000, outputMicrousdPer1m: 880000 },
    });
    // image tokens = ceil(1e6/1024)=977, text=1000 => input 1977 tokens
    expect(paid).toBe(Math.ceil(((977 + 1000) * 200000) / 1_000_000) + Math.ceil((1024 * 880000) / 1_000_000));
  });

  it('settles valid cost and keeps unknown cost reserved exactly once', () => {
    const ledger = new BudgetLedger({ max_calls_per_run: 10, max_cost_microusd: 1000 });
    const a = ledger.reserve(100)!;
    ledger.settle(a, 60);
    expect(ledger.snapshot()).toMatchObject({ costSettledMicrousd: 60, costReservedMicrousd: 0 });
    const b = ledger.reserve(100)!;
    ledger.abandon(b);
    expect(ledger.snapshot()).toMatchObject({ costReservedMicrousd: 100, costSettledMicrousd: 60 });
    // 60 settled + 100 held + 800 = 960 <= 1000; double counting the abandoned 100 would reject it.
    expect(ledger.reserve(800)).not.toBeNull();
  });
});

describe('vision cache', () => {
  const frame = () => buildSanitizedFrame({
    pngBytes: minimalPng(2, 2),
    viewport: { width: 2, height: 2 },
    crop: { x: 0, y: 0, width: 2, height: 2 },
    questions: [{ id: 'approve', label: 'Approve' }],
  });
  const keyInput = () => ({
    frameDigest: frame().digest,
    project: 'p', environment: 'sandbox', actor: 'applicant', target: 'web',
    crop: { x: 0, y: 0, width: 2, height: 2 },
    provider: 'nvidia', model: 'm1',
    questionIds: ['icon', 'approve'],
  });

  it('key is order-independent for ids and changes with model/profile', () => {
    const a = cacheKeyFor(keyInput());
    expect(cacheKeyFor({ ...keyInput(), questionIds: ['approve', 'icon'] })).toBe(a);
    expect(cacheKeyFor({ ...keyInput(), model: 'm2' })).not.toBe(a);
    expect(cacheKeyFor({ ...keyInput(), environment: 'other' })).not.toBe(a);
  });

  it('memory cache expires, never serves uncertain, and disk cache is private + atomic', async () => {
    let now = 1000;
    const mem = new MemoryVisionCache({ ttlMs: 100, now: () => now });
    await mem.set('k1', { response: { results: [{ id: 'approve', status: 'found', bbox: [0, 0, 10, 10] }] }, source: 'provider' });
    expect(await mem.get('k1')).not.toBeNull();
    now = 1200;
    expect(await mem.get('k1')).toBeNull();
    await mem.set('k2', { response: { results: [{ id: 'approve', status: 'uncertain' }] }, source: 'provider' });
    expect(await mem.get('k2')).toBeNull();

    const dir = await mkdtemp(join(tmpdir(), 'lydian-vcache-'));
    try {
      const diskKey = cacheKeyFor(keyInput());
      const disk = new DiskVisionCache({ dir, ttlMs: 10_000, now: () => now });
      await disk.set(diskKey, { response: { results: [{ id: 'approve', status: 'not_found' }] }, source: 'provider' });
      const again = new DiskVisionCache({ dir, ttlMs: 10_000, now: () => now });
      expect((await again.get(diskKey))?.source).toBe('provider');
      const raw = await readFile(join(dir, `${diskKey}.json`), 'utf8');
      expect(JSON.parse(raw).version).toBeGreaterThanOrEqual(1);
      // A corrupt record is evicted and never served (nor thrown to the caller).
      await writeFile(join(dir, `${diskKey}.json`), 'not json at all');
      expect(await again.get(diskKey)).toBeNull();
      await expect(readFile(join(dir, `${diskKey}.json`))).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('frame builder strips png metadata and rejects oversize frames', () => {
    const png = minimalPng(2, 2, [{ type: 'tEXt', data: 'Comment\0CANARY' }]);
    const built = buildSanitizedFrame({
      pngBytes: png, viewport: { width: 2, height: 2 }, crop: { x: 0, y: 0, width: 2, height: 2 },
      questions: [{ id: 'q', label: 'Q' }],
    });
    expect(Buffer.from(built.bytes).includes(Buffer.from('CANARY'))).toBe(false);
    expect(() => buildSanitizedFrame({
      pngBytes: minimalPng(3000, 2000), viewport: { width: 3000, height: 2000 },
      crop: { x: 0, y: 0, width: 3000, height: 2000 }, questions: [{ id: 'q', label: 'Q' }],
    })).toThrow(/inconclusive|too large|megapixel/i);
  });
});

