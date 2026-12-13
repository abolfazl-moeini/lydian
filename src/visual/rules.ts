import { z } from 'zod';
import {
  assertValidRect,
  clutterRatio,
  isClipped,
  iou,
  minGap,
  overlapRatio,
  validateNormalizedBBox,
  type Rect,
  type ViewportSize,
} from './geometry.js';

// Deterministic rule findings + the versioned visual-audit.json evidence contract.
// A finding outcome is decided here from measurements + approved thresholds only;
// model output can never produce a 'failed' finding.

export type FindingKind = 'clipping' | 'occlusion' | 'modal-absence' | 'gap' | 'overlap' | 'clutter' | 'vision-locate' | 'primary-cta-hierarchy' | 'tiny-target' | 'failure-diagnosis';
export type FindingOutcome = 'passed' | 'failed' | 'advisory';

export interface RuleFinding {
  rule_id: string;
  kind: FindingKind;
  metric: string;
  value: number;
  threshold?: number;
  unit?: string;
  outcome: FindingOutcome;
  reason_code: string;
  bbox?: [number, number, number, number];
}

const idPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const finiteNumber = z.number().finite();

export const VisualAuditFindingSchema = z.object({
  rule_id: z.string().regex(idPattern),
  kind: z.enum(['clipping', 'occlusion', 'modal-absence', 'gap', 'overlap', 'clutter', 'vision-locate', 'primary-cta-hierarchy', 'tiny-target', 'failure-diagnosis']),
  metric: z.string().min(1).max(64),
  value: finiteNumber,
  threshold: finiteNumber.optional(),
  unit: z.string().max(16).optional(),
  outcome: z.enum(['passed', 'failed', 'advisory']),
  reason_code: z.string().regex(/^[a-z][a-z0-9_]*$/),
  bbox: z.array(z.number()).length(4).optional(),
}).strict().superRefine((finding, ctx) => {
  if (finding.bbox) {
    try { validateNormalizedBBox(finding.bbox); } catch {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'bbox must be a valid normalized box' });
    }
  }
});

export const VisualAuditSchema = z.object({
  schema_version: z.literal(1),
  scenario_id: z.string().regex(idPattern),
  rule_id: z.string().regex(idPattern),
  feature_line: z.number().int().positive().optional(),
  actor: z.string().regex(idPattern),
  target: z.string().regex(idPattern),
  viewport: z.object({ width: z.number().positive().finite(), height: z.number().positive().finite() }).strict(),
  breakpoint: z.string().max(64).optional(),
  source: z.enum(['dom', 'baseline', 'vision']),
  level: z.enum(['blocking', 'advisory']),
  findings: z.array(VisualAuditFindingSchema).min(1).max(64),
}).strict();

export type VisualAudit = z.infer<typeof VisualAuditSchema>;
export type VisualAuditFinding = z.infer<typeof VisualAuditFindingSchema>;

export function parseVisualAudit(value: unknown): VisualAudit {
  return VisualAuditSchema.parse(value);
}

export function clippingFinding(ruleId: string, rect: Rect | null, viewport: ViewportSize, level: 'blocking' | 'advisory'): RuleFinding {
  if (!rect) return { rule_id: ruleId, kind: 'clipping', metric: 'inside_viewport', value: 0, outcome: level === 'blocking' ? 'failed' : 'advisory', reason_code: 'element_not_found' };
  const clipped = isClipped(rect, viewport);
  return {
    rule_id: ruleId, kind: 'clipping', metric: 'inside_viewport', value: clipped ? 1 : 0,
    outcome: clipped ? (level === 'blocking' ? 'failed' : 'advisory') : 'passed',
    reason_code: clipped ? 'element_clipped' : 'inside_viewport',
  };
}

export function occlusionFinding(ruleId: string, blocked: boolean, level: 'blocking' | 'advisory'): RuleFinding {
  return {
    rule_id: ruleId, kind: 'occlusion', metric: 'hit_test_blocked', value: blocked ? 1 : 0,
    outcome: blocked ? (level === 'blocking' ? 'failed' : 'advisory') : 'passed',
    reason_code: blocked ? 'element_occluded' : 'hit_test_clear',
  };
}

export function modalAbsenceFinding(ruleId: string, visible: boolean, level: 'blocking' | 'advisory'): RuleFinding {
  return {
    rule_id: ruleId, kind: 'modal-absence', metric: 'modal_visible', value: visible ? 1 : 0,
    outcome: visible ? (level === 'blocking' ? 'failed' : 'advisory') : 'passed',
    reason_code: visible ? 'modal_present' : 'modal_absent',
  };
}

export function gapFinding(ruleId: string, a: Rect, b: Rect, thresholdPx: number, level: 'blocking' | 'advisory'): RuleFinding {
  assertValidRect(a, 'a'); assertValidRect(b, 'b');
  const value = minGap(a, b);
  const violated = value < thresholdPx;
  return {
    rule_id: ruleId, kind: 'gap', metric: 'min_gap', value, threshold: thresholdPx, unit: 'px',
    outcome: violated ? (level === 'blocking' ? 'failed' : 'advisory') : 'passed',
    reason_code: violated ? 'gap_below_minimum' : 'gap_ok',
  };
}

export function overlapFinding(ruleId: string, target: Rect, other: Rect, thresholdRatio: number, level: 'blocking' | 'advisory'): RuleFinding {
  const value = overlapRatio(target, other);
  const violated = value > thresholdRatio;
  return {
    rule_id: ruleId, kind: 'overlap', metric: 'overlap_ratio', value, threshold: thresholdRatio, unit: 'ratio',
    outcome: violated ? (level === 'blocking' ? 'failed' : 'advisory') : 'passed',
    reason_code: violated ? 'overlap_above_maximum' : 'overlap_ok',
  };
}

export function clutterFinding(ruleId: string, rects: readonly Rect[], viewportHeight: number, thresholdRatio: number, level: 'blocking' | 'advisory'): RuleFinding {
  const value = clutterRatio(rects, viewportHeight);
  const violated = value > thresholdRatio;
  return {
    rule_id: ruleId, kind: 'clutter', metric: 'clutter_ratio', value, threshold: thresholdRatio, unit: 'ratio',
    outcome: violated ? (level === 'blocking' ? 'failed' : 'advisory') : 'passed',
    reason_code: violated ? 'clutter_above_maximum' : 'clutter_ok',
  };
}

export function iouPair(a: Rect, b: Rect): number {
  return iou(a, b);
}

export function buildVisualAudit(args: {
  scenarioId: string;
  ruleId: string;
  actor: string;
  target: string;
  viewport: ViewportSize;
  source: VisualAudit['source'];
  level: VisualAudit['level'];
  findings: RuleFinding[];
  featureLine?: number;
  breakpoint?: string;
}): VisualAudit {
  return parseVisualAudit({
    schema_version: 1,
    scenario_id: args.scenarioId,
    rule_id: args.ruleId,
    ...(args.featureLine ? { feature_line: args.featureLine } : {}),
    actor: args.actor,
    target: args.target,
    viewport: args.viewport,
    ...(args.breakpoint ? { breakpoint: args.breakpoint } : {}),
    source: args.source,
    level: args.level,
    findings: args.findings,
  });
}
