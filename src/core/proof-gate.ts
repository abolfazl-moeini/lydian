export type ProofLayer = 'uiAfterReload' | 'networkClean' | 'apiMatches' | 'crossSessionMatches' | 'invariantsClean';
export type ProofMode = 'spec' | 'exploratory';
export type ProofInput = {
  uiAfterReload: boolean;
  networkClean: boolean;
  apiMatches: boolean;
  crossSessionMatches: boolean;
  /** Fifth layer: declared manifest invariants all hold. Absent = not declared. */
  invariantsClean?: boolean | undefined;
};
export interface ProofResult { passed: boolean; layers: Record<string, boolean>; failedLayers: ProofLayer[]; status: 'passed' | 'failed' }

export class ProofGate {
  verify(proof: ProofInput, mode: ProofMode, options: { requireInvariants?: boolean } = {}): ProofResult {
    const layers: Record<string, boolean> = {
      uiAfterReload: proof.uiAfterReload,
      networkClean: proof.networkClean,
      apiMatches: proof.apiMatches,
      crossSessionMatches: proof.crossSessionMatches,
    };
    if (proof.invariantsClean !== undefined || options.requireInvariants) {
      layers.invariantsClean = proof.invariantsClean === true;
    }
    const failedLayers = (Object.keys(layers) as ProofLayer[]).filter((layer) => !layers[layer]);
    const passed = failedLayers.length === 0;
    if (mode === 'spec' && !passed) return { passed: false, layers, failedLayers, status: 'failed' };
    return { passed, layers, failedLayers, status: passed ? 'passed' : 'failed' };
  }
}
