import { Before, DataTable, Then, When } from '@cucumber/cucumber';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Rect, ViewportSize } from '../visual/geometry.js';
import {
  buildVisualAudit,
  clippingFinding,
  clutterFinding,
  gapFinding,
  modalAbsenceFinding,
  occlusionFinding,
  overlapFinding,
  type RuleFinding,
} from '../visual/rules.js';
import { assertVisionExploratory } from '../visual/policy.js';
import { assertCaptureAllowed, loadOperatorVisionConfig, VisionConfigError } from '../visual/config.js';
import { buildSanitizedFrame, FrameRejectedError } from '../visual/frame.js';
import type { VisionProvider } from '../visual/provider.js';
import { WebPlaywrightAdapter } from '../adapters/web-playwright.js';
import { OfficialStatusError } from '../core/errors.js';
import { normalizedBBoxToCss } from '../visual/geometry.js';
import { auditUxBoxes, type UxBox } from '../visual/ux-auditor.js';
import { DEFAULT_DIFF_THRESHOLD } from '../visual/diff-gate.js';
import { LydianWorld } from './world.js';

interface GeometryResult { found: boolean; rect: Rect | null; visible: boolean; viewport: ViewportSize }
interface HitTestResult { found: boolean; blocked: boolean; point: { x: number; y: number } | null }

function scenarioIdOf(world: LydianWorld): string {
  const cleaned = world.manifestSnapshot().project.replace(/[^A-Za-z0-9._-]/g, '-');
  return (/^[A-Za-z0-9]/.test(cleaned) ? cleaned : `project-${cleaned}`).slice(0, 64);
}

async function writeBlocking(world: LydianWorld, actor: string, target: string, viewport: ViewportSize, finding: RuleFinding): Promise<void> {
  await world.writeVisualAudit(`${actor}-visual`, buildVisualAudit({
    scenarioId: scenarioIdOf(world), ruleId: finding.rule_id, actor, target,
    viewport, source: 'dom', level: 'blocking', findings: [finding],
  }));
  if (finding.outcome === 'failed') {
    throw new OfficialStatusError('failed', `[${finding.rule_id}] ${finding.reason_code}`);
  }
}

async function geometry(world: LydianWorld, actor: string, target: string, selector: string): Promise<GeometryResult> {
  const adapter = world.adapter(target);
  const handle = world.session(actor, target);
  return (await adapter.queryState(handle, { type: 'geometry', selector })) as GeometryResult;
}

function prepare(world: LydianWorld, actor: string, target: string): void {
  const manifestTarget = world.manifestTarget(target);
  world.requireActor(actor, target);
  if (manifestTarget.type !== 'web') throw new OfficialStatusError('coverage_gap', `Target ${target} is type ${manifestTarget.type}, not web`);
}

Then('{word} visual rule {string} checks {string} is inside the viewport on {string}', async function (this: LydianWorld, actor: string, ruleId: string, selector: string, target: string) {
  await this.step(async () => {
    prepare(this, actor, target);
    const measured = await geometry(this, actor, target, selector);
    await writeBlocking(this, actor, target, measured.viewport, clippingFinding(ruleId, measured.found ? measured.rect : null, measured.viewport, 'blocking'));
  });
});

Then('{word} visual rule {string} checks {string} is clickable on {string}', async function (this: LydianWorld, actor: string, ruleId: string, selector: string, target: string) {
  await this.step(async () => {
    prepare(this, actor, target);
    this.lastVisualContext = { actor, target, label: selector, selector };
    const adapter = this.adapter(target);
    const handle = this.session(actor, target);
    const hit = (await adapter.queryState(handle, { type: 'hit-test', selector })) as HitTestResult;
    const measured = await geometry(this, actor, target, selector);
    const finding = hit.found ? occlusionFinding(ruleId, hit.blocked, 'blocking') : { ...occlusionFinding(ruleId, true, 'blocking'), reason_code: 'element_not_found' };
    await writeBlocking(this, actor, target, measured.viewport, finding);
  });
});

Then('{word} visual rule {string} checks no element {string} is visible on {string}', async function (this: LydianWorld, actor: string, ruleId: string, selector: string, target: string) {
  await this.step(async () => {
    prepare(this, actor, target);
    const measured = await geometry(this, actor, target, selector);
    await writeBlocking(this, actor, target, measured.viewport, modalAbsenceFinding(ruleId, measured.found && measured.visible, 'blocking'));
  });
});

