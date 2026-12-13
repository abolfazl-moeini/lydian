export class VisionConfigError extends Error {
  constructor(readonly code: string, message?: string) {
    super(message ?? code);
    this.name = 'VisionConfigError';
  }
}

// Presets for OpenAI-compatible vision providers. `fixedBaseUrl` pins cloud
// destinations; `openai_compatible` accepts any public HTTPS endpoint from the
// operator-owned config (never from a project manifest). Local stays loopback-only.
export type ProviderPresetKind =
  | 'nvidia' | 'openrouter' | 'openai' | 'gemini' | 'together' | 'fireworks' | 'groq' | 'openai_compatible' | 'local';

export interface ProviderPreset {
  fixedBaseUrl?: string;
  cloud: boolean;
  expectedKeyEnv?: string;
  defaultStructuredOutput: 'json_schema' | 'json_object' | 'prompt_json';
  defaultResponseAdapter: string;
}

export const PROVIDER_PRESETS: Record<ProviderPresetKind, ProviderPreset> = {
  nvidia: {
    fixedBaseUrl: 'https://integrate.api.nvidia.com/v1', cloud: true,
    expectedKeyEnv: 'NVIDIA_API_KEY', defaultStructuredOutput: 'prompt_json', defaultResponseAdapter: 'nvidia-nemotron-v1',
  },
  openrouter: {
    fixedBaseUrl: 'https://openrouter.ai/api/v1', cloud: true,
    expectedKeyEnv: 'OPENROUTER_API_KEY', defaultStructuredOutput: 'json_schema', defaultResponseAdapter: 'canonical-v1',
  },
  openai: {
    fixedBaseUrl: 'https://api.openai.com/v1', cloud: true,
    expectedKeyEnv: 'OPENAI_API_KEY', defaultStructuredOutput: 'json_object', defaultResponseAdapter: 'canonical-v1',
  },
  gemini: {
    fixedBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', cloud: true,
    expectedKeyEnv: 'GEMINI_API_KEY', defaultStructuredOutput: 'json_object', defaultResponseAdapter: 'canonical-v1',
  },
  together: {
    fixedBaseUrl: 'https://api.together.xyz/v1', cloud: true,
    expectedKeyEnv: 'TOGETHER_API_KEY', defaultStructuredOutput: 'json_object', defaultResponseAdapter: 'canonical-v1',
  },
  fireworks: {
    fixedBaseUrl: 'https://api.fireworks.ai/inference/v1', cloud: true,
    expectedKeyEnv: 'FIREWORKS_API_KEY', defaultStructuredOutput: 'json_object', defaultResponseAdapter: 'canonical-v1',
  },
  groq: {
    fixedBaseUrl: 'https://api.groq.com/openai/v1', cloud: true,
    expectedKeyEnv: 'GROQ_API_KEY', defaultStructuredOutput: 'json_object', defaultResponseAdapter: 'canonical-v1',
  },
  openai_compatible: { cloud: true, defaultStructuredOutput: 'json_object', defaultResponseAdapter: 'canonical-v1' },
  local: { cloud: false, defaultStructuredOutput: 'json_object', defaultResponseAdapter: 'canonical-v1' },
};

const KEY_ENV_PATTERN = /^[A-Z][A-Z0-9_]{2,63}_API_KEY$/;

export function validateApiKeyEnvName(name: string): boolean {
  return KEY_ENV_PATTERN.test(name);
}

export function isLoopbackHost(hostname: string): boolean {
  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname === '[::1]') return true;
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  return match !== null && Number(match[1]) === 127;
}

export function isPrivateOrLinkLocalHost(hostname: string): boolean {
  if (hostname.endsWith('.local') || hostname === '0.0.0.0') return true;
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (!match) return false;
  const a = Number(match[1]); const b = Number(match[2]);
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 169 && b === 254) return true;
  return false;
}

/** SSRF-hardened destination check for operator profiles (see config trust boundary). */
export function validateProviderDestination(provider: ProviderPresetKind, baseUrl: string): void {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new VisionConfigError('invalid_base_url', 'provider base_url is not a URL');
  }
  if (url.username || url.password) {
    throw new VisionConfigError('destination_rejected', 'provider base_url must not embed credentials');
  }
  const preset = PROVIDER_PRESETS[provider];
  if (provider === 'local') {
    if (!isLoopbackHost(url.hostname)) {
      throw new VisionConfigError('destination_rejected', 'local provider must use a loopback endpoint');
    }
    return;
  }
  if (isPrivateOrLinkLocalHost(url.hostname) || isLoopbackHost(url.hostname)) {
    throw new VisionConfigError('destination_rejected', `provider destination ${url.hostname} is private, link-local or loopback`);
  }
  if (url.protocol !== 'https:') {
    throw new VisionConfigError('destination_rejected', `${provider} endpoints must use https`);
  }
  if (preset.fixedBaseUrl && baseUrl.replace(/\/+$/, '') !== preset.fixedBaseUrl) {
    throw new VisionConfigError('destination_rejected', `${provider} must use the fixed destination ${preset.fixedBaseUrl}`);
  }
}
