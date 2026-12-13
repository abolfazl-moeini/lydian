import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { loadManifest, type AppManifest } from '../core/manifest.js';
import { targetBaseUrl } from '../core/invariants.js';
import { EvidenceBundler } from '../evidence/bundler.js';
import { RUN_STATUSES, RunSummarySchema, defectFingerprint, type RunStatus } from '../core/status.js';
import { reconfirmFailures } from '../core/reconfirm.js';
import { executeAttempt, type ScenarioExecutor } from './attempt.js';
import type { RunStatusFile } from '../core/run-status-file.js';
import { parseAsfReport, type AsfReport } from '../integrations/asf-report.js';
import { renderEvidenceHtmlReportFromDir } from '../evidence/html-report.js';
import {
  EXECUTION_POLICY_ENV,
  resolveExecutionPolicy,
  serializeExecutionPolicy,
  type ExecutionPolicy,
  type ExecutionPolicyInput,
} from '../visual/policy.js';

const exec = promisify(execFile);
export type { ScenarioExecutor };
export interface RunResult {
  exitCode: 0 | 1 | 2;
  status: RunStatus;
  runId: string;
  output: string;
  statusFile?: RunStatusFile;
  runtimeReport?: AsfReport;
}

export function normalizeForFingerprint(text: string): string {
  return text
    .replace(/\d+m\s*\d+(?:\.\d+)?s/g, '<duration>')
    .replace(/\b\d+ms\b/g, '<ms>')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<uuid>')
    .replace(/\b\d{8}-\d{6}-[0-9a-f]{4}\b/gi, '<run_id>')
    .trim();
}

