import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { loadManifest } from '../core/manifest.js';
import { EvidenceBundler } from '../evidence/bundler.js';
import { RUN_STATUSES, defectFingerprint, type RunStatus } from '../core/status.js';
import { reconfirmFailures } from '../core/reconfirm.js';

const exec = promisify(execFile);
export type ScenarioExecutor = (feature: string, reportPath?: string) => Promise<void>;
export interface RunResult { exitCode: 0 | 1 | 2; status: RunStatus; runId: string; output: string }

export function normalizeForFingerprint(text: string): string {
  return text
    .replace(/\d+m\s*\d+(?:\.\d+)?s/g, '<duration>')
    .replace(/\b\d+ms\b/g, '<ms>')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<uuid>')
    .replace(/\b\d{8}-\d{6}-[0-9a-f]{4}\b/gi, '<run_id>')
    .trim();
}

export async function runScenario(manifestPath: string, featurePath: string, out = 'evidence', executor?: ScenarioExecutor, reconfirm = false): Promise<RunResult> {
  const manifest = await loadManifest(manifestPath);
  const runId = `${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '').replace('T', '-')}-${randomUUID().slice(0, 4)}`;
  const correlationId = `e2e-${randomUUID()}`;
  const evidenceDir = resolve(out, runId);
  const reportPath = join(evidenceDir, 'browser-report.json');
  const webTarget = Object.values(manifest.targets).find((item) => item.type === 'web');
  const baseUrl = webTarget?.type === 'web' ? webTarget.base_url : undefined;
  const bundle = new EvidenceBundler(out, runId);
  await mkdir(join(evidenceDir, 'steps'), { recursive: true });
  const startedAt = new Date().toISOString();
  await bundle.appendTelemetry({ run_id: runId, event: 'phase_start', step_id: 'run', status: 'not_attempted' });
  const heartbeat = setInterval(() => {
    void bundle.appendTelemetry({ run_id: runId, event: 'heartbeat', step_id: 'run', status: 'not_attempted' });
  }, 15_000);
  heartbeat.unref();

  const execute = async (): Promise<{ status: RunStatus; output: string; runtimeReport?: Record<string, unknown> }> => {
    await rm(reportPath, { force: true });
    let execStatus: RunStatus = 'passed';
    let execOutput = '';
    try {
      const source = await readFile(resolve(featurePath), 'utf8');
      if (/@low-confidence\b/.test(source)) return { status: 'blocked', output: 'Scenario is blocked until its low-confidence questions are answered' };
      if (executor) {
        await executor(resolve(featurePath), reportPath);
      } else {
        const env: NodeJS.ProcessEnv = { ...process.env };
        env.NODE_OPTIONS = [env.NODE_OPTIONS, '--import tsx'].filter(Boolean).join(' ');
        env.LYDIAN_RUNTIME_REPORT = reportPath;
        env.LYDIAN_EVIDENCE_DIR = evidenceDir;
        env.LYDIAN_CORRELATION_ID = correlationId;
        if (baseUrl) env.LYDIAN_WEB_URL = baseUrl;
        const result = await exec('node_modules/.bin/cucumber-js', [resolve(featurePath)], { env });
        execOutput = result.stdout;
      }
    } catch (error) {
      const details = error as NodeJS.ErrnoException & { stdout?: string; stderr?: string };
      const blocked = details.code === 'ENOENT' || /LYDIAN_BLOCKED|\bblocked\b/i.test(details.message);
      execStatus = blocked ? 'blocked' : 'failed';
      execOutput = [details.stdout, details.stderr, details.message].filter(Boolean).join('\n');
    }
    let runtimeReport: Record<string, unknown> | undefined;
    try { runtimeReport = JSON.parse(await readFile(reportPath, 'utf8')) as Record<string, unknown>; }
    catch { if (execStatus === 'passed') execStatus = 'coverage_gap'; }
    if (runtimeReport && (runtimeReport.passed !== true || !Array.isArray(runtimeReport.visited) || !Array.isArray(runtimeReport.errors) || !Array.isArray(runtimeReport.runtime_log_evidence))) {
      if (execStatus === 'passed') execStatus = 'failed';
    }
    return { status: execStatus, output: execOutput, ...(runtimeReport ? { runtimeReport } : {}) };
  };

  let status: RunStatus;
  let output: string;
  let runtimeReport: Record<string, unknown> | undefined;
  let fingerprint: string | undefined;
  try {
    const attempt = await execute();
    status = attempt.status;
    output = attempt.output;
    runtimeReport = attempt.runtimeReport;
    if (status === 'failed') {
      fingerprint = defectFingerprint({ feature: featurePath, output: normalizeForFingerprint(output), report: runtimeReport ?? null });
    }
    if (reconfirm && status === 'failed' && fingerprint) {
      try {
        const reconfirmed = await reconfirmFailures(
          fingerprint,
          () => executeReset(manifest.reset_hook, baseUrl),
          async () => {
            const confirmation = await execute();
            runtimeReport = confirmation.runtimeReport ?? runtimeReport;
            if (confirmation.status === 'passed') return 'passed';
            if (confirmation.status !== 'failed') throw new Error(`Reconfirmation ended with ${confirmation.status}`);
            return defectFingerprint({ feature: featurePath, output: normalizeForFingerprint(confirmation.output), report: confirmation.runtimeReport ?? null });
          },
        );
        status = reconfirmed.status;
        output = `${output}\nIndependent confirmation: ${reconfirmed.status}${reconfirmed.repeatedFingerprint ? ` (${reconfirmed.repeatedFingerprint})` : ''}`;
      } catch (error) {
        status = 'blocked';
        output += `\nIndependent confirmation blocked: ${error instanceof Error ? error.message : String(error)}`;
      }
    }
  } finally {
    clearInterval(heartbeat);
  }

  const finishedAt = new Date().toISOString();
  const counts = Object.fromEntries(RUN_STATUSES.map((item) => [item, item === status ? 1 : 0]));
  const defects = (status === 'confirmed_defect' || status === 'failed') && fingerprint
    ? [{ feature_file: featurePath, status, fingerprint }]
    : [];
  const summary = { run_id: runId, mode: 'spec', status, correlation_id: correlationId, feature_file: featurePath, started_at: startedAt, finished_at: finishedAt, counts, defects };
  await bundle.writeJson('summary.json', summary);
  if (output) await bundle.writeStepEvidence('run', { 'runner.log': output });
  if (runtimeReport) await bundle.writeJson('verify-report.json', runtimeReport);
  await bundle.appendTelemetry({ run_id: runId, event: 'run_end', step_id: '', status });
  return { exitCode: status === 'passed' ? 0 : status === 'failed' || status === 'confirmed_defect' ? 1 : 2, status, runId, output };
}

async function executeReset(hook: string, baseUrl?: string): Promise<void> {
  const post = /^POST\s+(\S+)$/.exec(hook);
  if (post && baseUrl) {
    const response = await fetch(new URL(post[1]!, baseUrl), { method: 'POST' });
    if (!response.ok) throw new Error(`reset_hook failed with HTTP ${response.status}`);
    return;
  }
  await exec('sh', ['-lc', hook]);
}
