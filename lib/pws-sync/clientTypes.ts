export type PwsProvider = "windy" | "wunderground";

export type PwsSyncStatus = "synced" | "skipped" | "failed" | "never";

export type PwsPushStatusCode = "OK" | "ERROR" | "SKIPPED" | "NEVER";

export type PwsShareOption = "only_windy" | "public" | "private";

export interface PwsBiasConfig {
  temp: number;
  humi: number;
  pres: number;
  dew: number;
}

export const DEFAULT_WUNDERGROUND_BIAS: PwsBiasConfig = {
  temp: -1.432,
  humi: -3.022,
  pres: 2.051,
  dew: -1.956,
};

export interface PwsPublicStationLink {
  deviceId: string;
  provider: PwsProvider;
  stationId: string;
  label: string;
  url: string;
}

export function toPwsStatusCode(status: PwsSyncStatus): PwsPushStatusCode {
  switch (status) {
    case "synced":
      return "OK";
    case "failed":
      return "ERROR";
    case "skipped":
      return "SKIPPED";
    default:
      return "NEVER";
  }
}

export function buildWundergroundDashboardUrl(stationId: string): string {
  return `https://www.wunderground.com/dashboard/pws/${encodeURIComponent(stationId.trim())}`;
}

export function buildWindyStationUrl(stationId: string): string {
  return `https://stations.windy.com/station/${encodeURIComponent(stationId.trim())}`;
}

function clampBiasValue(val: unknown, fallback: number, min: number, max: number): number {
  if (val === null || val === undefined || val === "") return fallback;
  const n = typeof val === "number" ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n * 10000) / 10000));
}

export function sanitizePwsBias(raw: unknown): PwsBiasConfig | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  return {
    temp: clampBiasValue(obj.temp, 0, -25, 25),
    humi: clampBiasValue(obj.humi, 0, -50, 50),
    pres: clampBiasValue(obj.pres, 0, -100, 100),
    dew: clampBiasValue(obj.dew, 0, -25, 25),
  };
}

/**
 * Exact Windy Stations API v2.0 OpenAPI schema references
 * Verified from https://stations.windy.com/api-reference
 */
export interface WindyPwsDetailDto {
  id: string;
  password: string;
  is_online: boolean;
  last_observation_time?: string;
  name: string;
  share_option: "only_windy" | "public";
  enabled?: boolean;
  lat: number;
  lon: number;
  elev_m: number;
  agl_wind?: number;
  agl_temp?: number;
  station_type?: string;
  operator_text?: string;
  operator_url?: string;
  operator_logo?: string | null;
}

/**
 * Query parameters accepted by GET https://stations.windy.com/api/v2/observation/update
 */
export interface WindyObservationUpdateQuery {
  id: string;
  time?: string; // RFC3339 or "now" (max 2h in past)
  ts?: number; // POSIX seconds
  dateutc?: string; // "YYYY-MM-DD HH:mm:ss"
  temp?: number; // °C (-100..100)
  dewpoint?: number; // °C (-60..50)
  humidity?: number; // % (0..100)
  rh?: number; // % (0..100)
  wind?: number; // m/s (0..200)
  gust?: number; // m/s (0..300)
  winddir?: number; // deg (0..360)
  pressure?: number; // Pa (50000..150000)
  mbar?: number; // hPa (500..1500)
  precip?: number; // mm last 1h (0..2500)
  uv?: number; // 0..70
  solarradiation?: number; // W/m^2 (0..2000)
  stationtype?: string;
  softwaretype?: string;
}

/**
 * Time-series schema returned by GET /api/v2/observation (`ObservationsDto`)
 */
export interface WindyObservationsDto {
  ts: number[]; // Unix epoch ms
  temp?: number[]; // Kelvin
  dew_point?: number[]; // Kelvin
  rh?: number[]; // %
  wind?: number[]; // m/s
  wind_gust?: number[]; // m/s
  wind_dir?: number[]; // deg
  pressure?: number[]; // Pa
  precip_1h?: number[]; // mm
  uv?: number[];
  solar_radiation?: number[]; // W/m^2
}

