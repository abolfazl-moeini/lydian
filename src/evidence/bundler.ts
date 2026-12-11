import { lstat, mkdir, open, rename, writeFile, appendFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { redactSecrets } from './redact.js';

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export class EvidenceBundler {
  readonly directory: string;
  constructor(root: string, runId: string) { this.directory = join(root, runId); }

  /** Wrap an already-resolved run directory (e.g. LYDIAN_EVIDENCE_DIR in a Cucumber child). */
  static forDirectory(directory: string): EvidenceBundler {
    return new EvidenceBundler(dirname(directory), basename(directory));
  }

  async writeJson(relativePath: string, data: unknown): Promise<void> {
    const path = join(this.directory, relativePath);
    await mkdir(join(path, '..'), { recursive: true });
    const temporary = `${path}.${process.pid}.tmp`;
    await writeFile(temporary, `${JSON.stringify(redactSecrets(data), null, 2)}\n`, { mode: 0o600 });
    await rename(temporary, path);
  }

  async appendTelemetry(event: Record<string, unknown>): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    const safe = redactSecrets({ ts: new Date().toISOString(), ...event });
    await appendFile(join(this.directory, 'telemetry.jsonl'), `${JSON.stringify(safe)}\n`, { mode: 0o600 });
  }

  /**
   * Binary evidence (e.g. a masked PNG): fixed basename, confined path, size cap,
   * no symlink target, atomic temp+rename. Callers must mask before calling.
   */
  async writeBinaryStepEvidence(stepId: string, name: string, bytes: Uint8Array, options: { maxBytes?: number } = {}): Promise<void> {
    if (!SAFE_NAME.test(stepId) || stepId.includes('..')) throw new Error(`unsafe step id: ${stepId}`);
    if (!SAFE_NAME.test(name) || name.includes('/') || name.includes('\\')) throw new Error(`unsafe evidence name: ${name}`);
    const maxBytes = options.maxBytes ?? 1024 * 1024;
    if (bytes.byteLength > maxBytes) throw new Error(`binary evidence exceeds cap: ${name}`);
    const directory = join(this.directory, 'steps', stepId);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const target = resolve(join(directory, name));
    if (!target.startsWith(resolve(directory) + '/')) throw new Error('evidence path escapes the run directory');
    const existing = await lstat(target).catch(() => null);
    if (existing?.isSymbolicLink()) throw new Error(`refusing to write through symlink: ${name}`);
    const temporary = `${target}.${process.pid}.tmp`;
    const handle = await open(temporary, 'wx', 0o600);
    try {
      await handle.writeFile(bytes);
    } finally {
      await handle.close();
    }
    await rename(temporary, target);
  }

  async writeStepEvidence(stepId: string, files: Record<string, string | object>): Promise<void> {
    if (!SAFE_NAME.test(stepId) || stepId.includes('..')) throw new Error(`unsafe step id: ${stepId}`);
    for (const [name, value] of Object.entries(files)) {
      if (!SAFE_NAME.test(name) || name.includes('/') || name.includes('\\')) throw new Error(`unsafe evidence name: ${name}`);
      const directory = join(this.directory, 'steps', stepId);
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const target = resolve(join(directory, name));
      if (!target.startsWith(resolve(directory) + '/')) throw new Error('evidence path escapes the run directory');
      const existing = await lstat(target).catch(() => null);
      if (existing?.isSymbolicLink()) throw new Error(`refusing to write through symlink: ${name}`);
      const content = typeof value === 'string' ? redactSecrets(value) : JSON.stringify(redactSecrets(value), null, 2);
      const temporary = `${target}.${process.pid}.tmp`;
      const handle = await open(temporary, 'wx', 0o600);
      try {
        await handle.writeFile(content, 'utf8');
      } finally {
        await handle.close();
      }
      await rename(temporary, target);
    }
  }
}
