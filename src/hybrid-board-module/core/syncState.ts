export interface SyncQueueItem {
  id: string;
  method: string;
  payload: unknown;
  createdAt: string;
  attempts: number;
}

export class HybridSyncState {
  private readonly items: SyncQueueItem[] = [];
  private readonly maxItems: number;

  constructor(maxItems = 64) {
    this.maxItems = Math.max(8, maxItems);
  }

  enqueue(method: string, payload: unknown): SyncQueueItem {
    if (this.items.length >= this.maxItems) {
      this.items.shift();
    }
    const item: SyncQueueItem = {
      id: `sync-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      method,
      payload,
      createdAt: new Date().toISOString(),
      attempts: 0,
    };
    this.items.push(item);
    return item;
  }

  markSynced(id: string): boolean {
    const index = this.items.findIndex((item) => item.id === id);
    if (index === -1) return false;
    this.items.splice(index, 1);
    return true;
  }

  getPendingCount(): number {
    return this.items.length;
  }

  listPending(): SyncQueueItem[] {
    return this.items.map((item) => ({ ...item }));
  }

  clear(): void {
    this.items.length = 0;
  }
}
