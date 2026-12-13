import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);

export interface ApiFuzzResult {
  status: 'passed' | 'failed' | 'coverage_gap';
  failures: number;
  total: number;
  detail: string;
}

export type ApiFuzzRunner = (cmd: string[]) => Promise<{ exitCode: number; stdout: string; stderr?: string }>;

export function schemathesisCommand(args: { schemaUrl: string; baseUrl: string }): string[] {
  return ['schemathesis', 'run', args.schemaUrl, '--base-url', args.baseUrl, '--json-report', '-'];
}

/** Parse schemathesis JSON summary (tolerant of nested summary shapes). */
export function parseSchemathesisReport(stdout: string): { total: number; failures: number } {
  let data: unknown;
  try {
    data = JSON.parse(stdout) as unknown;
  } catch {
    const failed = /failed[^0-9]*(\d+)/i.exec(stdout)?.[1];
    const total = /total[^0-9]*(\d+)/i.exec(stdout)?.[1];
    return { total: total ? Number(total) : 0, failures: failed ? Number(failed) : 0 };
  }
  const record = (data ?? {}) as Record<string, unknown>;
  const summary = (record.summary ?? record) as Record<string, unknown>;
  const total = Number(summary.total ?? summary.total_tests ?? 0);
  const failures = Number(summary.failed ?? summary.failures ?? summary.failed_tests ?? 0);
  return {
    total: Number.isFinite(total) ? total : 0,
    failures: Number.isFinite(failures) ? failures : 0,
  };
}

const defaultRunner: ApiFuzzRunner = async (cmd) => {
  try {
    const { stdout, stderr } = await exec(cmd[0]!, cmd.slice(1), { timeout: 120_000, maxBuffer: 8 * 1024 * 1024 });
    return { exitCode: 0, stdout: stdout as string, stderr: stderr as string };
  } catch (error) {
    const details = error as { code?: number | string; stdout?: string; stderr?: string; message?: string };
    if (details.code === 'ENOENT') throw Object.assign(new Error('schemathesis not found'), { code: 'ENOENT' });
    return {
      exitCode: typeof details.code === 'number' ? details.code : 1,
      stdout: details.stdout ?? '',
      stderr: details.stderr ?? details.message ?? '',
    };
  }
};

/** Run Schemathesis against an OpenAPI target; missing binary is a coverage gap, never a pass. */
export async function runApiFuzz(args: {
  schemaUrl: string;
  baseUrl: string;
  runner?: ApiFuzzRunner;
}): Promise<ApiFuzzResult> {
  const runner = args.runner ?? defaultRunner;
  try {
    const { exitCode, stdout } = await runner(schemathesisCommand(args));
    const parsed = parseSchemathesisReport(stdout);
    if (parsed.failures > 0 || exitCode !== 0) {
      return { status: 'failed', failures: parsed.failures, total: parsed.total, detail: `schemathesis exit=${exitCode}` };
    }
    if (parsed.total === 0) {
      return { status: 'coverage_gap', failures: 0, total: 0, detail: 'schemathesis executed zero tests' };
    }
    return { status: 'passed', failures: 0, total: parsed.total, detail: 'ok' };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { status: 'coverage_gap', failures: 0, total: 0, detail: 'schemathesis binary not available' };
    }
    return { status: 'coverage_gap', failures: 0, total: 0, detail: error instanceof Error ? error.message.slice(0, 200) : 'api fuzz error' };
  }
}
