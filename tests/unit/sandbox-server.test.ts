import { afterEach, describe, expect, it } from 'vitest';
import { createSandboxServer } from '../fixtures/sandbox-web/server.js';

describe('sandbox server', () => {
  let close: (() => Promise<void>) | undefined;
  afterEach(async () => { const cleanup = close; close = undefined; await cleanup?.(); });

  it('isolates actors, enforces approvals, audits changes, and resets state', async () => {
    const fixture = await createSandboxServer({ port: 0 });
    close = fixture.close;
    const applicant = await fetch(`${fixture.url}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role: 'applicant' }) });
    const reviewer = await fetch(`${fixture.url}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role: 'reviewer' }) });
    expect(applicant.headers.get('set-cookie')).not.toBe(reviewer.headers.get('set-cookie'));
    const applicantCookie = applicant.headers.get('set-cookie')!.split(';')[0]!;
    const reviewerCookie = reviewer.headers.get('set-cookie')!.split(';')[0]!;
    const create = await fetch(`${fixture.url}/api/items`, { method: 'POST', headers: { cookie: applicantCookie, 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Request' }) });
    expect(create.status).toBe(201);
    const item = await create.json() as { id: string };
    expect((await fetch(`${fixture.url}/api/items/${item.id}/approve`, { method: 'POST', headers: { cookie: applicantCookie } })).status).toBe(403);
    expect((await fetch(`${fixture.url}/api/items/${item.id}/approve`, { method: 'POST', headers: { cookie: reviewerCookie } })).status).toBe(200);
    expect((await (await fetch(`${fixture.url}/api/audit`)).json() as unknown[]).length).toBeGreaterThan(0);
    expect((await fetch(`${fixture.url}/__test/reset`, { method: 'POST' })).status).toBe(204);
  });

  it('supports the five individually seeded defect modes', async () => {
    for (const bug of [1, 2, 3, 4, 5]) {
      const fixture = await createSandboxServer({ port: 0, seededBugs: [bug] });
      try {
        expect(fixture.seededBugs).toContain(bug);
        if (bug === 4) expect(await (await fetch(`${fixture.url}/`)).text()).toContain('display:none');
        if (bug === 5) expect((await fetch(`${fixture.url}/api/items`)).headers.get('cache-control')).toContain('max-age');
        if (bug <= 3) {
          const login = await fetch(`${fixture.url}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role: bug === 2 ? 'reviewer' : 'applicant' }) });
          const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
          const created = await fetch(`${fixture.url}/api/items`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ title: bug === 3 ? '' : 'Seeded item' }) });
          if (bug === 3) expect(created.status).toBe(201);
          if (bug === 1 || bug === 2) {
            const item = await created.json() as { id: string };
            const approved = await fetch(`${fixture.url}/api/items/${item.id}/approve`, { method: 'POST', headers: { cookie } });
            expect(approved.status).toBe(bug === 1 ? 200 : 500);
          }
        }
      } finally { await fixture.close(); }
    }
  });
});
