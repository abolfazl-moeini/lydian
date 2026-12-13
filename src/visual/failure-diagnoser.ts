import { isClipped, overlapRatio, type Rect, type ViewportSize } from './geometry.js';

// Deterministic on-failure classification from vision boxes + DOM hit-test.
// The model only localizes; the cause is decided by geometry here.

export type FailureCause =
  | 'occluded_by_overlay'
  | 'outside_viewport_or_clipped'
  | 'target_not_rendered'
  | 'rendered_unactionable'
  | 'unknown';

export interface FailureDiagnosisInput {
  targetStatus: 'found' | 'not_found' | 'uncertain';
  targetRect?: Rect | null;
  viewport: ViewportSize;
  /** Blocker boxes (modal/popup/banner) found in the same frame. */
  blockers: Array<{ id: string; rect: Rect | null; status: 'found' | 'not_found' | 'uncertain' }>;
  /** Deterministic DOM hit-test result for the target selector, when available. */
  hitTestBlocked?: boolean;
  errorBannerSeen?: boolean;
  overlapThreshold?: number;
}

export interface FailureDiagnosis {
  cause: FailureCause;
  reason_code: string;
  overlappingBlockerId?: string;
  errorBannerSeen: boolean;
}

export const FAILURE_BLOCKER_QUESTIONS = [
  { id: 'blocking_modal', label: 'blocking modal dialog' },
  { id: 'floating_popup_or_cookie', label: 'floating popup or cookie banner' },
  { id: 'error_alert_banner', label: 'error alert banner' },
] as const;

export function classifyFailureDiagnosis(input: FailureDiagnosisInput): FailureDiagnosis {
  const threshold = input.overlapThreshold ?? 0.1;
  const errorBannerSeen = Boolean(input.errorBannerSeen);
  if (input.targetStatus === 'not_found') {
    return { cause: 'target_not_rendered', reason_code: 'target_not_rendered', errorBannerSeen };
  }
  if (input.targetStatus !== 'found' || !input.targetRect) {
    return { cause: 'unknown', reason_code: 'target_uncertain', errorBannerSeen };
  }
  const target = input.targetRect;
  let overlappingBlockerId: string | undefined;
  let worstOverlap = 0;
  for (const blocker of input.blockers) {
    if (blocker.status !== 'found' || !blocker.rect) continue;
    const ratio = overlapRatio(target, blocker.rect);
    if (ratio > worstOverlap) {
      worstOverlap = ratio;
      overlappingBlockerId = blocker.id;
    }
  }
  if (worstOverlap > threshold || input.hitTestBlocked === true) {
    return {
      cause: 'occluded_by_overlay',
      reason_code: 'occluded_by_overlay',
      errorBannerSeen,
      ...(overlappingBlockerId ? { overlappingBlockerId } : {}),
    };
  }
  if (isClipped(target, input.viewport)) {
    return { cause: 'outside_viewport_or_clipped', reason_code: 'outside_viewport_or_clipped', errorBannerSeen };
  }
  return { cause: 'rendered_unactionable', reason_code: 'rendered_unactionable', errorBannerSeen };
}
