import { describe, expect, it } from 'vitest';
import { ProofGate } from '../../src/core/proof-gate.js';

describe('ProofGate', () => {
  it('requires all four independent proof layers in specification mode', () => {
    const gate = new ProofGate();
    const proof = { uiAfterReload: true, networkClean: true, apiMatches: true, crossSessionMatches: true };
    expect(gate.verify(proof, 'spec').passed).toBe(true);
    for (const layer of Object.keys(proof) as (keyof typeof proof)[]) {
      expect(gate.verify({ ...proof, [layer]: false }, 'spec').passed).toBe(false);
    }
  });
});