export async function runScenario(
  manifestPath: string,
  featurePath: string,
  out = 'evidence',
  executor?: ScenarioExecutor,
  reconfirm = false,
  options: { stepPaths?: string[]; strict?: boolean; tags?: string | undefined; checkFlaky?: boolean; policy?: ExecutionPolicyInput & { visionProfileId?: string; visionModel?: string } } = {},
): Promise<RunResult> {
  const executionPolicy: ExecutionPolicy = resolveExecutionPolicy({
    ...(options.policy?.mode ? { mode: options.policy.mode } : {}),
    strict: Boolean(options.strict || options.policy?.strict),
    releaseGate: Boolean(options.policy?.releaseGate || process.env.LYDIAN_RELEASE_GATE === '1'),
    allowCloudVision: options.policy?.allowCloudVision ?? false,
    ...(options.policy?.visualAudit !== undefined ? { visualAudit: options.policy.visualAudit } : {}),
    onFailureVision: options.policy?.onFailureVision ?? false,
    visualOnDiff: options.policy?.visualOnDiff ?? false,
    ...(options.policy?.visualBaseline ? { visualBaseline: resolve(options.policy.visualBaseline) } : {}),
  });
  const runId = `${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '').replace('T', '-')}-${randomUUID().slice(0, 4)}`;
  const correlationId = `e2e-${randomUUID()}`;
  const evidenceDir = resolve(out, runId);
  const reportPath = join(evidenceDir, 'browser-report.json');
  const bundle = new EvidenceBundler(out, runId);
  await mkdir(join(evidenceDir, 'steps'), { recursive: true });
  const startedAt = new Date().toISOString();
  await bundle.appendTelemetry({ run_id: runId, event: 'phase_start', step_id: 'run', status: 'not_attempted' });

  let manifest: AppManifest;
  try {
    manifest = await loadManifest(manifestPath);
  } catch (error) {
    return blockedRun(bundle, runId, correlationId, startedAt, featurePath, `Invalid manifest: ${error instanceof Error ? error.message : String(error)}`, executionPolicy.mode);
  }
  const heartbeat = setInterval(() => {
    void bundle.appendTelemetry({ run_id: runId, event: 'heartbeat', step_id: 'run', status: 'not_attempted' });
  }, 15_000);
  heartbeat.unref();

  const execute = async (
    attemptNum: 1 | 2,
  ): Promise<{ status: RunStatus; output: string; runtimeReport?: AsfReport; statusFile?: RunStatusFile }> => {
    await rm(reportPath, { force: true });
    try {
      const source = await readFile(resolve(featurePath), 'utf8');
      if (/@low-confidence\b/.test(source)) return { status: 'blocked', output: 'Scenario is blocked until its low-confidence questions are answered' };
    } catch (error) {
      return { status: 'blocked', output: `Missing feature: ${error instanceof Error ? error.message : String(error)}` };
    }

    const attemptEnv: NodeJS.ProcessEnv = {
      LYDIAN_RUNTIME_REPORT: reportPath,
      LYDIAN_EVIDENCE_DIR: evidenceDir,
      LYDIAN_CORRELATION_ID: correlationId,
      [EXECUTION_POLICY_ENV]: serializeExecutionPolicy(executionPolicy),
      LYDIAN_VISION_PROFILE: executionPolicy.visionAccess !== 'disabled' || executionPolicy.onFailureVision
        ? options.policy?.visionProfileId : undefined,
      LYDIAN_VISION_MODEL: executionPolicy.visionAccess !== 'disabled' || executionPolicy.onFailureVision
        ? options.policy?.visionModel : undefined,
    };
    const attemptResult = await executeAttempt(evidenceDir, attemptNum, manifestPath, featurePath, executor, options.stepPaths, attemptEnv, options.tags);

    let rawReport: unknown;
    let hasReportFile = false;
    try {
      rawReport = JSON.parse(await readFile(reportPath, 'utf8')) as unknown;
      hasReportFile = true;
    } catch {
      if (attemptResult.status === 'passed' || attemptResult.status === 'not_attempted') {
        return {
          status: 'coverage_gap',
          output: attemptResult.output,
          ...(attemptResult.statusFile ? { statusFile: attemptResult.statusFile } : {}),
        };
      }
    }
    let runtimeReport: AsfReport | undefined;
    if (hasReportFile) {
      try {
        runtimeReport = parseAsfReport(rawReport);
      } catch {
        // A malformed report can only invalidate a pass; an existing failure must not be
        // reclassified as an environment gap.
        if (attemptResult.status === 'passed' || attemptResult.status === 'not_attempted') {
          return {
            status: 'coverage_gap',
            output: attemptResult.output,
            ...(attemptResult.statusFile ? { statusFile: attemptResult.statusFile } : {}),
          };
        }
      }
    }
    return { status: attemptResult.status, output: attemptResult.output, ...(runtimeReport ? { runtimeReport } : {}), ...(attemptResult.statusFile ? { statusFile: attemptResult.statusFile } : {}) };
  };

  let status: RunStatus;
  let output: string;
  let runtimeReport: AsfReport | undefined;
  let statusFile: RunStatusFile | undefined;
  let fingerprint: string | undefined;
  const prepareConfirmation = async () => {
    // The Cucumber Before hook resets subprocess runs. In-process executors
    // retain their existing parent-managed reset between attempts.
    if (executor && manifest.reset_before_run !== false) {
      await executeReset(manifest.reset_hook, targetBaseUrl(manifest), {
        project: manifest.project,
        manifestPath: resolve(manifestPath),
      });
    }
  };
  try {
    const attempt = await execute(1);
    status = attempt.status;
    output = attempt.output;
    runtimeReport = attempt.runtimeReport;
    statusFile = attempt.statusFile;
    if (status === 'failed') {
      fingerprint = defectFingerprint({ feature: featurePath, output: normalizeForFingerprint(output), report: runtimeReport ?? null });
    }
    if ((reconfirm || options.checkFlaky) && status === 'failed' && fingerprint) {
      try {
        const reconfirmed = await reconfirmFailures(
          fingerprint,
          prepareConfirmation,
          async () => {
            const confirmation = await execute(2);
            runtimeReport = confirmation.runtimeReport ?? runtimeReport;
            statusFile = confirmation.statusFile ?? statusFile;
            if (confirmation.status === 'passed') return 'passed';
            if (confirmation.status !== 'failed') {
              if (options.checkFlaky) return `status:${confirmation.status}`;
              throw new Error(`Reconfirmation ended with ${confirmation.status}`);
            }
            return defectFingerprint({ feature: featurePath, output: normalizeForFingerprint(confirmation.output), report: confirmation.runtimeReport ?? null });
          },
        );
        status = reconfirmed.status;
        output = `${output}\nIndependent confirmation: ${reconfirmed.status}${reconfirmed.repeatedFingerprint ? ` (${reconfirmed.repeatedFingerprint})` : ''}`;
      } catch (error) {
        status = 'blocked';
        output += `\nIndependent confirmation blocked: ${error instanceof Error ? error.message : String(error)}`;
      }
    } else if (options.checkFlaky && status === 'passed') {
      try {
        await prepareConfirmation();
        const confirmation = await execute(2);
        if (confirmation.status !== 'passed') {
          status = 'inconclusive';
          runtimeReport = confirmation.runtimeReport;
          statusFile = confirmation.statusFile;
          output += `\nFlakiness check: first attempt passed, second reported ${confirmation.status}.\n${confirmation.output}`;
        }
      } catch (error) {
        status = 'blocked';
        output += `\nFlakiness check blocked: ${error instanceof Error ? error.message : String(error)}`;
      }
    }
  } finally {
    clearInterval(heartbeat);
  }

  const finishedAt = new Date().toISOString();
  const counts = Object.fromEntries(RUN_STATUSES.map((item) => [item, item === status ? 1 : 0]));
  const defects =
    (status === 'confirmed_defect' || status === 'failed') && fingerprint
      ? [{ feature_file: featurePath, status, fingerprint, step: '', layer: '' }]
      : [];
  const summary = { run_id: runId, mode: executionPolicy.mode, status, correlation_id: correlationId, feature_file: featurePath, started_at: startedAt, finished_at: finishedAt, counts, defects };
  RunSummarySchema.parse(summary);
  await bundle.writeJson('summary.json', summary);
  try {
    const html = await renderEvidenceHtmlReportFromDir(evidenceDir);
    await writeFile(join(evidenceDir, 'report.html'), html, { mode: 0o600, flag: 'wx' });
  } catch { /* report.html is best-effort evidence rendering */ }
  if (output) await bundle.writeStepEvidence('run', { 'runner.log': output });
  if (runtimeReport) await bundle.writeJson('verify-report.json', runtimeReport);
  await bundle.appendTelemetry({ run_id: runId, event: 'run_end', step_id: '', status });
  const exitCode: 0 | 1 | 2 =
    status === 'passed'
      ? 0
      : options.strict || status === 'failed' || status === 'confirmed_defect'
        ? 1
        : 2;
  return {
    exitCode,
    status,
    runId,
    output,
    ...(statusFile ? { statusFile } : {}),
    ...(runtimeReport ? { runtimeReport } : {}),
  };
}

