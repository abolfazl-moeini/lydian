import { World, setWorldConstructor } from '@cucumber/cucumber';
import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { SharedTestContext } from '../core/context.js';
import { ProofGate } from '../core/proof-gate.js';
import { aggregateStatus, type RunStatus } from '../core/status.js';
import { BlockedError, CoverageGapError, officialStatus } from '../core/errors.js';
import { writeRunStatusFile } from '../core/run-status-file.js';
import { parseManifest, type AppManifest } from '../core/manifest.js';
import type { SessionHandle, TargetAdapter } from '../core/adapter.js';
import { createRegistry } from '../adapters/factory.js';
import type { AdapterRegistry } from '../adapters/registry.js';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { redactSecrets } from '../evidence/redact.js';
import { EvidenceBundler } from '../evidence/bundler.js';
import { boundReportErrors, boundReportRoutes } from './report-bounds.js';
import { getBuildInfo } from '../core/build-info.js';
import { EXECUTION_POLICY_ENV, parseExecutionPolicyEnv, type ExecutionPolicy } from '../visual/policy.js';
import { parseVisualAudit, type VisualAudit } from '../visual/rules.js';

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
    await writeRunStatusFile(statusPath, { status, steps: [] });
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

  async finalizeLifecycle(): Promise<void> {
    if (this.lifecycleFinalized) return;
    this.lifecycleFinalized = true;
    try {
      await this.captureAndClose();
    } finally {
      await this.writeStatusFile();
    }
  }
}

setWorldConstructor(LydianWorld);
