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

function bareHost(hostname: string): string {
  const lower = hostname.toLowerCase();
  return lower.startsWith('[') && lower.endsWith(']') ? lower.slice(1, -1) : lower;
}

function isIpv4(host: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
}

function isIpv4Loopback(host: string): boolean {
  return isIpv4(host) && Number(host.split('.')[0]) === 127;
}

function isIpv4PrivateOrLinkLocal(host: string): boolean {
  if (!isIpv4(host)) return false;
  const [a, b] = host.split('.').map(Number) as [number, number];
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 169 && b === 254) return true;
  return false;
}

/** Expand an IPv6 literal (with `::` compression) to eight hextets, or null. */
export function ipv6Hextets(host: string): number[] | null {
  if (!host.includes(':')) return null;
  const halves = host.split('::');
  if (halves.length > 2) return null;
  const parse = (part: string | undefined): number[] => part ? part.split(':').map((piece) => (/^[0-9a-f]{1,4}$/.test(piece) ? parseInt(piece, 16) : Number.NaN)) : [];
  const head = parse(halves[0]);
  const tail = halves.length === 2 ? parse(halves[1]) : [];
  if (head.some(Number.isNaN) || tail.some(Number.isNaN)) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const missing = 8 - head.length - tail.length;
  if (missing < 0) return null;
  return [...head, ...new Array<number>(missing).fill(0), ...tail];
}

function ipv4FromHextets(high: number, low: number): string {
  return [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.');
}

/** IPv4 address embedded in an IPv4-mapped (`::ffff:`) or IPv4-compatible (`::`) IPv6 literal. */
function embeddedIpv4(h: readonly number[]): string | undefined {
  if (h.length !== 8) return undefined;
  if (h.slice(0, 5).every((value) => value === 0) && (h[5] === 0xffff || h[5] === 0)) {
    return ipv4FromHextets(h[6]!, h[7]!);
  }
  return undefined;
}

function ipv6IsLoopback(h: readonly number[]): boolean {
  return h.length === 8 && h.slice(0, 7).every((value) => value === 0) && h[7] === 1;
}

function ipv6IsPrivateOrLinkLocal(h: readonly number[]): boolean {
  if (h.length !== 8) return false;
  if (h.every((value) => value === 0)) return true; // unspecified
  if ((h[0]! & 0xffc0) === 0xfe80) return true; // link-local fe80::/10
  if ((h[0]! & 0xfe00) === 0xfc00) return true; // unique-local fc00::/7
  const embedded = embeddedIpv4(h);
  return embedded !== undefined && isIpv4PrivateOrLinkLocal(embedded);
}

export function isLoopbackHost(hostname: string): boolean {
  const host = bareHost(hostname);
  if (host === 'localhost') return true;
  if (isIpv4(host)) return isIpv4Loopback(host);
  const hextets = ipv6Hextets(host);
  if (!hextets) return false;
  if (ipv6IsLoopback(hextets)) return true;
  const embedded = embeddedIpv4(hextets);
  return embedded !== undefined && isIpv4Loopback(embedded);
}

export function isPrivateOrLinkLocalHost(hostname: string): boolean {
  const host = bareHost(hostname);
  if (host.endsWith('.local') || host === '0.0.0.0') return true;
  if (isIpv4(host)) return isIpv4PrivateOrLinkLocal(host);
  const hextets = ipv6Hextets(host);
  return hextets !== null && ipv6IsPrivateOrLinkLocal(hextets);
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
