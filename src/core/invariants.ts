import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { AppManifest } from './manifest.js';

const exec = promisify(execFile);

export type ManifestInvariant = NonNullable<AppManifest['invariants']>[number];
export type SeedProfile = NonNullable<AppManifest['seed_profiles']>[number];

export interface InvariantResult { id: string; passed: boolean; detail: string }

export type InvariantFetch = (url: string, init: { method?: string; body?: string; headers?: Record<string, string> }) => Promise<{ status: number; text(): Promise<string> }>;

/** Deep subset match: expected object/array/scalar must be contained in actual. */
export function jsonIncludes(actual: unknown, expected: unknown): boolean {
  if (Array.isArray(expected)) {
    return Array.isArray(actual) && expected.every((item, index) => jsonIncludes(actual[index], item));
  }
  if (expected && typeof expected === 'object') {
    if (!actual || typeof actual !== 'object' || Array.isArray(actual)) return false;
    const actualRecord = actual as Record<string, unknown>;
    return Object.entries(expected as Record<string, unknown>).every(([key, value]) => jsonIncludes(actualRecord[key], value));
  }
  return Object.is(actual, expected);
}

export function targetBaseUrl(manifest: AppManifest, targetId?: string): string | undefined {
  const pick = (target: AppManifest['targets'][string]) =>
    (target.type === 'web' || target.type === 'http') ? target.base_url : undefined;
  if (targetId) {
    const target = manifest.targets[targetId];
    return target ? pick(target) : undefined;
  }
  for (const target of Object.values(manifest.targets)) {
    const url = pick(target);
    if (url) return url;
  }
  return undefined;
}

async function runHttpInvariant(
  invariant: ManifestInvariant,
  baseUrl: string,
  fetchFn: InvariantFetch,
): Promise<InvariantResult> {
  const url = new URL(invariant.path!, baseUrl).toString();
  const response = await fetchFn(url, { method: invariant.method ?? 'GET' });
  const expectedStatus = invariant.expect_status;
  const statusOk = expectedStatus !== undefined ? response.status === expectedStatus : response.status >= 200 && response.status < 300;
  if (!statusOk) return { id: invariant.id, passed: false, detail: `status ${response.status}` };
  if (invariant.expect_json !== undefined) {
    let body: unknown;
    try {
      body = JSON.parse(await response.text()) as unknown;
    } catch {
      return { id: invariant.id, passed: false, detail: 'response is not JSON' };
    }
    if (!jsonIncludes(body, invariant.expect_json)) {
      return { id: invariant.id, passed: false, detail: 'expect_json not satisfied' };
    }
  }
  return { id: invariant.id, passed: true, detail: 'ok' };
}

async function runCommandInvariant(invariant: ManifestInvariant): Promise<InvariantResult> {
  try {
    const { stdout } = await exec('sh', ['-lc', invariant.command!], { timeout: 15_000 });
    if (invariant.expect_json !== undefined) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(stdout) as unknown;
      } catch {
        return { id: invariant.id, passed: false, detail: 'command output is not JSON' };
      }
      if (!jsonIncludes(parsed, invariant.expect_json)) {
        return { id: invariant.id, passed: false, detail: 'expect_json not satisfied' };
      }
    }
    return { id: invariant.id, passed: true, detail: 'ok' };
  } catch (error) {
    return { id: invariant.id, passed: false, detail: error instanceof Error ? error.message.slice(0, 200) : 'command failed' };
  }
}

export async function runInvariants(
  manifest: AppManifest,
  fetchFn: InvariantFetch = (url, init) => fetch(url, init),
): Promise<InvariantResult[]> {
  const results: InvariantResult[] = [];
  for (const invariant of manifest.invariants ?? []) {
    try {
      if (invariant.command) {
        results.push(await runCommandInvariant(invariant));
      } else if (invariant.path) {
        const baseUrl = targetBaseUrl(manifest, invariant.target);
        results.push(baseUrl
          ? await runHttpInvariant(invariant, baseUrl, fetchFn)
          : { id: invariant.id, passed: false, detail: `no base_url for target ${invariant.target ?? ''}` });
      } else {
        results.push({ id: invariant.id, passed: false, detail: 'invariant has neither path nor command' });
      }
    } catch (error) {
      results.push({ id: invariant.id, passed: false, detail: error instanceof Error ? error.message.slice(0, 200) : 'invariant error' });
    }
  }
  return results;
}

export async function runSeedProfile(
  manifest: AppManifest,
  name: string,
  fetchFn: InvariantFetch = (url, init) => fetch(url, init),
): Promise<void> {
  const profile: SeedProfile | undefined = manifest.seed_profiles?.find((item) => item.name === name);
  if (!profile) throw new Error(`Unknown seed profile: ${name}`);
  const baseUrl = targetBaseUrl(manifest, profile.target);
  if (!baseUrl) throw new Error(`No base_url for seed target ${profile.target}`);
  const init: { method?: string; body?: string; headers?: Record<string, string> } = {
    method: profile.method ?? 'POST',
  };
  if (profile.body !== undefined) {
    init.body = JSON.stringify(profile.body);
    init.headers = { 'content-type': 'application/json' };
  }
  const response = await fetchFn(new URL(profile.path, baseUrl).toString(), init);
  if (response.status >= 400) throw new Error(`seed profile ${name} failed with status ${response.status}`);
}
