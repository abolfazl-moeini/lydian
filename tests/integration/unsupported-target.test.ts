import { describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSandboxServer } from '../fixtures/sandbox-web/server.js';
import { runScenario } from '../../src/cli/run-command.js';
import { writeSandboxManifest } from '../support/manifest.js';

describe('unsupported target is coverage_gap', () => {
  it('mobile target in feature yields coverage_gap with no mobile evidence', async () => {
    const fixture = await createSandboxServer();
    const out = await mkdtemp(join(tmpdir(), 'lydian-unsupported-'));
    const manifestDir = await mkdtemp(join(tmpdir(), 'lydian-manifest-'));
    const manifestPath = join(manifestDir, 'sandbox.manifest.yaml');
    const yaml = [
      'project: lydian-sandbox',
      'reset_hook: POST /__test/reset',
      'targets:',
      '  web_portal:',
      '    type: web',
      '    driver: playwright',
      `    base_url: ${fixture.url}`,
      '  mobile_app:',
      '    type: mobile_flutter',
      '    driver: marionette_mcp',
      'actors:',
      '  applicant:',
      '    role: applicant',
      '    allowed_targets: [web_portal, mobile_app]',
      '  reviewer:',
      '    role: reviewer',
      '    allowed_targets: [web_portal]',
      '',
    ].join('\n');
    await writeFile(manifestPath, yaml, 'utf8');
    const featureDir = await mkdtemp(join(tmpdir(), 'lydian-feature-'));
    const featurePath = join(featureDir, 'mobile.feature');
    await writeFile(
      featurePath,
      'Feature: mobile\n  Scenario: use mobile\n    Given applicant is using web target "mobile_app"\n',
      'utf8',
    );
    try {
      const result = await runScenario(manifestPath, featurePath, out);
      expect(result.status).toBe('coverage_gap');
      const runDir = join(out, result.runId);
      let foundMobile = false;
      try {
        const entries = await readdir(join(runDir, 'steps'), { recursive: true } as never as object).catch(() => []);
        foundMobile = (entries as unknown as string[]).some((e) => String(e).includes('mobile_app'));
      } catch {
        foundMobile = false;
      }
      expect(foundMobile).toBe(false);
    } finally {
      await fixture.close();
      await rm(out, { recursive: true, force: true });
      await rm(manifestDir, { recursive: true, force: true });
      await rm(featureDir, { recursive: true, force: true });
    }
  }, 60000);

  it('unknown target in the feature yields coverage_gap', async () => {
    const fixture = await createSandboxServer();
    const manifest = await writeSandboxManifest(fixture.url);
    const out = await mkdtemp(join(tmpdir(), 'lydian-unknown-'));
    const featureDir = await mkdtemp(join(tmpdir(), 'lydian-feature-'));
    const featurePath = join(featureDir, 'unknown.feature');
    await writeFile(
      featurePath,
      'Feature: unknown\n  Scenario: unknown target\n    Given applicant is using web target "ghost"\n',
      'utf8',
    );
    try {
      const result = await runScenario(manifest.path, featurePath, out);
      expect(result.status).toBe('coverage_gap');
    } finally {
      await fixture.close();
      await manifest.cleanup();
      await rm(out, { recursive: true, force: true });
      await rm(featureDir, { recursive: true, force: true });
    }
  }, 60000);

  it('actor without allowed target is blocked', async () => {
    const fixture = await createSandboxServer();
    const out = await mkdtemp(join(tmpdir(), 'lydian-blocked-'));
    const manifestDir = await mkdtemp(join(tmpdir(), 'lydian-manifest-'));
    const manifestPath = join(manifestDir, 'sandbox.manifest.yaml');
    const yaml = [
      'project: lydian-sandbox',
      'reset_hook: POST /__test/reset',
      'targets:',
      '  web_portal:',
      '    type: web',
      '    driver: playwright',
      `    base_url: ${fixture.url}`,
      'actors:',
      '  applicant:',
      '    role: applicant',
      '    allowed_targets: [web_portal]',
      '  reviewer:',
      '    role: reviewer',
      '    allowed_targets: [web_portal]',
      '',
    ].join('\n');
    await writeFile(manifestPath, yaml, 'utf8');
    const featureDir = await mkdtemp(join(tmpdir(), 'lydian-feature-'));
    const featurePath = join(featureDir, 'blocked.feature');
    await writeFile(
      featurePath,
      'Feature: blocked\n  Scenario: unauthorized actor\n    Given intruder is using web target "web_portal"\n',
      'utf8',
    );
    try {
      const result = await runScenario(manifestPath, featurePath, out);
      expect(result.status).toBe('blocked');
    } finally {
      await fixture.close();
      await rm(out, { recursive: true, force: true });
      await rm(manifestDir, { recursive: true, force: true });
      await rm(featureDir, { recursive: true, force: true });
    }
  }, 60000);
});
