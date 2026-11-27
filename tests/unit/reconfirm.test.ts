import { describe, expect, it } from 'vitest';
import { reconfirmFailures } from '../../src/core/reconfirm.js';

describe('reconfirmFailures', () => {
  it('confirms only repeated fingerprints after reset and a fresh run', async () => {
    const repeated = await reconfirmFailures('sha256:a', async () => {}, async () => 'sha256:a');
    const flaky = await reconfirmFailures('sha256:a', async () => {}, async () => 'passed');
    expect(repeated.status).toBe('confirmed_defect');
    expect(flaky.status).toBe('inconclusive');
  });
});
