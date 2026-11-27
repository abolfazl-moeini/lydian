export interface VisualTool { snapshot(): Promise<string>; act(prompt: string): Promise<unknown> }
export interface VisualStep { tags: string[]; prompt: string }
export type SnapshotWriter = (name: 'before.png' | 'after.png', data: string) => Promise<void>;

export class VisualFallbackExecutor {
  constructor(private readonly tool: VisualTool, private readonly write: SnapshotWriter) {}
  async execute(step: VisualStep): Promise<unknown> {
    if (!step.tags.includes('@visual')) throw new Error('Visual fallback requires an explicit @visual tag');
    await this.write('before.png', await this.tool.snapshot());
    const result = await this.tool.act(step.prompt);
    await this.write('after.png', await this.tool.snapshot());
    return result;
  }
}
