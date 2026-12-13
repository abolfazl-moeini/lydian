import { World, setWorldConstructor } from '@cucumber/cucumber';
import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { SharedTestContext } from '../core/context.js';
import { ProofGate } from '../core/proof-gate.js';
import { aggregateStatus, type RunStatus } from '../core/status.js';
import { BlockedError, CoverageGapError, officialStatus } from '../core/errors.js';
import { readRunStatusFile, writeRunStatusFile } from '../core/run-status-file.js';
import { parseManifest, type AppManifest } from '../core/manifest.js';
import type { SessionHandle, TargetAdapter } from '../core/adapter.js';
import { createRegistry } from '../adapters/factory.js';
import type { AdapterRegistry } from '../adapters/registry.js';
import { mkdir, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { redactSecrets } from '../evidence/redact.js';
import { EvidenceBundler } from '../evidence/bundler.js';
import { boundReportErrors, boundReportRoutes } from './report-bounds.js';
import { getBuildInfo } from '../core/build-info.js';
import { EXECUTION_POLICY_ENV, assertVisionExploratory, assertVisionForOnFailure, parseExecutionPolicyEnv, type ExecutionPolicy } from '../visual/policy.js';
import { buildVisualAudit, parseVisualAudit, type RuleFinding, type VisualAudit } from '../visual/rules.js';
import { normalizedBBoxToCss, type Rect, type ViewportSize } from '../visual/geometry.js';
import { assertCaptureAllowed, loadOperatorVisionConfig, VisionConfigError, type OperatorVisionConfig } from '../visual/config.js';
import { buildSanitizedFrame, FrameRejectedError } from '../visual/frame.js';
import { createVisionProvider, type VisionProviderOverride } from '../visual/factory.js';
import { classifyFailureDiagnosis, FAILURE_BLOCKER_QUESTIONS } from '../visual/failure-diagnoser.js';
import { WebPlaywrightAdapter } from '../adapters/web-playwright.js';
import { runInvariants, runSeedProfile, targetBaseUrl, type InvariantResult } from '../core/invariants.js';

const execFileAsync = promisify(execFile);
import type { VisionProvider } from '../visual/provider.js';

// A Cucumber child can execute multiple scenarios for the same attempt.
let attemptVision: { id: string; provider: VisionProvider } | undefined;

export class LydianWorld extends World {
  readonly context = new SharedTestContext(process.env.LYDIAN_CORRELATION_ID);
  readonly proofGate = new ProofGate();
  readonly actorTargets = new Map<string, string>();
  readonly handles = new Map<string, string>();
  readonly visited = new Set<string>();
  readonly errors: string[] = [];
  readonly assertions: Array<{ actor: string; stepId: string; layers: Record<string, boolean> }> = [];
  readonly failures: Array<{ status: RunStatus; message: string }> = [];
  proofsRun = 0;
  /** Last web action context recorded by steps; used by on-failure diagnosis. */
  lastVisualContext: { actor: string; target: string; label: string; selector?: string } | undefined;
  /** Set by the @visual Before hook in visual.steps.ts. */
  visualTagged = false;
  /** Last double-submit batch recorded by resilience.steps.ts. */
  lastConcurrent: { total: number; statuses: number[]; succeededWrites: number } | undefined;
  private lifecycleFinalized = false;
  private registryCache: AdapterRegistry | undefined;
  private manifestCache: AppManifest | undefined;
  private configError: string | undefined;
  private policyCache: ExecutionPolicy | undefined;

  /** Execution policy carried from the runner; missing/invalid env fails closed. */
  executionPolicy(): ExecutionPolicy {
    this.policyCache ??= parseExecutionPolicyEnv(process.env[EXECUTION_POLICY_ENV]);
    return this.policyCache;
  }

  /** Validate then persist a visual audit (advisory findings never touch proofsRun/failures). */
  async writeVisualAudit(stepId: string, audit: VisualAudit): Promise<void> {
    const evidenceDir = process.env.LYDIAN_EVIDENCE_DIR;
    if (!evidenceDir) return;
    const validated = parseVisualAudit(audit);
    await EvidenceBundler.forDirectory(evidenceDir).writeStepEvidence(stepId, { 'visual-audit.json': validated });
  }

  private invariantResults: InvariantResult[] | undefined;
  /** Evaluate invariants against the state at the current proof step. */
  async ensureInvariants(): Promise<InvariantResult[]> {
    const results = await runInvariants(this.manifest());
    this.invariantResults = results;
    for (const result of results) {
      if (!result.passed) {
        this.failures.push({ status: 'failed', message: `invariant ${result.id} failed: ${result.detail}` });
      }
    }
    return results;
  }

  invariantsCleanValue(): boolean | undefined {
    const manifest = this.manifest();
    if (!manifest.invariants?.length) return undefined;
    if (!this.invariantResults) return false;
    return this.invariantResults.every((result) => result.passed);
  }

  /** POST/JSON containment check with a fresh, session-independent request. */
  async apiContainsIndependent(path: string, expected: string, targetId?: string): Promise<boolean> {
    const manifest = this.manifest();
    const baseUrl = targetBaseUrl(manifest, targetId);
    if (!baseUrl) throw new BlockedError(`No base_url for independent API check (target ${targetId ?? 'default'})`);
    const url = path.startsWith('http') ? path : new URL(path, baseUrl).toString();
    const response = await fetch(url, { headers: { 'X-E2E-Correlation-ID': this.context.correlationId } });
    const text = await response.text();
    return response.ok && text.includes(expected);
  }

  async seedProfile(name: string): Promise<void> {
    await runSeedProfile(this.manifest(), name);
  }

  /**
   * Before-hook environment reset (B1): runs the manifest reset_hook before the
   * scenario so failures leave the environment dirty for debugging afterwards.
   * Skipped entirely when reset_before_run is false.
   */
  async resetEnvironment(): Promise<void> {
    const manifest = this.manifest();
    if (manifest.reset_before_run === false) return;
    const hook = manifest.reset_hook;
    const baseUrl = targetBaseUrl(manifest);
    const post = /^POST\s+(\S+)$/.exec(hook);
    if (post && baseUrl) {
      const response = await fetch(new URL(post[1]!, baseUrl), { method: 'POST' });
      if (!response.ok) throw new BlockedError(`reset_hook failed with HTTP ${response.status}`);
      return;
    }
    await execFileAsync('sh', ['-lc', hook], {
      env: {
        ...process.env,
        LYDIAN_PROJECT: manifest.project,
        LYDIAN_BASE_URL: baseUrl ?? '',
        LYDIAN_MANIFEST: process.env.LYDIAN_MANIFEST ?? '',
      },
    });
  }

  async writeMaskedPng(stepId: string, bytes: Uint8Array): Promise<void> {
    const evidenceDir = process.env.LYDIAN_EVIDENCE_DIR;
    if (!evidenceDir) return;
    await EvidenceBundler.forDirectory(evidenceDir).writeBinaryStepEvidence(stepId, 'visual-masked.png', bytes, { maxBytes: 768 * 1024 });
  }

  private manifest(): AppManifest {
    if (this.manifestCache) return this.manifestCache;
    const manifestPath = process.env.LYDIAN_MANIFEST;
    if (!manifestPath) {
      this.configError = 'LYDIAN_MANIFEST is required';
      throw new BlockedError('LYDIAN_MANIFEST is required');
    }
    try {
      const raw = readFileSync(manifestPath, 'utf8');
      this.manifestCache = parseManifest(raw);
      return this.manifestCache;
    } catch (error) {
      this.configError = error instanceof Error ? error.message : String(error);
      throw new BlockedError(`Invalid manifest: ${this.configError}`);
    }
  }

  private registry(): AdapterRegistry {
    if (this.registryCache) return this.registryCache;
    const manifest = this.manifest();
    this.registryCache = createRegistry(manifest, { correlationId: this.context.correlationId });
    return this.registryCache;
  }

  async step<T>(fn: () => Promise<T>): Promise<T> {
    this.lastVisualContext = undefined;
    try {
      if (this.configError) throw new BlockedError(this.configError);
      if (!process.env.LYDIAN_MANIFEST) throw new BlockedError('LYDIAN_MANIFEST is required');
      return await fn();
    } catch (error) {
      const status = officialStatus(error);
      this.failures.push({ status, message: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  }

  async writeStatusFile(): Promise<void> {
    const statusPath = process.env.LYDIAN_STATUS_PATH;
    if (!statusPath) return;
    let status: RunStatus = this.failures.length === 0 ? 'passed' : aggregateStatus(this.failures.map((f) => f.status));
    if (status === 'passed' && this.proofsRun === 0) {
      status = 'coverage_gap';
      this.failures.push({ status, message: 'No proofs were executed' });
    }
    const earlier = await readRunStatusFile(statusPath);
    await writeRunStatusFile(statusPath, { status: earlier ? aggregateStatus([earlier.status, status]) : status, steps: [] });
  }

  adapter(targetId: string): TargetAdapter {
    // Manifest/config errors must keep their own status (blocked); only an unknown target is a gap.
    const registry = this.registry();
    try {
      return registry.get(targetId);
    } catch {
      throw new CoverageGapError(`Unknown target: ${targetId}`);
    }
  }

  manifestSnapshot(): AppManifest {
    return this.manifest();
  }

  manifestTarget(targetId: string): AppManifest['targets'][string] {
    const manifest = this.manifest();
    const target = manifest.targets[targetId];
    if (!target) throw new CoverageGapError(`Unknown target: ${targetId}`);
    return target;
  }

  requireActor(actor: string, targetId: string): void {
    const manifest = this.manifest();
    const entry = manifest.actors[actor];
    if (!entry) throw new BlockedError(`Unknown actor: ${actor}`);
    if (!entry.allowed_targets.includes(targetId)) {
      throw new BlockedError(`Actor ${actor} is not allowed to use target ${targetId}`);
    }
  }

  activeTarget(actor: string): string {
    const target = this.actorTargets.get(actor);
    if (!target) throw new BlockedError(`No active target for actor ${actor}`);
    return target;
  }

  session(actor: string, targetId: string): SessionHandle {
    // Re-check authorization on every access, not only at session creation.
    this.requireActor(actor, targetId);
    return this.context.getSession(actor, targetId);
  }

  /** Alias for ensureWebPage, kept short for step definitions that drive Playwright directly. */
  page(actor: string): Page {
    return this.ensureWebPage(actor);
  }

  /** Return the live Playwright page owned by the actor's active web session. */
  ensureWebPage(actor: string): Page {
    const target = this.activeTarget(actor);
    const manifestTarget = this.manifestTarget(target);
    if (manifestTarget.type !== 'web') {
      throw new CoverageGapError(`Target ${target} is type ${manifestTarget.type}, not web`);
    }
    const handle = this.session(actor, target);
    const page = (handle.native as { page?: Page } | undefined)?.page;
    if (!page || page.isClosed()) {
      throw new BlockedError(`No active Playwright page for ${actor} on ${target}`);
    }
    return page;
  }

  async captureAndClose(): Promise<void> {
    const evidenceDir = process.env.LYDIAN_EVIDENCE_DIR;
    for (const key of [...this.handles.keys()]) {
      const [actor, target] = key.split(':');
      if (!actor || !target) continue;
      let adapter: TargetAdapter;
      try {
        adapter = this.adapter(target);
      } catch {
        this.handles.delete(key);
        continue;
      }
      let handle;
      try {
        handle = this.context.getSession(actor, target);
      } catch {
        this.handles.delete(key);
        continue;
      }
      try {
        try {
          const url = String(await adapter.queryState(handle, { type: 'url' }));
          const pathname = new URL(url).pathname;
          if (pathname.startsWith('/')) this.visited.add(pathname);
        } catch { /* Ignore invalid or closed tab URLs during teardown. */ }
        const evidence = await adapter.collectEvidence(handle, `${actor}-final`);
        const consoleErrors = Array.isArray(evidence.console) ? evidence.console as string[] : [];
        const networkEntries = Array.isArray(evidence.network) ? evidence.network as Array<{ url: string; status: number; method: string }> : [];
        this.errors.push(...consoleErrors);
        this.errors.push(...networkEntries.filter((item) => item.status >= 500).map((item) => `${item.status} ${item.url}`));
        if (evidenceDir) {
          const directory = join(evidenceDir, 'steps', `${actor}-final`);
          await mkdir(directory, { recursive: true });
          const screenshot = evidence.screenshot as Uint8Array | undefined;
          if (screenshot && screenshot.byteLength > 0) {
            await writeFile(join(directory, 'after.png'), screenshot, { mode: 0o600 });
          }
          const har = { log: { version: '1.2', creator: { name: 'lydian', version: getBuildInfo().version }, entries: networkEntries.map((item) => ({ startedDateTime: new Date().toISOString(), time: 0, request: { method: item.method, url: item.url, headers: [] }, response: { status: item.status, headers: [], content: { size: 0 } } })) } };
          await writeFile(join(directory, 'network.har'), JSON.stringify(redactSecrets(har), null, 2), { mode: 0o600 });
          await writeFile(join(directory, 'console.log'), redactSecrets(consoleErrors.join('\n')), { mode: 0o600 });
        }
      } catch (error) {
        this.errors.push(error instanceof Error ? error.message : String(error));
      } finally {
        await adapter.closeSession(handle).catch(() => {});
        this.context.closeSession(actor, target);
        this.handles.delete(key);
      }
    }
    if (evidenceDir) {
      for (const assertion of this.assertions) {
        const directory = join(evidenceDir, 'steps', `${assertion.actor}-${assertion.stepId}`);
        await mkdir(directory, { recursive: true });
        await writeFile(join(directory, 'assertion.json'), `${JSON.stringify(assertion.layers, null, 2)}\n`, { mode: 0o600 });
      }
    }
    if (process.env.LYDIAN_RUNTIME_REPORT) {
      const visited = boundReportRoutes(this.visited);
      // Official step failures (incl. approved visual rules) must surface in the
      // runtime report so passed/verdicts agree; advisory audits never land here.
      // No fabricated routes: empty visited can never pass.
      const boundedErrors = boundReportErrors([...this.errors, ...this.failures.map((failure) => failure.message)]);
      const report = { passed: boundedErrors.length === 0 && this.proofsRun > 0 && visited.length > 0, routes: visited, visited, errors: boundedErrors, runtime_log_evidence: [] as string[] };
      await mkdir(join(process.env.LYDIAN_RUNTIME_REPORT, '..'), { recursive: true });
      await writeFile(process.env.LYDIAN_RUNTIME_REPORT, `${JSON.stringify(redactSecrets(report), null, 2)}\n`, { mode: 0o600 });
    }
  }

  visionProvider(operator: OperatorVisionConfig, purpose: 'audit' | 'on-failure'): VisionProvider {
    const policy = this.executionPolicy();
    if (purpose === 'on-failure') assertVisionForOnFailure(policy);
    else assertVisionExploratory(policy);
    const attemptId = process.env.LYDIAN_STATUS_PATH;
    if (attemptId && attemptVision?.id === attemptId) return attemptVision.provider;
    const override = this.visionOverrideFromEnv();
    const { provider } = createVisionProvider({
      policy, manifestVg: this.manifest().visual_grounding, operator, purpose,
      ...(override ? { profileOverride: override } : {}),
    });
    if (attemptId) attemptVision = { id: attemptId, provider };
    return provider;
  }

  /** Operator-selected vision profile/model carried via runner env (never from manifest). */
  visionOverrideFromEnv(): VisionProviderOverride | undefined {
    const profileId = process.env.LYDIAN_VISION_PROFILE?.trim();
    if (!profileId) return undefined;
    const model = process.env.LYDIAN_VISION_MODEL?.trim();
    return { profileId, ...(model ? { model } : {}) };
  }

  /**
   * Read-only on-failure vision diagnosis: after the failure verdict is already
   * locked, localize the failed target + standard blockers on a masked frame and
   * record the deterministic cause as advisory evidence. Never touches failures,
   * proofsRun, status or fingerprints; every error path degrades to silence.
   */
  async diagnoseOnFailure(): Promise<void> {
    try {
      if (!this.failures.some((failure) => failure.status === 'failed') || !this.lastVisualContext) return;
      const policy = this.executionPolicy();
      assertVisionForOnFailure(policy);
      const { actor, target, label, selector } = this.lastVisualContext;
      const manifest = this.manifest();
      const adapter = this.adapter(target);
      if (!(adapter instanceof WebPlaywrightAdapter)) return;
      const handle = this.session(actor, target);
      const stepId = `${actor}-visual-failure`;
      const fallbackViewport: ViewportSize = { width: 1280, height: 720 };
      const scenarioId = (/^[A-Za-z0-9]/.test(manifest.project) ? manifest.project : `project-${manifest.project}`).replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 64);
      const writeFinding = async (viewport: ViewportSize, finding: RuleFinding) => {
        await this.writeVisualAudit(stepId, buildVisualAudit({
          scenarioId, ruleId: 'failure-diagnosis', actor, target, viewport,
          source: 'vision', level: 'advisory', findings: [finding],
        }));
      };
      const inconclusive = async (viewport: ViewportSize, reasonCode: string) => {
        await writeFinding(viewport, { rule_id: 'failure-diagnosis', kind: 'failure-diagnosis', metric: 'located', value: 0, outcome: 'advisory', reason_code: reasonCode });
      };

      let operator;
      let captureProfile;
      try {
        operator = await loadOperatorVisionConfig();
        captureProfile = assertCaptureAllowed(manifest.visual_grounding, operator, target);
      } catch (error) {
        await inconclusive(fallbackViewport, error instanceof VisionConfigError ? error.code.replace(/[^a-z0-9_]/g, '_') : 'config_invalid');
        return;
      }
      const frameInfo = (await adapter.queryState(handle, { type: 'visual-frame-info' })) as { origin: string; path: string; viewport: ViewportSize };
      const viewport = frameInfo.viewport;
      if (frameInfo.origin !== new URL(captureProfile.origin).origin || !frameInfo.path.startsWith(captureProfile.path_prefix ?? '/')) {
        await inconclusive(viewport, 'origin_not_approved');
        return;
      }
      const crop: Rect = { x: 0, y: 0, width: viewport.width, height: viewport.height };
      const questions = [{ id: 'target', label: /(@|https?:\/\/)/.test(label) || label.length > 80 ? 'the failed UI control' : label }, ...FAILURE_BLOCKER_QUESTIONS.map((q) => ({ id: q.id, label: q.label }))];
      let frame;
      try {
        const capture = await adapter.captureVisualFrame(handle, {
          expectedLocation: frameInfo,
          crop,
          ...(captureProfile.sensitive_selectors ? { sensitiveSelectors: captureProfile.sensitive_selectors } : {}),
          ...(!captureProfile.allow_full_viewport ? { keepSelectors: captureProfile.keep_selectors ?? [] } : {}),
        });
        frame = buildSanitizedFrame({ pngBytes: capture.png, viewport, crop, questions });
      } catch (error) {
        await inconclusive(viewport, error instanceof FrameRejectedError ? error.code.replace(/[^a-z0-9_]/g, '_') : 'frame_unstable');
        return;
      }
      await this.writeMaskedPng(stepId, frame.bytes).catch(() => {});
      let provider;
      try {
        provider = this.visionProvider(operator, 'on-failure');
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
      const toCss = (bbox: readonly number[]): Rect => normalizedBBoxToCss(bbox, { width: frame.width, height: frame.height }, crop);
      const targetResult = outcome.results.find((result) => result.id === 'target');
      const blockers = FAILURE_BLOCKER_QUESTIONS.map((question) => {
        const result = outcome.results.find((item) => item.id === question.id);
        return {
          id: question.id,
          status: (result?.status ?? 'uncertain') as 'found' | 'not_found' | 'uncertain',
          rect: result?.status === 'found' ? toCss(result.bbox) : null,
        };
      });
      let hitTestBlocked: boolean | undefined;
      if (selector) {
        const hit = await adapter.queryState(handle, { type: 'hit-test', selector }).catch(() => undefined) as { found: boolean; blocked: boolean } | undefined;
        if (hit?.found) hitTestBlocked = hit.blocked;
      }
      const diagnosis = classifyFailureDiagnosis({
        targetStatus: (targetResult?.status ?? 'uncertain') as 'found' | 'not_found' | 'uncertain',
        targetRect: targetResult?.status === 'found' ? toCss(targetResult.bbox) : null,
        viewport,
        blockers,
        ...(hitTestBlocked !== undefined ? { hitTestBlocked } : {}),
        errorBannerSeen: blockers.some((blocker) => blocker.id === 'error_alert_banner' && blocker.status === 'found'),
      });
      await writeFinding(viewport, {
        rule_id: 'failure-diagnosis',
        kind: 'failure-diagnosis',
        metric: diagnosis.overlappingBlockerId ? `cause:${diagnosis.overlappingBlockerId}` : 'failure_cause',
        value: diagnosis.cause === 'occluded_by_overlay' || diagnosis.cause === 'outside_viewport_or_clipped' ? 1 : 0,
        outcome: 'advisory',
        reason_code: diagnosis.cause,
      });
    } catch {
      // Advisory-only path: diagnosis must never alter the locked verdict.
    }
  }

  async finalizeLifecycle(): Promise<void> {
    if (this.lifecycleFinalized) return;
    this.lifecycleFinalized = true;
    try {
      await this.diagnoseOnFailure();
      if (!this.configError) {
        const results = await this.ensureInvariants();
        const evidenceDir = process.env.LYDIAN_EVIDENCE_DIR;
        if (evidenceDir && results.length > 0) {
          await EvidenceBundler.forDirectory(evidenceDir).writeJson('invariants.json', { results });
        }
      }
      await this.captureAndClose();
    } finally {
      await this.writeStatusFile();
    }
  }
}

setWorldConstructor(LydianWorld);
