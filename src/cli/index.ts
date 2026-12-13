import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { runDoctor } from './doctor.js';
import { compileAudio, compileRecording, compileText } from './compile-command.js';
import { runScenario } from './run-command.js';
import { buildContextPack } from '../evidence/context-pack.js';
import { startIngestServer } from '../compiler/ingest-server.js';
import { AsfVerifyBridge } from '../integrations/asf-bridge.js';
import { getBuildInfo } from '../core/build-info.js';
import {
  evaluateReleaseGate,
  type ReleaseGateConfig,
  type ReleaseGateResults,
} from '../gate/release-gate.js';
import { runReleaseGate } from '../gate/runner.js';
import { formatReceipt, type ReceiptFormat } from '../gate/receipt-formatters.js';
import { GATE_PRESETS, type GatePresetName } from '../gate/presets.js';
import { runVisionCommand } from './vision-command.js';
import type { ExecutionPolicyInput } from '../visual/policy.js';

function option(args: string[], key: string): string | undefined {
  const index = args.indexOf(key);
  if (index < 0) return undefined;
  const value = args[index + 1];
  return value && !value.startsWith('--') ? value : undefined;
}

function parseDataFile(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return JSON.parse(trimmed);
  }
  return parseYaml(raw);
}

export const CLI_HELP = `lydian — local cross-platform E2E runner

Usage:
  lydian <command> [options]

Commands:
  doctor       Check local prerequisites
  run          Run a Gherkin scenario
  compile      Compile input into a Gherkin scenario
  ingest       Receive a local browser recording
  pack-context Build a source context pack from evidence
  gate         Evaluate release-gate contract (Fail-Closed)
  release-gate Execute declarative release-gate.yaml across any project stack
  init-gate    Scaffold a release-gate.yaml preset (npm-cli, python-wheel, wp-plugin, docker-web, mobile)
  verify-asf   Run verification for asf-v6
  vision       Manage operator vision profiles (init|profiles|probe|bench)

Vision options for run and verify-asf:
  --visual-audit
  --visual-on-failure
  --visual-on-diff --visual-baseline <masked.png>
  --vision-profile <id> [--vision-model <model>]
  --allow-cloud-vision`;

export interface ParsedCliArgs {
  command?: string;
  args: string[];
  help?: string;
  exitCode?: number;
}

const COMMANDS = new Set(['doctor', 'run', 'compile', 'ingest', 'pack-context', 'gate', 'release-gate', 'init-gate', 'verify-asf', 'vision']);

export function parseCliArgs(argv: string[]): ParsedCliArgs {
  if (argv.includes('--version') || argv.includes('-v')) {
    return { command: '__version__', args: argv };
  }
  if (argv.includes('--help') || argv.includes('-h') || argv.length === 0) {
    return { args: [], help: CLI_HELP };
  }
  const [command, ...args] = argv;
  if (!command || !COMMANDS.has(command)) return { args, exitCode: 2 };
  return { command, args };
}

export interface RunVisionFlags extends ExecutionPolicyInput {
  visionProfileId?: string;
  visionModel?: string;
  profile?: string;
  tags?: string;
}

/** Dual-speed BDD (B2): explicit --tags wins; fast profile = @api-fast, full = everything else. */
export function resolveProfileTags(flags: RunVisionFlags): string | undefined {
  if (flags.tags) return flags.tags;
  if (flags.profile === 'fast') return '@api-fast';
  if (flags.profile === 'full') return 'not @api-fast';
  return undefined;
}

/** Vision trigger flags for `run`/`verify-asf`. Strict/gate resolution downstream overrides all of them. */
export function parseRunVisionFlags(args: string[]): RunVisionFlags {
  const visualAudit = args.includes('--visual-audit');
  const rawMode = option(args, '--mode');
  const mode = visualAudit || args.includes('--visual-on-diff') ? 'exploratory' : rawMode === 'exploratory' ? 'exploratory' : 'spec';
  const visionProfileId = option(args, '--vision-profile');
  const visionModel = option(args, '--vision-model');
  const profile = option(args, '--profile');
  const tags = option(args, '--tags');
  const visualBaseline = option(args, '--visual-baseline');
  return {
    mode: mode as 'spec' | 'exploratory',
    allowCloudVision: args.includes('--allow-cloud-vision'),
    visualAudit: mode === 'exploratory',
    onFailureVision: args.includes('--visual-on-failure'),
    visualOnDiff: args.includes('--visual-on-diff'),
    ...(visualBaseline ? { visualBaseline } : {}),
    ...(visionProfileId ? { visionProfileId } : {}),
    ...(visionModel ? { visionModel } : {}),
    ...(profile ? { profile } : {}),
    ...(tags ? { tags } : {}),
  };
}

