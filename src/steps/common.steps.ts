import { Given, Then, When } from '@cucumber/cucumber';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LydianWorld } from './world.js';
import { BlockedError, CoverageGapError, OfficialStatusError } from '../core/errors.js';
import './lifecycle.js';

Given('{word} is using web target {string}', async function (this: LydianWorld, actor: string, target: string) {
  await this.step(async () => {
    // An unknown target is a coverage gap; an unauthorized (but known) target is a block.
    const manifestTarget = this.manifestTarget(target);
    this.requireActor(actor, target);
    if (manifestTarget.type !== 'web') {
      throw new CoverageGapError(`Target ${target} is type ${manifestTarget.type}, not web`);
    }
    const key = `${actor}:${target}`;
    if (this.handles.has(key)) {
      throw new BlockedError(`Duplicate session for ${key}`);
    }
    const adapter = this.adapter(target);
    const baseUrl = manifestTarget.type === 'web' ? manifestTarget.base_url : undefined;
    const handle = await adapter.startSession(actor, { targetId: target, ...(baseUrl ? { options: { baseUrl } } : {}) });
    this.context.setSession(actor, target, handle);
    this.actorTargets.set(actor, target);
    this.handles.set(key, handle.id);
    await adapter.navigate(handle, '/');
    await adapter.perform(handle, { type: 'select', selector: '#role', value: actor });
    this.lastVisualContext = { actor, target, label: 'Sign in' };
    await adapter.perform(handle, { type: 'click', name: 'Sign in' });
    if (process.env.LYDIAN_EVIDENCE_DIR) {
      const evidence = await adapter.collectEvidence(handle, `${actor}-before`);
      const directory = join(process.env.LYDIAN_EVIDENCE_DIR, 'steps', `${actor}-workflow`);
      await mkdir(directory, { recursive: true });
      await writeFile(join(directory, 'before.png'), evidence.screenshot as Uint8Array, { mode: 0o600 });
    }
  });
});

When('{word} creates item {string} through the UI', async function (this: LydianWorld, actor: string, title: string) {
  await this.step(async () => {
    const target = this.activeTarget(actor);
    const handle = this.session(actor, target);
    const adapter = this.adapter(target);
    await adapter.perform(handle, { type: 'fill', selector: '#title', value: title });
    this.lastVisualContext = { actor, target, label: 'Create' };
    const result = await adapter.perform(handle, { type: 'click', name: 'Create' });
    if (result.status !== 'passed') throw new OfficialStatusError(result.status, `UI action failed: ${String(result.value)}`);
  });
});

When('{word} approves the first item through the UI', async function (this: LydianWorld, actor: string) {
  await this.step(async () => {
    const target = this.activeTarget(actor);
    const handle = this.session(actor, target);
    const adapter = this.adapter(target);
    await adapter.perform(handle, { type: 'reload' });
    this.lastVisualContext = { actor, target, label: 'Approve selected' };
    const result = await adapter.perform(handle, { type: 'click', name: 'Approve selected' });
    if (result.status !== 'passed') throw new OfficialStatusError(result.status, `Approval action failed: ${String(result.value)}`);
  });
});

Then('{word} proves item {string} after reload at API path {string} and in {word} session', async function (this: LydianWorld, actor: string, item: string, apiPath: string, otherActor: string) {
  await this.step(async () => {
    const primaryTarget = this.activeTarget(actor);
    const secondaryTarget = this.activeTarget(otherActor);
    const adapter = this.adapter(primaryTarget);
    const secondaryAdapter = this.adapter(secondaryTarget);
    const primary = this.session(actor, primaryTarget);
    const secondary = this.session(otherActor, secondaryTarget);
    await adapter.perform(primary, { type: 'reload' });
    const uiAfterReload = String(await adapter.queryState(primary, { type: 'text', text: item })).includes(item);
    const primaryEvidence = await adapter.collectEvidence(primary, 'proof');
    const networkClean = (primaryEvidence.network as Array<{ status: number }>).every((response) => response.status < 400) && (primaryEvidence.console as string[]).length === 0;
    const apiMatches = await this.apiContainsIndependent(apiPath, item, primaryTarget);
    await secondaryAdapter.perform(secondary, { type: 'reload' });
    const crossSessionMatches = String(await secondaryAdapter.queryState(secondary, { type: 'text', text: item })).includes(item);
    if (this.manifestSnapshot().invariants?.length) await this.ensureInvariants();
    const result = this.proofGate.verify({ uiAfterReload, networkClean, apiMatches, crossSessionMatches, invariantsClean: this.invariantsCleanValue() }, 'spec', { requireInvariants: Boolean(this.manifestSnapshot().invariants?.length) });
    this.assertions.push({ actor, stepId: 'proof', layers: result.layers });
    if (!result.passed) throw new OfficialStatusError('failed', `Four-layer proof failed: ${result.failedLayers.join(', ')}`);
    this.proofsRun += 1;
  });
});