async function blockedRun(
  bundle: EvidenceBundler,
  runId: string,
  correlationId: string,
  startedAt: string,
  featureFile: string,
  output: string,
  mode: 'spec' | 'exploratory' = 'spec',
): Promise<RunResult> {
  const status: RunStatus = 'blocked';
  const counts = Object.fromEntries(RUN_STATUSES.map((item) => [item, item === status ? 1 : 0]));
  const summary = {
    run_id: runId,
    mode,
    status,
    correlation_id: correlationId,
    feature_file: featureFile,
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    counts,
    defects: [],
  };
  RunSummarySchema.parse(summary);
  await bundle.writeJson('summary.json', summary);
  try {
    const html = await renderEvidenceHtmlReportFromDir(bundle.directory);
    await writeFile(join(bundle.directory, 'report.html'), html, { mode: 0o600, flag: 'wx' });
  } catch { /* report.html is best-effort evidence rendering */ }
  if (output) await bundle.writeStepEvidence('run', { 'runner.log': output });
  await bundle.appendTelemetry({ run_id: runId, event: 'run_end', step_id: '', status });
  return { exitCode: 2, status, runId, output };
}

async function executeReset(
  hook: string,
  baseUrl?: string,
  ctx?: { project?: string; manifestPath?: string },
): Promise<void> {
  const post = /^POST\s+(\S+)$/.exec(hook);
  if (post && baseUrl) {
    const response = await fetch(new URL(post[1]!, baseUrl), { method: 'POST' });
    if (!response.ok) throw new Error(`reset_hook failed with HTTP ${response.status}`);
    return;
  }
  await exec('sh', ['-lc', hook], {
    env: {
      ...process.env,
      LYDIAN_PROJECT: ctx?.project ?? '',
      LYDIAN_BASE_URL: baseUrl ?? '',
      LYDIAN_MANIFEST: ctx?.manifestPath ?? '',
    },
  });
}
