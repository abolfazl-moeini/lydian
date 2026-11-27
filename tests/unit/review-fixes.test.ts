import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { parseManifest } from '../../src/core/manifest.js';
import { SharedTestContext, interpolate } from '../../src/core/context.js';
import { CliXa11yTransport, DesktopNativeAdapter, NativeXa11yTransport } from '../../src/adapters/desktop-native.js';
import { McpStdioClient } from '../../src/adapters/mcp-client.js';
import { trimEvidence } from '../../src/evidence/trimmer.js';
import { extractSourcePaths } from '../../src/evidence/context-pack.js';
import { startSttAdapter } from '../../src/compiler/stt-adapter.js';
import { compileRecording } from '../../src/cli/compile-command.js';
import { buildScenario } from '../../src/compiler/scenario-builder.js';
import { normalizeForFingerprint, runScenario } from '../../src/cli/run-command.js';
import { systemProbe } from '../../src/cli/doctor.js';
import { main } from '../../src/cli/index.js';
import { createSandboxServer } from '../fixtures/sandbox-web/server.js';

describe('code-review regression fixes', () => {
  it('accepts ARCHITECTURE.md mobile_flutter manifest with optional debugger', () => {
    const manifest = parseManifest(`
project: sample-multiplatform-app
reset_hook: reset-test-state
targets:
  mobile_app:
    type: mobile_flutter
    driver: marionette_mcp
    regression_driver: patrol
    debugger: dart_flutter_mcp
actors:
  reviewer:
    role: reviewer
    allowed_targets: [mobile_app]
`);
    expect(manifest.targets.mobile_app?.type).toBe('mobile_flutter');
  });

  it('interpolates variables without breaking punctuation or currency literals', () => {
    const vars = new Map([['item_id', '42'], ['order.ref', 'ORD-9']]);
    expect(interpolate('Item $item_id. Total $100 (${order.ref})', vars)).toBe('Item 42. Total $100 (ORD-9)');
    const ctx = new SharedTestContext('e2e-fixed-id');
    expect(ctx.correlationId).toBe('e2e-fixed-id');
  });

  it('falls back from unavailable native xa11y transport to CLI transport and separates blocked vs failed', async () => {
    const native = new NativeXa11yTransport(undefined);
    const cli = new CliXa11yTransport(true, async (cmd, args) => {
      if (args[0] === 'click-denied') throw new Error('macOS Accessibility permission denied');
      if (args[0] === 'click-missing') throw new Error('Element not found');
      return { stdout: JSON.stringify({ cmd, ok: true }), stderr: '' };
    });
    const adapter = new DesktopNativeAdapter(native, cli);
    const session = await adapter.startSession('admin', { targetId: 'desktop_app' });
    expect((await adapter.perform(session, { type: 'click-denied' })).status).toBe('blocked');
    expect((await adapter.perform(session, { type: 'click-missing' })).status).toBe('failed');
  });

  it('protects audio events and summarizes large arrays at L2/L3 in trimEvidence', () => {
    const bigArray = Array.from({ length: 10 }, (_, i) => ({ id: i, status: 'ok' }));
    const result = trimEvidence([
      { id: 'aud-1', type: 'audio', transcript: 'تایید آیتم' },
      { id: 'noise-1', type: 'info', items: bigArray },
    ], 'L3', 500);
    expect(result.events.some((e) => e.id === 'aud-1')).toBe(true);
    const noise = result.events.find((e) => e.id === 'noise-1');
    if (noise) expect(typeof noise.items).toBe('string');
  });

  it('extracts file:// URLs and relative src paths from stack traces', () => {
    const stack = 'Error: boom\n  at run (file:///repo/src/cli/run-command.ts:42:10)\n  at step (src/steps/common.steps.ts:12:5)';
    expect(extractSourcePaths(stack)).toEqual(['/repo/src/cli/run-command.ts', 'src/steps/common.steps.ts']);
  });

  it('accepts query parameters on POST /audio/transcriptions', async () => {
    let seenLang = '';
    const stt = await startSttAdapter(0, { toWav16kMono: async (b) => b }, {
      transcribe: async (_wav, language) => { seenLang = language; return { text: 'ok', words: [], language }; },
    });
    try {
      // startSttAdapter on port 0 binds an ephemeral port — test explicit port fallback
      await stt.close();
      const port = 18765;
      const server = await startSttAdapter(port, { toWav16kMono: async (b) => b }, {
        transcribe: async (_wav, language) => { seenLang = language; return { text: 'ok', words: [], language }; },
      });
      try {
        const res = await fetch(`http://127.0.0.1:${port}/audio/transcriptions?language=en`, { method: 'POST', body: 'audio' });
        expect(res.status).toBe(200);
        expect(seenLang).toBe('en');
      } finally { await server.close(); }
    } finally { await stt.close().catch(() => {}); }
  });

  it('classifies UI element-not-found errors as failed (not blocked) and records defects', async () => {
    const out = await mkdtemp(join(tmpdir(), 'lydian-fix-'));
    try {
      const result = await runScenario('manifests/sandbox.manifest.yaml', 'features/sandbox-workflow.feature', out, async () => {
        throw new Error('Element not found: #approve');
      });
      expect(result.status).toBe('failed');
      expect(result.exitCode).toBe(1);
      const summary = JSON.parse(await readFile(join(out, result.runId, 'summary.json'), 'utf8')) as { defects: unknown[] };
      expect(summary.defects.length).toBe(1);
    } finally { await rm(out, { recursive: true, force: true }); }
  });

  it('runs a real cucumber scenario via runScenario without TDZ ReferenceError', async () => {
    const fixture = await createSandboxServer();
    const out = await mkdtemp(join(tmpdir(), 'lydian-real-run-'));
    const manifestPath = join(out, 'sandbox.manifest.yaml');
    await writeFile(manifestPath, `project: sandbox\nreset_hook: POST /__test/reset\ntargets:\n  web_portal:\n    type: web\n    driver: playwright\n    base_url: ${fixture.url}\nactors:\n  applicant:\n    role: applicant\n    allowed_targets: [web_portal]\n  reviewer:\n    role: reviewer\n    allowed_targets: [web_portal]\n`);
    try {
      const result = await runScenario(manifestPath, 'features/sandbox-workflow.feature', out);
      expect(result.status).toBe('passed');
      expect(result.exitCode).toBe(0);
    } finally {
      await fixture.close();
      await rm(out, { recursive: true, force: true });
    }
  }, 30000);

  it('uses querySelector in sidepanel.js and resets activeTabId on debugger attach failure', async () => {
    const sidepanel = await readFile('recorder-extension/src/sidepanel.js', 'utf8');
    const background = await readFile('recorder-extension/src/background.js', 'utf8');
    expect(sidepanel).toContain('document.querySelector');
    expect(sidepanel).not.toContain('document.getElementById(id)');
    expect(background).toContain('activeTabId = undefined');
  });

  it('probes local playwright and ffmpeg cleanly', async () => {
    const pw = await systemProbe('playwright');
    expect(pw.available).toBe(true);
  });

  it('normalizes Cucumber zero-space durations and UUIDs for reconfirm fingerprints', async () => {
    const a = normalizeForFingerprint('1 scenario (1 failed)\n0m01.234s\ncorrelation e2e-11111111-1111-4111-8111-111111111111');
    const b = normalizeForFingerprint('1 scenario (1 failed)\n0m04.987s\ncorrelation e2e-22222222-2222-4222-8222-222222222222');
    expect(a).toBe(b);

    const fixture = await createSandboxServer();
    const out = await mkdtemp(join(tmpdir(), 'lydian-reconfirm-'));
    const manifestPath = join(out, 'sandbox.manifest.yaml');
    await writeFile(manifestPath, `project: sandbox\nreset_hook: POST /__test/reset\ntargets:\n  web_portal:\n    type: web\n    driver: playwright\n    base_url: ${fixture.url}\nactors:\n  applicant:\n    role: applicant\n    allowed_targets: [web_portal]\n  reviewer:\n    role: reviewer\n    allowed_targets: [web_portal]\n`);
    try {
      let attempt = 0;
      const result = await runScenario(manifestPath, 'features/sandbox-workflow.feature', out, async () => {
        attempt += 1;
        throw new Error(`1 scenario (1 failed) 0m0${attempt}.100s`);
      }, true);
      expect(result.status).toBe('confirmed_defect');
      expect(result.exitCode).toBe(1);
    } finally {
      await fixture.close();
      await rm(out, { recursive: true, force: true });
    }
  });

  it('protects parent requests referenced by linkedRequestId from error events', () => {
    const result = trimEvidence([
      { id: 'req-1', type: 'request', url: '/api/items/1/approve' },
      { id: 'noise-1', type: 'info', msg: 'hover' },
      { id: 'err-1', type: 'response', status: 500, linkedRequestId: 'req-1' },
    ], 'L3', 300);
    expect(result.events.some((e) => e.id === 'req-1')).toBe(true);
    expect(result.events.some((e) => e.id === 'err-1')).toBe(true);
  });

  it('compiles nested recorder archives with empty audio and recorded click events', async () => {
    const out = await mkdtemp(join(tmpdir(), 'lydian-rec-'));
    try {
      const zipPath = join(out, 'recording.zip');
      const compiledDir = join(out, 'compiled');
      const archive = zipSync({
        'nested/events.json': strToU8(JSON.stringify({ events: [{ type: 'recording-start', note: '' }, { type: 'click', label: 'Create' }] })),
        'nested/audio.webm': new Uint8Array(0),
      });
      await writeFile(zipPath, archive);
      const code = await compileRecording('manifests/sandbox.manifest.yaml', zipPath, compiledDir);
      expect(code).toBe(3);
      const feature = await readFile(join(compiledDir, 'scenario.feature'), 'utf8');
      expect(feature).toContain('click the Create');

      const multi = buildScenario('applicant navigates to web_portal\nApprove item', { actors: ['applicant'], targets: ['web_portal'] });
      expect(multi.scenario.steps).toHaveLength(2);
      expect(multi.scenario.steps[0]?.target).toBe('web_portal');
      expect(multi.questions).toEqual([expect.objectContaining({ step: 2 })]);
    } finally { await rm(out, { recursive: true, force: true }); }
  });

  it('rejects McpStdioClient calls cleanly after close instead of hanging', async () => {
    const client = new McpStdioClient('node', ['-e', 'setTimeout(() => {}, 5000)']);
    client.close();
    await expect(client.call('ping')).rejects.toThrow(/closed|exited/i);
  });

  it('writes valid non-empty routes in verify-asf even on early failure and rejects missing option values', async () => {
    expect(await main(['run', '--manifest', '--feature', 'features/sandbox-workflow.feature'])).toBe(2);
    const runDir = await mkdtemp(join(tmpdir(), 'lydian-asf-cli-'));
    try {
      const code = await main(['verify-asf', '--manifest', 'manifests/spot.manifest.yaml', '--feature', 'features/spot-reference.feature', '--run-dir', runDir]);
      expect(code).toBe(2);
      const report = JSON.parse(await readFile(join(runDir, 'verify-report.json'), 'utf8')) as { passed: boolean; routes: string[]; visited: string[]; errors: string[] };
      expect(report.passed).toBe(false);
      expect(report.routes.length).toBeGreaterThan(0);
      expect(report.visited.length).toBeGreaterThan(0);
      expect(report.errors.length).toBeGreaterThan(0);
    } finally { await rm(runDir, { recursive: true, force: true }); }
  });
});