Then('{word} is denied approval for item {string} and {word} still sees it pending', async function (this: LydianWorld, actor: string, item: string, otherActor: string) {
  await this.step(async () => {
    const primaryTarget = this.activeTarget(actor);
    const secondaryTarget = this.activeTarget(otherActor);
    const adapter = this.adapter(primaryTarget);
    const secondaryAdapter = this.adapter(secondaryTarget);
    const primary = this.session(actor, primaryTarget);
    const secondary = this.session(otherActor, secondaryTarget);
    await adapter.perform(primary, { type: 'reload' });
    const uiAfterReload = String(await adapter.queryState(primary, { type: 'text', text: item })).includes(item);
    const evidence = await adapter.collectEvidence(primary, 'denied-approval');
    const failures = evidence.network as Array<{ status: number }>;
    const networkClean = failures.some((response) => response.status === 403) && failures.every((response) => response.status < 400 || response.status === 403) && (evidence.console as string[]).length === 0;
    const apiMatches = await this.apiContainsIndependent('/api/items?status=pending', item, primaryTarget);
    await secondaryAdapter.perform(secondary, { type: 'reload' });
    const crossSessionMatches = String(await secondaryAdapter.queryState(secondary, { type: 'text', text: item })).includes(item);
    if (this.manifestSnapshot().invariants?.length) await this.ensureInvariants();
    const result = this.proofGate.verify({ uiAfterReload, networkClean, apiMatches, crossSessionMatches, invariantsClean: this.invariantsCleanValue() }, 'spec', { requireInvariants: Boolean(this.manifestSnapshot().invariants?.length) });
    this.assertions.push({ actor, stepId: 'denied-approval', layers: result.layers });
    if (!result.passed) throw new OfficialStatusError('failed', `Unauthorized approval proof failed: ${result.failedLayers.join(', ')}`);
    this.proofsRun += 1;
  });
});

Then('{word} proves no blank item was created after reload and in {word} session', async function (this: LydianWorld, actor: string, otherActor: string) {
  await this.step(async () => {
    const primaryTarget = this.activeTarget(actor);
    const secondaryTarget = this.activeTarget(otherActor);
    const adapter = this.adapter(primaryTarget);
    const secondaryAdapter = this.adapter(secondaryTarget);
    const primary = this.session(actor, primaryTarget);
    const secondary = this.session(otherActor, secondaryTarget);
    await adapter.perform(primary, { type: 'reload' });
    const uiAfterReload = String(await adapter.queryState(primary, { type: 'text', text: '[]' })).includes('[]');
    const evidence = await adapter.collectEvidence(primary, 'empty-validation');
    const responses = evidence.network as Array<{ status: number }>;
    const networkClean = responses.some((response) => response.status === 422) && responses.every((response) => response.status < 400 || response.status === 422) && (evidence.console as string[]).length === 0;
    const apiMatches = await this.apiContainsIndependent('/api/items?title=empty', '[]', primaryTarget);
    await secondaryAdapter.perform(secondary, { type: 'reload' });
    const crossSessionMatches = String(await secondaryAdapter.queryState(secondary, { type: 'text', text: '[]' })).includes('[]');
    if (this.manifestSnapshot().invariants?.length) await this.ensureInvariants();
    const result = this.proofGate.verify({ uiAfterReload, networkClean, apiMatches, crossSessionMatches, invariantsClean: this.invariantsCleanValue() }, 'spec', { requireInvariants: Boolean(this.manifestSnapshot().invariants?.length) });
    this.assertions.push({ actor, stepId: 'empty-validation', layers: result.layers });
    if (!result.passed) throw new OfficialStatusError('failed', `Empty request validation proof failed: ${result.failedLayers.join(', ')}`);
    this.proofsRun += 1;
  });
});

Given('seed profile {string} is loaded', async function (this: LydianWorld, name: string) {
  await this.step(async () => {
    try {
      await this.seedProfile(name);
    } catch (error) {
      throw new CoverageGapError(error instanceof Error ? error.message : String(error));
    }
  });
});

// Fast API-only proof for @api-fast scenarios (B2): independent request, counts
// as a proof for the pass path so pure-API scenarios are not coverage gaps.
When('{word} requests api path {string} and verifies it contains {string}', async function (this: LydianWorld, actor: string, path: string, expected: string) {
  await this.step(async () => {
    const target = this.actorTargets.get(actor) ?? Object.keys(this.manifestSnapshot().targets).find((id) => {
      const t = this.manifestSnapshot().targets[id];
      return t?.type === 'http' || t?.type === 'web';
    });
    if (!target) throw new CoverageGapError(`No http/web target for actor ${actor}`);
    this.requireActor(actor, target);
    const matches = await this.apiContainsIndependent(path, expected, target);
    if (!matches) throw new OfficialStatusError('failed', `API independent check failed for ${path}`);
    this.proofsRun += 1;
  });
});
