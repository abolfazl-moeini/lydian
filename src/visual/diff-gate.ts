import { createHash } from 'node:crypto';

// Visual-diff gate: when the masked frame is (near-)identical to the approved
// baseline, the model must not be called at all.

export interface DiffGateInput {
  currentBytes: Uint8Array;
  baselineBytes: Uint8Array | null;
  /** Fraction of changed pixels that still counts as unchanged (default 0.001 = 0.1%). */
  thresholdRatio?: number;
}

export interface DiffGateDecision {
  callModel: boolean;
  reason: 'skipped_unchanged_baseline' | 'baseline_changed' | 'no_baseline';
  diffRatio: number;
}

export const DEFAULT_DIFF_THRESHOLD = 0.001;

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Fraction of differing pixels between two RGBA buffers (any channel differing counts). */
export function rgbaDiffRatio(a: Uint8Array, b: Uint8Array, width: number, height: number): number {
  const pixels = width * height;
  if (pixels <= 0 || a.length !== pixels * 4 || b.length !== pixels * 4) {
    throw new Error('rgba buffers must match width*height*4');
  }
  let changed = 0;
  for (let i = 0; i < pixels; i += 1) {
    const at = i * 4;
    if (a[at] !== b[at] || a[at + 1] !== b[at + 1] || a[at + 2] !== b[at + 2] || a[at + 3] !== b[at + 3]) changed += 1;
  }
  return changed / pixels;
}

/** Byte-level approximation used for encoded PNGs (same encoder → equal pixels ⇔ equal bytes). */
export function encodedFrameDiffRatio(a: Uint8Array, b: Uint8Array): number {
  if (a.length === b.length && sha256Hex(a) === sha256Hex(b)) return 0;
  const shared = Math.min(a.length, b.length);
  let differing = Math.abs(a.length - b.length);
  for (let i = 0; i < shared; i += 1) {
    if (a[i] !== b[i]) differing += 1;
  }
  return differing / Math.max(a.length, b.length, 1);
}

export function diffGate(input: DiffGateInput): DiffGateDecision {
  const threshold = input.thresholdRatio ?? DEFAULT_DIFF_THRESHOLD;
  if (!input.baselineBytes) return { callModel: true, reason: 'no_baseline', diffRatio: 1 };
  const diffRatio = encodedFrameDiffRatio(input.currentBytes, input.baselineBytes);
  if (diffRatio <= threshold) {
    return { callModel: false, reason: 'skipped_unchanged_baseline', diffRatio };
  }
  return { callModel: true, reason: 'baseline_changed', diffRatio };
}
