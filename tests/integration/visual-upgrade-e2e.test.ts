import { createServer, type Server } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createVisualServer } from '../fixtures/visual-web/server.js';
import { runScenario, type RunResult } from '../../src/cli/run-command.js';
import { parseVisualAudit } from '../../src/visual/rules.js';
import { WebPlaywrightAdapter } from '../../src/adapters/web-playwright.js';

type BoxMap = Record<string, [number, number, number, number] | 'not_found'>;

async function startStub(boxes: BoxMap) {
  const bodies: string[] = [];
  const server: Server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    bodies.push(raw);
    const message = (JSON.parse(raw) as { messages: Array<{ content: Array<{ type: string; text?: string }> }> })
      .messages[0]!.content.find((part) => part.type === 'text')?.text ?? '';
    const ids = [...message.matchAll(/- id: (\S+),/g)].map((m) => m[1]!);
    const results = ids.map((id) => {
      const box = boxes[id];
      if (!box || box === 'not_found') return { id, status: 'not_found' };
      return { id, status: 'found', bbox: box };
    });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ results }) }, finish_reason: 'stop' }] }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('stub bind failed');
  return { url: `http://127.0.0.1:${address.port}/v1`, bodies, close: () => new Promise<void>((r) => server.close(() => r())) };
}

interface Harness { manifestPath: string; outDir: string; dir: string; cleanup(): Promise<void> }

