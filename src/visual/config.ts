import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { parse as parseYaml } from 'yaml';
import {
  PROVIDER_PRESETS,
  VisionConfigError,
  validateApiKeyEnvName,
  validateProviderDestination,
  type ProviderPresetKind,
} from './provider-registry.js';

export { VisionConfigError } from './provider-registry.js';

// Schema for the optional `visual_grounding` manifest block. `.strict()` blocks
// allow_in_strict, free URLs, tokens, env-var names and cache paths chosen by a manifest/PR.
const idString = z.string().trim().min(1).max(128);
const limitsSchema = z.object({
  max_calls_per_run: z.number().int().positive().max(1000).optional(),
  max_cost_microusd: z.number().int().nonnegative().optional(),
  attempt_timeout_ms: z.number().int().positive().max(300_000).optional(),
  run_timeout_ms: z.number().int().positive().max(600_000).optional(),
}).strict();

export const ProviderKindSchema = z.enum(['nvidia', 'openrouter', 'openai', 'gemini', 'together', 'fireworks', 'groq', 'openai_compatible', 'local']);
export type ProviderKind = z.infer<typeof ProviderKindSchema>;

const triggerSchema = z.union([
  z.literal(429),
  z.literal('429'),
  z.literal('5xx'),
  z.literal('timeout'),
  z.literal('incomplete_response'),
]);

export const providerSelectorSchema = z.object({
  profile_id: idString,
  provider: ProviderKindSchema,
  model: idString.optional(),
  trigger_on: z.array(triggerSchema).optional(),
}).strict();

export const visualGroundingManifestSchema = z.object({
  enabled: z.boolean().optional(),
  allow_cloud_vision: z.boolean().optional(),
  capture_profiles: z.array(z.object({
    target: idString,
    profile_id: idString,
  }).strict()).optional(),
  providers: z.object({
    primary: providerSelectorSchema.optional(),
    fallback: providerSelectorSchema.optional(),
    chain: z.array(providerSelectorSchema).min(1).max(8).optional(),
  }).strict().optional(),
  limits: limitsSchema.optional(),
}).strict();

export type VisualGroundingManifest = z.infer<typeof visualGroundingManifestSchema>;
export type VisualLimits = z.infer<typeof limitsSchema>;

export const DEFAULT_VISION_LIMITS = {
  max_calls_per_run: 10,
  max_cost_microusd: 0,
  attempt_timeout_ms: 15_000,
  run_timeout_ms: 60_000,
} as const;
export type ResolvedVisionLimits = { max_calls_per_run: number; max_cost_microusd: number; attempt_timeout_ms: number; run_timeout_ms: number };

export function effectiveLimits(manifestLimits?: VisualLimits, profileLimits?: VisualLimits): ResolvedVisionLimits {
  const pick = (key: keyof ResolvedVisionLimits): number => {
    const explicit = [manifestLimits?.[key], profileLimits?.[key]]
      .filter((value): value is number => typeof value === 'number');
    // effective ceiling is the lowest explicitly configured cap; built-in default otherwise
    return explicit.length ? Math.min(...explicit) : DEFAULT_VISION_LIMITS[key];
  };
  return {
    max_calls_per_run: pick('max_calls_per_run'),
    max_cost_microusd: pick('max_cost_microusd'),
    attempt_timeout_ms: pick('attempt_timeout_ms'),
    run_timeout_ms: pick('run_timeout_ms'),
  };
}

const modelOptionsSchema = z.object({
  structured_output: z.enum(['json_schema', 'json_object', 'prompt_json']).optional(),
  response_adapter: idString.optional(),
  coordinate_space: z.enum(['norm_1000', 'norm_1000_yx', 'norm_0_1', 'pixel']).optional(),
  max_output_tokens: z.number().int().positive().max(65536).optional(),
  reasoning_budget: z.number().int().nonnegative().max(65536).optional(),
}).strict();
export type OperatorModelOptions = z.infer<typeof modelOptionsSchema>;

// Operator-owned config (~/.config/lydian/vision.yaml, outside the checkout).
// This file may name base URLs, key env vars and prices; a manifest may not.
const operatorProfileSchema = z.object({
  provider: ProviderKindSchema,
  base_url: z.string().url(),
  api_key_env: z.string().min(1).optional(),
  default_model: idString.optional(),
  cost_per_1m_input_microusd: z.number().int().nonnegative().optional(),
  cost_per_1m_output_microusd: z.number().int().nonnegative().optional(),
  require_zdr: z.boolean().optional(),
  route_provider: idString.optional(),
  allowed_models: z.array(idString).max(64).optional(),
  model_options: modelOptionsSchema.optional(),
  limits: limitsSchema.optional(),
}).strict();


