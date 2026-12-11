import { Then, When } from '@cucumber/cucumber';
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
import { assertCaptureAllowed, loadOperatorVisionConfig, VisionConfigError, type OperatorVisionConfig, type VisualGroundingManifest } from '../visual/config.js';
import { buildSanitizedFrame, FrameRejectedError } from '../visual/frame.js';
import { createVisionProvider } from '../visual/factory.js';
import type { VisionProvider } from '../visual/provider.js';
import { WebPlaywrightAdapter } from '../adapters/web-playwright.js';
import { OfficialStatusError } from '../core/errors.js';
import { LydianWorld } from './world.js';

// One provider (budget, cache, single-flight) per World/run: caps such as
// max_calls_per_run are per run, not per step.
const visionProviders = new WeakMap<LydianWorld, VisionProvider>();

function sharedVisionProvider(
  world: LydianWorld,
  policy: ReturnType<LydianWorld['executionPolicy']>,
  manifestVg: VisualGroundingManifest | undefined,
  operator: OperatorVisionConfig,
): VisionProvider {
  const existing = visionProviders.get(world);
  if (existing) return existing;
  const { provider } = createVisionProvider({ policy, manifestVg, operator });
  visionProviders.set(world, provider);
  return provider;
}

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

// Advisory-only vision audit. In strict/spec/gate and direct-Cucumber runs the
// policy gate throws coverage_gap before any capture, key read or model request;
// in exploratory runs findings are recorded as advisory and never change the verdict.
When('{word} records advisory vision audit rule {string} for label {string} on {string}', async function (this: LydianWorld, actor: string, ruleId: string, label: string, target: string) {
  await this.step(async () => {
    const policy = this.executionPolicy();
    assertVisionExploratory(policy);
    prepare(this, actor, target);
    const stepId = `${actor}-visual`;
    const questionId = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'target';
    const writeAdvisory = async (viewport: ViewportSize, findings: RuleFinding[]) => {
      await this.writeVisualAudit(stepId, buildVisualAudit({
        scenarioId: scenarioIdOf(this), ruleId, actor, target, viewport,
        source: 'vision', level: 'advisory', findings,
      }));
    };
    const inconclusive = async (viewport: ViewportSize, reasonCode: string) => {
      await writeAdvisory(viewport, [{ rule_id: ruleId, kind: 'vision-locate', metric: 'located', value: 0, outcome: 'advisory', reason_code: reasonCode }]);
    };
    const adapter = this.adapter(target);
    const handle = this.session(actor, target);
    const fallbackViewport: ViewportSize = { width: 1280, height: 720 };
    if (/(@|https?:\/\/)/.test(label) || label.length > 80) { await inconclusive(fallbackViewport, 'label_rejected'); return; }
    if (!(adapter instanceof WebPlaywrightAdapter)) { await inconclusive(fallbackViewport, 'unsupported_target'); return; }

    const manifest = this.manifestSnapshot();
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
    if (Math.max(viewport.width, viewport.height) > 1280 && !captureProfile.allow_full_viewport) {
      await inconclusive(viewport, 'frame_too_large');
      return;
    }
    const crop: Rect = { x: 0, y: 0, width: viewport.width, height: viewport.height };
    let frame;
    try {
      const capture = await adapter.captureVisualFrame(handle, {
        crop,
        ...(captureProfile.sensitive_selectors ? { sensitiveSelectors: captureProfile.sensitive_selectors } : {}),
      });
      frame = buildSanitizedFrame({ pngBytes: capture.png, viewport, crop, questions: [{ id: questionId, label }] });
    } catch (error) {
      await inconclusive(viewport, error instanceof FrameRejectedError ? error.code.replace(/[^a-z0-9_]/g, '_') : 'frame_unstable');
      return;
    }
    await this.writeMaskedPng(stepId, frame.bytes).catch(() => {});
    let provider: VisionProvider;
    try {
      provider = sharedVisionProvider(this, policy, manifest.visual_grounding, operator);
    } catch (error) {
      await inconclusive(viewport, error instanceof VisionConfigError ? error.code.replace(/[^a-z0-9_]/g, '_') : 'config_invalid');
      return;
    }
    const outcome = await provider.locateBatch(frame, [{ id: questionId, label }], {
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
    await writeAdvisory(viewport, findings);
  });
});
