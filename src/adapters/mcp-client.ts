import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';

export interface McpTransport { call(method: string, params?: Record<string, unknown>): Promise<unknown> }
interface PendingCall { resolve(value: unknown): void; reject(error: Error): void }

export class McpStdioClient implements McpTransport {
  private process: ChildProcessWithoutNullStreams;
  private nextId = 1;
  private buffer = '';
  private closed = false;
  private readonly pending = new Map<number, PendingCall>();
  constructor(command: string, args: string[] = []) {
    this.process = spawn(command, args, { stdio: 'pipe' });
    this.process.stdout.on('data', (chunk: Buffer) => this.receive(chunk.toString()));
    this.process.on('error', (error) => { this.closed = true; this.rejectAll(error); });
    this.process.on('exit', (code) => { this.closed = true; this.rejectAll(new Error(`MCP server exited (${code})`)); });
  }

  call(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    if (this.closed || this.process.killed) return Promise.reject(new Error('MCP transport is closed'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.process.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`, (error) => {
        if (error) {
          this.pending.delete(id);
          reject(error);
        }
      });
    });
  }

  close(): void {
    this.closed = true;
    this.rejectAll(new Error('MCP transport closed'));
    this.process.kill();
  }
  private receive(chunk: string): void {
    this.buffer += chunk;
    const lines = this.buffer.split('\n');
    this.buffer = lines.pop() ?? '';
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      try {
        const message = JSON.parse(line) as { id?: number; result?: unknown; error?: { message: string } };
        if (message.id === undefined) continue;
        const pending = this.pending.get(message.id);
        if (!pending) continue;
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(message.error.message));
        else pending.resolve(message.result);
      } catch { /* Ignore non-protocol stdout lines. */ }
    }
  }
  private rejectAll(error: Error): void { for (const call of this.pending.values()) call.reject(error); this.pending.clear(); }
}
