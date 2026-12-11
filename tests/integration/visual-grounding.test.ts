import { createServer, type Server } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parseManifest } from '../../src/core/manifest.js';
import { parseOperatorVisionConfig } from '../../src/visual/config.js';
import { createVisionProvider } from '../../src/visual/factory.js';
import { resolveExecutionPolicy } from '../../src/visual/policy.js';
import { buildSanitizedFrame } from '../../src/visual/frame.js';
import { DiskVisionCache } from '../../src/visual/cache.js';
import { minimalPng } from '../support/png.js';

// Loopback model stub: records requests, answers one found result per prompted id.
async function startStub() {
  const bodies: string[] = [];
  const server: Server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    bodies.push(raw);
    const message = (JSON.parse(raw) as { messages: Array<{ content: Array<{ type: string; text?: string }> }> })
      .messages[0]!.content.find((part) => part.type === 'text')?.text ?? '';
    const ids = [...message.matchAll(/- id: (\S+),/g)].map((m) => m[1]!);
    const payload = { results: ids.map((id) => ({ id, status: 'found', bbox: [100, 100, 500, 400] })) };
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) }, finish_reason: 'stop' }] }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('stub bind failed');
  return { url: `http://127.0.0.1:${address.port}/v1`, bodies, close: () => new Promise<void>((r) => server.close(() => r())) };
}

function manifestYaml(baseUrl: string) {
  return `
project: visual-contract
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
`;
}

describe('visual grounding contract (VG-C01/VG-C02)', () => {
  const cleanups: Array<() => Promise<void>> = [];
  afterAll(async () => { await Promise.all(cleanups.map((fn) => fn())); });

  it('VG-C01: public provider path sends a real masked frame to a loopback stub and caches on disk', async () => {
    const stub = await startStub();
    cleanups.push(stub.close);
    const dir = await mkdtemp(join(tmpdir(), 'lydian-vc-'));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const manifest = parseManifest(manifestYaml('http://127.0.0.1:4173'));
    const operator = parseOperatorVisionConfig({
      profiles: { 'local-stub': { provider: 'local', base_url: stub.url, cost_per_1m_input_microusd: 0, cost_per_1m_output_microusd: 0 } },
      capture_profiles: { 'sandbox-rtl': { origin: 'http://127.0.0.1:4173', session_kind: 'synthetic', sensitive_selectors: ['#secret'] } },
    });
    const policy = resolveExecutionPolicy({ mode: 'exploratory', allowCloudVision: false });
    const png = minimalPng(4, 4, [{ type: 'tEXt', data: 'Comment\0CANARY-SECRET-123' }]);
    const frame = buildSanitizedFrame({
      pngBytes: png, viewport: { width: 4, height: 4 }, crop: { x: 0, y: 0, width: 4, height: 4 },
      questions: [{ id: 'approve', label: 'Approve selected button' }],
    });
    const ctx = { project: 'visual-contract', environment: 'web_portal', actor: 'applicant', target: 'web_portal' };

    const first = createVisionProvider({ policy, manifestVg: manifest.visual_grounding, operator });
    const outcome = await first.provider.locateBatch(frame, [{ id: 'approve', label: 'Approve selected button' }], ctx);
    expect(outcome.status).toBe('ok');
    expect(stub.bodies).toHaveLength(1);
    expect(stub.bodies[0]).toContain('data:image/png;base64,');
    const sentImage = Buffer.from(stub.bodies[0]!.match(/base64,([A-Za-z0-9+/=]+)/)![1]!, 'base64');
    expect(sentImage.includes(Buffer.from('CANARY-SECRET-123'))).toBe(false); // png metadata stripped before transport
    expect(stub.bodies[0]).not.toContain('CANARY-SECRET-123');

    const diskDir = join(dir, 'cache');
    const withDisk = createVisionProvider({ policy, manifestVg: manifest.visual_grounding, operator, cache: new DiskVisionCache({ dir: diskDir }) });
    const diskOutcome = await withDisk.provider.locateBatch(frame, [{ id: 'approve', label: 'Approve selected button' }], ctx);
    expect(diskOutcome.status).toBe('ok');
    expect(stub.bodies).toHaveLength(2); // first disk provider had an empty cache
    const cached = createVisionProvider({ policy, manifestVg: manifest.visual_grounding, operator, cache: new DiskVisionCache({ dir: diskDir }) });
    const cachedOutcome = await cached.provider.locateBatch(frame, [{ id: 'approve', label: 'Approve selected button' }], ctx);
    expect(cachedOutcome).toMatchObject({ status: 'ok', fromCache: true });
    expect(stub.bodies).toHaveLength(2); // disk hit: no new request
    await writeFile(join(dir, 'done.txt'), 'ok');
  }, 60000);

  it('VG-C02: no permission, strict policy and unapproved cloud profiles produce zero requests', async () => {
    const stub = await startStub();
    cleanups.push(stub.close);
    const manifest = parseManifest(manifestYaml('http://127.0.0.1:4173'));
    const operator = parseOperatorVisionConfig({
      profiles: {
        'local-stub': { provider: 'local', base_url: stub.url, cost_per_1m_input_microusd: 0, cost_per_1m_output_microusd: 0 },
        'nvidia-free': { provider: 'nvidia', base_url: 'https://integrate.api.nvidia.com/v1', api_key_env: 'NVIDIA_API_KEY', cost_per_1m_input_microusd: 0, cost_per_1m_output_microusd: 0 },
      },
    });
    const env = { OPENROUTER_API_KEY: 'sk-canary-key', NVIDIA_API_KEY: 'nv-canary-key' };
    expect(() => createVisionProvider({
      policy: resolveExecutionPolicy({ mode: 'exploratory', strict: true }),
      manifestVg: manifest.visual_grounding, operator, env,
    })).toThrow(/vision_disabled/);

    const cloudManifest = parseManifest({
      project: 'p', reset_hook: 'reset',
      targets: { web_portal: { type: 'web', driver: 'playwright', base_url: 'http://127.0.0.1:4173' } },
      actors: { applicant: { role: 'applicant', allowed_targets: ['web_portal'] } },
      visual_grounding: {
        enabled: true, allow_cloud_vision: false,
        providers: { primary: { profile_id: 'nvidia-free', provider: 'nvidia', model: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning' } },
        limits: { max_calls_per_run: 5, max_cost_microusd: 0, attempt_timeout_ms: 5000, run_timeout_ms: 15000 },
      },
    });
    expect(() => createVisionProvider({
      policy: resolveExecutionPolicy({ mode: 'exploratory', allowCloudVision: false }),
      manifestVg: cloudManifest.visual_grounding, operator, env,
    })).toThrow(/cloud/);
    expect(stub.bodies).toHaveLength(0);
  }, 60000);
});