export const PWS_ALLOWED_ZERO_FALLBACK_LIST = [
  "precip",
  "rainin",
  "dailyrainin",
  "solarradiation",
  "uv",
  "UV",
  "wind",
  "gust",
  "winddir",
  "windspeedmph",
  "windgustmph",
] as const;

export const PWS_ALLOWED_ZERO_FALLBACK_PARAMS: ReadonlySet<string> = new Set<string>(
  PWS_ALLOWED_ZERO_FALLBACK_LIST
);

export const PWS_REQUIRED_PROTOCOL_PARAMS: ReadonlySet<string> = new Set<string>([
  "id",
  "ID",
  "ts",
  "dateutc",
  "action",
]);

export function isZeroFallbackAllowedParam(param: string): boolean {
  return PWS_ALLOWED_ZERO_FALLBACK_PARAMS.has(param.trim());
}

export function sanitizeExcludedParams(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const clean = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || PWS_REQUIRED_PROTOCOL_PARAMS.has(trimmed)) continue;
    clean.add(trimmed);
  }
  return Array.from(clean);
}

export function sanitizeZeroFallbackParams(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const clean = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || !PWS_ALLOWED_ZERO_FALLBACK_PARAMS.has(trimmed)) continue;
    clean.add(trimmed);
  }
  return Array.from(clean);
}

/**
 * Client-safe PWS device configuration record.
 * Never holds or exposes plaintext station passwords / API keys.
 * `deviceId` may be "" when imported from Windy and not yet mapped to a local node.
 */
export type PwsVariableStatus =
  | "ready"
  | "open_meteo"
  | "zero_fallback"
  | "missing"
  | "excluded";

export interface PwsVariableInspectionItem {
  param: string;
  label: string;
  sourceField: string;
  rawValue: string | number | null;
  convertedValue: string | number | null;
  status: PwsVariableStatus;
  togglable: boolean;
  zeroFallbackAllowed: boolean;
}

export interface PwsGuardEvaluation {
  stale: {
    triggered: boolean;
    ageMinutes: number | null;
    maxAgeMinutes: number;
    detail: string;
  };
  duplicate: {
    triggered: boolean;
    lastSyncedTs: number | null;
    currentTs: number | null;
    detail: string;
  };
  rateLimit: {
    triggered: boolean;
    retryAfter: string | null;
    detail: string;
  };
}

export interface PwsStationSyncResultItem {
  id: string;
  provider: PwsProvider;
  deviceId: string;
  stationId: string;
  status: PwsSyncStatus;
  httpStatus?: number;
  message: string;
  dataTimestamp?: string | null;
  dryRun?: boolean;
  rawDataTimestampWib?: string | null;
  rawDataTimestampUtc?: string | null;
  guards?: PwsGuardEvaluation;
  variables?: PwsVariableInspectionItem[];
  excludedParams?: string[];
  zeroFallbackParams?: string[];
  fromSensor?: string[];
  filledFromOpenMeteo?: string[];
  openMeteoWarning?: string | null;
}

export interface PwsDeviceConfigClient {
  id: string;
  stationKey?: string;
  provider: PwsProvider;
  deviceId: string;
  label: string;
  stationId: string;
  enabled: boolean;
  hasPassword: boolean;
  lat?: number | null;
  lon?: number | null;
  elevM?: number | null;
  aglWind?: number | null;
  aglTemp?: number | null;
  stationType?: string | null;
  shareOption?: PwsShareOption | null;
  operatorText?: string | null;
  operatorUrl?: string | null;
  operatorLogo?: string | null;
  excludedParams?: string[];
  zeroFallbackParams?: string[];
  enrichWithOpenMeteo?: boolean;
  applyBias?: boolean;
  bias?: PwsBiasConfig | null;
  windyIsOnline?: boolean | null;
  windyLastObsTime?: string | null;
  lastSyncStatus: PwsSyncStatus;
  lastStatus?: PwsPushStatusCode;
  lastSyncAt: string | null;
  lastPushAt?: string | null;
  lastDataTimestamp: string | null;
  lastPushedTimestamp?: number | null;
  lastSyncMessage?: string | null;
  lastError?: string | null;
  updatedAt?: string | null;
}

