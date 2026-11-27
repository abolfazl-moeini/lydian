import { describe, expect, it } from 'vitest';
import { NativeMobileAdapter, type NativeDeviceTransport } from '../../src/adapters/mobile-native.js';

describe('NativeMobileAdapter', () => {
  it('collects device logs and records the network inspection limit', async () => {
    const device: NativeDeviceTransport = { call: async () => ({ ok: true }), logs: async () => 'log line' };
    const adapter = new NativeMobileAdapter(device, 'android');
    const session = await adapter.startSession('student', { targetId: 'native' });
    const evidence = await adapter.collectEvidence(session, 'step-1');
    expect(evidence.logs).toBe('log line');
    expect(evidence.networkInspection).toMatch(/limited/i);
  });
});
