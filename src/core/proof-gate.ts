export type ProofLayer = 'uiAfterReload' | 'networkClean' | 'apiMatches' | 'crossSessionMatches';
export type ProofMode = 'spec' | 'exploratory';
export type ProofInput = Record<ProofLayer, boolean>;
export interface ProofResult { passed: boolean; layers: Record<ProofLayer, boolean>; failedLayers: ProofLayer[]; status: 'passed' | 'failed' }

export class ProofGate {
  verify(proof: ProofInput, mode: ProofMode): ProofResult {
    const layers: Record<ProofLayer, boolean> = {
      uiAfterReload: proof.uiAfterReload,
      networkClean: proof.networkClean,
      apiMatches: proof.apiMatches,
      crossSessionMatches: proof.crossSessionMatches,
    };
    const failedLayers = (Object.keys(layers) as ProofLayer[]).filter((layer) => !layers[layer]);
    const passed = failedLayers.length === 0;
    if (mode === 'spec' && !passed) return { passed: false, layers, failedLayers, status: 'failed' };
    return { passed, layers, failedLayers, status: passed ? 'passed' : 'failed' };
  }
}