export async function main(argv = process.argv.slice(2)): Promise<number> {
  const parsed = parseCliArgs(argv);
  if (parsed.help) {
    process.stdout.write(`${parsed.help}\n`);
    return 0;
  }
  if (parsed.command === '__version__') {
    const info = getBuildInfo();
    process.stdout.write(
      parsed.args.includes('--json')
        ? `${JSON.stringify(info)}\n`
        : `${info.name} ${info.version} (${info.buildId})\n`,
    );
    return 0;
  }
  if (parsed.exitCode) {
    process.stderr.write('Unknown command. Run "lydian --help" for usage.\n');
    return parsed.exitCode;
  }
  if (parsed.command === 'doctor') {
    const json = parsed.args.includes('--json');
    const strict = parsed.args.includes('--strict');
    const hasManifest = parsed.args.includes('--manifest');
    const manifestPath = option(parsed.args, '--manifest');
    if (hasManifest && !manifestPath) {
      process.stderr.write('Missing path after --manifest.\n');
      return 2;
    }
    const visionProfile = option(parsed.args, '--vision-profile');
    const report = await runDoctor(undefined, manifestPath, strict, visionProfile ? { visionProfileId: visionProfile } : {});
    process.stdout.write(
      json
        ? `${JSON.stringify(report, null, 2)}\n`
        : report.checks.map((check) => `${check.available ? '✓' : '✗'} ${check.name}${check.version ? ` ${check.version}` : ''}`).join('\n') + '\n',
    );
    return report.exitCode;
  }
  if (parsed.command === 'compile') {
    const manifest = option(parsed.args, '--manifest');
    const text = option(parsed.args, '--text');
    const audio = option(parsed.args, '--audio');
    const recording = option(parsed.args, '--recording');
    const out = option(parsed.args, '--out') ?? 'compiled';
    if (!manifest || [text, audio, recording].filter(Boolean).length !== 1) {
      process.stderr.write('compile requires --manifest and exactly one of --text, --audio, or --recording.\n');
      return 2;
    }
    try {
      const lang = option(parsed.args, '--language') === 'en' ? 'en' : 'fa';
      if (audio) return await compileAudio(manifest, audio, out, lang);
      if (recording) return await compileRecording(manifest, recording, out, lang);
      return await compileText(manifest, text!, out);
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      return 2;
    }
  }
  if (parsed.command === 'run') {
    const manifest = option(parsed.args, '--manifest');
    const feature = option(parsed.args, '--feature');
    const visionFlags = parseRunVisionFlags(parsed.args);
    const mode = option(parsed.args, '--mode') ?? 'spec';
    const strict = parsed.args.includes('--strict');
    const stepsArg = option(parsed.args, '--steps');
    const stepPaths = stepsArg ? stepsArg.split(',').map((s) => s.trim()).filter(Boolean) : [];
    if (!manifest || !feature) {
      process.stderr.write('run requires --manifest and --feature.\n');
      return 2;
    }
    if (mode !== 'spec' && mode !== 'exploratory') {
      process.stderr.write('Unknown --mode. Allowed: spec, exploratory.\n');
      return 2;
    }
    try {
      const result = await runScenario(manifest, feature, option(parsed.args, '--out'), undefined, parsed.args.includes('--reconfirm'), {
        stepPaths,
        strict,
        tags: resolveProfileTags(visionFlags),
        checkFlaky: parsed.args.includes('--check-flaky'),
        policy: visionFlags,
      });
      process.stdout.write(`${JSON.stringify({ run_id: result.runId, status: result.status, output: result.output })}\n`);
      return result.exitCode;
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      return 2;
    }
  }
  if (parsed.command === 'pack-context') {
    const evidence = option(parsed.args, '--evidence');
    const repo = option(parsed.args, '--repo');
    const out = option(parsed.args, '--out');
    if (!evidence || !repo || !out) {
      process.stderr.write('pack-context requires --evidence, --repo, and --out.\n');
      return 2;
    }
    try {
      const stack = await readFile(evidence, 'utf8');
      const result = await buildContextPack(stack, repo, out);
      process.stdout.write(`${JSON.stringify(result)}\n`);
      return result.status === 'passed' ? 0 : 2;
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      return 2;
    }
  }
  if (parsed.command === 'ingest') {
    const port = Number(option(parsed.args, '--port') ?? '8765');
    const out = option(parsed.args, '--out') ?? 'recorder-ingest';
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      process.stderr.write('Invalid local port.\n');
      return 2;
    }
    const server = await startIngestServer(port, out);
    process.stdout.write(`Listening for local recorder uploads at ${server.url}/api/ingest\n`);
    await new Promise<void>((resolve) => {
      process.once('SIGINT', resolve);
      process.once('SIGTERM', resolve);
    });
    await server.close();
    return 0;
  }
  if (parsed.command === 'gate') {
    const requiredPath = option(parsed.args, '--required');
    const resultsPath = option(parsed.args, '--results');
    const outPath = option(parsed.args, '--out');
    if (!requiredPath || !resultsPath) {
      process.stderr.write('gate requires --required and --results.\n');
      return 2;
    }
    try {
      const config = parseDataFile(await readFile(requiredPath, 'utf8')) as ReleaseGateConfig;
      const results = parseDataFile(await readFile(resultsPath, 'utf8')) as ReleaseGateResults;
      const decision = evaluateReleaseGate(config, results);
      const serialized = `${JSON.stringify(decision, null, 2)}\n`;
      if (outPath) await writeFile(outPath, serialized, 'utf8');
      process.stdout.write(serialized);
      return decision.decision === 'approved' ? 0 : 1;
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      return 2;
    }
  }
  if (parsed.command === 'init-gate') {
    const rawPreset = option(parsed.args, '--preset') ?? 'npm-cli';
    const preset = (rawPreset === 'host-plugin' ? 'npm-cli' : rawPreset) as GatePresetName;
    const project = option(parsed.args, '--project') ?? 'my-project';
    const outPath = option(parsed.args, '--out') ?? 'release-gate.yaml';
    if (!(preset in GATE_PRESETS)) {
      process.stderr.write(`Unknown preset "${rawPreset}". Allowed: ${Object.keys(GATE_PRESETS).join(', ')}, host-plugin (alias of npm-cli)\n`);
      return 2;
    }
    const content = GATE_PRESETS[preset](project);
    await writeFile(outPath, content, 'utf8');
    process.stdout.write(`Wrote ${preset} release-gate template to ${outPath}\n`);
    return 0;
  }
  if (parsed.command === 'release-gate') {
    const configPath = option(parsed.args, '--config') ?? 'release-gate.yaml';
    const outPath = option(parsed.args, '--out');
    const format = (option(parsed.args, '--format') ?? 'lydian') as ReceiptFormat;
    const strictRelease = parsed.args.includes('--strict-release') || parsed.args.includes('--strict');
    if (format !== 'lydian' && format !== 'asf-v2' && format !== 'wpdev-receipt-v2') {
      process.stderr.write('Unknown --format. Allowed: lydian, asf-v2, wpdev-receipt-v2\n');
      return 2;
    }
    try {
      const { exitCode, output } = await runReleaseGate(configPath, outPath, { strictRelease });
      const formatted = formatReceipt(output, format);
      if (outPath && format !== 'lydian') {
        await writeFile(outPath, `${JSON.stringify(formatted, null, 2)}\n`, 'utf8');
      }
      process.stdout.write(`${JSON.stringify(format === 'lydian' ? output : formatted, null, 2)}\n`);
      return exitCode;
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      return 2;
    }
  }
  if (parsed.command === 'verify-asf') {
    const manifest = option(parsed.args, '--manifest');
    const feature = option(parsed.args, '--feature');
    const runDir = option(parsed.args, '--run-dir');
    const outDir = option(parsed.args, '--out');
    const artifactPath = option(parsed.args, '--artifact');
    const expectedBuildId = option(parsed.args, '--expected-build-id');
    const strict = parsed.args.includes('--strict');
    const stepsArg = option(parsed.args, '--steps');
    const stepPaths = stepsArg ? stepsArg.split(',').map((s) => s.trim()).filter(Boolean) : [];
    if (!manifest || !feature || !runDir) {
      process.stderr.write('verify-asf requires --manifest, --feature, and --run-dir.\n');
      return 2;
    }
    try {
      const verifyFlags = parseRunVisionFlags(parsed.args);
      const verifyMode = option(parsed.args, '--mode') ?? 'spec';
      if (verifyMode !== 'spec' && verifyMode !== 'exploratory') {
        process.stderr.write('Unknown --mode. Allowed: spec, exploratory.\n');
        return 2;
      }
      const result = await runScenario(
        manifest,
        feature,
        `${runDir}/lydian-evidence`,
        undefined,
        parsed.args.includes('--reconfirm'),
        { stepPaths, strict, tags: resolveProfileTags(verifyFlags), checkFlaky: parsed.args.includes('--check-flaky'), policy: verifyFlags },
      );
      const reportDir = outDir ?? (parsed.args.includes('--asf-layout') ? join(runDir, 'logs', 'verify') : runDir);
      const runtime = result.runtimeReport;
      const clamp = (items: unknown, maxItems: number, maxLen: number): string[] =>
        Array.isArray(items) ? items.slice(0, maxItems).map((item) => String(item).slice(0, maxLen)) : [];
      const normalizeRoutes = (items: unknown): string[] =>
        clamp(items, 32, 2048).filter((route) => route.startsWith('/'));

      const routes = runtime ? normalizeRoutes(runtime.routes) : [];
      const visited = runtime ? normalizeRoutes(runtime.visited) : [];
      const runtimeErrors = runtime ? clamp(runtime.errors, 50, 500) : [];
      const runtimeLogs = runtime ? clamp(runtime.runtime_log_evidence, 50, 500) : [];

      let artifactDigest = 'sha256:none';
      if (artifactPath) {
        const buf = await readFile(artifactPath);
        artifactDigest = `sha256:${createHash('sha256').update(buf).digest('hex')}`;
      }

      const hasValidRuntimeEvidence = Boolean(runtime && routes.length > 0 && visited.length > 0);
      const effectivePassed = result.status === 'passed' && hasValidRuntimeEvidence;
      const errors = effectivePassed
        ? runtimeErrors
        : (runtimeErrors.length
            ? runtimeErrors
            : [String(result.output || (hasValidRuntimeEvidence ? result.status : 'Missing runtime route evidence')).slice(0, 500)]);

      const bridge = new AsfVerifyBridge(reportDir, result.runId);
      const { buildId } = getBuildInfo();
      if (artifactPath || expectedBuildId) {
        await bridge.write({
          schema_version: 2,
          passed: effectivePassed,
          status: effectivePassed ? 'passed' : result.status === 'passed' ? 'inconclusive' : result.status,
          release_candidate: {
            revision: 'local',
            artifact_digest: artifactDigest,
            ...(expectedBuildId ? { expected_build_id: expectedBuildId } : {}),
          },
          running_build_id: buildId,
          routes,
          visited,
          scenarios: [
            {
              id: feature,
              environment: 'asf-verify',
              status: effectivePassed ? 'passed' : result.status === 'passed' ? 'inconclusive' : result.status,
              artifact_digest: artifactDigest,
              running_build_id: buildId,
            },
          ],
          gate_decision: effectivePassed ? 'approved' : 'rejected',
          errors,
          runtime_log_evidence: runtimeLogs,
        });
      } else {
        await bridge.write({
          passed: effectivePassed,
          routes,
          visited,
          errors,
          runtime_log_evidence: runtimeLogs,
        });
      }
      await bridge.heartbeat(effectivePassed ? 'passed' : result.status, 'run_end');
      process.stdout.write(
        `${JSON.stringify({ run_id: result.runId, status: effectivePassed ? 'passed' : result.status, verify_report: join(reportDir, 'verify-report.json') })}\n`,
      );
      if (!effectivePassed && result.exitCode === 0) return 1;
      return result.exitCode;
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      return 2;
    }
  }
  if (parsed.command === 'vision') {
    return runVisionCommand(parsed.args);
  }
  process.stderr.write(`Command "${parsed.command}" is not implemented yet.\n`);
  return 2;
}
