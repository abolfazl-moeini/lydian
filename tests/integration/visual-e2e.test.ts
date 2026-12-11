import { createServer, type Server } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createVisualServer } from '../fixtures/visual-web/server.js';
import { runScenario } from '../../src/cli/run-command.js';
import { parseAsfReport } from '../../src/integrations/asf-report.js';
import { parseVisualAudit } from '../../src/visual/rules.js';
import { WebPlaywrightAdapter } from '../../src/adapters/web-playwright.js';
import { buildSanitizedFrame } from '../../src/visual/frame.js';
import type { RunResult } from '../../src/cli/run-command.js';

async function startModelStub() {
  const bodies: string[] = [];
  const server: Server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    bodies.push(raw);
    const message = (JSON.parse(raw) as { messages: Array<{ content: Array<{ type: string; text?: string }> }> })
      .messages[0]!.content.find((part) => part.type === 'text')?.text ?? '';
    const ids = [...message.matchAll(/- id: (\S+),/g)].map((m) => m[1]!);
    const payload = { results: ids.map((id) => ({ id, status: 'found', bbox: [10, 100, 200, 160] })) };
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) }, finish_reason: 'stop' }] }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('stub bind failed');
  return { url: `http://127.0.0.1:${address.port}/v1`, bodies, close: () => new Promise<void>((r) => server.close(() => r())) };
}

interface Harness { manifestPath: string; outDir: string; cleanup(): Promise<void>; operatorPath: string }

async function harness(baseUrl: string, stubUrl?: string, maxCalls = 10): Promise<Harness> {
  const dir = await mkdtemp(join(tmpdir(), 'lydian-ve2e-'));
  const manifestPath = join(dir, 'manifest.yaml');
  const providerBlock = stubUrl
    ? `
  providers:
    primary:
      profile_id: local-stub
      provider: local
      model: stub-model`
    : '';
  await writeFile(manifestPath, `
project: lydian-visual-sandbox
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
  reviewer:
    role: reviewer
    allowed_targets: [web_portal]
visual_grounding:
  enabled: true
  allow_cloud_vision: false
  capture_profiles:
    - target: web_portal
      profile_id: sandbox-rtl${providerBlock}
  limits:
    max_calls_per_run: ${maxCalls}
    max_cost_microusd: 0
    attempt_timeout_ms: 5000
    run_timeout_ms: 20000
`);
  const operatorPath = join(dir, 'vision.yaml');
  await writeFile(operatorPath, `
profiles:
  local-stub:
    provider: local
    base_url: ${stubUrl ?? 'http://127.0.0.1:9/v1'}
    cost_per_1m_input_microusd: 0
    cost_per_1m_output_microusd: 0
capture_profiles:
  sandbox-rtl:
    origin: ${baseUrl}
    path_prefix: /
    session_kind: synthetic
    sensitive_selectors: ["#secret"]
    keep_selectors: ["#approve-btn"]
`);
  return {
    manifestPath, outDir: join(dir, 'evidence'), operatorPath,
    cleanup: async () => { await rm(dir, { recursive: true, force: true }); },
  };
}

