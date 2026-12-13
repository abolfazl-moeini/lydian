import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { redactSecrets } from '../evidence/redact.js';
import { evaluateReleaseGate, type ReleaseGateDecision } from './release-gate.js';
import { assertPreflight, PreflightSpecSchema } from './preflight.js';
import {
  allocateFreePort,
  composeProjectName,
  defaultBaseUrl,
  provisionDockerCompose,
  provisionWpRuntime,
  scanWpDebugLog,
  teardownDockerCompose,
} from './drivers.js';

export const CleanRoomDriverSchema = z.enum([
  'none',
  'custom',
  'npm-tarball',
  'python-wheel',
  'zip-extract',
  'wp-runtime',
  'docker-compose',
]);

export const GateScenarioSpecSchema = z
  .object({
    id: z.string().min(1),
    environment: z.string().min(1).default('clean-room'),
    kind: z.enum(['positive', 'negative']).default('positive'),
    // Command scenario (legacy + current): shell executed via sh -lc
    cmd: z.string().min(1).optional(),
    cwd: z.string().optional(),
    timeout_ms: z.number().int().positive().max(600_000).default(120_000),
    expect_exit: z.union([z.number().int(), z.literal('non-zero')]).optional(),
    assert_json: z.record(z.string(), z.unknown()).optional(),
    assert_stdout_regex: z.string().optional(),
    // Native Lydian behavior scenario: run .feature with manifest in-process
    feature: z.string().min(1).optional(),
    split: z.enum(['validation', 'heldout_compositional', 'trap_negative']).optional(),
    manifest: z.string().min(1).optional(),
    steps: z.array(z.string().min(1)).optional(),
    strict: z.boolean().default(true),
  })
  .superRefine((val, ctx) => {
    if (!val.cmd && !val.feature) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Scenario must define either "cmd" or "feature+manifest".' });
    }
    if (val.feature && !val.manifest) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Scenario "${val.id}" defines "feature" without "manifest".` });
    }
  });

export const ArtifactSpecSchema = z.object({
  id: z.string().min(1).default('main'),
  build_cmd: z.string().min(1).optional(),
  path: z.string().min(1),
  build_id_env: z.string().min(1).default('LYDIAN_BUILD_ID'),
  expected_build_id: z.string().min(1).optional(),
});

export const ReleaseGateSpecSchema = z
  .object({
    schema_version: z.literal(1).default(1),
    project: z.string().min(1),
    artifact: z
      .object({
        build_cmd: z.string().min(1).optional(),
        path: z.string().min(1),
        build_id_env: z.string().min(1).default('LYDIAN_BUILD_ID'),
        expected_build_id: z.string().min(1).optional(),
      })
      .optional(),
    artifacts: z.array(ArtifactSpecSchema).min(1).optional(),
    clean_room: z
      .object({
        driver: CleanRoomDriverSchema.default('none'),
        install_cmd: z.string().min(1).optional(),
        teardown_cmd: z.string().min(1).optional(),
        env: z.record(z.string(), z.string()).default({}),
        compose_file: z.string().min(1).optional(),
        php_version: z.string().min(1).optional(),
        debug_log: z.string().min(1).optional(),
        // When true, npm installs use only the pre-populated local cache (clean-room offline proof).
        offline: z.boolean().default(false),
      })
      .default({ driver: 'none', env: {}, offline: false }),
    identity_probe: z
      .object({
        cmd: z.string().min(1),
        json_field: z.string().min(1).optional(),
        cwd: z.string().optional(),
      })
      .optional(),
    preflight: PreflightSpecSchema.optional(),
    scenarios: z.array(GateScenarioSpecSchema).min(1),
  })
  .superRefine((val, ctx) => {
    if (!val.artifact && (!val.artifacts || val.artifacts.length === 0)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Spec must define "artifact" or non-empty "artifacts".' });
    }
  });

export type ReleaseGateSpec = z.infer<typeof ReleaseGateSpecSchema>;

export interface GateArtifactOutput {
  id: string;
  path: string;
  digest: string;
}

export interface GateRunOutput {
  spec_project: string;
  revision: string;
  artifact_path: string;
  artifact_bytes?: number;
  artifact_digest: string;
  artifacts: GateArtifactOutput[];
  expected_build_id: string;
  running_build_id: string;
  base_url?: string;
  port?: number;
  preflight?: { clean: boolean; in_sync: boolean; versions: Record<string, string | null> };
  decision: ReleaseGateDecision;
  flaky_scenarios?: string[];
  scenario_results: Array<{
    id: string;
    environment: string;
    artifact_digest: string;
    running_build_id: string;
    status: 'passed' | 'failed' | 'blocked' | 'skipped' | 'coverage_gap' | 'inconclusive' | 'not_attempted' | 'confirmed_defect';
    split?: 'validation' | 'heldout_compositional' | 'trap_negative';
    detail: string;
    evidence: string;
  }>;
}

function sha256File(filePath: string): string {
  return `sha256:${createHash('sha256').update(readFileSync(filePath)).digest('hex')}`;
}

function interpolate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{([a-z0-9_]+)\}/gi, (_, key: string) => vars[key] ?? `{${key}}`);
}

function resolveArtifactPattern(pattern: string, baseDir: string): string {
  const full = resolve(baseDir, pattern);
  if (!full.includes('*')) {
    if (!existsSync(full)) throw new Error(`Artifact not found at "${full}"`);
    return full;
  }
  const dir = dirname(full);
  const basePattern = full.slice(dir.length + 1);
  const regex = new RegExp(`^${basePattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
  if (!existsSync(dir)) throw new Error(`Artifact directory not found: "${dir}"`);
  const matches = readdirSync(dir)
    .filter((entry) => regex.test(entry))
    .sort();
  if (matches.length === 0) throw new Error(`No artifact matched pattern "${full}"`);
  return join(dir, matches[matches.length - 1]!);
}

function runShell(cmd: string, cwd: string, env: NodeJS.ProcessEnv, timeoutMs = 180_000) {
  return spawnSync('sh', ['-lc', cmd], {
    cwd,
    env,
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 20 * 1024 * 1024,
  });
}

function readJsonField(obj: unknown, dotPath: string): unknown {
  let cur: unknown = obj;
  for (const seg of dotPath.split('.')) {
    if (!cur || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[seg];
  }
  return cur;
}

function resolveGitRevision(cwd: string): string {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString('utf8')
      .trim() || 'nogit';
  } catch {
    return 'nogit';
  }
}

function provisionBasicRoom(
  driver: z.infer<typeof CleanRoomDriverSchema>,
  artifactPath: string,
  installDir: string,
  tmpRoot: string,
  env: NodeJS.ProcessEnv,
  options: { offline?: boolean } = {},
): { extraPath?: string } {
  mkdirSync(installDir, { recursive: true });
  if (driver === 'npm-tarball') {
    const installArgs = options.offline
      ? ['install', '--offline', '--no-audit', '--no-fund', '--ignore-scripts', artifactPath]
      : ['install', '--no-save', '--ignore-scripts', artifactPath];
    const res = spawnSync('npm', installArgs, {
      cwd: installDir,
      env,
      encoding: 'utf8',
      timeout: 180_000,
    });
    if (res.status !== 0) {
      throw new Error(`npm-tarball install failed: ${(res.stderr || res.stdout || '').trim()}`);
    }
    return { extraPath: join(installDir, 'node_modules', '.bin') };
  }
  if (driver === 'python-wheel') {
    const venvDir = join(tmpRoot, 'venv');
    const venvRes = spawnSync('uv', ['venv', venvDir], { cwd: tmpRoot, env, encoding: 'utf8', timeout: 60_000 });
    if (venvRes.status !== 0) {
      const pyRes = spawnSync('python3', ['-m', 'venv', venvDir], { cwd: tmpRoot, env, encoding: 'utf8', timeout: 60_000 });
      if (pyRes.status !== 0) throw new Error(`python-wheel venv creation failed: ${pyRes.stderr || venvRes.stderr}`);
    }
    const pyBin = join(venvDir, 'bin', 'python');
    const pipRes = spawnSync('uv', ['pip', 'install', '--python', pyBin, artifactPath], {
      cwd: tmpRoot,
      env,
      encoding: 'utf8',
      timeout: 180_000,
    });
    if (pipRes.status !== 0) {
      const fallback = spawnSync(pyBin, ['-m', 'pip', 'install', artifactPath], {
        cwd: tmpRoot,
        env,
        encoding: 'utf8',
        timeout: 180_000,
      });
      if (fallback.status !== 0) throw new Error(`python-wheel install failed: ${fallback.stderr || pipRes.stderr}`);
    }
    return { extraPath: join(venvDir, 'bin') };
  }
  if (driver === 'zip-extract') {
    const res = spawnSync('unzip', ['-q', artifactPath, '-d', installDir], {
      cwd: tmpRoot,
      env,
      encoding: 'utf8',
      timeout: 120_000,
    });
    if (res.status !== 0) {
      throw new Error(`zip-extract failed: ${(res.stderr || res.stdout || '').trim()}`);
    }
  }
  return {};
}

export function parseReleaseGateSpec(rawText: string): ReleaseGateSpec {
  const trimmed = rawText.trim();
  const parsed = trimmed.startsWith('{') ? JSON.parse(trimmed) : parseYaml(rawText);
  return ReleaseGateSpecSchema.parse(parsed);
}

export interface RunReleaseGateOptions {
  strictRelease?: boolean;
}

export async function runReleaseGate(
  configPath: string,
  outPath?: string,
  options: RunReleaseGateOptions = {},
): Promise<{ exitCode: 0 | 1 | 2; output: GateRunOutput }> {
  const absConfig = resolve(configPath);
  const projectRoot = dirname(absConfig);
  const spec = parseReleaseGateSpec(readFileSync(absConfig, 'utf8'));
  const revision = resolveGitRevision(projectRoot);

  // Preflight: clean git + SemVer sync BEFORE building (fail-closed).
  const preflightResult = assertPreflight(projectRoot, spec.preflight, Boolean(options.strictRelease));

  // Normalize to multi-artifact list (legacy single `artifact` → artifacts[0]).
  const artifactSpecs = spec.artifacts ??
    (spec.artifact
      ? [{ id: 'main', build_cmd: spec.artifact.build_cmd, path: spec.artifact.path, build_id_env: spec.artifact.build_id_env, expected_build_id: spec.artifact.expected_build_id }]
      : []);
  if (artifactSpecs.length === 0) throw new Error('No artifacts defined in release-gate spec.');

  const tmpRoot = join(tmpdir(), `lydian-rg-${spec.project.replace(/[^a-z0-9_-]/gi, '_')}-${Date.now()}`);
  const installDir = join(tmpRoot, 'install');
  mkdirSync(installDir, { recursive: true });

  const primaryBuildIdEnv = artifactSpecs[0]!.build_id_env;
  const expectedBuildId =
    artifactSpecs[0]!.expected_build_id ??
    process.env[primaryBuildIdEnv] ??
    `${spec.project}-${revision}-${Date.now().toString(36)}`;

  // Live drivers need an isolated port + base URL up front for interpolation.
  const needsLiveNetwork = spec.clean_room.driver === 'wp-runtime' || spec.clean_room.driver === 'docker-compose';
  const port = needsLiveNetwork ? await allocateFreePort() : undefined;
  const baseUrl = port ? defaultBaseUrl(port) : undefined;

  const baseVars: Record<string, string> = {
    root: projectRoot,
    tmp: tmpRoot,
    install_dir: installDir,
    build_id: expectedBuildId,
    revision,
  };
  if (port) {
    baseVars.port = String(port);
    baseVars.base_url = baseUrl!;
  }

  const baseEnv: NodeJS.ProcessEnv = {
    ...process.env,
    ...spec.clean_room.env,
    [primaryBuildIdEnv]: expectedBuildId,
    LYDIAN_BUILD_ID: expectedBuildId,
    LYDIAN_RELEASE_GATE: '1',
    LYDIAN_INSTALL_DIR: installDir,
    LYDIAN_TMP_DIR: tmpRoot,
  };
  if (options.strictRelease || spec.clean_room.offline) {
    // The release gate is deterministic-only: provider keys never enter gate processes.
    delete baseEnv.OPENROUTER_API_KEY;
    delete baseEnv.NVIDIA_API_KEY;
  }
  if (port) {
    baseEnv.LYDIAN_BASE_URL = baseUrl!;
    baseEnv.PORT = String(port);
    baseEnv.LYDIAN_GATE_PORT = String(port);
  }

  const builtArtifacts: GateArtifactOutput[] = [];
  let artifactPath = '';
  let artifactDigest = 'sha256:missing';
  let runningBuildId = expectedBuildId;
  const scenarioResults: GateRunOutput['scenario_results'] = [];
  let composeProject = '';
  const composeFile = spec.clean_room.compose_file;

  try {
    // Build once per artifact, resolve globs, digest.
    for (const art of artifactSpecs) {
      if (art.build_cmd) {
        const buildCmd = interpolate(art.build_cmd, baseVars);
        const buildRes = runShell(buildCmd, projectRoot, { ...baseEnv, [art.build_id_env]: art.expected_build_id ?? expectedBuildId }, 300_000);
        if (buildRes.status !== 0) {
          throw new Error(`Build command failed for artifact "${art.id}" (exit=${buildRes.status}): ${(buildRes.stderr || buildRes.stdout || '').slice(0, 800)}`);
        }
      }
      const resolved = resolveArtifactPattern(interpolate(art.path, baseVars), projectRoot);
      const digest = sha256File(resolved);
      builtArtifacts.push({ id: art.id, path: resolved, digest });
      baseVars[`artifact_${art.id}`] = resolved;
      baseVars[`artifact_digest_${art.id}`] = digest;
    }
    artifactPath = builtArtifacts[0]!.path;
    artifactDigest = builtArtifacts[0]!.digest;
    baseVars.artifact = artifactPath;
    baseVars.artifact_digest = artifactDigest;
    baseEnv.LYDIAN_ARTIFACT = artifactPath;
    baseEnv.LYDIAN_ARTIFACT_DIGEST = artifactDigest;

    // Provision clean room.
    const driver = spec.clean_room.driver;
    if (driver === 'wp-runtime') {
      provisionWpRuntime(artifactPath, installDir, tmpRoot, {
        project: spec.project,
        port: port!,
        baseUrl: baseUrl!,
        installDir,
        tmpRoot,
        phpVersion: spec.clean_room.php_version,
        env: baseEnv,
      });
    } else if (driver === 'docker-compose') {
      composeProject = composeProjectName(spec.project);
      baseEnv.COMPOSE_PROJECT_NAME = composeProject;
      provisionDockerCompose({
        project: spec.project,
        projectRoot,
        port: port!,
        baseUrl: baseUrl!,
        installDir,
        tmpRoot,
        composeFile,
        env: baseEnv,
      });
    } else {
      const provisioned = provisionBasicRoom(driver, artifactPath, installDir, tmpRoot, baseEnv, { offline: spec.clean_room.offline });
      if (provisioned.extraPath) {
        baseEnv.PATH = `${provisioned.extraPath}:${baseEnv.PATH ?? ''}`;
      }
    }

    if (spec.clean_room.install_cmd) {
      const instRes = runShell(interpolate(spec.clean_room.install_cmd, baseVars), projectRoot, baseEnv, 180_000);
      if (instRes.status !== 0) {
        throw new Error(`clean_room.install_cmd failed (exit=${instRes.status}): ${(instRes.stderr || instRes.stdout || '').slice(0, 800)}`);
      }
    }

    if (spec.identity_probe) {
      const probeCwd = spec.identity_probe.cwd ? interpolate(spec.identity_probe.cwd, baseVars) : installDir;
      const probeRes = runShell(interpolate(spec.identity_probe.cmd, baseVars), probeCwd, baseEnv, 30_000);
      if (probeRes.status !== 0) {
        runningBuildId = 'probe-failed';
      } else if (spec.identity_probe.json_field) {
        try {
          const parsed = JSON.parse((probeRes.stdout || '').trim());
          const val = readJsonField(parsed, spec.identity_probe.json_field);
          runningBuildId = typeof val === 'string' && val.length > 0 ? val : 'missing-field';
        } catch {
          runningBuildId = 'invalid-json';
        }
      } else {
        runningBuildId = (probeRes.stdout || '').trim().split(/\r?\n/)[0] || 'empty';
      }
    }

    for (const sc of spec.scenarios) {
      const scVars = { ...baseVars, scenario: sc.id };
      // Native Lydian behavior scenario (Gherkin feature + manifest)
      if (sc.feature) {
        const featurePath = resolve(projectRoot, interpolate(sc.feature, scVars));
        const manifestPath = resolve(projectRoot, interpolate(sc.manifest!, scVars));
        const evidenceDir = join(tmpRoot, 'evidence', sc.id);
        mkdirSync(evidenceDir, { recursive: true });
        try {
          const { runScenario } = await import('../cli/run-command.js');
          const stepPaths = sc.steps?.map((s) => resolve(projectRoot, interpolate(s, scVars)));
          // Gate execution forces Strict for every scenario, even if the spec says strict: false.
          const result = await runScenario(manifestPath, featurePath, evidenceDir, undefined, false, {
            ...(stepPaths ? { stepPaths } : {}),
            strict: true,
          });
          const status = result.status === 'passed' ? 'passed' : result.status === 'blocked' ? 'blocked' : result.status === 'coverage_gap' ? 'coverage_gap' : result.status === 'inconclusive' ? 'inconclusive' : 'failed';
          scenarioResults.push({
            id: sc.id,
            environment: sc.environment,
            artifact_digest: artifactDigest,
            running_build_id: runningBuildId,
            status,
            ...(sc.split ? { split: sc.split } : {}),
            detail: result.output.slice(0, 800) || result.status,
            evidence: join(evidenceDir, result.runId),
          });
        } catch (error) {
          scenarioResults.push({
            id: sc.id,
            environment: sc.environment,
            artifact_digest: artifactDigest,
            running_build_id: runningBuildId,
            status: 'blocked',
            ...(sc.split ? { split: sc.split } : {}),
            detail: `feature scenario harness error: ${error instanceof Error ? error.message : String(error)}`.slice(0, 800),
            evidence: evidenceDir,
          });
        }
        continue;
      }

      const scCwd = sc.cwd ? interpolate(sc.cwd, scVars) : installDir;
      const res = runShell(interpolate(sc.cmd!, scVars), scCwd, baseEnv, sc.timeout_ms);
      const expectedExit = sc.expect_exit ?? (sc.kind === 'negative' ? 'non-zero' : 0);
      const exitCode = res.status ?? -1;
      const exitOk = expectedExit === 'non-zero' ? exitCode !== 0 : exitCode === expectedExit;

      let assertionError = '';
      if (!exitOk) {
        assertionError = `Expected exit=${expectedExit}, got exit=${exitCode}`;
      }
      if (!assertionError && sc.assert_stdout_regex) {
        const re = new RegExp(sc.assert_stdout_regex);
        if (!re.test(res.stdout || '')) {
          assertionError = `stdout did not match /${sc.assert_stdout_regex}/`;
        }
      }
      if (!assertionError && sc.assert_json) {
        try {
          const parsed = JSON.parse((res.stdout || '').trim());
          for (const [field, expectedVal] of Object.entries(sc.assert_json)) {
            const actualVal = readJsonField(parsed, field);
            if (actualVal !== expectedVal) {
              assertionError = `JSON field "${field}" expected ${JSON.stringify(expectedVal)}, got ${JSON.stringify(actualVal)}`;
              break;
            }
          }
        } catch {
          assertionError = 'Scenario stdout was not valid JSON for assert_json';
        }
      }

      const combinedLog = `${res.stdout || ''}\n${res.stderr || ''}`.trim().slice(0, 600);
      scenarioResults.push({
        id: sc.id,
        environment: sc.environment,
        artifact_digest: artifactDigest,
        running_build_id: runningBuildId,
        status: res.error || [126, 127].includes(exitCode) ? 'blocked' : assertionError ? 'failed' : 'passed',
        ...(sc.split ? { split: sc.split } : {}),
        detail: assertionError ? `${assertionError} | ${combinedLog}` : 'passed',
        evidence: outPath ? resolve(outPath) : absConfig,
      });
    }

    // wp-runtime: fail-closed on PHP fatals in debug.log (post-activation + post-scenarios).
    if (driver === 'wp-runtime') {
      const debugLog = spec.clean_room.debug_log
        ? interpolate(spec.clean_room.debug_log, baseVars)
        : join(installDir, 'wp-content', 'debug.log');
      const hits = scanWpDebugLog(debugLog, spec.project);
      const fatals = hits.filter((line) => /Fatal error|Parse error/i.test(line));
      if (fatals.length > 0) {
        scenarioResults.push({
          id: 'wp-debug-log-clean',
          environment: 'clean-wp-runtime',
          artifact_digest: artifactDigest,
          running_build_id: runningBuildId,
          status: 'failed',
          detail: `wp debug.log contains ${fatals.length} fatal/parse error(s): ${fatals[0]}`.slice(0, 800),
          evidence: debugLog,
        });
      }
    }

    // Immutability: verify NONE of the artifacts (primary or secondary) were rebuilt/mutated during scenarios.
    for (const built of builtArtifacts) {
      if (!existsSync(built.path)) {
        for (const sr of scenarioResults) sr.artifact_digest = `sha256:deleted:${built.id}`;
        break;
      }
      const postDigest = sha256File(built.path);
      if (postDigest !== built.digest) {
        for (const sr of scenarioResults) {
          sr.artifact_digest = `sha256:mutated:${built.id}:${postDigest}`;
        }
        break;
      }
    }
  } finally {
    if (composeProject) teardownDockerCompose(composeProject, composeFile, projectRoot);
    if (spec.clean_room.teardown_cmd) {
      runShell(interpolate(spec.clean_room.teardown_cmd, baseVars), projectRoot, baseEnv, 60_000);
    }
    rmSync(tmpRoot, { recursive: true, force: true });
  }

  const requiredScenarios = spec.scenarios.map((s) => ({ id: s.id, environment: s.environment, ...(s.split ? { split: s.split } : {}) }));
  // Implicit required gate: wp debug.log must stay clean when wp-runtime is used.
  if (spec.clean_room.driver === 'wp-runtime' && !requiredScenarios.some((s) => s.id === 'wp-debug-log-clean')) {
    const debugResult = scenarioResults.find((s) => s.id === 'wp-debug-log-clean');
    if (debugResult) requiredScenarios.push({ id: debugResult.id, environment: debugResult.environment });
  }

  const expectedDigests = builtArtifacts.map((a) => a.digest);
  const decision = evaluateReleaseGate(
    {
      release_candidate: {
        project: spec.project,
        revision,
        artifact_digest: artifactDigest,
        expected_build_id: expectedBuildId,
        artifacts: builtArtifacts.map((a) => ({ id: a.id, digest: a.digest, expected_build_id: expectedBuildId })),
      },
      required_scenarios: requiredScenarios,
    },
    { scenario_results: scenarioResults },
  );
  void expectedDigests;

  let artifactBytes = 0;
  try {
    artifactBytes = existsSync(artifactPath) ? statSync(artifactPath).size : 0;
  } catch {
    artifactBytes = 0;
  }

  const output: GateRunOutput = redactSecrets({
    spec_project: spec.project,
    revision,
    artifact_path: artifactPath,
    artifact_bytes: artifactBytes,
    artifact_digest: artifactDigest,
    artifacts: builtArtifacts,
    expected_build_id: expectedBuildId,
    running_build_id: runningBuildId,
    ...(baseUrl ? { base_url: baseUrl } : {}),
    ...(port ? { port } : {}),
    preflight: { clean: preflightResult.clean, in_sync: preflightResult.in_sync, versions: preflightResult.versions },
    decision,
    flaky_scenarios: scenarioResults.filter((r) => r.status === 'inconclusive').map((r) => r.id),
    scenario_results: scenarioResults,
  }) as GateRunOutput;

  if (outPath) {
    const resolvedOut = resolve(outPath);
    mkdirSync(dirname(resolvedOut), { recursive: true });
    writeFileSync(resolvedOut, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
  }

  return { exitCode: decision.decision === 'approved' ? 0 : 1, output };
}
