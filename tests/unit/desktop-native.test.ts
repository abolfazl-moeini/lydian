import { describe, expect, it } from 'vitest';
import { DesktopNativeAdapter, type DesktopTransport } from '../../src/adapters/desktop-native.js';

describe('DesktopNativeAdapter', () => {
  it('uses the injected accessibility transport and captures stdout', async () => {
    const transport: DesktopTransport = { available: true, call: async () => ({ ok: true }), screenshot: async () => 'image', logs: async () => 'stdout' };
    const adapter = new DesktopNativeAdapter(transport);
    const session = await adapter.startSession('admin', { targetId: 'desktop' });
    expect((await adapter.collectEvidence(session, 'step')).logs).toBe('stdout');
  });
});
