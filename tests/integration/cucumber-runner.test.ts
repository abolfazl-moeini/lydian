import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { describe, it } from 'vitest';
import { createSandboxServer } from '../fixtures/sandbox-web/server.js';

const exec = promisify(execFile);

describe('Cucumber scenario runner', () => {
  it('runs a healthy two-actor feature with all four proof layers', async () => {
    const fixture = await createSandboxServer();
    try {
      try { await exec('node_modules/.bin/cucumber-js', ['features/sandbox-workflow.feature'], { env: { ...process.env, LYDIAN_WEB_URL: fixture.url, NODE_OPTIONS: [process.env.NODE_OPTIONS, '--import tsx'].filter(Boolean).join(' ') } }); }
      catch (error) {
        const details = error as Error & { stderr?: string; stdout?: string };
        throw new Error([details.message, details.stdout, details.stderr].filter(Boolean).join('\n'));
      }
    } finally { await fixture.close(); }
  }, 30000);

  it('passes three clean scenario runs after state reset', async () => {
    const fixture = await createSandboxServer();
    try {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (attempt > 0) await fetch(`${fixture.url}/__test/reset`, { method: 'POST' });
        await exec('node_modules/.bin/cucumber-js', ['features/sandbox-workflow.feature'], { env: { ...process.env, LYDIAN_WEB_URL: fixture.url, NODE_OPTIONS: [process.env.NODE_OPTIONS, '--import tsx'].filter(Boolean).join(' ') } });
      }
    } finally { await fixture.close(); }
  }, 30000);

  it('fails closed when any of the five seeded defects is active', async () => {
    for (const bug of [1, 2, 3, 4, 5]) {
      const fixture = await createSandboxServer({ seededBugs: [bug] });
      try {
        const feature = bug === 1 ? 'features/unauthorized-approval.feature' : bug === 3 ? 'features/empty-item-rejection.feature' : 'features/sandbox-workflow.feature';
        await expectFailure(`bug ${bug} (${feature})`, fixture.url, feature);
      } finally { await fixture.close(); }
    }
  }, 60000);
});

async function expectFailure(label: string, url: string, feature: string): Promise<void> {
  try {
    await exec('node_modules/.bin/cucumber-js', [feature], { env: { ...process.env, LYDIAN_WEB_URL: url, NODE_OPTIONS: [process.env.NODE_OPTIONS, '--import tsx'].filter(Boolean).join(' ') } });
    throw new Error(`Expected ${label} to fail for the seeded defect`);
  } catch (error) {
    if (error instanceof Error && error.message.includes('Expected ')) throw error;
    if (!(error as { code?: number }).code) throw error;
  }
}
