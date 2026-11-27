import { describe, expect, it } from 'vitest';
import { VisualFallbackExecutor } from '../../src/adapters/desktop-visual-fallback.js';

describe('VisualFallbackExecutor', () => {
  it('refuses untagged steps and captures before and after for @visual steps', async () => {
    const snapshots: string[] = [];
    const executor = new VisualFallbackExecutor({ snapshot: async () => 'png', act: async () => 'done' }, async (_name, value) => { snapshots.push(value); });
    await expect(executor.execute({ tags: [], prompt: 'click' })).rejects.toThrow(/@visual/);
    await executor.execute({ tags: ['@visual'], prompt: 'inspect canvas' });
    expect(snapshots).toHaveLength(2);
  });
});
