import { describe, expect, it } from 'vitest';
import {
  parseOperatorVisionConfig,
} from '../../src/visual/config.js';
import { listVisionProfiles } from '../../src/cli/vision-command.js';
import { parseRunVisionFlags } from '../../src/cli/index.js';
import { resolveExecutionPolicy } from '../../src/visual/policy.js';
import { runVisionBenchmark, type BenchmarkFixtureInput } from '../../src/visual/benchmark.js';
import { buildSanitizedFrame } from '../../src/visual/frame.js';
import type { LocateOutcome, VisionProvider } from '../../src/visual/provider.js';
import { buildVisualAudit } from '../../src/visual/rules.js';
import { renderEvidenceHtmlReport } from '../../src/evidence/html-report.js';
import { minimalPng } from '../support/png.js';

describe('VP-C02 CLI vision flags and profile listing', () => {
  it('strict overrides every vision trigger flag', () => {
    const flags = parseRunVisionFlags(['--strict', '--visual-audit', '--visual-on-failure', '--visual-on-diff', '--allow-cloud-vision', '--vision-profile', 'nvidia-free', '--vision-model', 'm1']);
    expect(flags).toMatchObject({
      mode: 'exploratory', visualAudit: true, onFailureVision: true,
      visualOnDiff: true, allowCloudVision: true, visionProfileId: 'nvidia-free', visionModel: 'm1',
    });
    const policy = resolveExecutionPolicy({ ...flags, strict: true });
    expect(policy.visionAccess).toBe('disabled');
    expect(policy).toMatchObject({ visualAudit: false, onFailureVision: false, visualOnDiff: false, allowCloudVision: false });
  });

  it('profile listing never leaks key values', () => {
    const operator = parseOperatorVisionConfig({
      schema_version: 2,
      profiles: {
        'nvidia-free': { provider: 'nvidia', base_url: 'https://integrate.api.nvidia.com/v1', api_key_env: 'NVIDIA_API_KEY', default_model: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning', cost_per_1m_input_microusd: 0, cost_per_1m_output_microusd: 0 },
      },
    });
    const summaries = listVisionProfiles(operator, { NVIDIA_API_KEY: 'nv-canary-secret-value' });
    expect(summaries[0]).toMatchObject({ id: 'nvidia-free', keyPresent: true, keyEnv: 'NVIDIA_API_KEY' });
    expect(JSON.stringify(summaries)).not.toContain('nv-canary-secret-value');
    expect(listVisionProfiles(operator, {})[0]!.keyPresent).toBe(false);
  });
});

function mockProvider(boxesByFixtureId: Record<string, [number, number, number, number]>, hallucinateAbsent = false): VisionProvider {
  return {
    async locateBatch(frame: ReturnType<typeof buildSanitizedFrame>, questions: Array<{ id: string; label: string }>): Promise<LocateOutcome> {
      void frame;
      const results = questions.map((question) => {
        const box = boxesByFixtureId[question.id];
        if (box) return { id: question.id, status: 'found' as const, bbox: box };
        if (hallucinateAbsent) return { id: question.id, status: 'found' as const, bbox: [100, 100, 300, 300] as [number, number, number, number] };
        return { id: question.id, status: 'not_found' as const };
      });
      return { status: 'ok', results, provider: 'local', model: 'mock', attempts: 1, settledCostMicrousd: 0, fromCache: false };
    },
  };
}

describe('VP-C03 benchmark on ground truth', () => {
  const fixture: BenchmarkFixtureInput = {
    name: '01_sandbox_web',
    pngBytes: minimalPng(1280, 720),
    viewport: { width: 1280, height: 720 },
    boxes: { approve_btn: [40, 280, 175, 311] },
  };
  const cleanFixture: BenchmarkFixtureInput = {
    name: '04_clean_no_error',
    pngBytes: minimalPng(1280, 720),
    viewport: { width: 1280, height: 720 },
    boxes: { signup_btn: [400, 342, 880, 383] },
  };
  const toNormalized = (box: [number, number, number, number]): [number, number, number, number] => [
    Math.round((box[0] / 1280) * 1000), Math.round((box[1] / 720) * 1000),
    Math.round((box[2] / 1280) * 1000), Math.round((box[3] / 720) * 1000),
  ];

  it('VP-C03: provider failures count against JSON health and mean IoU', async () => {
    const [report] = await runVisionBenchmark({
      fixtures: [fixture, cleanFixture],
      providers: [{
        profile: 'partial', providerKind: 'local', model: 'mock',
        provider: {
          locateBatch: (frame, questions, ctx) => ctx.environment === cleanFixture.name
            ? Promise.resolve({ status: 'inconclusive', reasonCode: 'auth_failed', attempts: 1, provider: 'local', model: 'mock' })
            : mockProvider({ approve_btn: toNormalized(fixture.boxes.approve_btn!) }).locateBatch(frame, questions, ctx),
        },
      }],
    });
    expect(report?.jsonHealthRate).toBe(0.5);
    expect(report?.meanIou).toBeCloseTo(0.5, 1);
  });

  it('scores a perfect mock at recall 1 and flags hallucinations on the clean fixture', async () => {
    const perfect = mockProvider({
      approve_btn: toNormalized(fixture.boxes.approve_btn!),
      signup_btn: toNormalized(cleanFixture.boxes.signup_btn!),
    });
    const [report] = await runVisionBenchmark({
      fixtures: [fixture, cleanFixture],
      providers: [{ profile: 'mock-perfect', provider: perfect, providerKind: 'local', model: 'mock' }],
      absentProbesByFixture: { '04_clean_no_error': ['error_modal'] },
    });
    expect(report!.recallAtIou50).toBe(1);
    expect(report!.meanIou).toBeGreaterThan(0.99);
    expect(report!.negativeHallucinations).toBe(0);
    expect(report!.jsonHealthRate).toBe(1);

    const hallucinating = mockProvider({
      approve_btn: toNormalized(fixture.boxes.approve_btn!),
      signup_btn: toNormalized(cleanFixture.boxes.signup_btn!),
    }, true);
    const [bad] = await runVisionBenchmark({
      fixtures: [fixture, cleanFixture],
      providers: [{ profile: 'mock-bad', provider: hallucinating, providerKind: 'local', model: 'mock' }],
      absentProbesByFixture: { '04_clean_no_error': ['error_modal'] },
    });
    expect(bad!.negativeHallucinations).toBe(1);
  });
});

describe('VP-C04 offline html report security', () => {
  it('escapes XSS payloads, redacts canary keys and draws only validated numbers', () => {
    const audit = buildVisualAudit({
      scenarioId: 'vp-c04', ruleId: 'VP-XSS-1', actor: 'applicant', target: 'web_portal',
      viewport: { width: 1280, height: 720 }, source: 'vision', level: 'advisory',
      findings: [{
        rule_id: 'VP-XSS-1', kind: 'overlap', metric: 'overlap_ratio', value: 0.5,
        threshold: 0, unit: 'ratio', outcome: 'advisory', reason_code: 'overlap_above_maximum',
        bbox: [100, 100, 400, 300],
      }],
    });
    const html = renderEvidenceHtmlReport({
      summary: {
        status: 'failed', run_id: 'run-1',
        feature_file: '<script>alert(1)</script>',
        note: '" onload="alert(2)',
        api_key: 'sk-canary-12345',
      },
      audits: [audit],
      maskedImages: { "applicant-visual": "https://example.invalid/remote.png" },
    });
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('sk-canary-12345');
    expect(html).not.toContain('http://');
    expect(html).not.toContain('https://');
    expect(html).toContain('<svg');
    expect(html).toContain('<rect x="100" y="100" width="300" height="200"');
  });
});
