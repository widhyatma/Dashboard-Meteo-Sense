// workers/apimeteo/src/routes/cfStatus.ts
// GET /v1/system/status/cloudflare
// Queries Cloudflare GraphQL Analytics API (workersInvocationsAdaptive) for UTC daily totals
// and per-script breakdown, converts CPU time µs -> ms (2 decimals), computes quota remaining
// and usagePercent, and caches in Cloudflare Edge Cache (`caches.default`) using a fixed cache key.

import { fail, okWeb, redactSecrets } from "../lib/response";
import type {
  CloudflareScriptMetric,
  CloudflareStatusData,
  Env,
  RequestMeta,
} from "../types";

const CF_GRAPHQL_URL = "https://api.cloudflare.com/client/v4/graphql";
const CF_GRAPHQL_TIMEOUT_MS = 8_000;
const FIXED_CACHE_KEY_URL = "https://apimeteo.jeris.web.id/__cache/v1/system/status/cloudflare";

interface GraphQLBucket {
  dimensions?: { scriptName?: string };
  sum?: { requests?: number; errors?: number; subrequests?: number };
  quantiles?: { cpuTimeP50?: number; cpuTimeP99?: number };
}

interface GraphQLResponse {
  data?: {
    viewer?: {
      accounts?: Array<{
        total?: GraphQLBucket[];
        byScript?: GraphQLBucket[];
      }>;
    };
  };
  errors?: Array<{ message?: string }>;
}

interface CachedStatusPayload {
  data: CloudflareStatusData;
  updatedAt: string;
}

