import { BudgetLedger } from './budget.js';
import { MemoryVisionCache, SingleFlight, type VisionCache } from './cache.js';
import {
  VisionConfigError,
  readProviderApiKey,
  resolveProviderConfig,
  type OperatorVisionConfig,
  type ResolvedVisionProvider,
  type VisualGroundingManifest,
} from './config.js';
import { assertVisionExploratory, type ExecutionPolicy } from './policy.js';
import { HttpVisionProvider, type FetchFn, type VisionProvider } from './provider.js';

// Builds providers only after policy + manifest + operator permission checks.
// API keys are read last, inside this factory, and never passed to steps/world.
export function createVisionProvider(args: {
  policy: ExecutionPolicy;
  manifestVg: VisualGroundingManifest | undefined;
  operator: OperatorVisionConfig;
  role?: 'primary' | 'fallback';
  env?: NodeJS.ProcessEnv;
  fetchFn?: FetchFn;
  cache?: VisionCache;
  budget?: BudgetLedger;
  flight?: SingleFlight;
}): { provider: VisionProvider; budget: BudgetLedger } {
  assertVisionExploratory(args.policy); // strict/gate/spec: throws before any key read or request
  const vg = args.manifestVg;
  if (!vg?.enabled) throw new VisionConfigError('visual_grounding_disabled', 'visual_grounding.enabled is false or absent');
  const role = args.role ?? 'primary';
  const primary = resolveProviderConfig(vg, args.operator, role);
  const budget = args.budget ?? new BudgetLedger(primary.limits);
  const cache = args.cache ?? new MemoryVisionCache();
  const flight = args.flight ?? new SingleFlight();

  const build = (resolved: ResolvedVisionProvider, fallback?: VisionProvider): HttpVisionProvider => {
    const isCloud = resolved.provider !== 'local';
    if (isCloud && !args.policy.allowCloudVision) {
      throw new VisionConfigError('cloud_not_allowed', `cloud vision requires the operator --allow-cloud-vision flag for ${resolved.provider}`);
    }
    if (isCloud && !vg.allow_cloud_vision) {
      throw new VisionConfigError('cloud_not_allowed', `manifest visual_grounding.allow_cloud_vision is false for ${resolved.provider}`);
    }
    const apiKey = readProviderApiKey(resolved, args.env);
    return new HttpVisionProvider({
      providerKind: resolved.provider,
      model: resolved.model,
      baseUrl: resolved.baseUrl,
      ...(apiKey ? { apiKey } : {}),
      limits: resolved.limits,
      rates: resolved.rates,
      budget,
      policy: args.policy,
      cache,
      flight,
      ...(fallback ? { fallback } : {}),
      ...(resolved.triggerOn.length ? { triggerOn: resolved.triggerOn } : {}),
      requireZdr: resolved.requireZdr,
      ...(resolved.routeProvider ? { routeProvider: resolved.routeProvider } : {}),
      ...(args.fetchFn ? { fetchFn: args.fetchFn } : {}),
    });
  };

  let fallbackProvider: VisionProvider | undefined;
  if (role === 'primary' && vg.providers?.fallback) {
    try {
      fallbackProvider = build(resolveProviderConfig(vg, args.operator, 'fallback'));
    } catch (error) {
      if (error instanceof VisionConfigError) fallbackProvider = undefined;
      else throw error;
    }
  }
  const provider = build(primary, fallbackProvider);
  return { provider, budget };
}
