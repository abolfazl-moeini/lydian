import { describe, expect, it } from 'vitest';
import { runDoctor } from '../../src/cli/doctor.js';
import { parseOperatorVisionConfig } from '../../src/visual/config.js';

describe('runDoctor', () => {
  it('supports injected probes and rejects invalid manifests with code 2', async () => {
    const report = await runDoctor(async (name) => ({ name, available: true }));
    expect(report.exitCode).toBe(0);
    expect(report.checks.find((item) => item.name === 'node')?.available).toBe(true);
    expect((await runDoctor(async (name) => ({ name, available: true }), '/missing/manifest.yaml')).exitCode).toBe(2);
  });

  it('reports visual config/key presence with fixed codes without blocking doctor', async () => {
    const operatorConfig = parseOperatorVisionConfig({
      profiles: {
        'nvidia-free': { provider: 'nvidia', base_url: 'https://integrate.api.nvidia.com/v1', api_key_env: 'NVIDIA_API_KEY', default_model: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning', cost_per_1m_input_microusd: 0, cost_per_1m_output_microusd: 0 },
        'openrouter-qwen': { provider: 'openrouter', base_url: 'https://openrouter.ai/api/v1', api_key_env: 'OPENROUTER_API_KEY', default_model: 'qwen/qwen3-vl-235b-a22b-instruct', cost_per_1m_input_microusd: 200000, cost_per_1m_output_microusd: 880000, require_zdr: true },
      },
      capture_profiles: { 'sandbox-rtl': { origin: 'http://127.0.0.1:8917', session_kind: 'synthetic' } },
    });
    const probe = async (name: string) => ({ name, available: true });
    const withKey = await runDoctor(probe, 'manifests/visual-sandbox.manifest.yaml', false, {
      operatorConfig, visionProfileId: 'nvidia-free', env: { NVIDIA_API_KEY: 'nv-test-value' },
    });
    expect(withKey.exitCode).toBe(0);
    expect(withKey.checks.find((c) => c.name === 'vision-config')).toMatchObject({ available: true, required: false, code: 'vision_config_valid' });
    expect(withKey.checks.find((c) => c.name === 'vision-key')).toMatchObject({ available: true, code: 'vision_key_present' });
    expect(JSON.stringify(withKey)).not.toContain('nv-test-value');

    const withoutKey = await runDoctor(probe, 'manifests/visual-sandbox.manifest.yaml', false, {
      operatorConfig, visionProfileId: 'nvidia-free', env: {},
    });
    expect(withoutKey.exitCode).toBe(0); // optional vision basics never block doctor
    expect(withoutKey.checks.find((c) => c.name === 'vision-key')).toMatchObject({ available: false, code: 'vision_key_missing' });
  });
});