const captureProfileSchema = z.object({
  origin: z.string().url(),
  path_prefix: z.string().optional(),
  session_kind: z.literal('synthetic').optional(),
  allow_full_viewport: z.boolean().optional(),
  sensitive_selectors: z.array(z.string().min(1)).optional(),
  keep_selectors: z.array(z.string().min(1)).optional(),
  allow_canvas_regions: z.array(z.string().min(1)).optional(),
}).strict();

export const operatorVisionConfigSchema = z.object({
  schema_version: z.union([z.literal(1), z.literal(2)]).optional(),
  default_chain: z.array(z.string().min(1)).max(16).optional(),
  profiles: z.record(z.string(), operatorProfileSchema).default({}),
  capture_profiles: z.record(z.string(), captureProfileSchema).default({}),
}).strict();

export type OperatorVisionConfig = z.infer<typeof operatorVisionConfigSchema>;
export type OperatorVisionProfile = z.infer<typeof operatorProfileSchema>;
export type OperatorCaptureProfile = z.infer<typeof captureProfileSchema>;

export function parseOperatorVisionConfig(raw: unknown): OperatorVisionConfig {
  const data = typeof raw === 'string' ? parseYaml(raw) : raw;
  return operatorVisionConfigSchema.parse(data ?? {});
}

export function defaultOperatorConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  return env.LYDIAN_VISION_CONFIG?.trim() || join(homedir(), '.config', 'lydian', 'vision.yaml');
}

