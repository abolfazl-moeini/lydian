import { createServer, type Server } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { runScenario, type RunResult } from '../../src/cli/run-command.js';

// Tiny idempotent-ish API: POST /api/items always creates (201) — double-submit
// must be caught. GET /api/items lists titles.
async function startApi() {
  const items: Array<{ id: string; title: string }> = [];
  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === '/__test/reset' && req.method === 'POST') { items.length = 0; return send(204, {}); }
    if (url.pathname === '/' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end('<!doctype html><html><body><select id="role"><option>applicant</option><option>reviewer</option></select><button id="login">Sign in</button><input id="title"><button id="create">Create</button><section id="items"></section><script>document.querySelector("#login").onclick=async()=>{await fetch("/api/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({role:document.querySelector("#role").value})})};async function refresh(){const r=await fetch("/api/items");document.querySelector("#items").textContent=JSON.stringify(await r.json())}document.querySelector("#create").onclick=async()=>{await fetch("/api/items",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({title:document.querySelector("#title").value})});await refresh()};refresh();</script></body></html>');
    }
    if (url.pathname === '/api/login' && req.method === 'POST') {
      res.setHeader('set-cookie', `lydian_role=applicant-${randomUUID()}; HttpOnly; Path=/`);
      return send(200, { role: 'applicant' });
    }
    if (url.pathname === '/api/items' && req.method === 'GET') return send(200, items);
    if (url.pathname === '/api/items' && req.method === 'POST') {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const input = JSON.parse(raw || '{}') as { title?: string };
      const item = { id: randomUUID(), title: String(input.title ?? '') };
      items.push(item);
      return send(201, item);
    }
    return send(404, { error: 'not found' });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('bind failed');
  return { url: `http://127.0.0.1:${address.port}`, items, close: () => new Promise<void>((r) => server.close(() => r())) };
}

async function harness(baseUrl: string) {
  const dir = await mkdtemp(join(tmpdir(), 'lydian-s4-'));
  const manifestPath = join(dir, 'manifest.yaml');
  await writeFile(manifestPath, `
project: sprint4
reset_hook: POST /__test/reset
targets:
  web_portal:
    type: web
    driver: playwright
    base_url: "${baseUrl}"
actors:
  applicant:
    role: applicant
    allowed_targets: [web_portal]
seed_profiles:
  - name: seed-items
    target: web_portal
    method: POST
    path: /api/items
    body: { title: SeededTitle }
invariants:
  - id: items-listed
    target: web_portal
    path: /api/items
    expect_status: 200
`);
  return {
    manifestPath, outDir: join(dir, 'evidence'), dir,
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}

describe('resilience steps (B3)', () => {
  const cleanups: Array<() => Promise<void>> = [];
  afterAll(async () => { await Promise.all(cleanups.map((fn) => fn())); });

  it('double-submit without idempotency is caught by the at-most-1 step', async () => {
    const api = await startApi();
    cleanups.push(api.close);
    const h = await harness(api.url);
    cleanups.push(h.cleanup);
    const featurePath = join(h.dir, 'double.feature');
    await writeFile(featurePath, `
Feature: Double submit

  @negative
  Scenario: Concurrent creates duplicate without idempotency
    Given applicant is using web target "web_portal"
    When applicant sends 3 concurrent "POST" requests to "/api/items" with body "{\\"title\\":\\"dup\\"}"
    Then at most 1 concurrent request succeeded with write and invariant "items-listed" holds
`);
    const result: RunResult = await runScenario(h.manifestPath, featurePath, h.outDir);
    expect(result.status).toBe('failed');
    expect(api.items.length).toBe(3);
  }, 120000);

  it('network fault 503 once is injected and retry recovers the state check', async () => {
    const api = await startApi();
    cleanups.push(api.close);
    const h = await harness(api.url);
    cleanups.push(h.cleanup);
    const featurePath = join(h.dir, 'fault.feature');
    await writeFile(featurePath, `
Feature: Network fault

  @negative
  Scenario: 503 fault then retry succeeds
    Given applicant is using web target "web_portal"
    And seed profile "seed-items" is loaded
    And network faults inject 503 once on "**/api/items*" for actor "applicant"
    Then applicant retries request to "/api/items" and verifies it contains "SeededTitle"
`);
    const result: RunResult = await runScenario(h.manifestPath, featurePath, h.outDir);
    expect(result.status).toBe('passed');
  }, 120000);
});
