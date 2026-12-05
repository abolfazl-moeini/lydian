import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';

export const PreflightSpecSchema = z.object({
  require_clean_git: z.boolean().default(false),
  version_files: z.array(z.string().min(1)).default([]),
});

export type PreflightSpec = z.infer<typeof PreflightSpecSchema>;

export interface PreflightResult {
  clean: boolean;
  dirty_files: string[];
  versions: Record<string, string | null>;
  in_sync: boolean;
}

export function gitStatusPorcelain(cwd: string): string {
  try {
    return execFileSync('git', ['status', '--porcelain'], { cwd, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8');
  } catch {
    return '';
  }
}

/** Extract the first SemVer-like token from a version file. Supports package.json, composer.json, WP headers, readme.txt. */
export function extractVersion(filePath: string): string | null {
  if (!existsSync(filePath)) return null;
  let content = '';
  try {
    content = readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
  // JSON fast path (package.json version, composer.json version)
  const trimmed = content.trim();
  if (filePath.endsWith('.json') && trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as { version?: unknown };
      if (typeof parsed.version === 'string') return parsed.version.trim();
    } catch {
      // fall through to regex
    }
  }
  const patterns = [
    /"version"\s*:\s*"([^"]+)"/,
    /Version:\s*([0-9]+\.[0-9]+\.[0-9]+[^\s*]*)/i,
    /Stable tag:\s*([0-9]+\.[0-9]+\.[0-9]+[^\s]*)/i,
    /define\(\s*['"][A-Z0-9_]+_VERSION['"]\s*,\s*['"]([^'"]+)['"]\s*\)/,
    /const\s+VERSION\s*=\s*['"]([^'"]+)['"]/,
    /VERSION\s*[:=]\s*['"]?([0-9]+\.[0-9]+\.[0-9]+[^'"\s]*)/,
  ];
  for (const re of patterns) {
    const match = re.exec(content);
    if (match?.[1]) return match[1].trim();
  }
  // Generic SemVer fallback
  const generic = /(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)/.exec(content);
  return generic?.[1] ?? null;
}

export function checkPreflight(projectRoot: string, spec: PreflightSpec | undefined, strictRelease: boolean): PreflightResult {
  const effective: PreflightSpec = {
    require_clean_git: Boolean(spec?.require_clean_git ?? strictRelease),
    version_files: spec?.version_files ?? [],
  };
  const porcelain = gitStatusPorcelain(projectRoot);
  const dirtyFiles = porcelain
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const versions: Record<string, string | null> = {};
  for (const rel of effective.version_files) {
    versions[rel] = extractVersion(resolve(projectRoot, rel));
  }
  const values = Object.values(versions);
  const allFound = values.every((v): v is string => typeof v === 'string' && v.length > 0);
  const unique = new Set(values.filter((v): v is string => typeof v === 'string' && v.length > 0));
  return {
    clean: dirtyFiles.length === 0,
    dirty_files: dirtyFiles.slice(0, 20),
    versions,
    in_sync: effective.version_files.length === 0 || (allFound && unique.size === 1),
  };
}

export function assertPreflight(projectRoot: string, spec: PreflightSpec | undefined, strictRelease: boolean): PreflightResult {
  const result = checkPreflight(projectRoot, spec, strictRelease);
  if ((spec?.require_clean_git ?? strictRelease) && !result.clean) {
    throw new Error(
      `Preflight failed: git working tree is dirty (${result.dirty_files.length} entries: ${result.dirty_files.slice(0, 5).join(', ')}). Commit or stash changes before release.`,
    );
  }
  if ((spec?.version_files?.length ?? 0) > 0 && !result.in_sync) {
    const detail = Object.entries(result.versions)
      .map(([file, version]) => `${file}=${version ?? 'missing'}`)
      .join(', ');
    throw new Error(`Preflight failed: version files out of sync (${detail}). Synchronize SemVer BEFORE building the artifact.`);
  }
  return result;
}
