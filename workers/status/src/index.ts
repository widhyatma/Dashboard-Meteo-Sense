// workers/status/src/index.ts
// Standalone Cloudflare Worker for https://status.jeris.web.id
// Serves static UI assets, cached public JSON API (/api/status), and 5-minute Cron checks.

import { fetchCloudflareAnalytics } from "./analytics";
import { runAllServiceChecks, SERVICE_DEFINITIONS } from "./checks";
import { evaluateIncidentsAndAlert } from "./incidents";
import type {
  DailyUptimeBucket,
  Env,
  HostMetric,
  PublicIncident,
  PublicStatusPayload,
  ServiceStatus,
} from "./types";

const RETENTION_SECONDS = 90 * 86_400;
const BAR_INTERVAL_HOURS = 3;
const BAR_INTERVAL_SECONDS = BAR_INTERVAL_HOURS * 3600;
const BAR_COUNT = 56; // 56 x 3 jam = 7 hari (168 jam)
const WIB_OFFSET_SECONDS = 7 * 3600;
const STATUS_CACHE_KEY = "https://status.jeris.web.id/__cache/api/status";

function getEdgeCache(): Cache | null {
  try {
    if (typeof caches !== "undefined" && caches && "default" in caches) {
      return (caches as unknown as { default: Cache }).default;
    }
  } catch {
    // Non-Workers environment
  }
  return null;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

async function runScheduledSnapshot(env: Env): Promise<void> {
  const nowSec = Math.floor(Date.now() / 1000);

  const [{ checks, pipeline }, analytics] = await Promise.all([
    runAllServiceChecks(env, nowSec),
    fetchCloudflareAnalytics(env),
  ]);

  const db = env.STATUS_DB;
  const stmts: D1PreparedStatement[] = checks.map((c) =>
    db
      .prepare(
        "INSERT INTO service_snapshots (ts, service_key, status, latency_ms, http_code) VALUES (?, ?, ?, ?, ?)"
      )
      .bind(nowSec, c.key, c.status, c.latencyMs, c.httpCode)
  );

  stmts.push(
    db
      .prepare(
        `INSERT OR REPLACE INTO workload_snapshots
         (ts, cf_requests, cf_errors, cf_subrequests, cpu_p50_ms, cpu_p99_ms, nodes_active, nodes_total, avg_ingest_lag_s, host_metrics_json, analytics_available)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        nowSec,
        analytics.cfRequests,
        analytics.cfErrors,
        analytics.cfSubrequests,
        analytics.cpuP50Ms,
        analytics.cpuP99Ms,
        pipeline.active,
        pipeline.total,
        pipeline.avgLagSec,
        JSON.stringify(analytics.hosts),
        analytics.available ? 1 : 0
      )
  );

  // Enforce 90-day retention on every cron tick
  const cutoff = nowSec - RETENTION_SECONDS;
  stmts.push(db.prepare("DELETE FROM service_snapshots WHERE ts < ?").bind(cutoff));
  stmts.push(db.prepare("DELETE FROM workload_snapshots WHERE ts < ?").bind(cutoff));

  await db.batch(stmts);
  await evaluateIncidentsAndAlert(env, nowSec, checks, pipeline);

  // Invalidate edge cache so next visitor immediately sees fresh data
  const edgeCache = getEdgeCache();
  if (edgeCache) {
    await edgeCache.delete(new Request(STATUS_CACHE_KEY, { method: "GET" })).catch(() => {});
  }
}

interface BucketAggRow {
  service_key: string;
  bucket_start: number;
  checks: number;
  up_checks: number;
  degraded_checks: number;
  down_checks: number;
  avg_latency: number | null;
}

interface UptimeWindowRow {
  service_key: string;
  total_24h: number;
  down_24h: number;
  total_30d: number;
  down_30d: number;
  total_90d: number;
  down_90d: number;
}

interface LatestServiceRow {
  service_key: string;
  ts: number;
  status: ServiceStatus;
  latency_ms: number;
  http_code: number | null;
}

interface WorkloadRow {
  ts: number;
  cf_requests: number;
  cf_errors: number;
  cf_subrequests: number;
  cpu_p50_ms: number;
  cpu_p99_ms: number;
  nodes_active: number;
  nodes_total: number;
  avg_ingest_lag_s: number | null;
  host_metrics_json: string;
  analytics_available: number;
}

interface IncidentRow {
  id: number;
  target_key: string;
  severity: string;
  title: string;
  detail: string;
  started_at: number;
  resolved_at: number | null;
}

function buildBucketStarts(nowSec: number, count: number): number[] {
  const currentStart =
    Math.floor((nowSec + WIB_OFFSET_SECONDS) / BAR_INTERVAL_SECONDS) * BAR_INTERVAL_SECONDS -
    WIB_OFFSET_SECONDS;
  const starts: number[] = [];
  for (let i = count - 1; i >= 0; i--) {
    starts.push(currentStart - i * BAR_INTERVAL_SECONDS);
  }
  return starts;
}

function calcRatioPct(total: number, down: number): number | null {
  if (!total || total <= 0) return null;
  return round2(((total - down) / total) * 100);
}

async function buildPublicStatus(env: Env): Promise<PublicStatusPayload> {
  const db = env.STATUS_DB;
  const nowSec = Math.floor(Date.now() / 1000);
  const dailyLimit = parsePositiveInt(env.DAILY_REQUEST_LIMIT, 100_000);

  // Bootstrap once automatically if D1 is empty
  const existing = await db
    .prepare("SELECT ts FROM workload_snapshots ORDER BY ts DESC LIMIT 1")
    .first<{ ts: number }>();
  if (!existing) {
    await runScheduledSnapshot(env);
  }

  const since90d = nowSec - 90 * 86_400;
  const since24h = nowSec - 86_400;
  const since30d = nowSec - 30 * 86_400;
  const bucketStarts = buildBucketStarts(nowSec, BAR_COUNT);
  const oldestBucketStart = bucketStarts[0];

  const [latestRes, bucketRes, uptimeWindowsRes, workloadRow, incidentsRes] = await Promise.all([
    db
      .prepare(
        `SELECT s.service_key, s.ts, s.status, s.latency_ms, s.http_code
         FROM service_snapshots s
         INNER JOIN (
           SELECT service_key, MAX(ts) AS max_ts
           FROM service_snapshots
           GROUP BY service_key
         ) m ON s.service_key = m.service_key AND s.ts = m.max_ts`
      )
      .all<LatestServiceRow>(),
    db
      .prepare(
        `SELECT
           service_key,
           (CAST((ts + ?) / ? AS INTEGER) * ? - ?) AS bucket_start,
           COUNT(*) AS checks,
           SUM(CASE WHEN status = 'operational' THEN 1 ELSE 0 END) AS up_checks,
           SUM(CASE WHEN status = 'degraded' THEN 1 ELSE 0 END) AS degraded_checks,
           SUM(CASE WHEN status = 'down' THEN 1 ELSE 0 END) AS down_checks,
           AVG(CASE WHEN status != 'unknown' THEN latency_ms ELSE NULL END) AS avg_latency
         FROM service_snapshots
         WHERE ts >= ? AND status != 'unknown'
         GROUP BY service_key, bucket_start
         ORDER BY bucket_start ASC`
      )
      .bind(
        WIB_OFFSET_SECONDS,
        BAR_INTERVAL_SECONDS,
        BAR_INTERVAL_SECONDS,
        WIB_OFFSET_SECONDS,
        oldestBucketStart
      )
      .all<BucketAggRow>(),
    db
      .prepare(
        `SELECT
           service_key,
           SUM(CASE WHEN ts >= ? AND status IN ('operational','degraded','down') THEN 1 ELSE 0 END) AS total_24h,
           SUM(CASE WHEN ts >= ? AND status = 'down' THEN 1 ELSE 0 END) AS down_24h,
           SUM(CASE WHEN ts >= ? AND status IN ('operational','degraded','down') THEN 1 ELSE 0 END) AS total_30d,
           SUM(CASE WHEN ts >= ? AND status = 'down' THEN 1 ELSE 0 END) AS down_30d,
           SUM(CASE WHEN status IN ('operational','degraded','down') THEN 1 ELSE 0 END) AS total_90d,
           SUM(CASE WHEN status = 'down' THEN 1 ELSE 0 END) AS down_90d
         FROM service_snapshots
         WHERE ts >= ?
         GROUP BY service_key`
      )
      .bind(since24h, since24h, since30d, since30d, since90d)
      .all<UptimeWindowRow>(),
    db
      .prepare("SELECT * FROM workload_snapshots ORDER BY ts DESC LIMIT 1")
      .first<WorkloadRow>(),
    db
      .prepare(
        `SELECT id, target_key, severity, title, detail, started_at, resolved_at
         FROM incidents
         WHERE started_at >= ? OR resolved_at IS NULL
         ORDER BY started_at DESC
         LIMIT 20`
      )
      .bind(since30d)
      .all<IncidentRow>(),
  ]);

  const latestMap = new Map<string, LatestServiceRow>();
  for (const r of latestRes.results ?? []) {
    latestMap.set(r.service_key, r);
  }

  const bucketsByService = new Map<string, Map<number, BucketAggRow>>();
  for (const r of bucketRes.results ?? []) {
    let svcMap = bucketsByService.get(r.service_key);
    if (!svcMap) {
      svcMap = new Map<number, BucketAggRow>();
      bucketsByService.set(r.service_key, svcMap);
    }
    svcMap.set(r.bucket_start, r);
  }

  const uptimeMap = new Map<string, UptimeWindowRow>();
  for (const r of uptimeWindowsRes.results ?? []) {
    uptimeMap.set(r.service_key, r);
  }

  let anyDown = false;
  let anyDegraded = false;

  const services = SERVICE_DEFINITIONS.map((def) => {
    const lat = latestMap.get(def.key);
    const status: ServiceStatus = lat?.status ?? "unknown";
    if (status === "down") anyDown = true;
    else if (status === "degraded") anyDegraded = true;

    const byBucket = bucketsByService.get(def.key) ?? new Map<number, BucketAggRow>();
    const win = uptimeMap.get(def.key);

    const dailyBars: DailyUptimeBucket[] = bucketStarts.map((startUnix) => {
      const endUnix = startUnix + BAR_INTERVAL_SECONDS;
      const dayLabel = new Date(startUnix * 1000).toISOString();
      const row = byBucket.get(startUnix);
      if (!row || row.checks === 0) {
        return {
          day: dayLabel,
          startUnix,
          endUnix,
          checks: 0,
          upChecks: 0,
          degradedChecks: 0,
          downChecks: 0,
          uptimePct: null,
          avgLatencyMs: null,
        };
      }
      const total = row.up_checks + row.degraded_checks + row.down_checks;
      return {
        day: dayLabel,
        startUnix,
        endUnix,
        checks: total,
        upChecks: row.up_checks,
        degradedChecks: row.degraded_checks,
        downChecks: row.down_checks,
        uptimePct: total > 0 ? round2(((total - row.down_checks) / total) * 100) : null,
        avgLatencyMs: row.avg_latency !== null ? Math.round(row.avg_latency) : null,
      };
    });

    return {
      ...def,
      status,
      latencyMs: lat?.latency_ms ?? 0,
      httpCode: lat?.http_code ?? null,
      uptime24h: win ? calcRatioPct(win.total_24h, win.down_24h) : null,
      uptime30d: win ? calcRatioPct(win.total_30d, win.down_30d) : null,
      uptime90d: win ? calcRatioPct(win.total_90d, win.down_90d) : null,
      dailyBars,
    };
  });

  let hosts: HostMetric[] = [];
  if (workloadRow?.host_metrics_json) {
    try {
      const parsed = JSON.parse(workloadRow.host_metrics_json);
      if (Array.isArray(parsed)) hosts = parsed as HostMetric[];
    } catch {
      hosts = [];
    }
  }

  const cfRequests = workloadRow?.cf_requests ?? 0;
  const remainingQuota = Math.max(0, dailyLimit - cfRequests);
  const usagePercent = round2((cfRequests / dailyLimit) * 100);
  const updatedUnix = workloadRow?.ts ?? nowSec;

  const incidents: PublicIncident[] = (incidentsRes.results ?? []).map((i) => ({
    id: i.id,
    targetKey: i.target_key,
    severity: i.severity === "major" ? "major" : "minor",
    title: i.title,
    detail: i.detail,
    startedAt: i.started_at,
    resolvedAt: i.resolved_at,
  }));

  return {
    overallStatus: anyDown ? "outage" : anyDegraded ? "degraded" : "operational",
    updatedAt: new Date(updatedUnix * 1000).toISOString(),
    updatedUnix,
    cache: "MISS",
    dailyLimit,
    barIntervalHours: BAR_INTERVAL_HOURS,
    barCount: BAR_COUNT,
    services,
    workload: {
      analyticsAvailable: Boolean(workloadRow?.analytics_available),
      cfRequests,
      cfErrors: workloadRow?.cf_errors ?? 0,
      cfSubrequests: workloadRow?.cf_subrequests ?? 0,
      remainingQuota,
      usagePercent,
      cpuP50Ms: workloadRow?.cpu_p50_ms ?? 0,
      cpuP99Ms: workloadRow?.cpu_p99_ms ?? 0,
      hosts,
    },
    pipeline: {
      active: workloadRow?.nodes_active ?? 0,
      total: workloadRow?.nodes_total ?? 0,
      avgLagSec: workloadRow?.avg_ingest_lag_s ?? null,
    },
    incidents,
  };
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, "") || "/";

    if (pathname === "/api/health") {
      return new Response(
        JSON.stringify({ ok: true, service: "meteo-status", time: new Date().toISOString() }),
        {
          status: 200,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
          },
        }
      );
    }

    if (pathname === "/api/status") {
      if (request.method !== "GET") {
        return new Response(JSON.stringify({ ok: false, error: "Method not allowed" }), {
          status: 405,
          headers: { "Content-Type": "application/json; charset=utf-8", Allow: "GET" },
        });
      }

      const ttl = parsePositiveInt(env.STATUS_CACHE_TTL, 60);
      const cacheKey = new Request(STATUS_CACHE_KEY, { method: "GET" });
      const edgeCache = getEdgeCache();

      if (edgeCache) {
        const cached = await edgeCache.match(cacheKey);
        if (cached) {
          const payload = (await cached.json()) as PublicStatusPayload;
          payload.cache = "HIT";
          return new Response(JSON.stringify(payload), {
            status: 200,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              "Cache-Control": `public, max-age=${ttl}`,
              "X-Cache": "HIT",
              "Access-Control-Allow-Origin": "*",
            },
          });
        }
      }

      try {
        const payload = await buildPublicStatus(env);
        const body = JSON.stringify(payload);
        if (edgeCache) {
          ctx.waitUntil(
            edgeCache
              .put(
                cacheKey,
                new Response(body, {
                  status: 200,
                  headers: {
                    "Content-Type": "application/json; charset=utf-8",
                    "Cache-Control": `public, max-age=${ttl}`,
                  },
                })
              )
              .catch(() => {})
          );
        }
        return new Response(body, {
          status: 200,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": `public, max-age=${ttl}`,
            "X-Cache": "MISS",
            "Access-Control-Allow-Origin": "*",
          },
        });
      } catch {
        return new Response(
          JSON.stringify({ ok: false, error: "Failed to load system status" }),
          {
            status: 500,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              "Cache-Control": "no-store",
            },
          }
        );
      }
    }

    return env.ASSETS.fetch(request);
  },

  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runScheduledSnapshot(env));
  },
};
