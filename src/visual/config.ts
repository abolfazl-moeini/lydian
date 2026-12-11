import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { parse as parseYaml } from 'yaml';

// Schema for the optional `visual_grounding` manifest block. `.strict()` blocks
// allow_in_strict, free URLs, tokens, env-var names and cache paths chosen by a manifest/PR.
const idString = z.string().trim().min(1).max(128);
const limitsSchema = z.object({
  max_calls_per_run: z.number().int().positive().max(1000).optional(),
  max_cost_microusd: z.number().int().nonnegative().optional(),
  attempt_timeout_ms: z.number().int().positive().max(300_000).optional(),
  run_timeout_ms: z.number().int().positive().max(600_000).optional(),
}).strict();

export const ProviderKindSchema = z.enum(['nvidia', 'openrouter', 'local']);
export type ProviderKind = z.infer<typeof ProviderKindSchema>;

const triggerSchema = z.union([
  z.literal(429),
  z.literal('429'),
  z.literal('5xx'),
  z.literal('timeout'),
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
  limits: limitsSchema.optional(),
}).strict();

const captureProfileSchema = z.object({
  origin: z.string().url(),
  path_prefix: z.string().optional(),
  session_kind: z.literal('synthetic').optional(),
  allow_full_viewport: z.boolean().optional(),
  sensitive_selectors: z.array(z.string().min(1)).optional(),
  keep_selectors: z.array(z.string().min(1)).optional(),
}).strict();

export const operatorVisionConfigSchema = z.object({
  profiles: z.record(z.string(), operatorProfileSchema).default({}),
  capture_profiles: z.record(z.string(), captureProfileSchema).default({}),
}).strict();

export type OperatorVisionConfig = z.infer<typeof operatorVisionConfigSchema>;
export type OperatorVisionProfile = z.infer<typeof operatorProfileSchema>;
export type OperatorCaptureProfile = z.infer<typeof captureProfileSchema>;

export class VisionConfigError extends Error {
  constructor(readonly code: string, message?: string) {
    super(message ?? code);
    this.name = 'VisionConfigError';
  }
}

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

// Fixed cloud destinations by provider name; operator profiles must match them.
export const PROVIDER_DESTINATIONS: Record<Exclude<ProviderKind, 'local'>, string> = {
  nvidia: 'https://integrate.api.nvidia.com/v1',
  openrouter: 'https://openrouter.ai/api/v1',
};
export const PROVIDER_KEY_ENV: Record<Exclude<ProviderKind, 'local'>, string> = {
  nvidia: 'NVIDIA_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
};

function isLoopback(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname === '[::1]';
}

function isPrivateOrLinkLocal(hostname: string): boolean {
  if (hostname.endsWith('.local') || hostname === '0.0.0.0') return true;
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (!match) return false;
  const a = Number(match[1]); const b = Number(match[2]);
  if (a === 10 || a === 127) return a === 10;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 169 && b === 254) return true;
  return false;
}

export function validateProviderBaseUrl(provider: ProviderKind, baseUrl: string): void {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new VisionConfigError('invalid_base_url', 'provider base_url is not a URL');
  }
  const loopback = isLoopback(url.hostname);
  if (isPrivateOrLinkLocal(url.hostname)) {
    throw new VisionConfigError('destination_rejected', `provider destination ${url.hostname} is private or link-local`);
  }
  if (provider === 'local') {
    if (!loopback) throw new VisionConfigError('destination_rejected', 'local provider must use a loopback endpoint');
    return;
  }
  const expected = PROVIDER_DESTINATIONS[provider];
  const normalized = baseUrl.replace(/\/+$/, '');
  if (url.protocol !== 'https:' || normalized !== expected) {
    throw new VisionConfigError('destination_rejected', `${provider} must use the fixed destination ${expected}`);
  }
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
}

function normalizeTriggers(raw: Array<z.infer<typeof triggerSchema>> | undefined): string[] {
  if (!raw) return [];
  const out = raw.map((value) => String(value));
  // any 5xx-family string collapses to the single '5xx' trigger class
  return [...new Set(out.map((value) => (/^5\d\d$/.test(value) ? '5xx' : value)))];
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
  if (profile.provider !== selector.provider) {
    throw new VisionConfigError('provider_mismatch', `profile "${selector.profile_id}" is ${profile.provider}, manifest selects ${selector.provider}`);
  }
  validateProviderBaseUrl(profile.provider, profile.base_url);
  const model = selector.model ?? profile.default_model;
  if (!model) throw new VisionConfigError('model_missing', `no model selected for profile "${selector.profile_id}"`);
  if (profile.provider !== 'local') {
    const expectedEnv = PROVIDER_KEY_ENV[profile.provider];
    if (profile.api_key_env !== expectedEnv) {
      throw new VisionConfigError('key_env_rejected', `${profile.provider} keys must come from ${expectedEnv}`);
    }
  }
  const rates: ResolvedVisionProvider['rates'] = {};
  if (profile.cost_per_1m_input_microusd !== undefined) rates.inputMicrousdPer1m = profile.cost_per_1m_input_microusd;
  if (profile.cost_per_1m_output_microusd !== undefined) rates.outputMicrousdPer1m = profile.cost_per_1m_output_microusd;
  return {
    role,
    profileId: selector.profile_id,
    provider: profile.provider,
    model,
    baseUrl: profile.base_url.replace(/\/+$/, ''),
    ...(profile.api_key_env ? { apiKeyEnv: profile.api_key_env } : {}),
    requireZdr: profile.require_zdr ?? false,
    ...(profile.route_provider ? { routeProvider: profile.route_provider } : {}),
    triggerOn: normalizeTriggers(selector.trigger_on),
    rates,
    limits: effectiveLimits(manifestVg.limits, profile.limits),
  };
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
