import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { iou, normalizedBBoxToCss, type Rect } from './geometry.js';
import { buildSanitizedFrame } from './frame.js';
import { loadOperatorVisionConfig, resolveProviderByProfileId, VisionConfigError } from './config.js';
import { resolveExecutionPolicy } from './policy.js';
import { createVisionProvider } from './factory.js';
import type { FetchFn, VisionProvider } from './provider.js';
import { escapeHtml } from '../evidence/html-report.js';

// Benchmark engine over synthetic ground truth. Ground-truth boxes are css px
// in the fixture viewport; provider boxes (0..1000) are mapped back with the
// same deterministic geometry used by the audit pipeline.

export interface GroundTruthFixture {
  viewport: [number, number];
  boxes: Record<string, [number, number, number, number]>;
}

export type GroundTruth = Record<string, GroundTruthFixture>;

export interface BenchmarkFixtureInput {
  name: string;
  pngBytes: Uint8Array;
  viewport: { width: number; height: number };
  boxes: Record<string, [number, number, number, number]>;
  absentProbes?: string[];
}

export interface BenchmarkProfileReport {
  profile: string;
  provider: string;
  model: string;
  fixtures: number;
  meanIou: number;
  recallAtIou50: number;
  negativeHallucinations: number;
  jsonHealthRate: number;
  latencyP50Ms: number;
  latencyP95Ms: number;
  costMicrousdPerImage: number;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)]!;
}

function pxToRect(box: [number, number, number, number]): Rect {
  return { x: box[0], y: box[1], width: box[2] - box[0], height: box[3] - box[1] };
}

export async function runVisionBenchmark(args: {
  fixtures: BenchmarkFixtureInput[];
  providers: Array<{ profile: string; provider: VisionProvider; providerKind: string; model: string }>;
  absentProbesByFixture?: Record<string, string[]>;
  now?: () => number;
}): Promise<BenchmarkProfileReport[]> {
  const reports: BenchmarkProfileReport[] = [];
  for (const entry of args.providers) {
    let iouSum = 0;
    let recalled = 0;
    let totalBoxes = 0;
    let calls = 0;
    let healthy = 0;
    let hallucinations = 0;
    let totalCost = 0;
    const latencies: number[] = [];
    for (const fixture of args.fixtures) {
      const boxIds = Object.keys(fixture.boxes);
      const absent = args.absentProbesByFixture?.[fixture.name] ?? fixture.absentProbes ?? [];
      const questions = [
        ...boxIds.map((id) => ({ id, label: id })),
        ...absent.map((id) => ({ id, label: id })),
      ];
      const frame = buildSanitizedFrame({
        pngBytes: fixture.pngBytes,
        viewport: fixture.viewport,
        crop: { x: 0, y: 0, width: fixture.viewport.width, height: fixture.viewport.height },
        questions,
      });
      const startedAt = args.now?.() ?? Date.now();
      const outcome = await entry.provider.locateBatch(frame, questions, {
        project: 'vision-benchmark', environment: fixture.name, actor: 'benchmark', target: fixture.name,
      });
      latencies.push((args.now?.() ?? Date.now()) - startedAt);
      calls += 1;
      totalBoxes += boxIds.length;
      if (outcome.status !== 'ok') continue;
      healthy += 1;
      totalCost += outcome.settledCostMicrousd;
      const byId = new Map(outcome.results.map((result) => [result.id, result]));
      for (const id of boxIds) {
        const result = byId.get(id);
        if (!result || result.status !== 'found') continue;
        const predicted = normalizedBBoxToCss(result.bbox, { width: frame.width, height: frame.height }, frame.crop);
        const score = iou(predicted, pxToRect(fixture.boxes[id]!));
        iouSum += score;
        if (score >= 0.5) recalled += 1;
      }
      for (const id of absent) {
        if (byId.get(id)?.status === 'found') hallucinations += 1;
      }
    }
    latencies.sort((a, b) => a - b);
    reports.push({
      profile: entry.profile,
      provider: entry.providerKind,
      model: entry.model,
      fixtures: args.fixtures.length,
      meanIou: totalBoxes ? iouSum / totalBoxes : 0,
      recallAtIou50: totalBoxes ? recalled / totalBoxes : 0,
      negativeHallucinations: hallucinations,
      jsonHealthRate: calls ? healthy / calls : 0,
      latencyP50Ms: percentile(latencies, 50),
      latencyP95Ms: percentile(latencies, 95),
      costMicrousdPerImage: args.fixtures.length ? totalCost / args.fixtures.length : 0,
    });
  }
  return reports;
}

