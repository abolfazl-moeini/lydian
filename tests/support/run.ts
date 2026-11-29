import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runScenario, type RunResult } from '../../src/cli/run-command.js';
import { writeSandboxManifest } from './manifest.js';

export type SupportedRunResult = RunResult & { dir: string; manifestPath: string; cleanup(): Promise<void> };

export async function runFeature(baseUrl: string, feature: string, reconfirm = false): Promise<SupportedRunResult> {
  const manifest = await writeSandboxManifest(baseUrl);
  const dir = await mkdtemp(join(tmpdir(), 'lydian-evidence-'));
  try {
    const result = await runScenario(manifest.path, feature, dir, undefined, reconfirm);
    return {
      ...result,
      dir: join(dir, result.runId),
      manifestPath: manifest.path,
      cleanup: async () => {
        await manifest.cleanup();
        await rm(dir, { recursive: true, force: true });
      },
    };
  } catch (error) {
    await manifest.cleanup();
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}

export async function readSummary(dir: string): Promise<unknown> {
  const raw = await readFile(join(dir, 'summary.json'), 'utf8');
  return JSON.parse(raw) as unknown;
}

export async function readStatusFile(dir: string): Promise<unknown | undefined> {
  try {
    const raw = await readFile(join(dir, 'status.json'), 'utf8');
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}
