import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildScenario } from '../../src/compiler/scenario-builder.js';
import { emitFeature } from '../../src/compiler/gherkin-emitter.js';
import { lintSteps } from '../../src/compiler/step-linter.js';
import { compileRecording } from '../../src/cli/compile-command.js';

describe('scenario compiler', () => {
  it('marks ambiguous intent and emits questions instead of guessing an actor', () => {
    const result = buildScenario('Approve the request', { actors: ['applicant', 'reviewer'], targets: ['web_portal'] });
    expect(result.questions).toHaveLength(1);
    expect(result.feature).toContain('@low-confidence');
    expect(emitFeature(result.scenario)).toContain('Feature:');
    expect(lintSteps(['I perform an unmapped action']).unmapped).toHaveLength(1);
  });

  it('compiles an unpacked ingest directory with navigation, change, and click events', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lydian-dir-compile-'));
    const out = join(dir, 'compiled');
    try {
      await writeFile(join(dir, 'events.json'), JSON.stringify({
        events: [
          { type: 'recording-start', url: 'https://example.com/form', note: '' },
          { type: 'change', tag: 'INPUT', label: 'Group Name', value: 'Alpha' },
          { type: 'click', tag: 'BUTTON', label: 'Save' },
        ],
      }));
      const code = await compileRecording('manifests/sandbox.manifest.yaml', dir, out);
      expect(code).toBe(3);
      const feature = await readFile(join(out, 'scenario.feature'), 'utf8');
      expect(feature).toContain('navigate to https://example.com/form');
      expect(feature).toContain('enter "Alpha" into Group Name');
      expect(feature).toContain('click the Save');
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});
