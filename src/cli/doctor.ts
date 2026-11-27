import { execFile } from 'node:child_process';
import { access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { loadManifest } from '../core/manifest.js';

const exec = promisify(execFile);
export interface DoctorCheck { name: string; available: boolean; version?: string }
export interface DoctorReport { exitCode: number; checks: DoctorCheck[]; manifest?: { valid: boolean; error?: string } }
export type Probe = (name: string) => Promise<DoctorCheck>;

const VERSION_FLAG: Record<string, string> = { ffmpeg: '-version', 'whisper-server': '--help' };

async function resolveCommand(name: string): Promise<string> {
  const localBin = resolve('node_modules', '.bin', name);
  try { await access(localBin); return localBin; }
  catch { return name; }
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

export async function runDoctor(probe: Probe = systemProbe, manifestPath?: string): Promise<DoctorReport> {
  const checks = await Promise.all(['node', 'npm', 'playwright', 'ffmpeg', 'yek', 'whisper-server', 'flutter', 'xa11y'].map(probe));
  if (!manifestPath) return { exitCode: checks.slice(0, 2).every((check) => check.available) ? 0 : 2, checks };
  try {
    await loadManifest(manifestPath);
    return { exitCode: checks.slice(0, 2).every((check) => check.available) ? 0 : 2, checks, manifest: { valid: true } };
  } catch (error) {
    return { exitCode: 2, checks, manifest: { valid: false, error: error instanceof Error ? error.message : String(error) } };
  }
}