export function renderBenchmarkHtml(reports: readonly BenchmarkProfileReport[]): string {
  const rows = reports.map((r) => [
    escapeHtml(r.profile), escapeHtml(r.provider), escapeHtml(r.model),
    r.fixtures, r.meanIou.toFixed(3), r.recallAtIou50.toFixed(3),
    r.negativeHallucinations, r.jsonHealthRate.toFixed(3),
    Math.round(r.latencyP50Ms), Math.round(r.latencyP95Ms), Math.round(r.costMicrousdPerImage),
  ].map((cell) => `<td>${cell}</td>`).join('')).join('\n');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Lydian vision benchmark</title><style>body{font-family:system-ui,sans-serif;margin:2rem}table{border-collapse:collapse}th,td{border:1px solid #999;padding:.3rem .6rem}</style></head><body><h1>Vision benchmark</h1><table><thead><tr><th>profile</th><th>provider</th><th>model</th><th>fixtures</th><th>meanIoU</th><th>recall@0.5</th><th>hallucinations</th><th>jsonHealth</th><th>p50ms</th><th>p95ms</th><th>microUSD/img</th></tr></thead><tbody>\n${rows}\n</tbody></table></body></html>\n`;
}

export async function loadBenchmarkFixtures(fixturesDir: string, groundTruth: GroundTruth): Promise<BenchmarkFixtureInput[]> {
  const fixtures: BenchmarkFixtureInput[] = [];
  for (const [name, gt] of Object.entries(groundTruth)) {
    const pngBytes = new Uint8Array(await readFile(join(fixturesDir, `${name}.png`)));
    fixtures.push({ name, pngBytes, viewport: { width: gt.viewport[0], height: gt.viewport[1] }, boxes: gt.boxes });
  }
  return fixtures;
}

function option(args: string[], key: string): string | undefined {
  const index = args.indexOf(key);
  if (index < 0) return undefined;
  const value = args[index + 1];
  return value && !value.startsWith('--') ? value : undefined;
}

export async function runVisionBenchCommand(
  args: string[],
  deps: { env?: NodeJS.ProcessEnv; configPath: string; fetchFn?: FetchFn },
): Promise<number> {
  const profileIds = (option(args, '--profile') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const sourceFixtures = fileURLToPath(new URL('../../scripts/visual-benchmark/fixtures', import.meta.url));
  const packagedFixtures = fileURLToPath(new URL('../../../scripts/visual-benchmark/fixtures', import.meta.url));
  const fixturesDir = option(args, '--fixtures') ?? (existsSync(packagedFixtures) ? packagedFixtures : sourceFixtures);
  const outDir = option(args, '--out') ?? 'scripts/visual-benchmark/manual-results';
  const model = option(args, '--model');
  if (profileIds.length === 0) {
    process.stderr.write('vision bench requires --profile <id>[,<id>...].\n');
    return 2;
  }
  try {
    const operator = await loadOperatorVisionConfig(deps.configPath);
    const groundTruth = JSON.parse(await readFile(join(fixturesDir, 'ground-truth.json'), 'utf8')) as GroundTruth;
    const fixtures = await loadBenchmarkFixtures(fixturesDir, groundTruth);
    const providers = profileIds.map((profileId) => {
      const resolved = resolveProviderByProfileId(operator, profileId, { ...(model ? { model } : {}) });
      const { provider } = createVisionProvider({
        policy: resolveExecutionPolicy({ mode: 'exploratory', allowCloudVision: args.includes('--allow-cloud-vision') }),
        manifestVg: {
          enabled: true, allow_cloud_vision: true,
          providers: { primary: { profile_id: profileId, provider: resolved.provider } },
        },
        operator,
        profileOverride: { profileId, ...(model ? { model } : {}) },
        ...(deps.env ? { env: deps.env } : {}),
        ...(deps.fetchFn ? { fetchFn: deps.fetchFn } : {}),
      });
      return { profile: profileId, provider, providerKind: resolved.provider, model: resolved.model };
    });
    const reports = await runVisionBenchmark({
      fixtures,
      providers,
      absentProbesByFixture: { '04_clean_no_error': ['error_modal'] },
    });
    await mkdir(outDir, { recursive: true });
    await writeFile(join(outDir, 'results.json'), `${JSON.stringify({ profiles: reports }, null, 2)}\n`, 'utf8');
    await writeFile(join(outDir, 'report.html'), renderBenchmarkHtml(reports), 'utf8');
    process.stdout.write(`${JSON.stringify({ profiles: reports })}\n`);
    return reports.every((report) => report.fixtures > 0 && report.jsonHealthRate === 1 && report.negativeHallucinations === 0) ? 0 : 1;
  } catch (error) {
    const code = error instanceof VisionConfigError ? error.code : 'bench_failed';
    process.stderr.write(`vision bench failed: ${code}\n`);
    return 2;
  }
}

export async function listFixtureNames(fixturesDir: string): Promise<string[]> {
  return (await readdir(fixturesDir)).filter((name) => name.endsWith('.png')).sort();
}
