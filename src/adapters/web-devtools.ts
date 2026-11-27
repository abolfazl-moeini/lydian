export interface DevToolsTransport { call(method: string, params?: Record<string, unknown>): Promise<unknown> }

export class WebDevToolsEvidence {
  constructor(private readonly transport: DevToolsTransport) {}

  async collect(): Promise<{ requests: unknown; console: unknown }> {
    const [requests, consoleMessages] = await Promise.all([
      this.transport.call('Network.getResponseBody', {}),
      this.transport.call('Runtime.consoleAPICalled', {}),
    ]);
    return { requests, console: consoleMessages };
  }
}
