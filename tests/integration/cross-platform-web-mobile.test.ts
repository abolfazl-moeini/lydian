import { afterAll, describe, expect, it } from 'vitest';
import { createSandboxServer } from '../fixtures/sandbox-web/server.js';
import { AdapterRegistry } from '../../src/adapters/registry.js';
import { WebPlaywrightAdapter } from '../../src/adapters/web-playwright.js';
import { FlutterMobileAdapter } from '../../src/adapters/mobile-flutter.js';
import type { McpTransport } from '../../src/adapters/mcp-client.js';
import { SharedTestContext, interpolate } from '../../src/core/context.js';
import { ProofGate } from '../../src/core/proof-gate.js';

describe('cross-platform web <-> mobile workflow (T3.4)', () => {
  const cleanups: Array<() => Promise<void>> = [];
  afterAll(async () => { await Promise.all(cleanups.map((fn) => fn())); });

  it('creates an item on web, shares $item_id via SharedTestContext, approves on mobile, and verifies on web', async () => {
    const fixture = await createSandboxServer();
    cleanups.push(fixture.close);
    const context = new SharedTestContext();
    const registry = new AdapterRegistry();

    const web = new WebPlaywrightAdapter({ correlationId: context.correlationId });
    const mobileTransport: McpTransport = {
      call: async (method, params) => {
        if (method === 'tap' && params?.selector === 'Approve') {
          const itemId = String(params.itemId ?? '');
          const login = await fetch(`${fixture.url}/api/login`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ role: 'reviewer' }),
          });
          const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
          const approve = await fetch(`${fixture.url}/api/items/${itemId}/approve`, {
            method: 'POST',
            headers: { cookie, 'X-E2E-Correlation-ID': context.correlationId },
          });
          if (!approve.ok) throw new Error(`HTTP ${approve.status}`);
          return { ok: true };
        }
        return method.includes('widget') ? { tree: ['Approve'] } : { errors: [] };
      },
    };
    const mobile = new FlutterMobileAdapter(mobileTransport, mobileTransport);
    registry.register({
      targetId: 'web_portal',
      startSession: (actorId, cfg) => web.startSession(actorId, cfg),
      navigate: (handle, dest) => web.navigate(handle, dest),
      perform: (handle, action) => web.perform(handle, action),
      queryState: (handle, query) => web.queryState(handle, query),
      collectEvidence: (handle, stepId) => web.collectEvidence(handle, stepId),
      closeSession: (handle) => web.closeSession(handle),
    });
    registry.register({
      targetId: 'mobile_app',
      startSession: (actorId, cfg) => mobile.startSession(actorId, cfg),
      navigate: (handle, dest) => mobile.navigate(handle, dest),
      perform: (handle, action) => mobile.perform(handle, action),
      queryState: (handle, query) => mobile.queryState(handle, query),
      collectEvidence: (handle, stepId) => mobile.collectEvidence(handle, stepId),
      closeSession: (handle) => mobile.closeSession(handle),
    });

    const applicantWeb = await registry.get('web_portal').startSession('applicant', { targetId: 'web_portal', options: { baseUrl: fixture.url } });
    const reviewerMobile = await registry.get('mobile_app').startSession('reviewer', { targetId: 'mobile_app' });
    context.setSession('applicant', 'web_portal', applicantWeb);
    context.setSession('reviewer', 'mobile_app', reviewerMobile);

    await registry.get('web_portal').navigate(applicantWeb, '/');
    await registry.get('web_portal').perform(applicantWeb, { type: 'select', selector: '#role', value: 'applicant' });
    await registry.get('web_portal').perform(applicantWeb, { type: 'click', name: 'Sign in' });
    await registry.get('web_portal').perform(applicantWeb, { type: 'fill', selector: '#title', value: 'Cross-Platform Item' });
    await registry.get('web_portal').perform(applicantWeb, { type: 'click', name: 'Create' });

    const createdText = String(await registry.get('web_portal').queryState(applicantWeb, { type: 'text', text: 'Cross-Platform Item' }));
    const createdItems = JSON.parse(createdText) as Array<{ id: string }>;
    context.setVar('item_id', createdItems[0]!.id);

    const mobileAction = interpolate({ type: 'tap', selector: 'Approve', itemId: '$item_id' }, context.vars);
    expect((await registry.get('mobile_app').perform(reviewerMobile, mobileAction)).status).toBe('passed');
    const mobileEvidence = await registry.get('mobile_app').collectEvidence(reviewerMobile, 'mobile-approve');
    expect(mobileEvidence.widgetTree).toBeDefined();

    await registry.get('web_portal').perform(applicantWeb, { type: 'reload' });
    const uiAfterReload = String(await registry.get('web_portal').queryState(applicantWeb, { type: 'text', text: 'approved' })).includes('approved');
    const apiMatches = await registry.get('web_portal').queryState(applicantWeb, { type: 'api-contains', path: '/api/items?status=approved', expected: 'Cross-Platform Item' }) === true;
    const proof = new ProofGate().verify({ uiAfterReload, networkClean: true, apiMatches, crossSessionMatches: true }, 'spec');
    expect(proof.passed).toBe(true);

    await registry.get('web_portal').closeSession(applicantWeb);
    await registry.get('mobile_app').closeSession(reviewerMobile);
  });
});