async function harness(baseUrl: string, stubUrl: string): Promise<Harness> {
  const dir = await mkdtemp(join(tmpdir(), 'lydian-vup-'));
  const manifestPath = join(dir, 'manifest.yaml');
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
      profile_id: sandbox-rtl
  providers:
    primary:
      profile_id: local-stub
      provider: local
      model: stub-model
  limits:
    max_calls_per_run: 10
    max_cost_microusd: 0
    attempt_timeout_ms: 5000
    run_timeout_ms: 20000
`);
  const operatorPath = join(dir, 'vision.yaml');
  await writeFile(operatorPath, `
profiles:
  local-stub:
    provider: local
    base_url: ${stubUrl}
    cost_per_1m_input_microusd: 0
    cost_per_1m_output_microusd: 0
capture_profiles:
  sandbox-rtl:
    origin: ${baseUrl}
    path_prefix: /
    session_kind: synthetic
    allow_full_viewport: true
    allow_canvas_regions: ["#chart-canvas"]
    sensitive_selectors: ["#secret"]
`);
  return {
    manifestPath, outDir: join(dir, 'evidence'), dir,
    cleanup: async () => {
      if (process.env.LYDIAN_VISION_CONFIG === operatorPath) delete process.env.LYDIAN_VISION_CONFIG;
      await rm(dir, { recursive: true, force: true });
    },
  };
}

async function withOperatorConfig<T>(path: string, fn: () => Promise<T>): Promise<T> {
  const prev = process.env.LYDIAN_VISION_CONFIG;
  process.env.LYDIAN_VISION_CONFIG = path;
  try {
    return await fn();
  } finally {
    if (prev === undefined) delete process.env.LYDIAN_VISION_CONFIG;
    else process.env.LYDIAN_VISION_CONFIG = prev;
  }
}

describe('vision upgrade e2e (VP-E01/VP-E02/VP-C01)', () => {
  const cleanups: Array<() => Promise<void>> = [];
  afterAll(async () => { await Promise.all(cleanups.map((fn) => fn())); });

  it('VP-E01: one batch request for six Persian labels audits UX math deterministically', async () => {
    const fixture = await createVisualServer();
    cleanups.push(fixture.close);
    const stub = await startStub({
      cta: [80, 140, 230, 210],
      sec: [260, 140, 340, 210],
      banner1: [0, 0, 1000, 130],
      icon1: [8, 8, 20, 33],
      chart: [20, 417, 255, 583],
      modal: 'not_found',
    });
    cleanups.push(stub.close);
    const h = await harness(fixture.url, stub.url);
    cleanups.push(h.cleanup);
    const featurePath = join(h.dir, 'batch.feature');
    await writeFile(featurePath, `
Feature: Persian batch UX audit

  @visual
  Scenario: Batch audit over RTL page
    Given applicant is using web target "web_portal"
    When applicant records advisory vision batch audit rule "VP-BATCH-1" on "web_portal"
      | id    | role           | label             |
      | cta   | primary_cta    | دکمه اصلی تأیید   |
      | sec   | secondary_cta  | دکمه فرعی         |
      | banner1 | banner       | بنر بالای صفحه    |
      | icon1 | icon           | آیکون بستن کوچک   |
      | chart | card           | نمودار فروش       |
      | modal | absent_modal   | پنجره مودال       |
`);
    const result: RunResult = await withOperatorConfig(join(h.dir, 'vision.yaml'), () =>
      runScenario(h.manifestPath, featurePath, h.outDir, undefined, false, { policy: { mode: 'exploratory' } }));
    expect(stub.bodies).toHaveLength(1); // exactly one batch request for 6 labels
    const runDir = join(h.outDir, result.runId);
    const audit = parseVisualAudit(JSON.parse(await readFile(join(runDir, 'steps', 'applicant-visual', 'visual-audit.json'), 'utf8')) as unknown);
    expect(audit.level).toBe('advisory');
    expect(audit.findings.some((f) => f.reason_code === 'tiny_target_below_minimum')).toBe(true);
    expect(audit.findings.some((f) => f.kind === 'primary-cta-hierarchy' && f.outcome === 'passed')).toBe(true);
    expect(audit.findings.some((f) => f.kind === 'clutter')).toBe(true);
    expect(audit.findings.some((f) => f.kind === 'vision-locate' && f.reason_code === 'located')).toBe(true);

    const baseline = join(runDir, 'steps', 'applicant-visual', 'visual-masked.png');
    const unchanged = await withOperatorConfig(join(h.dir, 'vision.yaml'), () =>
      runScenario(h.manifestPath, featurePath, h.outDir, undefined, false, {
        policy: { mode: 'exploratory', visualOnDiff: true, visualBaseline: baseline },
      }));
    expect(stub.bodies).toHaveLength(1);
    const diffAudit = parseVisualAudit(JSON.parse(await readFile(join(h.outDir, unchanged.runId, 'steps', 'applicant-visual', 'visual-audit.json'), 'utf8')) as unknown);
    expect(diffAudit.findings[0]?.reason_code).toBe('skipped_unchanged_baseline');
  }, 120000);

  it('VP-E01 canvas: approved canvas region is unmasked while secrets stay masked', async () => {
    const fixture = await createVisualServer();
    cleanups.push(fixture.close);
    const adapter = new WebPlaywrightAdapter({ targetId: 'web_portal', baseUrl: fixture.url });
    const handle = await adapter.startSession('applicant', { targetId: 'web_portal', options: { baseUrl: fixture.url } });
    await adapter.navigate(handle, '/');
    const capture = await adapter.captureVisualFrame(handle, {
      crop: { x: 0, y: 0, width: 1280, height: 720 },
      sensitiveSelectors: ['#secret'],
      unmaskSelectors: ['#chart-canvas'],
    });
    expect(capture.unknownRects.some((r) => r.y >= 290)).toBe(false); // canvas not in masked unknowns
    const secretPixel = await samplePixel(handle, capture.png, capture.sensitiveRects[0]!);
    expect(secretPixel).toEqual([255, 0, 255]);
    const canvasPixel = await samplePixel(handle, capture.png, { x: 64, y: 360, width: 1, height: 1 });
    expect(canvasPixel).not.toEqual([255, 0, 255]);
    const page = (handle.native as { page: import('@playwright/test').Page }).page;
    await page.evaluate(() => {
      const dialog = document.createElement('dialog');
      dialog.style.cssText = 'position:fixed;inset:0 auto auto 0;margin:0;width:150px;height:150px;background:#00ff00';
      document.body.appendChild(dialog);
      dialog.showModal();
    });
    const missingKeep = await adapter.captureVisualFrame(handle, {
      crop: { x: 0, y: 0, width: 1280, height: 720 },
      keepSelectors: ['#missing-keep-selector'],
    });
    expect(await samplePixel(handle, missingKeep.png, { x: 64, y: 100, width: 1, height: 1 })).toEqual([255, 0, 255]);
    await adapter.closeSession(handle);
  }, 120000);

  it('VP-C01: on-failure diagnosis records occluded_by_overlay without changing the verdict fingerprint', async () => {
    const fixture = await createVisualServer({ covered: true });
    cleanups.push(fixture.close);
    const stub = await startStub({
      target: [19, 167, 144, 228],
      floating_popup_or_cookie: [19, 167, 144, 228],
      blocking_modal: 'not_found',
      error_alert_banner: 'not_found',
    });
    cleanups.push(stub.close);
    const h = await harness(fixture.url, stub.url);
    cleanups.push(h.cleanup);
    const featurePath = join(h.dir, 'covered.feature');
    await writeFile(featurePath, `
Feature: Covered button

  Scenario: Covered essential button fails deterministically
    Given applicant is using web target "web_portal"
    Then applicant visual rule "VG-HIT-1" checks "#approve-btn" is clickable on "web_portal"
`);
    const folder = (runId: string) => join(h.outDir, runId);
    const plain: RunResult = await withOperatorConfig(join(h.dir, 'vision.yaml'), () =>
      runScenario(h.manifestPath, featurePath, h.outDir, undefined, false, { policy: { mode: 'exploratory' } }));
    expect(plain.status).toBe('failed');
    expect(stub.bodies).toHaveLength(0);
    const plainSummary = JSON.parse(await readFile(join(folder(plain.runId), 'summary.json'), 'utf8')) as { defects: Array<{ fingerprint: string }> };

    const diagnosed: RunResult = await withOperatorConfig(join(h.dir, 'vision.yaml'), () =>
      runScenario(h.manifestPath, featurePath, h.outDir, undefined, false, { policy: { onFailureVision: true } }));
    expect(diagnosed.status).toBe('failed');
    const diagnosedSummary = JSON.parse(await readFile(join(folder(diagnosed.runId), 'summary.json'), 'utf8')) as { defects: Array<{ fingerprint: string }> };
    expect(diagnosedSummary.defects[0]?.fingerprint).toBe(plainSummary.defects[0]?.fingerprint);

    const audit = parseVisualAudit(JSON.parse(await readFile(join(folder(diagnosed.runId), 'steps', 'applicant-visual-failure', 'visual-audit.json'), 'utf8')) as unknown);
    expect(audit.source).toBe('vision');
    expect(audit.findings[0]).toMatchObject({ kind: 'failure-diagnosis', reason_code: 'occluded_by_overlay', outcome: 'advisory' });
    expect(audit.findings[0]!.metric).toContain('floating_popup_or_cookie');
  }, 180000);

  it('VP-E02: strict blocks every vision trigger with zero model requests', async () => {
    const fixture = await createVisualServer();
    cleanups.push(fixture.close);
    const stub = await startStub({});
    cleanups.push(stub.close);
    const h = await harness(fixture.url, stub.url);
    cleanups.push(h.cleanup);
    const result: RunResult = await withOperatorConfig(join(h.dir, 'vision.yaml'), () =>
      runScenario(h.manifestPath, 'features/visual-vision-required.feature', h.outDir, undefined, false, {
        strict: true,
        policy: { mode: 'exploratory', visualAudit: true, onFailureVision: true, visualOnDiff: true, allowCloudVision: true },
      }));
    expect(result.status).toBe('coverage_gap');
    expect(stub.bodies).toHaveLength(0);
  }, 120000);
});

async function samplePixel(
  handle: { native?: unknown },
  png: Uint8Array,
  rect: { x: number; y: number; width: number; height: number },
): Promise<[number, number, number]> {
  const session = (handle as unknown as { native: { page: import('@playwright/test').Page } }).native;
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