describe('visual grounding e2e (VG-E01/VG-E02/VG-E03/VG-C03)', () => {
  const cleanups: Array<() => Promise<void>> = [];
  afterAll(async () => { await Promise.all(cleanups.map((fn) => fn())); });

  it('VG-E01 healthy: deterministic rules pass with the four-layer proof; VG-C03 transport agrees', async () => {
    const fixture = await createVisualServer();
    cleanups.push(fixture.close);
    const h = await harness(fixture.url);
    cleanups.push(h.cleanup);
    const result: RunResult = await runScenario(h.manifestPath, 'features/visual-geometry.feature', h.outDir);
    expect(result.status).toBe('passed');
    expect(result.exitCode).toBe(0);
    const runDir = join(h.outDir, result.runId);
    const audit = parseVisualAudit(JSON.parse(await readFile(join(runDir, 'steps', 'applicant-visual', 'visual-audit.json'), 'utf8')) as unknown);
    expect(audit.level).toBe('blocking');
    expect(audit.findings.every((f) => f.outcome === 'passed')).toBe(true);
    const report = parseAsfReport(JSON.parse(await readFile(join(runDir, 'verify-report.json'), 'utf8')) as unknown);
    expect(report.passed).toBe(true);
  }, 120000);

  it('VG-E01 covered: blocked essential button fails with rule id and ASF report agrees (VG-C03)', async () => {
    const fixture = await createVisualServer({ covered: true });
    cleanups.push(fixture.close);
    const h = await harness(fixture.url);
    cleanups.push(h.cleanup);
    const result = await runScenario(h.manifestPath, 'features/visual-geometry.feature', h.outDir);
    expect(result.status).toBe('failed');
    expect(result.output).toContain('VG-HIT-1');
    const runDir = join(h.outDir, result.runId);
    const report = parseAsfReport(JSON.parse(await readFile(join(runDir, 'verify-report.json'), 'utf8')) as unknown);
    expect(report.passed).toBe(false);
    expect(report.errors.join(' ')).toContain('VG-HIT-1');
    const summary = JSON.parse(await readFile(join(runDir, 'summary.json'), 'utf8')) as { status: string; defects: Array<{ fingerprint: string }> };
    expect(summary.status).toBe('failed');
    expect(summary.defects[0]?.fingerprint).toMatch(/^sha256:[0-9a-f]{64}$/);
  }, 120000);

  it('VG-E02 strict: vision-required feature is coverage_gap with zero model requests', async () => {
    const fixture = await createVisualServer();
    cleanups.push(fixture.close);
    const stub = await startModelStub();
    cleanups.push(stub.close);
    const h = await harness(fixture.url, stub.url);
    cleanups.push(h.cleanup);
    const prev = process.env.LYDIAN_VISION_CONFIG;
    process.env.LYDIAN_VISION_CONFIG = h.operatorPath;
    let result: RunResult;
    try {
      result = await runScenario(h.manifestPath, 'features/visual-vision-required.feature', h.outDir, undefined, false, { strict: true });
    } finally {
      if (prev === undefined) delete process.env.LYDIAN_VISION_CONFIG;
      else process.env.LYDIAN_VISION_CONFIG = prev;
    }
    expect(result.status).toBe('coverage_gap');
    expect(result.exitCode).toBe(1);
    expect(stub.bodies).toHaveLength(0);
  }, 120000);

  it('packaged step imports work from an empty working directory (no cucumber.mjs, no src/)', async () => {
    const fixture = await createVisualServer();
    cleanups.push(fixture.close);
    const h = await harness(fixture.url);
    cleanups.push(h.cleanup);
    const emptyDir = await mkdtemp(join(tmpdir(), 'lydian-empty-cwd-'));
    cleanups.push(() => rm(emptyDir, { recursive: true, force: true }));
    const previousCwd = process.cwd();
    const featurePath = resolve('features/visual-geometry.feature');
    let result: RunResult;
    try {
      process.chdir(emptyDir);
      result = await runScenario(h.manifestPath, featurePath, h.outDir);
    } finally {
      process.chdir(previousCwd);
    }
    expect(result.status).toBe('passed');
    expect(result.output).not.toContain('Undefined scenarios');
  }, 120000);

  it('VG-E03: real capture masks canary and iframe pixels; exploratory advisory never changes the verdict', async () => {
    const fixture = await createVisualServer();
    cleanups.push(fixture.close);
    const stub = await startModelStub();
    cleanups.push(stub.close);

    const adapter = new WebPlaywrightAdapter({ targetId: 'web_portal', baseUrl: fixture.url });
    const handle = await adapter.startSession('applicant', { targetId: 'web_portal', options: { baseUrl: fixture.url } });
    await adapter.navigate(handle, '/');
    const capture = await adapter.captureVisualFrame(handle, {
      crop: { x: 0, y: 0, width: 1280, height: 720 },
      sensitiveSelectors: ['#secret'],
    });
    expect(capture.sensitiveRects.length).toBeGreaterThan(0);
    expect(capture.unknownRects.length).toBeGreaterThan(0); // iframe is an unknown surface
    const frame = buildSanitizedFrame({
      pngBytes: capture.png, viewport: { width: 1280, height: 720 },
      crop: { x: 0, y: 0, width: 1280, height: 720 },
      questions: [{ id: 'approve-selected-button', label: 'Approve selected button' }],
    });
    const secretPixel = await samplePixel(adapter, handle, frame.bytes, capture.sensitiveRects[0]!);
    expect(secretPixel).toEqual([255, 0, 255]);
    const approvePixel = await samplePixel(adapter, handle, frame.bytes, { x: 104, y: 142, width: 1, height: 1 });
    expect(approvePixel).not.toEqual([255, 0, 255]);
    await adapter.closeSession(handle);

    // Advisory in exploratory mode: main proof still decides, audit is advisory-only.
    const h = await harness(fixture.url, stub.url);
    cleanups.push(h.cleanup);
    const featurePath = join(h.outDir, '..', 'advisory.feature');
    await writeFile(featurePath, `
Feature: Advisory vision audit

  Scenario: Advisory audit alongside the four-layer proof
    Given applicant is using web target "web_portal"
    And reviewer is using web target "web_portal"
    When applicant creates item "Visual item 9" through the UI
    When applicant records advisory vision audit rule "VG-VISION-1" for label "Approve selected button" on "web_portal"
    Then applicant proves item "Visual item 9" after reload at API path "/api/items?status=pending" and in reviewer session
`);
    const prev = process.env.LYDIAN_VISION_CONFIG;
    process.env.LYDIAN_VISION_CONFIG = h.operatorPath;
    let result: RunResult;
    try {
      result = await runScenario(h.manifestPath, featurePath, h.outDir, undefined, false, {
        policy: { mode: 'exploratory', allowCloudVision: false },
      });
    } finally {
      if (prev === undefined) delete process.env.LYDIAN_VISION_CONFIG;
      else process.env.LYDIAN_VISION_CONFIG = prev;
    }
    expect(result.status).toBe('passed');
    expect(stub.bodies.length).toBeGreaterThan(0);
    const runDir = join(h.outDir, result.runId);
    expect(existsSync(join(runDir, 'steps', 'applicant-visual', 'visual-masked.png'))).toBe(true);
    const audit = parseVisualAudit(JSON.parse(await readFile(join(runDir, 'steps', 'applicant-visual', 'visual-audit.json'), 'utf8')) as unknown);
    expect(audit.level).toBe('advisory');
    expect(audit.source).toBe('vision');
  }, 180000);

  it('VG-E02b: vision calls are capped per run, not per step', async () => {
    const fixture = await createVisualServer();
    cleanups.push(fixture.close);
    const stub = await startModelStub();
    cleanups.push(stub.close);
    const h = await harness(fixture.url, stub.url, 1);
    cleanups.push(h.cleanup);
    const featurePath = join(h.outDir, '..', 'budget.feature');
    await writeFile(featurePath, `
Feature: Shared vision budget

  Scenario: The second advisory audit cannot exceed the run budget
    Given applicant is using web target "web_portal"
    And reviewer is using web target "web_portal"
    When applicant creates item "Budget item" through the UI
    When applicant records advisory vision audit rule "VG-VISION-1" for label "Approve selected button" on "web_portal"
    When applicant records advisory vision audit rule "VG-VISION-2" for label "Tiny icon" on "web_portal"
    Then applicant proves item "Budget item" after reload at API path "/api/items?status=pending" and in reviewer session
`);
    const prev = process.env.LYDIAN_VISION_CONFIG;
    process.env.LYDIAN_VISION_CONFIG = h.operatorPath;
    let result: RunResult;
    try {
      result = await runScenario(h.manifestPath, featurePath, h.outDir, undefined, false, {
        policy: { mode: 'exploratory', allowCloudVision: false },
      });
    } finally {
      if (prev === undefined) delete process.env.LYDIAN_VISION_CONFIG;
      else process.env.LYDIAN_VISION_CONFIG = prev;
    }
    expect(result.status).toBe('passed');
    expect(stub.bodies).toHaveLength(1); // the run budget allows exactly one model call
    const audit = parseVisualAudit(JSON.parse(await readFile(join(h.outDir, result.runId, 'steps', 'applicant-visual', 'visual-audit.json'), 'utf8')) as unknown);
    expect(audit.findings[0]?.reason_code).toBe('budget_exhausted');
  }, 180000);
});

async function samplePixel(adapter: WebPlaywrightAdapter, handle: { id: string }, png: Uint8Array, rect: { x: number; y: number; width: number; height: number }): Promise<[number, number, number]> {
  const session = (handle as unknown as { native: { page: import('@playwright/test').Page } }).native;
  void adapter;
  const dataUrl = `data:image/png;base64,${Buffer.from(png).toString('base64')}`;
  return session.page.evaluate(async ([url, px, py]) => {
    const img = new Image();
    await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(new Error('img load failed')); img.src = url; });
    const canvas = document.createElement('canvas');
    canvas.width = img.width; canvas.height = img.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const pixel = ctx.getImageData(Math.floor(px), Math.floor(py), 1, 1).data;
    return [pixel[0]!, pixel[1]!, pixel[2]!] as [number, number, number];
  }, [dataUrl, rect.x + rect.width / 2, rect.y + rect.height / 2] as const);
}
