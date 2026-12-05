import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { access } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { getBuildInfo } from '../core/build-info.js';
import { loadManifest, type AppManifest } from '../core/manifest.js';

const exec = promisify(execFile);
const require = createRequire(import.meta.url);
export interface DoctorCheck { name: string; available: boolean; required?: boolean; version?: string }
export interface DoctorReport {
  exitCode: number;
  buildId: string;
  checks: DoctorCheck[];
  manifest?: { valid: boolean; error?: string };
}
export type Probe = (name: string) => Promise<DoctorCheck>;

const VERSION_FLAG: Record<string, string> = { ffmpeg: '-version', 'whisper-server': '--help' };

async function resolveCommand(name: string): Promise<string> {
  const candidates = [resolve('node_modules', '.bin', name)];
  if (name === 'playwright') {
    try {
      const pwPkg = require.resolve('@playwright/test/package.json');
      candidates.push(join(dirname(pwPkg), 'cli.js'));
    } catch {
      // Ignore if @playwright/test is not installed
    }
  }
  for (const candidate of candidates) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      // Try next candidate
    }
  }
  return name;
}

export async function systemProbe(name: string): Promise<DoctorCheck> {
  const command = name === 'node' ? 'node' : await resolveCommand(name);
  const flag = VERSION_FLAG[name] ?? '--version';
  try {
    const { stdout, stderr } = await exec(command, [flag], { timeout: 3000 });
    const firstLine = (stdout || stderr).trim().split('\n')[0] ?? '';
    return { name, available: true, version: firstLine };
  } catch {
    return { name, available: false };
  }
}

function requiredToolsForManifest(manifest: AppManifest): Set<string> {
  const required = new Set(['node', 'npm']);
  for (const target of Object.values(manifest.targets)) {
    if (target.type === 'web') required.add('playwright');
    else if (target.type === 'mobile_flutter') required.add('flutter');
    else if (target.type === 'desktop_native') required.add('xa11y');
  }
  return required;
}

export async function runDoctor(
  probe: Probe = systemProbe,
  manifestPath?: string,
  strict = false,
): Promise<DoctorReport> {
  const { buildId } = getBuildInfo();
  const rawChecks = await Promise.all(['node', 'npm', 'playwright', 'ffmpeg', 'yek', 'whisper-server', 'flutter', 'xa11y'].map(probe));

  if (!manifestPath) {
    const checks = rawChecks.map((c) => ({ ...c, required: c.name === 'node' || c.name === 'npm' }));
    const ok = checks.filter((c) => c.required).every((c) => c.available);
    return { exitCode: ok ? 0 : 2, buildId, checks };
  }

  try {
    const manifest = await loadManifest(manifestPath);
    const reqSet = requiredToolsForManifest(manifest);
    const checks = rawChecks.map((c) => ({ ...c, required: reqSet.has(c.name) }));
    const requiredOk = checks.filter((c) => c.required).every((c) => c.available);
    const exitCode = requiredOk ? 0 : (strict ? 1 : 2);
    return { exitCode, buildId, checks, manifest: { valid: true } };
  } catch (error) {
    return {
      exitCode: 2,
      buildId,
      checks: rawChecks,
      manifest: { valid: false, error: error instanceof Error ? error.message : String(error) },
    };
  }
}