Then('{word} visual rule {string} checks gap between {string} and {string} is at least {int} px on {string}', async function (this: LydianWorld, actor: string, ruleId: string, first: string, second: string, thresholdPx: number, target: string) {
  await this.step(async () => {
    prepare(this, actor, target);
    const a = await geometry(this, actor, target, first);
    const b = await geometry(this, actor, target, second);
    if (!a.found || !a.rect || !b.found || !b.rect) {
      await writeBlocking(this, actor, target, a.viewport, { rule_id: ruleId, kind: 'gap', metric: 'min_gap', value: 0, threshold: thresholdPx, unit: 'px', outcome: 'failed', reason_code: 'element_not_found' });
      return;
    }
    await writeBlocking(this, actor, target, a.viewport, gapFinding(ruleId, a.rect, b.rect, thresholdPx, 'blocking'));
  });
});

Then('{word} visual rule {string} checks overlap of {string} over {string} is at most {float} on {string}', async function (this: LydianWorld, actor: string, ruleId: string, targetSelector: string, otherSelector: string, threshold: number, target: string) {
  await this.step(async () => {
    prepare(this, actor, target);
    const t = await geometry(this, actor, target, targetSelector);
    const o = await geometry(this, actor, target, otherSelector);
    if (!t.found || !t.rect || !o.found || !o.rect) {
      await writeBlocking(this, actor, target, t.viewport, { rule_id: ruleId, kind: 'overlap', metric: 'overlap_ratio', value: 1, threshold, unit: 'ratio', outcome: 'failed', reason_code: 'element_not_found' });
      return;
    }
    await writeBlocking(this, actor, target, t.viewport, overlapFinding(ruleId, t.rect, o.rect, threshold, 'blocking'));
  });
});

Then('{word} visual rule {string} checks clutter of {string} is at most {float} on {string}', async function (this: LydianWorld, actor: string, ruleId: string, selectorsCsv: string, threshold: number, target: string) {
  await this.step(async () => {
    prepare(this, actor, target);
    const selectors = selectorsCsv.split(',').map((s) => s.trim()).filter(Boolean);
    const adapter = this.adapter(target);
    const handle = this.session(actor, target);
    const regions = (await adapter.queryState(handle, { type: 'regions', selectors })) as Array<GeometryResult & { selector: string }>;
    const viewport = regions[0]?.viewport ?? { width: 1280, height: 720 };
    const rects = regions.flatMap((item) => (item.found && item.rect ? [item.rect] : []));
    await writeBlocking(this, actor, target, viewport, clutterFinding(ruleId, rects, viewport.height, threshold, 'blocking'));
  });
});

// Stable question id for free-form (e.g. Persian) labels: distinct labels never
// collapse to one id, and the same label always maps to the same id in a run.
export function questionIdForLabel(label: string): string {
  return `q-${createHash('sha256').update(label).digest('hex').slice(0, 8)}`;
}

Before(function (this: LydianWorld, event: { pickle: { tags: ReadonlyArray<{ name: string }> } }) {
  this.visualTagged = event.pickle.tags?.some((tag) => tag.name === '@visual') ?? false;
});

interface AdvisoryQuestion { id: string; label: string; role?: string }

/**
 * Advisory-only vision audit shared by single-label, crop and batch steps.
 * In strict/spec/gate the policy gate throws coverage_gap before any capture,
 * key read or model request; in exploratory runs findings are recorded as
 * advisory and never change the verdict. With --visual-on-diff, an unchanged
 * frame vs the operator-selected baseline skips the model.
 */
