import { World, setWorldConstructor } from '@cucumber/cucumber';
import { SharedTestContext } from '../core/context.js';
import { ProofGate } from '../core/proof-gate.js';
import { aggregateStatus, type RunStatus } from '../core/status.js';
import { officialStatus } from '../core/errors.js';
import { writeRunStatusFile } from '../core/run-status-file.js';
import type { TargetAdapter } from '../core/adapter.js';
import { AdapterRegistry } from '../adapters/registry.js';
import { WebPlaywrightAdapter } from '../adapters/web-playwright.js';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { redactSecrets } from '../evidence/redact.js';

export class LydianWorld extends World {
  readonly context = new SharedTestContext(process.env.LYDIAN_CORRELATION_ID);
  readonly proofGate = new ProofGate();
  readonly registry = new AdapterRegistry();
  readonly actorTargets = new Map<string, string>();
  readonly handles = new Map<string, string>();
  readonly visited = new Set<string>();
  readonly errors: string[] = [];
  readonly assertions: Array<{ actor: string; stepId: string; layers: Record<string, boolean> }> = [];
  readonly failures: Array<{ status: RunStatus; message: string }> = [];
  proofsRun = 0;
  readonly webUrl = process.env.LYDIAN_WEB_URL ?? '';

  async step<T>(fn: () => Promise<T>): Promise<T> {
    try {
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
    let status = aggregateStatus(this.failures.map((f) => f.status));
    if (status === 'passed' && this.proofsRun === 0) {
      status = 'coverage_gap';
      this.failures.push({ status, message: 'No proofs were executed' });
    }
    await writeRunStatusFile(statusPath, { status, steps: [] });
  }

  adapter(targetId: string): TargetAdapter {
    try { return this.registry.get(targetId); }
    catch {
      const adapter = new WebPlaywrightAdapter({ correlationId: this.context.correlationId });
      this.registry.register({
        targetId,
        startSession: (actorId, config) => adapter.startSession(actorId, config),
        navigate: (handle, destination) => adapter.navigate(handle, destination),
        perform: (handle, action) => adapter.perform(handle, action),
        queryState: (handle, query) => adapter.queryState(handle, query),
        collectEvidence: (handle, stepId) => adapter.collectEvidence(handle, stepId),
        closeSession: (handle) => adapter.closeSession(handle),
      });
      return this.registry.get(targetId);
    }
  }

  activeTarget(actor: string): string {
    return this.actorTargets.get(actor) ?? 'web_portal';
  }

  async captureAndClose(): Promise<void> {
    const evidenceDir = process.env.LYDIAN_EVIDENCE_DIR;
    for (const key of [...this.handles.keys()]) {
      const [actor, target] = key.split(':');
      if (!actor || !target) continue;
      const adapter = this.adapter(target);
      const handle = this.context.getSession(actor, target);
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
          const har = { log: { version: '1.2', creator: { name: 'lydian', version: '0.1.0' }, entries: networkEntries.map((item) => ({ startedDateTime: new Date().toISOString(), time: 0, request: { method: item.method, url: item.url, headers: [] }, response: { status: item.status, headers: [], content: { size: 0 } } })) } };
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
      const visited = this.visited.size > 0 ? [...this.visited] : ['/'];
      const report = { passed: this.errors.length === 0 && this.proofsRun > 0, routes: visited, visited, errors: this.errors, runtime_log_evidence: [] as string[] };
      await mkdir(join(process.env.LYDIAN_RUNTIME_REPORT, '..'), { recursive: true });
      await writeFile(process.env.LYDIAN_RUNTIME_REPORT, `${JSON.stringify(redactSecrets(report), null, 2)}\n`, { mode: 0o600 });
    }
  }
}

setWorldConstructor(LydianWorld);
