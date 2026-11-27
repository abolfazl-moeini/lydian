import { describe, expect, it } from 'vitest';
import { FlutterMobileAdapter } from '../../src/adapters/mobile-flutter.js';
import type { McpTransport } from '../../src/adapters/mcp-client.js';

describe('FlutterMobileAdapter', () => {
  it('routes widget actions and includes runtime evidence', async () => {
    const calls: string[] = [];
    const transport: McpTransport = { call: async (method) => { calls.push(method); return method.includes('widget') ? { tree: [] } : { errors: [] }; } };
    const adapter = new FlutterMobileAdapter(transport, transport);
    const session = await adapter.startSession('reviewer', { targetId: 'mobile' });
    await adapter.perform(session, { type: 'tap', selector: 'Approve' });
    const evidence = await adapter.collectEvidence(session, 'approval');
    expect(calls).toContain('tap');
    expect(evidence.widgetTree).toBeDefined();
    expect(evidence.runtimeErrors).toBeDefined();
  });
});
