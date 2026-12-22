// lib/server/vercelCache.ts
import { getCache, invalidateByTag } from "@vercel/functions";

export interface RuntimeCacheOptions {
  ttlSeconds: number;
  tags?: string[];
  bypass?: boolean;
  name?: string;
}

export interface RuntimeCacheResult<T> {
  value: T;
  hit: boolean;
  layer: "vercel-runtime" | "local-memory" | "origin";
}

export interface CacheHeaderOptions {
  sMaxAge: number;
  swr: number;
  tags?: string[];
  isRefresh?: boolean;
  isPrivate?: boolean;
  xCache?: string;
}

const IS_VERCEL = process.env.VERCEL === "1";
const MAX_LOCAL_ENTRIES = 150;
const MAX_RUNTIME_CACHE_BYTES = 1_800_000; // Safe margin below Vercel Runtime Cache 2 MB item limit

type LocalEntry = {
  value: unknown;
  expiresAt: number;
  tags: string[];
};

const localCache = new Map<string, LocalEntry>();
const inFlight = new Map<string, Promise<unknown>>();

function setLocalEntry(key: string, value: unknown, ttlSeconds: number, tags: string[]): void {
  if (localCache.size >= MAX_LOCAL_ENTRIES) {
    const oldestKey = localCache.keys().next().value;
    if (oldestKey) localCache.delete(oldestKey);
  }
  localCache.set(key, {
    value,
    expiresAt: Date.now() + ttlSeconds * 1000,
    tags,
  });
}

function getLocalEntry<T>(key: string): T | null {
  const entry = localCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    localCache.delete(key);
    return null;
  }
  return entry.value as T;
}

function estimateJsonSize(value: unknown): number {
  try {
    return Buffer.byteLength(JSON.stringify(value), "utf8");
  } catch {
    return MAX_RUNTIME_CACHE_BYTES + 1;
  }
}

/**
 * 2-tier runtime cache helper:
 * - On Vercel: uses @vercel/functions getCache() (regional, persistent across cold starts & deploys).
 * - Locally: falls back seamlessly to a bounded in-memory Map.
 * Includes in-flight promise coalescing to prevent cache stampedes.
 */
export async function getRuntimeCached<T>(
  key: string,
  options: RuntimeCacheOptions,
  fetcher: () => Promise<T>
): Promise<RuntimeCacheResult<T>> {
  const { ttlSeconds, tags = [], bypass = false, name } = options;

  if (!bypass) {
    if (IS_VERCEL) {
      try {
        const cache = getCache({ namespace: "meteo" });
        const cached = (await cache.get(key)) as T | null;
        if (cached !== null && cached !== undefined) {
          return { value: cached, hit: true, layer: "vercel-runtime" };
        }
      } catch (err) {
        console.warn(`[vercelCache] Runtime cache read failed for ${key}:`, err);
      }
    } else {
      const localHit = getLocalEntry<T>(key);
      if (localHit !== null) {
        return { value: localHit, hit: true, layer: "local-memory" };
      }
    }
  }

  // Coalesce concurrent origin fetches for the same key
  if (!bypass) {
    const existing = inFlight.get(key);
    if (existing) {
      const value = (await existing) as T;
      return { value, hit: true, layer: IS_VERCEL ? "vercel-runtime" : "local-memory" };
    }
  }

  const promise = (async () => {
    const value = await fetcher();
    if (value !== null && value !== undefined && ttlSeconds > 0) {
      if (IS_VERCEL) {
        try {
          if (estimateJsonSize(value) <= MAX_RUNTIME_CACHE_BYTES) {
            const cache = getCache({ namespace: "meteo" });
            await cache.set(key, value, {
              ttl: ttlSeconds,
              tags: tags.length > 0 ? tags : undefined,
              name,
            });
          }
        } catch (err) {
          console.warn(`[vercelCache] Runtime cache write failed for ${key}:`, err);
        }
      } else {
        setLocalEntry(key, value, ttlSeconds, tags);
      }
    }
    return value;
  })();

  if (!bypass) {
    inFlight.set(key, promise);
  }

  try {
    const value = await promise;
    return { value, hit: false, layer: "origin" };
  } finally {
    if (!bypass) {
      inFlight.delete(key);
    }
  }
}

/**
 * Invalidates both local memory cache (by tag or key prefix) and Vercel Runtime + CDN caches.
 */
export async function invalidateRuntimeCache(
  tags: string[],
  localKeyPrefix?: string
): Promise<number> {
  let cleared = 0;
  const tagSet = new Set(tags);

  for (const [key, entry] of Array.from(localCache.entries())) {
    const matchesPrefix = localKeyPrefix ? key.startsWith(localKeyPrefix) : false;
    const matchesTag = entry.tags.some((t) => tagSet.has(t));
    if (matchesPrefix || matchesTag || (!localKeyPrefix && tags.length === 0)) {
      localCache.delete(key);
      cleared++;
    }
  }

  if (IS_VERCEL && tags.length > 0) {
    try {
      const cache = getCache({ namespace: "meteo" });
      await cache.expireTag(tags);
    } catch (err) {
      console.warn("[vercelCache] expireTag failed:", err);
    }
    for (const tag of tags) {
      try {
        await invalidateByTag(tag);
      } catch (err) {
        console.warn(`[vercelCache] invalidateByTag(${tag}) failed:`, err);
      }
    }
  }

  return cleared;
}

/**
 * Builds Vercel-optimized CDN + browser Cache-Control headers.
 */
export function buildCacheHeaders(options: CacheHeaderOptions): Record<string, string> {
  const { sMaxAge, swr, tags = [], isRefresh = false, isPrivate = false, xCache } = options;

  if (isRefresh) {
    return {
      "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
      "X-Cache": "BYPASS",
    };
  }

  if (isPrivate) {
    const headers: Record<string, string> = {
      "Cache-Control": `private, max-age=${sMaxAge}, stale-while-revalidate=${swr}`,
    };
    if (xCache) headers["X-Cache"] = xCache;
    return headers;
  }

  const headers: Record<string, string> = {
    "Cache-Control": `public, max-age=0, s-maxage=${sMaxAge}, stale-while-revalidate=${swr}`,
    "Vercel-CDN-Cache-Control": `public, s-maxage=${sMaxAge}, stale-while-revalidate=${swr}`,
  };

  const cleanTags = tags
    .map((t) => t.replace(/,/g, "").trim())
    .filter(Boolean)
    .slice(0, 16);
  if (cleanTags.length > 0) {
    headers["Vercel-Cache-Tag"] = cleanTags.join(",");
  }
  if (xCache) {
    headers["X-Cache"] = xCache;
  }

  return headers;
}

/**
 * Returns true if the requested end timestamp (ms) is strictly in the past
 * (before start of today UTC minus 15 min safety buffer), so longer TTLs are safe.
 */
export function isHistoricalEndMs(endMs: number): boolean {
  const now = new Date();
  const startOfTodayUtc = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
    0,
    0,
    0,
    0
  );
  return endMs < startOfTodayUtc - 15 * 60 * 1000;
}

/**
 * Returns true if a YYYY-MM-DD end date is strictly before today (WIB / UTC+7).
 */
export function isHistoricalDateStr(endDateYmd: string): boolean {
  const nowWib = new Date(Date.now() + 7 * 3600 * 1000);
  const todayWibYmd = nowWib.toISOString().slice(0, 10);
  return endDateYmd < todayWibYmd;
}
