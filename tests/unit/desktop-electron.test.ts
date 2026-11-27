import { describe, expect, it } from 'vitest';
import { ElectronDesktopAdapter, type ElectronTransport } from '../../src/adapters/desktop-electron.js';

describe('ElectronDesktopAdapter', () => {
  it('uses the renderer transport and includes main process stack evidence', async () => {
    const transport: ElectronTransport = { call: async (_method, params) => params, mainStack: async () => 'Error stack' };
    const adapter = new ElectronDesktopAdapter(transport, 'e2e-test');
    const session = await adapter.startSession('admin', { targetId: 'electron' });
    expect(await adapter.queryState(session, { type: 'title' })).toMatchObject({ 'X-E2E-Correlation-ID': 'e2e-test' });
    expect((await adapter.collectEvidence(session, 'step')).mainStack).toBe('Error stack');
  });
});