async function runAdvisoryAudit(
  world: LydianWorld,
  args: { actor: string; target: string; ruleId: string; questions: AdvisoryQuestion[]; cropSelector?: string },
): Promise<void> {
  const { actor, target, ruleId, questions } = args;
  const policy = world.executionPolicy();
  assertVisionExploratory(policy);
  prepare(world, actor, target);
  const stepId = `${actor}-visual`;
  const fallbackViewport: ViewportSize = { width: 1280, height: 720 };
  const adapter = world.adapter(target);
  const handle = world.session(actor, target);
  const writeAdvisory = async (viewport: ViewportSize, findings: RuleFinding[]) => {
    await world.writeVisualAudit(stepId, buildVisualAudit({
      scenarioId: scenarioIdOf(world), ruleId, actor, target, viewport,
      source: 'vision', level: 'advisory', findings,
    }));
  };
  const inconclusive = async (viewport: ViewportSize, reasonCode: string) => {
    await writeAdvisory(viewport, [{ rule_id: ruleId, kind: 'vision-locate', metric: 'located', value: 0, outcome: 'advisory', reason_code: reasonCode }]);
  };
  if (questions.length === 0 || questions.length > 8) { await inconclusive(fallbackViewport, 'batch_too_large'); return; }
  if (questions.some((q) => /(@|https?:\/\/)/.test(q.label) || q.label.length > 80)) { await inconclusive(fallbackViewport, 'label_rejected'); return; }
  if (!(adapter instanceof WebPlaywrightAdapter)) { await inconclusive(fallbackViewport, 'unsupported_target'); return; }

  const manifest = world.manifestSnapshot();
  let operator;
  let captureProfile;
  try {
    operator = await loadOperatorVisionConfig();
    captureProfile = assertCaptureAllowed(manifest.visual_grounding, operator, target);
  } catch (error) {
    await inconclusive(fallbackViewport, error instanceof VisionConfigError ? error.code.replace(/[^a-z0-9_]/g, '_') : 'config_invalid');
    return;
  }
  const frameInfo = (await adapter.queryState(handle, { type: 'visual-frame-info' })) as {
    origin: string; path: string; viewport: ViewportSize;
  };
  const viewport = frameInfo.viewport;
  const approvedOrigin = new URL(captureProfile.origin).origin;
  if (frameInfo.origin !== approvedOrigin || !frameInfo.path.startsWith(captureProfile.path_prefix ?? '/')) {
    await inconclusive(viewport, 'origin_not_approved');
    return;
  }
  let crop: Rect = { x: 0, y: 0, width: viewport.width, height: viewport.height };
  if (args.cropSelector) {
    const measured = await geometry(world, actor, target, args.cropSelector);
    if (!measured.found || !measured.rect) { await inconclusive(viewport, 'element_not_found'); return; }
    const x1 = Math.max(0, measured.rect.x); const y1 = Math.max(0, measured.rect.y);
    const x2 = Math.min(viewport.width, measured.rect.x + measured.rect.width);
    const y2 = Math.min(viewport.height, measured.rect.y + measured.rect.height);
    if (x2 <= x1 || y2 <= y1) { await inconclusive(viewport, 'element_not_found'); return; }
    crop = { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
  } else if (Math.max(viewport.width, viewport.height) > 1280 && !captureProfile.allow_full_viewport) {
    await inconclusive(viewport, 'frame_too_large');
    return;
  }
  const canvasUnmask = world.visualTagged && captureProfile.allow_canvas_regions?.length
    ? captureProfile.allow_canvas_regions
    : undefined;
  let frame;
  try {
    const capture = await adapter.captureVisualFrame(handle, {
      expectedLocation: frameInfo,
      crop,
      ...(captureProfile.sensitive_selectors ? { sensitiveSelectors: captureProfile.sensitive_selectors } : {}),
      ...(!captureProfile.allow_full_viewport ? { keepSelectors: captureProfile.keep_selectors ?? [] } : {}),
      ...(canvasUnmask ? { unmaskSelectors: canvasUnmask } : {}),
    });
    frame = buildSanitizedFrame({ pngBytes: capture.png, viewport, crop, questions });
  } catch (error) {
    await inconclusive(viewport, error instanceof FrameRejectedError ? error.code.replace(/[^a-z0-9_]/g, '_') : 'frame_unstable');
    return;
  }
  await world.writeMaskedPng(stepId, frame.bytes).catch(() => {});
  if (policy.visualOnDiff) {
    if (!policy.visualBaseline) { await inconclusive(viewport, 'baseline_missing'); return; }
    try {
      const baseline = await readFile(policy.visualBaseline);
      const ratio = await adapter.compareVisualBaseline(handle, frame.bytes, baseline);
      if (ratio <= DEFAULT_DIFF_THRESHOLD) {
        await writeAdvisory(viewport, [{ rule_id: ruleId, kind: 'vision-locate', metric: 'changed_pixels', value: ratio, outcome: 'advisory', reason_code: 'skipped_unchanged_baseline' }]);
        return;
      }
    } catch {
      await inconclusive(viewport, 'baseline_invalid');
      return;
    }
  }
  let provider: VisionProvider;
  try {
    provider = world.visionProvider(operator, 'audit');
  } catch (error) {
    await inconclusive(viewport, error instanceof VisionConfigError ? error.code.replace(/[^a-z0-9_]/g, '_') : 'config_invalid');
    return;
  }
  const outcome = await provider.locateBatch(frame, questions, {
    project: manifest.project, environment: target, actor, target,
  });
  if (outcome.status !== 'ok') {
    await inconclusive(viewport, outcome.reasonCode.replace(/[^a-z0-9_]/g, '_').slice(0, 32));
    return;
  }
  const findings: RuleFinding[] = outcome.results.map((result) => ({
    rule_id: ruleId,
    kind: 'vision-locate' as const,
    metric: 'located',
    value: result.status === 'found' ? 1 : 0,
    outcome: 'advisory' as const,
    reason_code: result.status === 'found' ? 'located' : result.status,
    ...(result.status === 'found' ? { bbox: [result.bbox[0], result.bbox[1], result.bbox[2], result.bbox[3]] as [number, number, number, number] } : {}),
  }));
  const roleById = new Map(questions.map((q) => [q.id, q.role ?? '']));
  const boxes: UxBox[] = outcome.results.map((result) => ({
    id: result.id,
    role: roleById.get(result.id) ?? '',
    rect: result.status === 'found' ? normalizedBBoxToCss(result.bbox, { width: frame.width, height: frame.height }, crop) : null,
    status: result.status,
  }));
  if (boxes.some((box) => box.role)) {
    findings.push(...auditUxBoxes({ boxes, viewport, ruleId, level: 'advisory' }));
  }
  await writeAdvisory(viewport, findings);
}

When('{word} records advisory vision audit rule {string} for label {string} on {string}', async function (this: LydianWorld, actor: string, ruleId: string, label: string, target: string) {
  await this.step(async () => {
    this.lastVisualContext = { actor, target, label };
    await runAdvisoryAudit(this, { actor, target, ruleId, questions: [{ id: questionIdForLabel(label), label }] });
  });
});

When('{word} records advisory vision audit rule {string} for label {string} on {string} cropped to {string}', async function (this: LydianWorld, actor: string, ruleId: string, label: string, target: string, cropSelector: string) {
  await this.step(async () => {
    this.lastVisualContext = { actor, target, label, selector: cropSelector };
    await runAdvisoryAudit(this, { actor, target, ruleId, questions: [{ id: questionIdForLabel(label), label }], cropSelector });
  });
});

When('{word} records advisory vision batch audit rule {string} on {string}', async function (this: LydianWorld, actor: string, ruleId: string, target: string, table: DataTable) {
  await this.step(async () => {
    const rows = table.raw().map((row) => row.map((cell) => cell.trim()));
    const header = (rows[0] ?? []).map((cell) => cell.toLowerCase());
    const idIndex = header.indexOf('id');
    const roleIndex = header.indexOf('role');
    const labelIndex = header.indexOf('label');
    const questions: AdvisoryQuestion[] = rows.slice(1)
      .filter((row) => row.some((cell) => cell.length > 0))
      .map((row) => {
        const label = labelIndex >= 0 ? (row[labelIndex] ?? '') : '';
        const explicitId = idIndex >= 0 ? (row[idIndex] ?? '') : '';
        const role = roleIndex >= 0 ? (row[roleIndex] ?? '') : '';
        return {
          id: explicitId || questionIdForLabel(label),
          label,
          ...(role ? { role } : {}),
        };
      });
    const primaryLabel = questions.find((q) => q.role === 'primary_cta')?.label;
    this.lastVisualContext = { actor, target, label: primaryLabel ?? questions[0]?.label ?? 'primary button' };
    await runAdvisoryAudit(this, { actor, target, ruleId, questions });
  });
});
