import { mkdir, writeFile, appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { defectFingerprint, type RunStatus } from '../core/status.js';
import { redactSecrets } from '../evidence/redact.js';

export interface AsfReport { passed: boolean; routes: string[]; visited: string[]; errors: string[]; runtime_log_evidence: string[] }

export class AsfVerifyBridge {
  constructor(private readonly directory: string, private readonly runId: string) {}

  async write(report: AsfReport): Promise<void> {
    if (report.passed && (!report.routes.length || !report.visited.length || report.errors.length || report.runtime_log_evidence.length)) {
      throw new Error('A passing ASF report requires visited routes and no errors or runtime-log evidence.');
    }
    if ([...report.routes, ...report.visited].some((route) => !route.startsWith('/') || route.length > 2048)) {
      throw new Error('ASF report routes must be bounded path strings.');
    }
    if (report.routes.length > 32 || report.visited.length > 32 || report.errors.length > 50 || report.runtime_log_evidence.length > 50) {
      throw new Error('ASF report exceeds its route or evidence item limits.');
    }
    if ([...report.errors, ...report.runtime_log_evidence].some((item) => item.length > 500)) {
      throw new Error('ASF report text fields exceed the 500-character limit.');
    }
    await mkdir(this.directory, { recursive: true });
    const safe = redactSecrets(report);
    const serialized = JSON.stringify(safe);
    if (Buffer.byteLength(serialized) >= 65_536) throw new Error('ASF verify report exceeds 64 KiB limit');
    await writeFile(join(this.directory, 'verify-report.json'), `${serialized}\n`, { mode: 0o600 });
    const defects = report.passed ? [] : report.errors.map((error) => ({ error, fingerprint: defectFingerprint({ error }) }));
    await writeFile(join(this.directory, 'defects.json'), `${JSON.stringify(defects, null, 2)}\n`, { mode: 0o600 });
  }

  async heartbeat(status: RunStatus = 'passed', event = 'heartbeat'): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    const record = { ts: new Date().toISOString(), run_id: this.runId, event, step_id: '', status };
    await appendFile(join(this.directory, 'telemetry.jsonl'), `${JSON.stringify(record)}\n`, { mode: 0o600 });
  }
}
