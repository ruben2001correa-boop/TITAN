export interface BoardPersistencePort {
  get<T>(key: string): T | undefined;
  set<T>(key: string, value: T): void;
  remove(key: string): boolean;
  keys(): string[];
}

export function createInMemoryBoardPersistence(maxEntries = 128): BoardPersistencePort {
  const map = new Map<string, unknown>();
  const cap = Math.max(16, maxEntries);

  return {
    get<T>(key: string): T | undefined {
      return map.get(key) as T | undefined;
    },
    set<T>(key: string, value: T): void {
      if (!map.has(key) && map.size >= cap) {
        const oldest = map.keys().next().value;
        if (oldest !== undefined) {
          map.delete(oldest);
        }
      }
      map.set(key, value);
    },
    remove(key: string): boolean {
      return map.delete(key);
    },
    keys(): string[] {
      return Array.from(map.keys());
    },
  };
}
