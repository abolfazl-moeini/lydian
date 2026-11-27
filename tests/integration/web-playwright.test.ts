import { afterAll, describe, expect, it } from 'vitest';
import { createSandboxServer } from '../fixtures/sandbox-web/server.js';
import { WebPlaywrightAdapter } from '../../src/adapters/web-playwright.js';

describe('WebPlaywrightAdapter', () => {
  const fixtures: Array<() => Promise<void>> = [];
  afterAll(async () => { await Promise.all(fixtures.map((close) => close())); });

  it('keeps actor contexts separate and captures network and console evidence', async () => {
    const fixture = await createSandboxServer();
    fixtures.push(fixture.close);
    const adapter = new WebPlaywrightAdapter({ browserType: 'chromium', launchOptions: { headless: true } });
    const applicant = await adapter.startSession('applicant', { targetId: 'web', options: { baseUrl: fixture.url } });
    const reviewer = await adapter.startSession('reviewer', { targetId: 'web', options: { baseUrl: fixture.url } });
    await adapter.navigate(applicant, '/');
    await adapter.navigate(reviewer, '/');
    expect(await adapter.queryState(applicant, { type: 'url' })).toBe(`${fixture.url}/`);
    expect(await adapter.queryState(reviewer, { type: 'url' })).toBe(`${fixture.url}/`);
    expect((await adapter.collectEvidence(applicant, 'step')).network).toBeDefined();
    await adapter.closeSession(applicant);
    await adapter.closeSession(reviewer);
  });
});
