import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export async function writeSandboxManifest(baseUrl: string): Promise<{ path: string; cleanup(): Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), 'lydian-manifest-'));
  const path = join(dir, 'sandbox.manifest.yaml');
  const yaml = [
    'project: lydian-sandbox',
    'reset_hook: POST /__test/reset',
    'targets:',
    '  web_portal:',
    '    type: web',
    '    driver: playwright',
    `    base_url: ${baseUrl}`,
    'actors:',
    '  applicant:',
    '    role: applicant',
    '    allowed_targets: [web_portal]',
    '  reviewer:',
    '    role: reviewer',
    '    allowed_targets: [web_portal]',
    '',
  ].join('\n');
  await writeFile(path, yaml, { mode: 0o600 });
  return {
    path,
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}
