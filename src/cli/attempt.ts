import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { loadManifest } from '../core/manifest.js';
import type { RunStatus } from '../core/status.js';
import { readRunStatusFile, type RunStatusFile } from '../core/run-status-file.js';

const exec = promisify(execFile);

export type ScenarioExecutor = (feature: string, reportPath?: string) => Promise<void>;

export interface AttemptResult {
  status: RunStatus;
  output: string;
  statusFile?: RunStatusFile;
  childExit: number;
  attemptDir: string;
}

export async function executeAttempt(
  runDir: string,
  attempt: 1 | 2,
  manifestPath: string,
  featurePath: string,
  executor?: ScenarioExecutor,
): Promise<AttemptResult> {
  const attemptDir = join(resolve(runDir), 'attempts', String(attempt));
  await mkdir(attemptDir, { recursive: true });
  const statusPath = join(attemptDir, 'status.json');

  try {
    await loadManifest(manifestPath);
  } catch (error) {
    return {
      status: 'blocked',
      output: `Invalid manifest: ${error instanceof Error ? error.message : String(error)}`,
      childExit: 2,
      attemptDir,
    };
  }

  try {
    await readFile(resolve(featurePath), 'utf8');
  } catch (error) {
    return {
      status: 'blocked',
      output: `Missing feature: ${error instanceof Error ? error.message : String(error)}`,
      childExit: 2,
      attemptDir,
    };
  }

  const previousStatusPath = process.env.LYDIAN_STATUS_PATH;
  const previousManifest = process.env.LYDIAN_MANIFEST;
  process.env.LYDIAN_STATUS_PATH = statusPath;
  process.env.LYDIAN_MANIFEST = resolve(manifestPath);
  let childExit = 0;
  let output = '';
  try {
    if (executor) {
      await executor(resolve(featurePath), undefined);
    } else {
      const env: NodeJS.ProcessEnv = { ...process.env };
      env.NODE_OPTIONS = [env.NODE_OPTIONS, '--import tsx'].filter(Boolean).join(' ');
      try {
        const result = await exec('node_modules/.bin/cucumber-js', [resolve(featurePath)], { env });
        output = result.stdout;
      } catch (error) {
        const details = error as NodeJS.ErrnoException & { stdout?: string; stderr?: string };
        if (details.code === 'ENOENT') {
          return { status: 'coverage_gap', output: `Missing runner: ${details.message}`, childExit: 127, attemptDir };
        }
        throw error;
      }
    }
  } catch (error) {
    const details = error as NodeJS.ErrnoException & { stdout?: string; stderr?: string };
    output = [details.stdout, details.stderr, details.message].filter(Boolean).join('\n');
    if (details.code === 'ENOENT') {
      return { status: 'coverage_gap', output, childExit: 127, attemptDir };
    }
    if (/timed out|timeout/i.test(details.message ?? '')) {
      return { status: 'inconclusive', output: `child timed out`, childExit: 124, attemptDir };
    }
    childExit = typeof details.code === 'number' ? details.code : 1;
    if (childExit === 0) childExit = 1;
  } finally {
    if (previousStatusPath === undefined) delete process.env.LYDIAN_STATUS_PATH;
    else process.env.LYDIAN_STATUS_PATH = previousStatusPath;
    if (previousManifest === undefined) delete process.env.LYDIAN_MANIFEST;
    else process.env.LYDIAN_MANIFEST = previousManifest;
  }

  const statusFile = await readRunStatusFile(statusPath);
  if (statusFile) {
    if (statusFile.status === 'passed' && childExit !== 0) {
      return { status: 'failed', output, statusFile, childExit, attemptDir };
    }
    return { status: statusFile.status, output, statusFile, childExit, attemptDir };
  }

  if (childExit === 0) return { status: 'not_attempted', output, childExit, attemptDir };
  return { status: 'failed', output, childExit, attemptDir };
}
