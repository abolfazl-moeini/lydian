import {
  clutterRatio,
  intersectionArea,
  isClipped,
  minGap,
  overlapRatio,
  rectArea,
  type Rect,
  type ViewportSize,
} from './geometry.js';
import type { RuleFinding } from './rules.js';
import { modalAbsenceFinding } from './rules.js';

// 100% deterministic UX math over CSS-px boxes (from DOM geometry or vision
// boxes mapped back to the viewport). The model only localizes; all judgement
// (overlap, clutter, CTA hierarchy, tiny targets, clipping) happens here.

export type UxRole =
  | 'banner' | 'popup' | 'widget' | 'primary_cta' | 'secondary_cta' | 'button' | 'card' | 'icon' | 'absent_modal' | string;

export interface UxBox { id: string; role: UxRole; rect: Rect | null; status?: 'found' | 'not_found' | 'uncertain' }

export interface UxThresholds {
  clutterMaxRatio?: number;
  tinyTargetMinPx?: number;
  overlapMaxRatio?: number;
  touchingWarnPx?: number;
  ctaAreaRatioMin?: number;
}

const FOREGROUND_ROLES = new Set(['popup', 'widget', 'banner']);
const CONTENT_ROLES = new Set(['primary_cta', 'secondary_cta', 'button', 'card', 'icon']);

function finding(
  ruleId: string,
  kind: RuleFinding['kind'],
  metric: string,
  value: number,
  outcome: RuleFinding['outcome'],
  reasonCode: string,
  extra: { threshold?: number; unit?: string } = {},
): RuleFinding {
  return { rule_id: ruleId, kind, metric, value, outcome, reason_code: reasonCode, ...extra };
}

export function auditClutter(
  ruleId: string,
  boxes: readonly UxBox[],
  viewport: ViewportSize,
  thresholds: UxThresholds = {},
  level: 'advisory' | 'blocking' = 'advisory',
): RuleFinding {
  const maxRatio = thresholds.clutterMaxRatio ?? 0.4;
  const banners = boxes.filter((box) => box.role === 'banner' && box.rect).map((box) => box.rect!);
  const value = banners.length ? clutterRatio(banners, viewport.height) : 0;
  const violated = value > maxRatio;
  return finding(ruleId, 'clutter', 'clutter_ratio', value,
    violated ? (level === 'blocking' ? 'failed' : 'advisory') : 'passed',
    violated ? 'clutter_above_maximum' : 'clutter_ok',
    { threshold: maxRatio, unit: 'ratio' });
}

export function auditOverlapPair(
  ruleId: string,
  target: Rect,
  other: Rect,
  thresholds: UxThresholds = {},
  level: 'advisory' | 'blocking' = 'advisory',
): RuleFinding[] {
  const maxRatio = thresholds.overlapMaxRatio ?? 0;
  const findings: RuleFinding[] = [];
  const ratio = overlapRatio(target, other);
  const overlapViolated = ratio > maxRatio;
  findings.push(finding(ruleId, 'overlap', 'overlap_ratio', ratio,
    overlapViolated ? (level === 'blocking' ? 'failed' : 'advisory') : 'passed',
    overlapViolated ? 'overlap_above_maximum' : 'overlap_ok',
    { threshold: maxRatio, unit: 'ratio' }));
  const gapPx = thresholds.touchingWarnPx ?? 4;
  if (intersectionArea(target, other) === 0) {
    const gap = minGap(target, other);
    if (gap < gapPx) {
      findings.push(finding(ruleId, 'gap', 'min_gap', gap,
        level === 'blocking' ? 'failed' : 'advisory', 'gap_below_minimum',
        { threshold: gapPx, unit: 'px' }));
    }
  }
  return findings;
}

