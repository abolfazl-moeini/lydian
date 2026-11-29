import { mkdir, writeFile, appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { defectFingerprint, type RunStatus } from '../core/status.js';
import { redactSecrets } from '../evidence/redact.js';
import { parseAsfReport, type AsfReport } from './asf-report.js';

export type { AsfReport };

export class AsfVerifyBridge {
  constructor(private readonly directory: string, private readonly runId: string) {}

  async write(report: AsfReport): Promise<void> {
    const parsed = parseAsfReport(report);
    await mkdir(this.directory, { recursive: true });
    const safe = redactSecrets(parsed);
    const serialized = JSON.stringify(safe);
    if (Buffer.byteLength(serialized) >= 65_536) throw new Error('ASF verify report exceeds 64 KiB limit');
    await writeFile(join(this.directory, 'verify-report.json'), `${serialized}\n`, { mode: 0o600 });
    const defects = parsed.passed ? [] : parsed.errors.map((error) => ({ error, fingerprint: defectFingerprint({ error }) }));
    await writeFile(join(this.directory, 'defects.json'), `${JSON.stringify(defects, null, 2)}\n`, { mode: 0o600 });
  }

  async heartbeat(status: RunStatus = 'passed', event = 'heartbeat'): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    const record = { ts: new Date().toISOString(), run_id: this.runId, event, step_id: '', status };
    await appendFile(join(this.directory, 'telemetry.jsonl'), `${JSON.stringify(record)}\n`, { mode: 0o600 });
  }
}
