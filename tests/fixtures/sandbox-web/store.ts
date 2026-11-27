export interface SandboxItem { id: string; title: string; status: 'pending' | 'approved' }

export class SandboxStore {
  private nextId = 1;
  readonly items = new Map<string, SandboxItem>();
  readonly audit: Array<{ actor: string; action: string; itemId?: string }> = [];

  create(title: string, bug: boolean): SandboxItem | undefined {
    if (!title.trim() && !bug) return undefined;
    const item = { id: String(this.nextId++), title, status: 'pending' as const };
    this.items.set(item.id, item);
    this.audit.push({ actor: 'applicant', action: 'created', itemId: item.id });
    return item;
  }
  approve(itemId: string, actor: string, bypassAccess: boolean): 'ok' | 'forbidden' | 'missing' {
    const item = this.items.get(itemId);
    if (!item) return 'missing';
    if (actor !== 'reviewer' && !bypassAccess) return 'forbidden';
    item.status = 'approved';
    this.audit.push({ actor, action: 'approved', itemId });
    return 'ok';
  }
  reset(): void { this.nextId = 1; this.items.clear(); this.audit.length = 0; }
}
