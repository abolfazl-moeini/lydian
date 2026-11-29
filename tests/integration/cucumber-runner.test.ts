import { describe, it, expect } from 'vitest';
import { createSandboxServer } from '../fixtures/sandbox-web/server.js';
import { runFeature } from '../support/run.js';

describe('Cucumber scenario runner', () => {
  it('runs a healthy two-actor feature with all four proof layers', async () => {
    const fixture = await createSandboxServer();
    let run;
    try {
      run = await runFeature(fixture.url, 'features/sandbox-workflow.feature');
      expect(run.status).toBe('passed');
    } finally {
      await fixture.close();
      await run?.cleanup();
    }
  }, 60000);

  it('passes three clean scenario runs after state reset', async () => {
    const fixture = await createSandboxServer();
    try {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (attempt > 0) await fetch(`${fixture.url}/__test/reset`, { method: 'POST' });
        const run = await runFeature(fixture.url, 'features/sandbox-workflow.feature');
        try {
          expect(run.status).toBe('passed');
        } finally {
          await run.cleanup();
        }
      }
    } finally {
      await fixture.close();
    }
  }, 90000);

  it('fails closed when any of the five seeded defects is active', async () => {
    for (const bug of [1, 2, 3, 4, 5]) {
      const fixture = await createSandboxServer({ seededBugs: [bug] });
      let run;
      try {
        const feature = bug === 1 ? 'features/unauthorized-approval.feature' : bug === 3 ? 'features/empty-item-rejection.feature' : 'features/sandbox-workflow.feature';
        run = await runFeature(fixture.url, feature);
        expect(run.status).not.toBe('passed');
      } finally {
        await fixture.close();
        await run?.cleanup();
      }
    }
  }, 120000);
});