/**
 * Write-only payload submitted from Add / Edit dialogs.
 * `password` is optional when editing; empty string means preserve existing secret.
 */
export interface PwsUpsertDevicePayload {
  id?: string;
  stationKey?: string;
  provider: PwsProvider;
  deviceId: string;
  label: string;
  stationId: string;
  enabled: boolean;
  password?: string;
  createOnWindy?: boolean;
  syncToWindy?: boolean;
  lat?: number | null;
  lon?: number | null;
  elevM?: number | null;
  aglWind?: number | null;
  aglTemp?: number | null;
  stationType?: string | null;
  shareOption?: PwsShareOption | null;
  operatorText?: string | null;
  operatorUrl?: string | null;
  operatorLogo?: string | null;
  excludedParams?: string[];
  zeroFallbackParams?: string[];
  enrichWithOpenMeteo?: boolean;
  applyBias?: boolean;
  bias?: PwsBiasConfig | null;
}

export interface PwsWindyRotatePasswordResult {
  ok: boolean;
  hasPassword: boolean;
  message: string;
  configs?: PwsDeviceConfigClient[];
}

export interface PwsWindyImportResult {
  ok: boolean;
  importedCount: number;
  updatedCount: number;
  unmappedCount: number;
  message: string;
  previewMode: boolean;
  configs?: PwsDeviceConfigClient[];
}

export interface PwsKnownDeviceOption {
  deviceId: string;
  label: string;
}

export interface PwsSyncActionResult {
  ok: boolean;
  provider: PwsProvider;
  deviceId?: string;
  localSaved?: boolean;
  windySynced?: boolean | null;
  windyError?: string | null;
  message: string;
  previewMode: boolean;
  dryRun?: boolean;
  results?: PwsStationSyncResultItem[];
  updatedConfigs?: PwsDeviceConfigClient[];
}

export interface PwsLoadConfigsResult {
  configs: PwsDeviceConfigClient[];
  previewMode: boolean;
}

export const PWS_PROVIDER_META: Record<
  PwsProvider,
  {
    title: string;
    shortName: string;
    apiLabel: string;
    description: string;
    stationIdLabel: string;
    stationIdPlaceholder: string;
    stationIdRequired: boolean;
    passwordLabel: string;
    passwordCreatePlaceholder: string;
    passwordEditPlaceholder: string;
  }
> = {
  windy: {
    title: "Windy Stations",
    shortName: "Windy",
    apiLabel: "Windy Stations API v2.0",
    description:"Sinkronisasi observasi permukaan AWS ke jaringan stasiun Windy menggunakan API v2.0.",
    stationIdLabel: "Station ID Windy (Wajib)",
    stationIdPlaceholder: "mis. 0 atau ID stasiun Windy (dari daftar import)",
    stationIdRequired: true,
    passwordLabel: "Station Password Windy",
    passwordCreatePlaceholder: "Masukkan Station Password Windy",
    passwordEditPlaceholder: "Biarkan kosong jika tidak mengubah password",
  },
  wunderground: {
    title: "Weather Underground",
    shortName: "Wunderground",
    apiLabel: "Weather Underground PWS",
    description:
      "Pengiriman data telemetri stasiun cuaca pribadi (PWS) ke endpoint Weather Underground.",
    stationIdLabel: "Station ID (Wajib)",
    stationIdPlaceholder: "mis. IKEBUM2, IKEBUM5, IKEBUM6",
    stationIdRequired: true,
    passwordLabel: "Station Key (Password)",
    passwordCreatePlaceholder: "Masukkan Station Key Weather Underground",
    passwordEditPlaceholder: "Biarkan kosong jika tidak mengubah Station Key",
  },
};

export const PWS_CRON_METADATA = {
  endpoint: "/api/pws/cron",
  scheduleLabel: "Tiap 5 menit",
  cronExpression: "*/5 * * * *",
  schedulerProvider: "cron-job.org",
  authHeaderExample: "Authorization: Bearer <PWS_CRON_SECRET>",
} as const;
