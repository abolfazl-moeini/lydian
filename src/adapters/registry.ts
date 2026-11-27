import type { TargetAdapter } from '../core/adapter.js';

export class AdapterRegistry {
  private readonly adapters = new Map<string, TargetAdapter>();
  register(adapter: TargetAdapter): void {
    if (this.adapters.has(adapter.targetId)) throw new Error(`Adapter already registered for ${adapter.targetId}`);
    this.adapters.set(adapter.targetId, adapter);
  }
  get(targetId: string): TargetAdapter {
    const adapter = this.adapters.get(targetId);
    if (!adapter) throw new Error(`No adapter registered for ${targetId}`);
    return adapter;
  }
}