export async function loadOperatorVisionConfig(path = defaultOperatorConfigPath()): Promise<OperatorVisionConfig> {
  try {
    return parseOperatorVisionConfig(await readFile(path, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { profiles: {}, capture_profiles: {} };
    throw error;
  }
}

// Fixed cloud destinations / expected key envs by provider name (from the preset registry).
export const PROVIDER_DESTINATIONS: Partial<Record<ProviderKind, string>> = Object.fromEntries(
  Object.entries(PROVIDER_PRESETS).filter(([, preset]) => preset.fixedBaseUrl).map(([kind, preset]) => [kind, preset.fixedBaseUrl]),
);
export const PROVIDER_KEY_ENV: Partial<Record<ProviderKind, string>> = Object.fromEntries(
  Object.entries(PROVIDER_PRESETS).filter(([, preset]) => preset.expectedKeyEnv).map(([kind, preset]) => [kind, preset.expectedKeyEnv]),
);

export interface ResolvedModelOptions {
  structuredOutput: 'json_schema' | 'json_object' | 'prompt_json';
  responseAdapter: string;
  coordinateSpace: 'norm_1000' | 'norm_1000_yx' | 'norm_0_1' | 'pixel';
  maxOutputTokens: number;
  reasoningBudget?: number;
}

export function validateProviderBaseUrl(provider: ProviderKind, baseUrl: string): void {
  validateProviderDestination(provider as ProviderPresetKind, baseUrl);
}

export interface ResolvedVisionProvider {
  role: 'primary' | 'fallback';
  profileId: string;
  provider: ProviderKind;
  model: string;
  baseUrl: string;
  apiKeyEnv?: string;
  requireZdr: boolean;
  routeProvider?: string;
  triggerOn: string[];
  rates: { inputMicrousdPer1m?: number; outputMicrousdPer1m?: number };
  limits: ResolvedVisionLimits;
  modelOptions: ResolvedModelOptions;
}

function normalizeTriggers(raw: Array<z.infer<typeof triggerSchema>> | undefined): string[] {
  if (!raw) return [];
  const out = raw.map((value) => String(value));
  // any 5xx-family string collapses to the single '5xx' trigger class
  return [...new Set(out.map((value) => (/^5\d\d$/.test(value) ? '5xx' : value)))];
}

export function resolveModelOptions(
  provider: ProviderKind,
  profile: OperatorVisionProfile,
): ResolvedModelOptions {
  const preset = PROVIDER_PRESETS[provider as ProviderPresetKind];
  const options = profile.model_options;
  return {
    structuredOutput: options?.structured_output ?? preset.defaultStructuredOutput,
    responseAdapter: options?.response_adapter ?? preset.defaultResponseAdapter,
    coordinateSpace: options?.coordinate_space ?? 'norm_1000',
    maxOutputTokens: options?.max_output_tokens ?? 1024,
    ...(options?.reasoning_budget !== undefined ? { reasoningBudget: options.reasoning_budget } : {}),
  };
}

function resolveFromProfile(
  profileId: string,
  profile: OperatorVisionProfile,
  selectorProvider: ProviderKind | undefined,
  selectorModel: string | undefined,
  triggerOn: string[],
  limits: ResolvedVisionLimits,
  role: 'primary' | 'fallback',
): ResolvedVisionProvider {
  if (selectorProvider !== undefined && profile.provider !== selectorProvider) {
    throw new VisionConfigError('provider_mismatch', `profile "${profileId}" is ${profile.provider}, manifest selects ${selectorProvider}`);
  }
  validateProviderBaseUrl(profile.provider, profile.base_url);
  const model = selectorModel ?? profile.default_model;
  if (!model) throw new VisionConfigError('model_missing', `no model selected for profile "${profileId}"`);
  if (profile.allowed_models && profile.allowed_models.length > 0 && !profile.allowed_models.includes(model)) {
    throw new VisionConfigError('model_not_allowed', `model "${model}" is not in allowed_models for profile "${profileId}"`);
  }
  const preset = PROVIDER_PRESETS[profile.provider as ProviderPresetKind];
  if (preset.expectedKeyEnv) {
    if (profile.api_key_env !== preset.expectedKeyEnv) {
      throw new VisionConfigError('key_env_rejected', `${profile.provider} keys must come from ${preset.expectedKeyEnv}`);
    }
  } else if (profile.provider !== 'local') {
    if (!profile.api_key_env || !validateApiKeyEnvName(profile.api_key_env)) {
      throw new VisionConfigError('key_env_rejected', `api_key_env for profile "${profileId}" must match /^[A-Z][A-Z0-9_]{2,63}_API_KEY$/`);
    }
  }
  const rates: ResolvedVisionProvider['rates'] = {};
  if (profile.cost_per_1m_input_microusd !== undefined) rates.inputMicrousdPer1m = profile.cost_per_1m_input_microusd;
  if (profile.cost_per_1m_output_microusd !== undefined) rates.outputMicrousdPer1m = profile.cost_per_1m_output_microusd;
  return {
    role,
    profileId,
    provider: profile.provider,
    model,
    baseUrl: profile.base_url.replace(/\/+$/, ''),
    ...(profile.api_key_env ? { apiKeyEnv: profile.api_key_env } : {}),
    requireZdr: profile.require_zdr ?? false,
    ...(profile.route_provider ? { routeProvider: profile.route_provider } : {}),
    triggerOn,
    rates,
    limits,
    modelOptions: resolveModelOptions(profile.provider, profile),
  };
}

export function resolveProviderConfig(
  manifestVg: VisualGroundingManifest,
  operator: OperatorVisionConfig,
  role: 'primary' | 'fallback',
): ResolvedVisionProvider {
  const selector = manifestVg.providers?.[role];
  if (!selector) throw new VisionConfigError('provider_not_selected', `manifest visual_grounding.providers.${role} is not configured`);
  const profile = operator.profiles[selector.profile_id];
  if (!profile) throw new VisionConfigError('profile_missing', `operator profile "${selector.profile_id}" not found`);
  return resolveFromProfile(
    selector.profile_id, profile, selector.provider, selector.model,
    normalizeTriggers(selector.trigger_on),
    effectiveLimits(manifestVg.limits, profile.limits),
    role,
  );
}

/** Resolve a provider directly from an operator profile (CLI override / default chain). */
export function resolveProviderByProfileId(
  operator: OperatorVisionConfig,
  profileId: string,
  options: { model?: string; limits?: VisualLimits; role?: 'primary' | 'fallback' } = {},
): ResolvedVisionProvider {
  const profile = operator.profiles[profileId];
  if (!profile) throw new VisionConfigError('profile_missing', `operator profile "${profileId}" not found`);
  return resolveFromProfile(
    profileId, profile, undefined, options.model, [],
    effectiveLimits(options.limits, profile.limits),
    options.role ?? 'primary',
  );
}

export function readProviderApiKey(resolved: ResolvedVisionProvider, env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (!resolved.apiKeyEnv) return undefined;
  return env[resolved.apiKeyEnv] || undefined;
}

export function resolveCaptureProfile(operator: OperatorVisionConfig, profileId: string): OperatorCaptureProfile {
  const profile = operator.capture_profiles[profileId];
  if (!profile) throw new VisionConfigError('capture_profile_missing', `operator capture profile "${profileId}" not found`);
  return profile;
}

export function assertCaptureAllowed(
  manifestVg: VisualGroundingManifest | undefined,
  operator: OperatorVisionConfig,
  targetId: string,
): OperatorCaptureProfile {
  if (!manifestVg?.enabled) throw new VisionConfigError('visual_grounding_disabled', 'visual_grounding is not enabled in the manifest');
  const ref = manifestVg.capture_profiles?.find((item) => item.target === targetId);
  if (!ref) throw new VisionConfigError('capture_profile_not_selected', `no capture profile for target "${targetId}"`);
  return resolveCaptureProfile(operator, ref.profile_id);
}
