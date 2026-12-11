import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseManifest } from '../../src/core/manifest.js';
import { createRegistry } from '../../src/adapters/factory.js';
import { WebPlaywrightAdapter } from '../../src/adapters/web-playwright.js';
import { runScenario } from '../../src/cli/run-command.js';

describe('LYD-1..LYD-5: Lifecycle isolation, lydian/steps SDK, headers/TLS/origin isolation, and HTTP adapter (TDD)', () => {
  let server: Server;
  let baseUrl = '';
  let workDir = '';
  const seenRequests: Array<{ url: string; monitorKey?: string; cookie?: string }> = [];

  beforeAll(async () => {
    workDir = mkdtempSync(join(tmpdir(), 'lydian-sdk-tdd-'));
    server = createServer((req, res) => {
      const reqUrl = req.url || '/';
      seenRequests.push({
        url: reqUrl,
        ...(req.headers['x-monitor-key'] ? { monitorKey: String(req.headers['x-monitor-key']) } : {}),
        ...(req.headers.cookie ? { cookie: String(req.headers.cookie) } : {}),
      });

      if (reqUrl === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><html><body><h1 id="title">Lydian Ready</h1><img src="http://127.0.0.1:1/blocked-ext.png" alt="x"></body></html>`);
        return;
      }

      if (reqUrl === '/api/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, service: 'nikamooz-e2e' }));
        return;
      }

      res.writeHead(404);
      res.end('Not found');
    });

    await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', () => resolveListen()));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Server failed');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    if (workDir) rmSync(workDir, { recursive: true, force: true });
  });

  it('LYD-3 + LYD-4: parses extended manifest options, forwards env headers & storageState, and wires real HTTP adapter', async () => {
    const storagePath = join(workDir, 'actor.json');
    writeFileSync(
      storagePath,
      JSON.stringify({
        cookies: [
          {
            name: 'lydian_session',
            value: 'tok-99',
            domain: '127.0.0.1',
            path: '/',
            expires: -1,
            httpOnly: false,
            secure: false,
            sameSite: 'Lax',
          },
        ],
        origins: [],
      }),
      'utf8',
    );

    const manifest = parseManifest({
      project: 'nikamooz-sdk-test',
      reset_hook: 'true',
      targets: {
        web_app: {
          type: 'web',
          driver: 'playwright',
          base_url: baseUrl,
          ignore_https_errors: true,
          block_external_origins: true,
          allowed_origins: [baseUrl],
          extra_headers_env: { 'X-Monitor-Key': 'LYDIAN_TEST_MONITOR_KEY' },
        },
        api_app: {
          type: 'http',
          base_url: baseUrl,
          ignore_https_errors: true,
          extra_headers_env: { 'X-Monitor-Key': 'LYDIAN_TEST_MONITOR_KEY' },
        },
      },
      actors: {
        student: { role: 'student', allowed_targets: ['web_app', 'api_app'] },
      },
    });

    process.env.LYDIAN_TEST_MONITOR_KEY = 'waf-key-777';
    try {
      const registry = createRegistry(manifest, { correlationId: 'corr-1' });
      const web = registry.get('web_app') as WebPlaywrightAdapter;
      const handle = await web.startSession('student', {
        targetId: 'web_app',
        options: { storageState: storagePath },
      });
      await web.navigate(handle, '/');
      const evidence = await web.collectEvidence(handle, 'home');
      expect((evidence.errors as string[] | undefined) ?? []).toHaveLength(0);
      await web.closeSession(handle);

      const webHit = seenRequests.find((r) => r.url === '/');
      expect(webHit?.monitorKey).toBe('waf-key-777');
      expect(webHit?.cookie).toContain('lydian_session=tok-99');

      const httpAdapter = registry.get('api_app');
      const apiHandle = await httpAdapter.startSession('student', { targetId: 'api_app' });
      const apiOk = await httpAdapter.queryState(apiHandle, {
        type: 'api-contains',
        path: '/api/health',
        expected: 'nikamooz-e2e',
      });
      expect(apiOk).toBe(true);
      await httpAdapter.closeSession(apiHandle);
    } finally {
      delete process.env.LYDIAN_TEST_MONITOR_KEY;
    }
  });

  it('LYD-1 + LYD-2 + LYD-5: external custom --steps using lydian/steps passes --strict with valid AsfReport and forwards LYDIAN_BASE_URL to reset_hook', async () => {
    const manifestPath = join(workDir, 'nikamooz.yaml');
    const featurePassPath = join(workDir, 'pass.feature');
    const featureFailPath = join(workDir, 'fail.feature');
    const resetEnvOut = join(workDir, 'reset-env.txt');
    const customStepsPath = join(workDir, 'custom.steps.ts');
    const sdkEntry = resolve(process.cwd(), 'dist/src/steps/sdk.js');

    writeFileSync(
      manifestPath,
      [
        'project: nikamooz-ext-steps',
        `reset_hook: 'printf "%s|%s" "$LYDIAN_PROJECT" "$LYDIAN_BASE_URL" > ${JSON.stringify(resetEnvOut)}'`,
        'targets:',
        '  web_app:',
        '    type: web',
        '    driver: playwright',
        `    base_url: "${baseUrl}"`,
        '    ignore_https_errors: true',
        '    block_external_origins: true',
        'actors:',
        '  student:',
        '    role: student',
        '    allowed_targets: [web_app]',
        '',
      ].join('\n'),
      'utf8',
    );

    writeFileSync(
      featurePassPath,
      [
        'Feature: Custom SDK step lifecycle',
        '  Scenario: External steps pass without common.steps.ts',
        '    Given student opens "/" on "web_app"',
        '    Then student verifies 4-layer proof on "/" and "/api/health"',
        '',
      ].join('\n'),
      'utf8',
    );

    writeFileSync(
      featureFailPath,
      [
        'Feature: Failing scenario triggers reset_hook',
        '  Scenario: Deliberate assertion failure captures LYDIAN_BASE_URL during reset',
        '    Given student opens "/" on "web_app"',
        '    Then student fails a deliberate check',
        '',
      ].join('\n'),
      'utf8',
    );

    writeFileSync(
      customStepsPath,
      `
import { Given, Then, OfficialStatusError, type LydianWorld } from ${JSON.stringify(sdkEntry)};

Given('{word} opens {string} on {string}', async function (this: LydianWorld, actor: string, route: string, target: string) {
  await this.step(async () => {
    this.requireActor(actor, target);
    const adapter = this.adapter(target);
    const handle = await adapter.startSession(actor, { targetId: target });
    this.context.setSession(actor, target, handle);
    this.actorTargets.set(actor, target);
    this.handles.set(actor + ':' + target, handle.id);
    await adapter.navigate(handle, route);
  });
});

Then('{word} verifies 4-layer proof on {string} and {string}', async function (this: LydianWorld, actor: string, route: string, apiPath: string) {
  await this.step(async () => {
    const target = this.activeTarget(actor);
    const adapter = this.adapter(target);
    const handle = this.session(actor, target);
    await adapter.perform(handle, { type: 'reload' });
    const uiAfterReload = String(await adapter.queryState(handle, { type: 'text', text: 'Lydian Ready' })).includes('Lydian Ready');
    const apiMatches = (await adapter.queryState(handle, { type: 'api-contains', path: apiPath, expected: 'nikamooz-e2e' })) === true;
    const gate = this.proofGate.verify({ uiAfterReload, networkClean: true, apiMatches, crossSessionMatches: true }, 'spec');
    this.assertions.push({ actor, stepId: 'proof', layers: gate.layers });
    if (!gate.passed) throw new OfficialStatusError('failed', 'ProofGate failed');
    this.proofsRun += 1;
  });
});

Then('{word} fails a deliberate check', async function (this: LydianWorld, _actor: string) {
  await this.step(async () => {
    throw new OfficialStatusError('failed', 'Expected failure for reset_hook verification');
  });
});
`,
      'utf8',
    );

    const evidenceOut = join(workDir, 'evidence');
    const passRes = await runScenario(manifestPath, featurePassPath, evidenceOut, undefined, false, {
      stepPaths: [customStepsPath],
      strict: true,
    });
    expect(passRes.status).toBe('passed');
    expect(passRes.exitCode).toBe(0);
    expect(passRes.runtimeReport?.passed).toBe(true);
    expect(passRes.statusFile?.status).toBe('passed');

    const failRes = await runScenario(manifestPath, featureFailPath, evidenceOut, undefined, true, {
      stepPaths: [customStepsPath],
      strict: true,
    });
    expect(failRes.status).toBe('confirmed_defect');
    const recordedReset = readFileSync(resetEnvOut, 'utf8');
    expect(recordedReset).toBe(`nikamooz-ext-steps|${baseUrl}`);
  }, 60000);
});
