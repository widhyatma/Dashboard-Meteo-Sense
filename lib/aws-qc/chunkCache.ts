const DB_NAME = "meteo_aws_qc_cache_v1";
const STORE_NAME = "chunks";

interface CachedEntry<T> {
  key: string;
  expiresAt: number;
  value: T;
}

const memoryFallbackCache = new Map<string, CachedEntry<unknown>>();

function openIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "key" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function getCachedChunk<T>(key: string): Promise<T | null> {
  const now = Date.now();
  const mem = memoryFallbackCache.get(key);
  if (mem) {
    if (mem.expiresAt > now) return mem.value as T;
    memoryFallbackCache.delete(key);
  }

  const db = await openIdb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        const entry = req.result as CachedEntry<T> | undefined;
        db.close();
        if (!entry || entry.expiresAt <= now) {
          resolve(null);
          return;
        }
        memoryFallbackCache.set(key, entry);
        resolve(entry.value);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function setCachedChunk<T>(
  key: string,
  value: T,
  ttlMs: number = 30 * 60_000
): Promise<void> {
  const entry: CachedEntry<T> = {
    key,
    expiresAt: Date.now() + ttlMs,
    value,
  };
  memoryFallbackCache.set(key, entry);

  // Bound in-memory fallback map size
  if (memoryFallbackCache.size > 64) {
    const firstKey = memoryFallbackCache.keys().next().value;
    if (firstKey !== undefined) memoryFallbackCache.delete(firstKey);
  }

  const db = await openIdb();
  if (!db) return;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(entry);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

/** Deterministic lightweight signature for chunk cache keys. */
export function buildChunkCacheKey(
  stationId: string,
  startMs: number,
  endMs: number,
  rowCount: number,
  configTag: string
): string {
  return `qc:${stationId}:${Math.floor(startMs / 60000)}:${Math.floor(endMs / 60000)}:${rowCount}:${configTag}`;
}