export function auditPrimaryCtaHierarchy(
  ruleId: string,
  primary: Rect,
  secondaries: readonly Rect[],
  blockers: readonly Rect[],
  viewport: ViewportSize,
  thresholds: UxThresholds = {},
  level: 'advisory' | 'blocking' = 'advisory',
): RuleFinding[] {
  const findings: RuleFinding[] = [];
  const clipped = isClipped(primary, viewport);
  findings.push(finding(ruleId, 'clipping', 'inside_viewport', clipped ? 1 : 0,
    clipped ? (level === 'blocking' ? 'failed' : 'advisory') : 'passed',
    clipped ? 'element_clipped' : 'inside_viewport'));
  const minRatio = thresholds.ctaAreaRatioMin ?? 1.0;
  const largestSecondary = secondaries.reduce((max, rect) => Math.max(max, rectArea(rect)), 0);
  const areaRatio = largestSecondary > 0 ? rectArea(primary) / largestSecondary : Number.POSITIVE_INFINITY;
  const hierarchyViolated = areaRatio < minRatio;
  findings.push(finding(ruleId, 'primary-cta-hierarchy', 'cta_area_ratio', Number.isFinite(areaRatio) ? areaRatio : 999,
    hierarchyViolated ? (level === 'blocking' ? 'failed' : 'advisory') : 'passed',
    hierarchyViolated ? 'primary_cta_smaller_than_secondary' : 'cta_hierarchy_ok',
    { threshold: minRatio, unit: 'ratio' }));
  for (const blocker of blockers) {
    findings.push(...auditOverlapPair(ruleId, primary, blocker, thresholds, level));
  }
  return findings;
}

export function auditTinyTarget(
  ruleId: string,
  rect: Rect,
  thresholds: UxThresholds = {},
  level: 'advisory' | 'blocking' = 'advisory',
): RuleFinding {
  const minPx = thresholds.tinyTargetMinPx ?? 24;
  const value = Math.min(rect.width, rect.height);
  const violated = value < minPx;
  return finding(ruleId, 'tiny-target', 'target_min_side', value,
    violated ? (level === 'blocking' ? 'failed' : 'advisory') : 'passed',
    violated ? 'tiny_target_below_minimum' : 'target_size_ok',
    { threshold: minPx, unit: 'px' });
}

export function auditUxBoxes(args: {
  boxes: readonly UxBox[];
  viewport: ViewportSize;
  ruleId: string;
  thresholds?: UxThresholds;
  level?: 'advisory' | 'blocking';
}): RuleFinding[] {
  const { boxes, viewport, ruleId } = args;
  const thresholds = args.thresholds ?? {};
  const level = args.level ?? 'advisory';
  const findings: RuleFinding[] = [auditClutter(ruleId, boxes, viewport, thresholds, level)];

  for (const box of boxes) {
    if (box.role !== 'absent_modal') continue;
    // A modal that was asked to be absent but is rendered is a finding, not a pass.
    if (box.status === 'uncertain') {
      findings.push(finding(ruleId, 'modal-absence', 'modal_visible', 0, 'advisory', 'modal_presence_uncertain'));
      continue;
    }
    findings.push(modalAbsenceFinding(ruleId, box.rect !== null && box.status !== 'not_found', level));
  }

  const found = boxes.filter((box) => box.rect !== null && box.status !== 'not_found');
  for (const box of found) {
    if (isClipped(box.rect!, viewport)) {
      findings.push(finding(ruleId, 'clipping', 'inside_viewport', 1,
        level === 'blocking' ? 'failed' : 'advisory', 'element_clipped'));
    }
    if (box.role === 'icon' || box.role === 'button') {
      findings.push(auditTinyTarget(ruleId, box.rect!, thresholds, level));
    }
  }

  const blockers = found.filter((box) => FOREGROUND_ROLES.has(box.role));
  const contents = found.filter((box) => CONTENT_ROLES.has(box.role));
  for (const content of contents) {
    for (const blocker of blockers) {
      if (minGap(content.rect!, blocker.rect!) < (thresholds.touchingWarnPx ?? 4)
          || intersectionArea(content.rect!, blocker.rect!) > 0) {
        findings.push(...auditOverlapPair(ruleId, content.rect!, blocker.rect!, thresholds, level));
      }
    }
  }

  const primary = found.find((box) => box.role === 'primary_cta');
  if (primary) {
    const secondaries = found.filter((box) => box.role === 'secondary_cta').map((box) => box.rect!);
    const blockerRects = blockers.map((box) => box.rect!);
    findings.push(...auditPrimaryCtaHierarchy(ruleId, primary.rect!, secondaries, blockerRects, viewport, thresholds, level));
  }
  return findings;
}
