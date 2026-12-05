import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';

export type LiveDriverName = 'wp-runtime' | 'docker-compose';

export interface LiveDriverOptions {
  project: string;
  projectRoot?: string;
  port: number;
  baseUrl: string;
  installDir: string;
  tmpRoot: string;
  composeFile?: string | undefined;
  phpVersion?: string | undefined;
  env: NodeJS.ProcessEnv;
}

/** Allocate a free TCP port for isolated clean-room use. */
export function allocateFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

export function composeProjectName(project: string): string {
  const safe = project.replace(/[^a-z0-9_-]/gi, '_').toLowerCase();
  return `lydian_rg_${safe}_${process.pid}`;
}

function runShell(cmd: string, cwd: string, env: NodeJS.ProcessEnv, timeoutMs = 120_000) {
  return spawnSync('sh', ['-lc', cmd], { cwd, env, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 20 * 1024 * 1024 });
}

/** Scan a WP debug.log for plugin-attributed PHP errors. Fail-closed on Fatal/Parse errors. */
export function scanWpDebugLog(debugLogPath: string, pluginSlug?: string): string[] {
  if (!existsSync(debugLogPath)) return [];
  let content = '';
  try {
    content = readFileSync(debugLogPath, 'utf8');
  } catch {
    return [];
  }
  const hits: string[] = [];
  for (const line of content.split(/\r?\n/)) {
    if (!/PHP\s+(Fatal error|Parse error|Warning|Deprecated|Notice)/i.test(line)) continue;
    if (pluginSlug && !line.includes(pluginSlug)) continue;
    hits.push(line.slice(0, 500));
    if (hits.length >= 20) break;
  }
  return hits;
}

/**
 * Provision a `wp-runtime` clean room:
 * - ZIP already extracted to installDir by caller (or do it here)
 * - exposes {base_url} backed by an isolated free port
 * - best-effort `wp plugin install {artifact} --activate` when `wp` CLI exists
 * Caller is responsible for debug.log assertion after scenarios (see checkWpDebugLog).
 */
export function provisionWpRuntime(
  artifactPath: string,
  installDir: string,
  tmpRoot: string,
  opts: LiveDriverOptions,
): { baseUrl: string } {
  mkdirSync(installDir, { recursive: true });
  // Extract ZIP (same semantics as zip-extract)
  const unzip = runShell(`unzip -q ${JSON.stringify(artifactPath)} -d ${JSON.stringify(installDir)}`, tmpRoot, opts.env, 120_000);
  if (unzip.status !== 0) {
    throw new Error(`wp-runtime unzip failed: ${(unzip.stderr || unzip.stdout || '').trim().slice(0, 400)}`);
  }
  // Best-effort WP-CLI install when wp is available and a WP core exists at WP_CORE_DIR.
  const coreDir = opts.env.WP_CORE_DIR || '';
  if (coreDir && existsSync(coreDir)) {
    const wpCheck = spawnSync('wp', ['--info'], { encoding: 'utf8', timeout: 15_000 });
    if (wpCheck.status === 0) {
      const install = runShell(
        `wp plugin install ${JSON.stringify(artifactPath)} --activate --allow-root`,
        coreDir,
        { ...opts.env, WP_BASE_URL: opts.baseUrl },
        120_000,
      );
      if (install.status !== 0) {
        throw new Error(`wp-runtime wp plugin install failed: ${(install.stderr || install.stdout || '').slice(0, 600)}`);
      }
    }
  }
  return { baseUrl: opts.baseUrl };
}

/**
 * Provision a `docker-compose` clean room:
 * - generates an isolated COMPOSE_PROJECT_NAME
 * - brings up `composeFile` with injected PORT/INSTALL_DIR/BASE_URL
 * - waits for `healthCmd` (default: none, caller scenarios assert readiness)
 */
export function provisionDockerCompose(opts: LiveDriverOptions): { composeProject: string } {
  const composeProject = composeProjectName(opts.project);
  const composeFile = opts.composeFile || 'docker-compose.yml';
  const env = {
    ...opts.env,
    COMPOSE_PROJECT_NAME: composeProject,
    LYDIAN_GATE_PORT: String(opts.port),
    LYDIAN_BASE_URL: opts.baseUrl,
    PORT: String(opts.port),
    INSTALL_DIR: opts.installDir,
  };
  const cwd = opts.projectRoot || process.cwd();
  const up = runShell(`docker compose -p ${composeProject} -f ${JSON.stringify(composeFile)} up -d`, cwd, env, 180_000);
  if (up.status !== 0) {
    throw new Error(`docker-compose up failed: ${(up.stderr || up.stdout || '').slice(0, 600)}`);
  }
  return { composeProject };
}

export function teardownDockerCompose(composeProject: string, composeFile?: string, projectRoot?: string): void {
  const file = composeFile || 'docker-compose.yml';
  const cwd = projectRoot || process.cwd();
  runShell(`docker compose -p ${composeProject} -f ${JSON.stringify(file)} down -v --remove-orphans || true`, cwd, process.env, 60_000);
}

/** Wait for an HTTP endpoint to become ready. Returns true when 2xx/3xx observed. */
export function waitForHttp(url: string, timeoutMs = 60_000): boolean {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = spawnSync('curl', ['-sf', '-m', '3', url], { encoding: 'utf8', timeout: 10_000 });
    if (res.status === 0) return true;
    // Sleep 2s between probes without async (runner is async, but this helper stays sync for simplicity in shell-driven flows)
    spawnSync('sleep', ['2'], { timeout: 5000 });
  }
  return false;
}

export function listInstallDir(installDir: string): string[] {
  try {
    return readdirSync(installDir);
  } catch {
    return [];
  }
}

export function defaultBaseUrl(port: number): string {
  return `http://127.0.0.1:${port}`;
}

// Re-export for test seam on scanWpDebugLog without require() hacks in ESM.
export function scanDebugLogFile(path: string, slug?: string): string[] {
  return scanWpDebugLog(path, slug);
}
