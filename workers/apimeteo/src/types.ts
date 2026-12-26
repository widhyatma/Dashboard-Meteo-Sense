// workers/apimeteo/src/types.ts
// Shared environment bindings, standardized API envelopes, and telemetry types.

export interface Env {
  // Non-secret vars from wrangler.toml
  FIREBASE_PROJECT_ID: string;
  FIREBASE_DB_URL: string;
  ALLOWED_ORIGINS?: string;
  DAILY_REQUEST_LIMIT?: string;
  STATUS_CACHE_TTL?: string;

  // Secrets (Cloudflare Secrets / local .dev.vars — never committed to Git)
  FIREBASE_CLIENT_EMAIL?: string;
  FIREBASE_PRIVATE_KEY?: string;
  STATION_API_KEYS?: string; // Optional emergency override JSON; primary auth uses Firestore private_device_keys
  CF_API_TOKEN?: string;
  CF_ACCOUNT_ID?: string;
}

export type ApiErrorCode =
  | "METHOD_NOT_ALLOWED"
  | "PAYLOAD_TOO_LARGE"
  | "INVALID_JSON"
  | "INVALID_STATION_ID"
  | "INVALID_PAYLOAD"
  | "INVALID_TIMESTAMP"
  | "UNAUTHORIZED"
  | "NOT_FOUND"
  | "NOT_IMPLEMENTED"
  | "UPSTREAM_ERROR"
  | "INTERNAL_ERROR";

export type CacheState = "HIT" | "MISS" | "BYPASS";

export interface RequestMeta {
  requestId: string;
  origin: string | null;
}

export interface WebSuccessEnvelope<T> {
  ok: true;
  data: T;
  meta: {
    updatedAt: string;
    cache: CacheState;
    requestId: string;
  };
}

export interface MachineSuccessEnvelope<T> {
  ok: true;
  data: T;
}

export interface ErrorEnvelope {
  ok: false;
  error: {
    code: ApiErrorCode;
    message: string;
  };
  meta: {
    requestId: string;
  };
}

export interface SanitizedTelemetryRecord {
  timestamp: number;
  temperature?: number;
  humidity?: number;
  pressure?: number;
  dew?: number;
  rainfall?: number;
  rainrate?: number;
  tips?: number;
  volt?: number;
  lux?: number;
  soil_temp?: number;
  wind_speed?: number;
  wind_dir?: number;
}

export interface LatestTelemetryNode extends SanitizedTelemetryRecord {
  rx_ts: number;
}

export interface CloudflareScriptMetric {
  scriptName: string;
  requests: number;
  errors: number;
  subrequests: number;
  cpuTimeP50Ms: number;
  cpuTimeP99Ms: number;
}

export interface CloudflareStatusData {
  window: {
    sinceUtc: string;
    untilUtc: string;
  };
  quota: {
    dailyLimit: number;
    used: number;
    remaining: number;
    usagePercent: number;
  };
  totals: {
    requests: number;
    errors: number;
    subrequests: number;
    cpuTimeP50Ms: number;
    cpuTimeP99Ms: number;
  };
  scripts: CloudflareScriptMetric[];
}
