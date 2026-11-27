import type { RunStatus } from './status.js';

export type ResetHook = () => Promise<void>;
export type Reproduction = () => Promise<string | 'passed'>;
export interface ReconfirmResult { status: RunStatus; originalFingerprint: string; repeatedFingerprint?: string }

export async function reconfirmFailures(originalFingerprint: string, reset: ResetHook, reproduce: Reproduction): Promise<ReconfirmResult> {
  await reset();
  const repeatedFingerprint = await reproduce();
  if (repeatedFingerprint === originalFingerprint) return { status: 'confirmed_defect', originalFingerprint, repeatedFingerprint };
  return { status: 'inconclusive', originalFingerprint, ...(repeatedFingerprint === 'passed' ? {} : { repeatedFingerprint }) };
}
