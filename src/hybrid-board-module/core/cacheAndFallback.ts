export interface CacheStats {
  l1EntryCount: number;
  cacheHits: number;
  cacheMisses: number;
}

interface CacheEntry {
  value: unknown;
  expiresAt: number;
}

export class HybridCacheAndFallback {
  private readonly store = new Map<string, CacheEntry>();
  private readonly maxEntries: number;
  private readonly defaultTtlMs: number;
  private cacheHits = 0;
  private cacheMisses = 0;

  constructor(maxEntries = 64, defaultTtlMs = 30000) {
    this.maxEntries = Math.max(8, maxEntries);
    this.defaultTtlMs = Math.max(1000, defaultTtlMs);
  }

  get<T>(key: string): { hit: true; value: T } | { hit: false } {
    const entry = this.store.get(key);
    if (!entry) {
      this.cacheMisses += 1;
      return { hit: false };
    }

    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      this.cacheMisses += 1;
      return { hit: false };
    }

    // Refresh LRU position
    this.store.delete(key);
    this.store.set(key, entry);
    this.cacheHits += 1;
    return { hit: true, value: entry.value as T };
  }

  set<T>(key: string, value: T, ttlMs?: number): void {
    const ttl = Math.max(250, ttlMs ?? this.defaultTtlMs);
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }

    this.store.set(key, {
      value,
      expiresAt: Date.now() + ttl,
    });
  }

  clear(): void {
    this.store.clear();
  }

  getStats(): CacheStats {
    const now = Date.now();
    for (const [key, entry] of this.store.entries()) {
      if (now > entry.expiresAt) {
        this.store.delete(key);
      }
    }
    return {
      l1EntryCount: this.store.size,
      cacheHits: this.cacheHits,
      cacheMisses: this.cacheMisses,
    };
  }

  async executeWithTimeoutFallback<T>(
    primaryFn: () => Promise<T>,
    fallbackFn: () => Promise<T>,
    timeoutMs: number
  ): Promise<{ value: T; usedFallback: boolean; fallbackReason?: string }> {
    const boundedTimeout = Math.max(50, timeoutMs);
    let timer: ReturnType<typeof setTimeout> | undefined;

    try {
      const primaryPromise = primaryFn();
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Timeout remoto (${boundedTimeout} ms)`));
        }, boundedTimeout);
      });

      const value = await Promise.race([primaryPromise, timeoutPromise]);
      return { value, usedFallback: false };
    } catch (error) {
      const fallbackReason =
        error instanceof Error ? error.message : 'Fallo en transporte remoto; respaldo local activado';
      const value = await fallbackFn();
      return {
        value,
        usedFallback: true,
        fallbackReason,
      };
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }
}
