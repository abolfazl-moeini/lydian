import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadManifest } from '../core/manifest.js';
import type { RunStatus } from '../core/status.js';
import { readRunStatusFile, type RunStatusFile } from '../core/run-status-file.js';

const exec = promisify(execFile);
const require = createRequire(import.meta.url);

export type ScenarioExecutor = (feature: string, reportPath?: string) => Promise<void>;

export interface AttemptResult {
  status: RunStatus;
  output: string;
  statusFile?: RunStatusFile;
  childExit: number;
  attemptDir: string;
}

function resolveCucumberBin(): string {
  try {
    const pkgJson = require.resolve('@cucumber/cucumber/package.json');
    const candidate = join(dirname(pkgJson), 'bin', 'cucumber-js');
    if (existsSync(candidate)) return candidate;
  } catch {
    // Fallback to local node_modules
  }
  return resolve('node_modules/.bin/cucumber-js');
}

function resolveDefaultStepImports(): string[] {
  const here = dirname(fileURLToPath(import.meta.url));
  const resolveFirst = (names: string[]) => names.map((n) => join(here, '../steps', n)).find((p) => existsSync(p));
  const worldPath = resolveFirst(['world.js', 'world.ts']);
  const lifecyclePath = resolveFirst(['lifecycle.js', 'lifecycle.ts']);
  const commonPath = resolveFirst(['common.steps.js', 'common.steps.ts']);
  const visualPath = resolveFirst(['visual.steps.js', 'visual.steps.ts']);
  const resiliencePath = resolveFirst(['resilience.steps.js', 'resilience.steps.ts']);
  return [worldPath, lifecyclePath, commonPath, visualPath, resiliencePath].filter((p): p is string => Boolean(p));
}

export async function executeAttempt(
  runDir: string,
  attempt: 1 | 2,
  manifestPath: string,
  featurePath: string,
  executor?: ScenarioExecutor,
  stepPaths: string[] = [],
  attemptEnv: NodeJS.ProcessEnv = {},
  tags?: string,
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

  const childEnv = {
    ...attemptEnv,
    LYDIAN_STATUS_PATH: statusPath,
    LYDIAN_MANIFEST: resolve(manifestPath),
  };
  let childExit = 0;
  let output = '';
  try {
    if (executor) {
      // The in-process executor uses the legacy process.env transport.
      const keys = Object.keys(childEnv);
      const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
      try {
        for (const [key, value] of Object.entries(childEnv)) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
        await executor(resolve(featurePath), undefined);
      } finally {
        for (const [key, value] of Object.entries(previous)) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
    } else {
      const env: NodeJS.ProcessEnv = { ...process.env, ...childEnv };
      const extraSteps = stepPaths.length
        ? stepPaths
        : (process.env.LYDIAN_STEPS_PATHS?.split(',').map((s) => s.trim()).filter(Boolean) ?? []);
      const defaultImports = resolveDefaultStepImports();
      // Packaged world/lifecycle/common/visual steps are always imported; relying on a
      // cucumber.mjs in the caller's cwd breaks installed-CLI runs from empty directories.
      const imports = [...defaultImports, ...extraSteps];
      const needsTsx = imports.length === 0 || imports.some((p) => p.endsWith('.ts'));
      if (needsTsx) {
        let tsxLoader = 'tsx';
        try {
          tsxLoader = require.resolve('tsx');
        } catch {
          // Fallback to bare specifier
        }
        env.NODE_OPTIONS = [env.NODE_OPTIONS, `--import ${tsxLoader}`].filter(Boolean).join(' ');
      }
      const cucumberArgs = [resolve(featurePath), ...imports.flatMap((p) => ['--import', p]), ...(tags ? ['--tags', tags] : [])];
      const cucumberBin = resolveCucumberBin();
      const result = await exec(cucumberBin, cucumberArgs, { env });
      output = result.stdout;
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
