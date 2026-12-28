// workers/status/src/analytics.ts
// Queries Cloudflare GraphQL Analytics API for daily UTC Workers workload and per-subdomain traffic.

import type { AnalyticsSnapshot, Env, HostMetric, ScriptMetric } from "./types";

const CF_GRAPHQL_URL = "https://api.cloudflare.com/client/v4/graphql";
const TIMEOUT_MS = 8_000;

const TRACKED_HOSTS = [
  // Proxied (tercatat di Cloudflare HTTP Analytics)
  "jeris.web.id",
  "apimeteo.jeris.web.id",
  "nodemeteo.jeris.web.id",
  "status.jeris.web.id",
  "cuaca.jeris.web.id",
  "flowcast.jeris.web.id",
  "flowcast-api.jeris.web.id",
  "meteogarden.jeris.web.id",
  //"silawetbps.jeris.web.id",
  "sipeka.jeris.web.id",
  // DNS-only (langsung ke Vercel, tidak melewati proxy Cloudflare -> selalu 0 di CF Analytics)
  "meteo.jeris.web.id",
  "previewmeteo.jeris.web.id",
];

const QUERY = `
  query ($accountTag: String!, $zoneTag: String!, $since: Time!, $until: Time!, $hosts: [String!]) {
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
          limit: 20
          orderBy: [sum_requests_DESC]
          filter: { datetime_geq: $since, datetime_leq: $until }
        ) {
          dimensions { scriptName }
          sum { requests errors subrequests }
          quantiles { cpuTimeP50 cpuTimeP99 }
        }
      }
      zones(filter: { zoneTag: $zoneTag }) {
        byHost: httpRequestsAdaptiveGroups(
          limit: 200
          filter: {
            datetime_geq: $since
            datetime_leq: $until
            clientRequestHTTPHost_in: $hosts
          }
        ) {
          count
          dimensions {
            clientRequestHTTPHost
            clientSSLProtocol
            edgeResponseStatus
          }
        }
      }
    }
  }
`;

interface GraphQLPayload {
  data?: {
    viewer?: {
      accounts?: Array<{
        total?: Array<{
          sum?: { requests?: number; errors?: number; subrequests?: number };
          quantiles?: { cpuTimeP50?: number; cpuTimeP99?: number };
        }>;
        byScript?: Array<{
          dimensions?: { scriptName?: string };
          sum?: { requests?: number; errors?: number; subrequests?: number };
          quantiles?: { cpuTimeP50?: number; cpuTimeP99?: number };
        }>;
      }>;
      zones?: Array<{
        byHost?: Array<{
          count?: number;
          dimensions?: {
            clientRequestHTTPHost?: string;
            clientSSLProtocol?: string;
            edgeResponseStatus?: number;
          };
        }>;
      }>;
    };
  };
  errors?: Array<{ message?: string }>;
}

function usToMs(us: number | undefined): number {
  if (typeof us !== "number" || !Number.isFinite(us) || us < 0) return 0;
  return Math.round((us / 1000) * 100) / 100;
}

export function emptyAnalytics(): AnalyticsSnapshot {
  return {
    available: false,
    cfRequests: 0,
    cfErrors: 0,
    cfSubrequests: 0,
    cpuP50Ms: 0,
    cpuP99Ms: 0,
    hosts: [],
    scripts: [],
  };
}

export async function fetchCloudflareAnalytics(env: Env): Promise<AnalyticsSnapshot> {
  const token = env.CF_API_TOKEN?.trim();
  const accountId = env.CF_ACCOUNT_ID?.trim();
  const zoneId = env.ZONE_ID?.trim();
  if (!token || !accountId || !zoneId) {
    return emptyAnalytics();
  }

  const now = new Date();
  const since = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0)
  ).toISOString();
  const until = now.toISOString();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const res = await fetch(CF_GRAPHQL_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: QUERY,
        variables: {
          accountTag: accountId,
          zoneTag: zoneId,
          since,
          until,
          hosts: TRACKED_HOSTS,
        },
      }),
      signal: controller.signal,
    });

    if (!res.ok) return emptyAnalytics();
    const json = (await res.json()) as GraphQLPayload;
    if (Array.isArray(json.errors) && json.errors.length > 0) {
      return emptyAnalytics();
    }

    const acct = json.data?.viewer?.accounts?.[0];
    const total = acct?.total?.[0];
    const scripts: ScriptMetric[] = (acct?.byScript ?? []).map((b) => ({
      scriptName: b.dimensions?.scriptName ?? "unknown",
      requests: Number(b.sum?.requests ?? 0),
      errors: Number(b.sum?.errors ?? 0),
      subrequests: Number(b.sum?.subrequests ?? 0),
      cpuP50Ms: usToMs(b.quantiles?.cpuTimeP50),
      cpuP99Ms: usToMs(b.quantiles?.cpuTimeP99),
    }));

    const hostMap = new Map<string, HostMetric>();
    for (const h of TRACKED_HOSTS) {
      hostMap.set(h, {
        host: h,
        requests: 0,
        errors4xx: 0,
        errors5xx: 0,
        httpCount: 0,
        httpsCount: 0,
      });
    }

    const zoneBuckets = json.data?.viewer?.zones?.[0]?.byHost ?? [];
    for (const b of zoneBuckets) {
      const host = b.dimensions?.clientRequestHTTPHost ?? "";
      const count = Number(b.count ?? 0);
      if (!host || count <= 0) continue;

      let entry = hostMap.get(host);
      if (!entry) {
        entry = {
          host,
          requests: 0,
          errors4xx: 0,
          errors5xx: 0,
          httpCount: 0,
          httpsCount: 0,
        };
        hostMap.set(host, entry);
      }

      entry.requests += count;
      const code = Number(b.dimensions?.edgeResponseStatus ?? 0);
      if (code >= 400 && code < 500) entry.errors4xx += count;
      else if (code >= 500) entry.errors5xx += count;

      const sslProto = (b.dimensions?.clientSSLProtocol ?? "none").toLowerCase();
      if (sslProto === "none" || sslProto === "") entry.httpCount += count;
      else entry.httpsCount += count;
    }

    return {
      available: true,
      cfRequests: Number(total?.sum?.requests ?? 0),
      cfErrors: Number(total?.sum?.errors ?? 0),
      cfSubrequests: Number(total?.sum?.subrequests ?? 0),
      cpuP50Ms: usToMs(total?.quantiles?.cpuTimeP50),
      cpuP99Ms: usToMs(total?.quantiles?.cpuTimeP99),
      hosts: Array.from(hostMap.values()).sort((a, b) => b.requests - a.requests),
      scripts,
    };
  } catch {
    return emptyAnalytics();
  } finally {
    clearTimeout(timer);
  }
}