const WORKERS_DAILY_QUERY = `
  query ($accountTag: String!, $since: Time!, $until: Time!) {
    viewer {
      accounts(filter: { accountTag: $accountTag }) {
        total: workersInvocationsAdaptive(
          limit: 1
          filter: { datetime_geq: $since, datetime_leq: $until }
        ) {
          sum { requests errors subrequests }
          quantiles { cpuTimeP50 cpuTimeP99 }
        }
        byScript: workersInvocationsAdaptive(
          limit: 50
          orderBy: [sum_requests_DESC]
          filter: { datetime_geq: $since, datetime_leq: $until }
        ) {
          dimensions { scriptName }
          sum { requests errors subrequests }
          quantiles { cpuTimeP50 cpuTimeP99 }
        }
      }
    }
  }
`;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function usToMs(microseconds: number | undefined): number {
  if (typeof microseconds !== "number" || !Number.isFinite(microseconds) || microseconds < 0) {
    return 0;
  }
  return round2(microseconds / 1000);
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

function getEdgeCache(): Cache | null {
  try {
    if (typeof caches !== "undefined" && caches && "default" in caches) {
      return (caches as unknown as { default: Cache }).default;
    }
  } catch {
    // Non-Workers test environment without caches.default
  }
  return null;
}

export async function handleCloudflareStatus(
  env: Env,
  ctx: ExecutionContext,
  meta: RequestMeta
): Promise<Response> {
  const ttlSeconds = parsePositiveInt(env.STATUS_CACHE_TTL, 300);
  const dailyLimit = parsePositiveInt(env.DAILY_REQUEST_LIMIT, 100_000);
  const cacheControlHeader = `public, max-age=${ttlSeconds}`;
  const cacheKey = new Request(FIXED_CACHE_KEY_URL, { method: "GET" });
  const edgeCache = getEdgeCache();

  // 1. Check Cloudflare Edge Cache with fixed key (immune to random query params)
  if (edgeCache) {
    try {
      const cachedRes = await edgeCache.match(cacheKey);
      if (cachedRes) {
        const cachedPayload = (await cachedRes.json()) as CachedStatusPayload;
        if (cachedPayload?.data && cachedPayload?.updatedAt) {
          return okWeb(cachedPayload.data, meta, env, {
            cache: "HIT",
            updatedAt: cachedPayload.updatedAt,
            cacheControl: cacheControlHeader,
            includeXCacheHeader: true,
          });
        }
      }
    } catch {
      // Fall through to live fetch on cache read error
    }
  }

  // 2. Validate Cloudflare GraphQL credentials
  const cfToken = env.CF_API_TOKEN?.trim();
  const cfAccountId = env.CF_ACCOUNT_ID?.trim();
  if (!cfToken || !cfAccountId) {
    return fail(
      500,
      "INTERNAL_ERROR",
      "Cloudflare analytics credentials (CF_API_TOKEN / CF_ACCOUNT_ID) are not configured",
      meta,
      env
    );
  }

  const now = new Date();
  const sinceUtc = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0)
  ).toISOString();
  const untilUtc = now.toISOString();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CF_GRAPHQL_TIMEOUT_MS);

  let gqlJson: GraphQLResponse;
  try {
    const res = await fetch(CF_GRAPHQL_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: WORKERS_DAILY_QUERY,
        variables: {
          accountTag: cfAccountId,
          since: sinceUtc,
          until: untilUtc,
        },
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Cloudflare GraphQL HTTP ${res.status}: ${errText.slice(0, 150)}`);
    }

    gqlJson = (await res.json()) as GraphQLResponse;
    if (Array.isArray(gqlJson.errors) && gqlJson.errors.length > 0) {
      throw new Error(`Cloudflare GraphQL error: ${gqlJson.errors[0]?.message ?? "unknown"}`);
    }
  } catch (err) {
    const safeErr = err instanceof Error ? redactSecrets(err.message) : "GraphQL request failed";
    console.error(
      JSON.stringify({
        level: "error",
        event: "cf_status_fetch_failed",
        requestId: meta.requestId,
        error: safeErr,
      })
    );
    return fail(502, "UPSTREAM_ERROR", "Failed to retrieve Cloudflare Workers analytics", meta, env);
  } finally {
    clearTimeout(timer);
  }

  const accountNode = gqlJson.data?.viewer?.accounts?.[0];
  const totalBucket = accountNode?.total?.[0];
  const byScriptBuckets = accountNode?.byScript ?? [];

  const totalRequests = Number(totalBucket?.sum?.requests ?? 0);
  const totalErrors = Number(totalBucket?.sum?.errors ?? 0);
  const totalSubrequests = Number(totalBucket?.sum?.subrequests ?? 0);

  const scripts: CloudflareScriptMetric[] = byScriptBuckets.map((bucket) => ({
    scriptName: bucket.dimensions?.scriptName || "unknown",
    requests: Number(bucket.sum?.requests ?? 0),
    errors: Number(bucket.sum?.errors ?? 0),
    subrequests: Number(bucket.sum?.subrequests ?? 0),
    cpuTimeP50Ms: usToMs(bucket.quantiles?.cpuTimeP50),
    cpuTimeP99Ms: usToMs(bucket.quantiles?.cpuTimeP99),
  }));

  const remaining = Math.max(0, dailyLimit - totalRequests);
  const usagePercent = round2((totalRequests / dailyLimit) * 100);

  const data: CloudflareStatusData = {
    window: { sinceUtc, untilUtc },
    quota: {
      dailyLimit,
      used: totalRequests,
      remaining,
      usagePercent,
    },
    totals: {
      requests: totalRequests,
      errors: totalErrors,
      subrequests: totalSubrequests,
      cpuTimeP50Ms: usToMs(totalBucket?.quantiles?.cpuTimeP50),
      cpuTimeP99Ms: usToMs(totalBucket?.quantiles?.cpuTimeP99),
    },
    scripts,
  };

  // 3. Store compact payload in Cloudflare Edge Cache via waitUntil
  if (edgeCache) {
    const cacheable = new Response(JSON.stringify({ data, updatedAt: untilUtc }), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": cacheControlHeader,
      },
    });
    ctx.waitUntil(edgeCache.put(cacheKey, cacheable).catch(() => {}));
  }

  return okWeb(data, meta, env, {
    cache: "MISS",
    updatedAt: untilUtc,
    cacheControl: cacheControlHeader,
    includeXCacheHeader: true,
  });
}
