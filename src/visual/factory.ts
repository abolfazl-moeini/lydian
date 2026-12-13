import { BudgetLedger } from './budget.js';
import { MemoryVisionCache, SingleFlight, type VisionCache } from './cache.js';
import {
  VisionConfigError,
  readProviderApiKey,
  resolveProviderByProfileId,
  resolveProviderConfig,
  type OperatorVisionConfig,
  type ResolvedVisionProvider,
  type VisualGroundingManifest,
} from './config.js';
import { assertVisionExploratory, assertVisionForOnFailure, type ExecutionPolicy } from './policy.js';
import { HttpVisionProvider, type FetchFn, type VisionProvider } from './provider.js';
import type { ChainSelection } from './chain.js';

const TRANSIENT_TRIGGERS = ['429', '5xx', 'timeout', 'incomplete_response'];

export interface VisionProviderOverride { profileId: string; model?: string }

// Builds providers only after policy + manifest + operator permission checks.
// API keys are read last, inside this factory, and never passed to steps/world.
export function createVisionProvider(args: {
  policy: ExecutionPolicy;
  manifestVg: VisualGroundingManifest | undefined;
  operator: OperatorVisionConfig;
  role?: 'primary' | 'fallback';
  purpose?: 'audit' | 'on-failure';
  profileOverride?: VisionProviderOverride;
  env?: NodeJS.ProcessEnv;
  fetchFn?: FetchFn;
  cache?: VisionCache;
  budget?: BudgetLedger;
  flight?: SingleFlight;
}): { provider: VisionProvider; budget: BudgetLedger } {
  if (args.purpose === 'on-failure') assertVisionForOnFailure(args.policy);
  else assertVisionExploratory(args.policy); // strict/gate/spec: throws before any key read or request
  const vg = args.manifestVg;
  if (!vg?.enabled) throw new VisionConfigError('visual_grounding_disabled', 'visual_grounding.enabled is false or absent');
  const selection = selectChain(args, vg);
  // One ledger for the whole chain: the run cap is the lowest applicable cap,
  // never the head member's (a cheaper fallback profile must stay a ceiling).
  const budget = args.budget ?? new BudgetLedger({
    max_calls_per_run: Math.min(...selection.members.map((member) => member.limits.max_calls_per_run)),
    max_cost_microusd: Math.min(...selection.members.map((member) => member.limits.max_cost_microusd)),
  });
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
      modelOptions: resolved.modelOptions,
    });
  };

  // Link members back-to-front so each head falls through to the next on transient errors.
  let chainProvider: VisionProvider | undefined;
  for (let i = selection.members.length - 1; i >= 0; i -= 1) {
    const member = selection.members[i]!;
    try {
      chainProvider = build(member, chainProvider);
    } catch (error) {
      if (i > 0 && error instanceof VisionConfigError) continue; // unusable later member: skip it
      throw error;
    }
  }
  if (!chainProvider) throw new VisionConfigError('provider_not_selected', 'no usable vision provider in the chain');
  return { provider: chainProvider, budget };
}

function selectChain(
  args: {
    operator: OperatorVisionConfig;
    role?: 'primary' | 'fallback';
    profileOverride?: VisionProviderOverride;
  },
  vg: VisualGroundingManifest,
): ChainSelection {
  if (args.profileOverride) {
    const member = resolveProviderByProfileId(args.operator, args.profileOverride.profileId, {
      ...(args.profileOverride.model ? { model: args.profileOverride.model } : {}),
      ...(vg.limits ? { limits: vg.limits } : {}),
    });
    return { members: [member], source: 'override' };
  }
  const chainSelectors = vg.providers?.chain;
  if (chainSelectors && chainSelectors.length > 0) {
    const members = chainSelectors.map((selector, index) => {
      const profile = args.operator.profiles[selector.profile_id];
      if (!profile) throw new VisionConfigError('profile_missing', `operator profile "${selector.profile_id}" not found`);
      if (profile.provider !== selector.provider) {
        throw new VisionConfigError('provider_mismatch', `profile "${selector.profile_id}" is ${profile.provider}, manifest selects ${selector.provider}`);
      }
      return resolveProviderByProfileId(args.operator, selector.profile_id, {
        ...(selector.model ? { model: selector.model } : {}),
        ...(vg.limits ? { limits: vg.limits } : {}),
        role: index === 0 ? 'primary' : 'fallback',
      });
    });
    // trigger_on lives on the selector, not the operator profile: reattach it.
    return { members: members.map((member, index) => ({ ...member, triggerOn: chainSelectors[index]!.trigger_on?.map(String) ?? TRANSIENT_TRIGGERS })), source: 'manifest-chain' };
  }
  if (vg.providers?.primary) {
    const members = [resolveProviderConfig(vg, args.operator, 'primary')];
    if (vg.providers.fallback) {
      try {
        members.push(resolveProviderConfig(vg, args.operator, 'fallback'));
      } catch (error) {
        if (!(error instanceof VisionConfigError)) throw error;
      }
    }
    return { members, source: 'manifest-primary-fallback' };
  }
  const defaultChain = args.operator.default_chain ?? [];
  if (defaultChain.length > 0) {
    const members: ResolvedVisionProvider[] = [];
    for (const profileId of defaultChain) {
      if (!args.operator.profiles[profileId]) continue;
      members.push(resolveProviderByProfileId(args.operator, profileId, {
        ...(vg.limits ? { limits: vg.limits } : {}),
      }));
    }
    if (members.length === 0) throw new VisionConfigError('profile_missing', 'operator default_chain references no known profile');
    return { members: members.map((member) => ({ ...member, triggerOn: TRANSIENT_TRIGGERS })), source: 'operator-default-chain' };
  }
  // Preserve the historical error for a manifest with no providers at all.
  return { members: [resolveProviderConfig(vg, args.operator, args.role ?? 'primary')], source: 'manifest-primary-fallback' };
}
