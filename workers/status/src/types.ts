// workers/status/src/types.ts

export interface Env {
  ASSETS: Fetcher;
  STATUS_DB: D1Database;
  APIMETEO: Fetcher;

  // Non-secret vars from wrangler.toml
  ZONE_ID: string;
  FIREBASE_PROJECT_ID: string;
  FIREBASE_DB_URL: string;
  DAILY_REQUEST_LIMIT?: string;
  STATUS_CACHE_TTL?: string;
  NODE_OFFLINE_THRESHOLD_SEC?: string;
  EXCLUDED_NODE_IDS?: string;

  // Optional Secrets (set via `wrangler secret put` — never commit values)
  CF_ACCOUNT_ID?: string;
  CF_API_TOKEN?: string;
  FIREBASE_CLIENT_EMAIL?: string;
  FIREBASE_PRIVATE_KEY?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
}

export type ServiceStatus = "operational" | "degraded" | "down" | "unknown";

export interface ServiceDefinition {
  key: string;
  name: string;
  category: string;
  endpointLabel: string;
}

export interface ServiceCheckResult {
  key: string;
  status: ServiceStatus;
  latencyMs: number;
  httpCode: number | null;
}

export interface HostMetric {
  host: string;
  requests: number;
  errors4xx: number;
  errors5xx: number;
  httpCount: number;
  httpsCount: number;
}

export interface ScriptMetric {
  scriptName: string;
  requests: number;
  errors: number;
  subrequests: number;
  cpuP50Ms: number;
  cpuP99Ms: number;
}

export interface AnalyticsSnapshot {
  available: boolean;
  cfRequests: number;
  cfErrors: number;
  cfSubrequests: number;
  cpuP50Ms: number;
  cpuP99Ms: number;
  hosts: HostMetric[];
  scripts: ScriptMetric[];
}

export interface NodeAggregate {
  active: number;
  total: number;
  avgLagSec: number | null;
}

export interface DailyUptimeBucket {
  day: string; // ISO start label (kept for backward compatibility)
  startUnix: number;
  endUnix: number;
  checks: number;
  upChecks: number;
  degradedChecks: number;
  downChecks: number;
  uptimePct: number | null;
  avgLatencyMs: number | null;
}

export interface PublicIncident {
  id: number;
  targetKey: string;
  severity: "major" | "minor";
  title: string;
  detail: string;
  startedAt: number;
  resolvedAt: number | null;
}

export interface PublicStatusPayload {
  overallStatus: "operational" | "degraded" | "outage";
  updatedAt: string;
  updatedUnix: number;
  cache: "HIT" | "MISS";
  dailyLimit: number;
  barIntervalHours: number;
  barCount: number;
  services: Array<
    ServiceDefinition & {
      status: ServiceStatus;
      latencyMs: number;
      httpCode: number | null;
      uptime24h: number | null;
      uptime30d: number | null;
      uptime90d: number | null;
      dailyBars: DailyUptimeBucket[];
    }
  >;
  workload: {
    analyticsAvailable: boolean;
    cfRequests: number;
    cfErrors: number;
    cfSubrequests: number;
    remainingQuota: number;
    usagePercent: number;
    cpuP50Ms: number;
    cpuP99Ms: number;
    hosts: HostMetric[];
  };
  pipeline: NodeAggregate;
  incidents: PublicIncident[];
}
