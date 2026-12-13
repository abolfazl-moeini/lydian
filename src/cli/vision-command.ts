import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  VisionConfigError,
  defaultOperatorConfigPath,
  loadOperatorVisionConfig,
  resolveProviderByProfileId,
  type OperatorVisionConfig,
} from '../visual/config.js';
import { resolveExecutionPolicy } from '../visual/policy.js';
import { createVisionProvider, type VisionProviderOverride } from '../visual/factory.js';
import { buildSanitizedFrame } from '../visual/frame.js';
import type { FetchFn } from '../visual/provider.js';
import { runVisionBenchCommand } from '../visual/benchmark.js';

export const DEFAULT_VISION_CONFIG_YAML = `schema_version: 2
default_chain: [nvidia-free, openrouter-qwen]
profiles:
  nvidia-free:
    provider: nvidia
    base_url: https://integrate.api.nvidia.com/v1
    api_key_env: NVIDIA_API_KEY
    default_model: nvidia/nemotron-3-nano-omni-30b-a3b-reasoning
    allowed_models:
      - nvidia/nemotron-3-nano-omni-30b-a3b-reasoning
      - nvidia/nemotron-3.5-super-vl-120b-a12b
    model_options:
      structured_output: prompt_json
      response_adapter: nvidia-nemotron-v1
      coordinate_space: norm_1000
      max_output_tokens: 1024
      reasoning_budget: 256
    cost_per_1m_input_microusd: 0
    cost_per_1m_output_microusd: 0
    limits:
      max_cost_microusd: 50000
  openrouter-qwen:
    provider: openrouter
    base_url: https://openrouter.ai/api/v1
    api_key_env: OPENROUTER_API_KEY
    default_model: qwen/qwen3-vl-235b-a22b-instruct
    allowed_models:
      - qwen/qwen3-vl-235b-a22b-instruct
      - google/gemini-2.5-flash
      - anthropic/claude-sonnet-4
      - openai/gpt-4.1-mini
    model_options:
      structured_output: json_schema
      response_adapter: canonical-v1
      coordinate_space: norm_1000
      max_output_tokens: 1024
    require_zdr: true
    cost_per_1m_input_microusd: 200000
    cost_per_1m_output_microusd: 880000
    limits:
      max_cost_microusd: 50000
capture_profiles:
  sandbox-rtl:
    origin: http://127.0.0.1:4173
    path_prefix: /
    session_kind: synthetic
    allow_full_viewport: true
    sensitive_selectors: ['input[type="password"]', '[data-sensitive]', '.otp-code']
`;

export async function initVisionConfig(path = defaultOperatorConfigPath()): Promise<{ created: boolean; path: string }> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  try {
    await writeFile(path, DEFAULT_VISION_CONFIG_YAML, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    return { created: true, path };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return { created: false, path };
    throw error;
  }
}

export interface VisionProfileSummary {
  id: string;
  provider: string;
  defaultModel?: string;
  allowedModels: string[];
  keyEnv?: string;
  keyPresent: boolean | null;
  costPer1mInputMicrousd?: number;
  costPer1mOutputMicrousd?: number;
  maxCostMicrousd?: number;
}

/** Profile listing with key presence booleans only — key values never enter the output. */
export function listVisionProfiles(operator: OperatorVisionConfig, env: NodeJS.ProcessEnv = process.env): VisionProfileSummary[] {
  return Object.entries(operator.profiles).map(([id, profile]) => ({
    id,
    provider: profile.provider,
    ...(profile.default_model ? { defaultModel: profile.default_model } : {}),
    allowedModels: profile.allowed_models ?? (profile.default_model ? [profile.default_model] : []),
    ...(profile.api_key_env ? { keyEnv: profile.api_key_env } : {}),
    keyPresent: profile.api_key_env ? Boolean(env[profile.api_key_env]) : null,
    ...(profile.cost_per_1m_input_microusd !== undefined ? { costPer1mInputMicrousd: profile.cost_per_1m_input_microusd } : {}),
    ...(profile.cost_per_1m_output_microusd !== undefined ? { costPer1mOutputMicrousd: profile.cost_per_1m_output_microusd } : {}),
    ...(profile.limits?.max_cost_microusd !== undefined ? { maxCostMicrousd: profile.limits.max_cost_microusd } : {}),
  }));
}

const PROBE_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

