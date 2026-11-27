import { runDoctor } from './doctor.js';
import { compileAudio, compileRecording, compileText } from './compile-command.js';
import { runScenario } from './run-command.js';
import { buildContextPack } from '../evidence/context-pack.js';
import { readFile } from 'node:fs/promises';
import { startIngestServer } from '../compiler/ingest-server.js';
import { AsfVerifyBridge } from '../integrations/asf-bridge.js';

function option(args: string[], key: string): string | undefined {
  const index = args.indexOf(key);
  if (index < 0) return undefined;
  const value = args[index + 1];
  return value && !value.startsWith('--') ? value : undefined;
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
  verify-asf   Run verification for asf-v6`;

export interface ParsedCliArgs {
  command?: string;
  args: string[];
  help?: string;
  exitCode?: number;
}

const COMMANDS = new Set(['doctor', 'run', 'compile', 'ingest', 'pack-context', 'verify-asf']);

export function parseCliArgs(argv: string[]): ParsedCliArgs {
  if (argv.includes('--help') || argv.includes('-h') || argv.length === 0) {
    return { args: [], help: CLI_HELP };
  }
  const [command, ...args] = argv;
  if (!command || !COMMANDS.has(command)) return { args, exitCode: 2 };
  return { command, args };
}

export async function main(argv = process.argv.slice(2)): Promise<number> {
  const parsed = parseCliArgs(argv);
  if (parsed.help) {
    process.stdout.write(`${parsed.help}\n`);
    return 0;
  }
  if (parsed.exitCode) {
    process.stderr.write('Unknown command. Run "lydian --help" for usage.\n');
    return parsed.exitCode;
  }
  if (parsed.command === 'doctor') {
    const json = parsed.args.includes('--json');
    const hasManifest = parsed.args.includes('--manifest');
    const manifestPath = option(parsed.args, '--manifest');
    if (hasManifest && !manifestPath) {
      process.stderr.write('Missing path after --manifest.\n');
      return 2;
    }
    const report = await runDoctor(undefined, manifestPath);
    process.stdout.write(json ? `${JSON.stringify(report, null, 2)}\n` : report.checks.map((check) => `${check.available ? '✓' : '✗'} ${check.name}${check.version ? ` ${check.version}` : ''}`).join('\n') + '\n');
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
    }
    catch (error) { process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`); return 2; }
  }
  if (parsed.command === 'run') {
    const manifest = option(parsed.args, '--manifest');
    const feature = option(parsed.args, '--feature');
    const mode = option(parsed.args, '--mode') ?? 'spec';
    if (!manifest || !feature) { process.stderr.write('run requires --manifest and --feature.\n'); return 2; }
    if (mode !== 'spec') { process.stderr.write('Only deterministic --mode spec execution is currently supported.\n'); return 2; }
    try {
      const result = await runScenario(manifest, feature, option(parsed.args, '--out'), undefined, parsed.args.includes('--reconfirm'));
      process.stdout.write(`${JSON.stringify({ run_id: result.runId, status: result.status, output: result.output })}\n`);
      return result.exitCode;
    } catch (error) { process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`); return 2; }
  }
  if (parsed.command === 'pack-context') {
    const evidence = option(parsed.args, '--evidence');
    const repo = option(parsed.args, '--repo');
    const out = option(parsed.args, '--out');
    if (!evidence || !repo || !out) { process.stderr.write('pack-context requires --evidence, --repo, and --out.\n'); return 2; }
    try {
      const stack = await readFile(evidence, 'utf8');
      const result = await buildContextPack(stack, repo, out);
      process.stdout.write(`${JSON.stringify(result)}\n`);
      return result.status === 'passed' ? 0 : 2;
    } catch (error) { process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`); return 2; }
  }
  if (parsed.command === 'ingest') {
    const port = Number(option(parsed.args, '--port') ?? '8765');
    const out = option(parsed.args, '--out') ?? 'recorder-ingest';
    if (!Number.isInteger(port) || port < 0 || port > 65535) { process.stderr.write('Invalid local port.\n'); return 2; }
    const server = await startIngestServer(port, out);
    process.stdout.write(`Listening for local recorder uploads at ${server.url}/api/ingest\n`);
    await new Promise<void>((resolve) => {
      process.once('SIGINT', resolve);
      process.once('SIGTERM', resolve);
    });
    await server.close();
    return 0;
  }
  if (parsed.command === 'verify-asf') {
    const manifest = option(parsed.args, '--manifest');
    const feature = option(parsed.args, '--feature');
    const runDir = option(parsed.args, '--run-dir');
    if (!manifest || !feature || !runDir) { process.stderr.write('verify-asf requires --manifest, --feature, and --run-dir.\n'); return 2; }
    try {
      const result = await runScenario(manifest, feature, `${runDir}/lydian-evidence`, undefined, parsed.args.includes('--reconfirm'));
      const reportText = await readFile(`${runDir}/lydian-evidence/${result.runId}/verify-report.json`, 'utf8').catch(() => '{}');
      const report = JSON.parse(reportText) as Record<string, unknown>;
      const clamp = (items: unknown, maxItems: number, maxLen: number): string[] =>
        Array.isArray(items) ? items.slice(0, maxItems).map((item) => String(item).slice(0, maxLen)) : [];
      const normalizeRoutes = (items: unknown): string[] =>
        clamp(items, 32, 2048).filter((route) => route.startsWith('/'));
      const rawRoutes = normalizeRoutes(report.routes);
      const rawVisited = normalizeRoutes(report.visited);
      const routes = rawRoutes.length ? rawRoutes : ['/'];
      const visited = rawVisited.length ? rawVisited : ['/'];
      const rawErrors = clamp(report.errors, 50, 500);
      const errors = result.status === 'passed'
        ? rawErrors
        : (rawErrors.length ? rawErrors : [String(result.output || result.status).slice(0, 500)]);
      const bridge = new AsfVerifyBridge(runDir, result.runId);
      await bridge.write({
        passed: result.status === 'passed',
        routes,
        visited,
        errors,
        runtime_log_evidence: clamp(report.runtime_log_evidence, 50, 500),
      });
      await bridge.heartbeat(result.status, 'run_end');
      process.stdout.write(`${JSON.stringify({ run_id: result.runId, status: result.status, verify_report: `${runDir}/verify-report.json` })}\n`);
      return result.exitCode;
    } catch (error) { process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`); return 2; }
  }
  process.stderr.write(`Command "${parsed.command}" is not implemented yet.\n`);
  return 2;
}

