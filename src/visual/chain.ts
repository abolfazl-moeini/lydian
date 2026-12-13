import type { ResolvedVisionProvider } from './config.js';

// Ordered provider chain assembly. Member selection is the factory's job; this
// module only decides precedence: explicit CLI profile override > manifest
// chain > manifest primary/fallback > operator default_chain.
export interface ChainSelection {
  members: ResolvedVisionProvider[];
  source: 'override' | 'manifest-chain' | 'manifest-primary-fallback' | 'operator-default-chain';
}

export function firstChainMember(selection: ChainSelection): ResolvedVisionProvider {
  const first = selection.members[0];
  if (!first) throw new Error('provider chain is empty');
  return first;
}