export async function probeVisionProfile(args: {
  profileId: string;
  model?: string;
  operator: OperatorVisionConfig;
  env?: NodeJS.ProcessEnv;
  fetchFn?: FetchFn;
  allowCloudVision: boolean;
}): Promise<Record<string, unknown>> {
  const resolved = resolveProviderByProfileId(args.operator, args.profileId, {
    ...(args.model ? { model: args.model } : {}),
  });
  const override: VisionProviderOverride = { profileId: args.profileId, ...(args.model ? { model: args.model } : {}) };
  const { provider } = createVisionProvider({
    policy: resolveExecutionPolicy({ mode: 'exploratory', allowCloudVision: args.allowCloudVision }),
    manifestVg: {
      enabled: true, allow_cloud_vision: true,
      providers: { primary: { profile_id: args.profileId, provider: resolved.provider } },
    },
    operator: args.operator,
    profileOverride: override,
    ...(args.env ? { env: args.env } : {}),
    ...(args.fetchFn ? { fetchFn: args.fetchFn } : {}),
  });
  const png = new Uint8Array(Buffer.from(PROBE_PNG_BASE64, 'base64'));
  const frame = buildSanitizedFrame({
    pngBytes: png, viewport: { width: 1, height: 1 }, crop: { x: 0, y: 0, width: 1, height: 1 },
    questions: [{ id: 'probe-button', label: 'button' }],
  });
  const startedAt = Date.now();
  const outcome = await provider.locateBatch(frame, [{ id: 'probe-button', label: 'button' }], {
    project: 'vision-probe', environment: 'probe', actor: 'operator', target: 'probe',
  });
  return {
    profile: args.profileId,
    provider: resolved.provider,
    model: resolved.model,
    elapsedMs: Date.now() - startedAt,
    ...(outcome.status === 'ok'
      ? { status: 'ok', results: outcome.results }
      : { status: 'inconclusive', reasonCode: outcome.reasonCode }),
  };
}

function option(args: string[], key: string): string | undefined {
  const index = args.indexOf(key);
  if (index < 0) return undefined;
  const value = args[index + 1];
  return value && !value.startsWith('--') ? value : undefined;
}

export async function runVisionCommand(
  argv: string[],
  deps: { env?: NodeJS.ProcessEnv; fetchFn?: FetchFn; configPath?: string } = {},
): Promise<number> {
  const [subcommand, ...args] = argv;
  const env = deps.env ?? process.env;
  if ((subcommand === 'probe' || subcommand === 'bench') && (env.LYDIAN_RELEASE_GATE === '1' || args.includes('--strict'))) {
    process.stderr.write('Vision is disabled in strict and release-gate runs.\n');
    return 2;
  }
  const configPath = deps.configPath ?? option(args, '--config') ?? defaultOperatorConfigPath(env);
  if (subcommand === 'init') {
    const result = await initVisionConfig(configPath);
    process.stdout.write(`${JSON.stringify({ created: result.created, path: result.path })}\n`);
    return 0;
  }
  if (subcommand === 'profiles') {
    const operator = await loadOperatorVisionConfig(configPath);
    const summaries = listVisionProfiles(operator, env);
    if (args.includes('--json')) {
      process.stdout.write(`${JSON.stringify({ profiles: summaries }, null, 2)}\n`);
    } else if (summaries.length === 0) {
      process.stdout.write('No vision profiles configured. Run: lydian vision init\n');
    } else {
      process.stdout.write(summaries.map((p) => `${p.id}\t${p.provider}\t${p.defaultModel ?? '-'}\tkey:${p.keyPresent === null ? 'n/a' : p.keyPresent ? 'present' : 'missing'}`).join('\n') + '\n');
    }
    return 0;
  }
  if (subcommand === 'probe') {
    const profileId = option(args, '--profile');
    if (!profileId) {
      process.stderr.write('vision probe requires --profile <id>.\n');
      return 2;
    }
    if (!args.includes('--allow-cloud-vision')) {
      process.stderr.write('vision probe requires --allow-cloud-vision for cloud profiles.\n');
      return 2;
    }
    try {
      const operator = await loadOperatorVisionConfig(configPath);
      const model = option(args, '--model');
      const result = await probeVisionProfile({
        profileId, operator, env, allowCloudVision: true,
        ...(model ? { model } : {}),
        ...(deps.fetchFn ? { fetchFn: deps.fetchFn } : {}),
      });
      process.stdout.write(`${JSON.stringify(result)}\n`);
      return result.status === 'ok' ? 0 : 1;
    } catch (error) {
      const code = error instanceof VisionConfigError ? error.code : 'probe_failed';
      process.stderr.write(`vision probe failed: ${code}\n`);
      return 2;
    }
  }
  if (subcommand === 'bench') {
    return runVisionBenchCommand(args, { env, configPath, ...(deps.fetchFn ? { fetchFn: deps.fetchFn } : {}) });
  }
  process.stderr.write('Unknown vision subcommand. Allowed: init, profiles, probe, bench.\n');
  return 2;
}
