import { Given, Then, When } from '@cucumber/cucumber';
import { OfficialStatusError } from '../core/errors.js';
import { MAX_CONCURRENT_REQUESTS, parseConcurrentCount } from '../core/batch.js';
import { targetBaseUrl } from '../core/invariants.js';
import { LydianWorld } from './world.js';

// Re-exported for step-level consumers that import from the steps module.
export { MAX_CONCURRENT_REQUESTS, parseConcurrentCount };

// Real-world dirtiness steps (B3): concurrency double-submit and one-shot
// network fault injection against the actor's own Playwright page.

interface FaultState { armed: boolean; hits: number }
const faultStates = new WeakMap<LydianWorld, FaultState>();

function faultState(world: LydianWorld): FaultState {
  let state = faultStates.get(world);
  if (!state) {
    state = { armed: false, hits: 0 };
    faultStates.set(world, state);
  }
  return state;
}

async function sendRequest(world: LydianWorld, actor: string, method: string, path: string, bodyValue?: unknown): Promise<{ status: number; text: string }> {
  const baseUrl = targetBaseUrl(world.manifestSnapshot(), world.actorTargets.get(actor));
  const url = path.startsWith('http') ? path : new URL(path, baseUrl ?? 'http://localhost').toString();
  try {
    const page = world.ensureWebPage(actor);
    // In-page fetch so page.route fault injection genuinely applies (APIRequestContext bypasses it).
    return await page.evaluate(async ({ url: targetUrl, method: m, body, correlationId }) => {
      const response = await fetch(targetUrl, {
        method: m,
        ...(body !== undefined ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json', 'X-E2E-Correlation-ID': correlationId } } : { headers: { 'X-E2E-Correlation-ID': correlationId } }),
      });
      return { status: response.status, text: await response.text() };
    }, { url, method, body: bodyValue, correlationId: world.context.correlationId });
  } catch {
    const response = await fetch(url, {
      method,
      ...(bodyValue !== undefined
        ? { body: JSON.stringify(bodyValue), headers: { 'content-type': 'application/json', 'X-E2E-Correlation-ID': world.context.correlationId } }
        : { headers: { 'X-E2E-Correlation-ID': world.context.correlationId } }),
    });
    return { status: response.status, text: await response.text() };
  }
}

When('{word} sends {int} concurrent {string} requests to {string} with body {string}', async function (this: LydianWorld, actor: string, count: number, method: string, path: string, bodyJson: string) {
  await this.step(async () => {
    const batch = parseConcurrentCount(count);
    this.requireActor(actor, this.actorTargets.get(actor) ?? Object.keys(this.manifestSnapshot().targets)[0]!);
    let bodyValue: unknown;
    try {
      bodyValue = JSON.parse(bodyJson) as unknown;
    } catch {
      bodyValue = bodyJson;
    }
    const responses = await Promise.all(
      Array.from({ length: batch }, () => sendRequest(this, actor, method.toUpperCase(), path, bodyValue)),
    );
    this.lastConcurrent = {
      total: batch,
      statuses: responses.map((r) => r.status),
      succeededWrites: responses.filter((r) => r.status >= 200 && r.status < 300).length,
    };
  });
});

Then('at most 1 concurrent request succeeded with write and invariant {string} holds', async function (this: LydianWorld, invariantId: string) {
  await this.step(async () => {
    const last = this.lastConcurrent;
    if (!last) throw new OfficialStatusError('failed', 'no concurrent batch was recorded');
    if (last.succeededWrites > 1) {
      throw new OfficialStatusError('failed', `double-submit detected: ${last.succeededWrites} of ${last.total} concurrent writes succeeded`);
    }
    const declared = this.manifestSnapshot().invariants?.some((item) => item.id === invariantId) ?? false;
    if (!declared) {
      throw new OfficialStatusError('blocked', `unknown invariant "${invariantId}" is not declared in manifest`);
    }
    const results = await this.ensureInvariants();
    if (!results.filter((r) => r.id === invariantId).every((r) => r.passed)) {
      throw new OfficialStatusError('failed', `invariant ${invariantId} does not hold`);
    }
    this.proofsRun += 1;
  });
});

Given('network faults inject {word} once on {string} for actor {string}', async function (this: LydianWorld, fault: string, urlPattern: string, actor: string) {
  await this.step(async () => {
    const page = this.ensureWebPage(actor);
    const state = faultState(this);
    state.armed = true;
    state.hits = 0;
    await page.route(urlPattern, async (route) => {
      if (!state.armed) {
        await route.continue();
        return;
      }
      state.armed = false;
      state.hits += 1;
      if (fault === '503') {
        await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'injected fault' }) });
      } else if (fault === 'timeout') {
        await route.abort('timedout');
      } else {
        await route.abort('failed');
      }
    });
  });
});

Then('{word} retries request to {string} and verifies it contains {string}', async function (this: LydianWorld, actor: string, path: string, expected: string) {
  await this.step(async () => {
    let result = await sendRequest(this, actor, 'GET', path);
    if (result.status >= 500) {
      result = await sendRequest(this, actor, 'GET', path);
    }
    if (!result.text.includes(expected)) {
      throw new OfficialStatusError('failed', `retry verification failed for ${path} (status ${result.status})`);
    }
    this.proofsRun += 1;
  });
});
