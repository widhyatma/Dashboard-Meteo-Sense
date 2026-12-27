import {
  sanitizeExcludedParams,
  sanitizeZeroFallbackParams,
  type PwsProvider,
} from "./clientTypes";

/**
 * Utilitas konversi satuan meteorologi & sanitasi payload PWS (server-only).
 */

export interface RawRtdbTelemetryFields {
  temperature: number | null;
  dew: number | null;
  humidity: number | null;
  pressure: number | null;
  windSpeed: number | null;
  windGust: number | null;
  windDir: number | null;
  rainfall: number | null;
  rainrate: number | null;
  rain60mMm: number | null;
  rainDailyMm: number | null;
  lux: number | null;
  soilTemp?: number | null;
  solarRadiation: number | null;
  uvIndex: number | null;
}

export interface RawMetricSnapshot {
  temperatureC?: number;
  dewPointC?: number;
  humidityPct?: number;
  pressureHpa?: number;
}

export interface NormalizedSensorObservation {
  timestampMs: number;
  temperatureC?: number;
  dewPointC?: number;
  humidityPct?: number;
  pressureHpa?: number;
  windSpeedMs?: number;
  windGustMs?: number;
  windDirDeg?: number;
  rain60mMm?: number;
  rainDailyMm?: number;
  rawRainfallMm?: number;
  soilTempC?: number;
  rawLux?: number;
  hasDirectSolarRadiation?: boolean;
  uvIndex?: number;
  solarRadiationWm2?: number;
  rawTelemetry?: RawMetricSnapshot;
}

const LUX_TO_WM2_FACTOR = 126.7;
const WU_LUX_TO_WM2_MULTIPLIER = 0.0079;
const HPA_TO_INHG = 0.0295301;
const MM_TO_INCHES = 0.0393701;
const MS_TO_MPH = 2.2369362920544;

export function finiteOrUndefined(val: unknown): number | undefined {
  if (val === null || val === undefined || val === "") return undefined;
  const num = typeof val === "number" ? val : Number(val);
  return Number.isFinite(num) ? num : undefined;
}

export function clampValue(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

export function roundTo(val: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(val * factor) / factor;
}

/**
 * Menghitung titik embun (°C) menggunakan persamaan WMO August-Roche-Magnus (17.625 / 243.04).
 */
export function computeDewPointC(tempC: number, humidityPct: number): number | undefined {
  if (!Number.isFinite(tempC) || !Number.isFinite(humidityPct) || humidityPct <= 0) {
    return undefined;
  }
  const rh = clampValue(humidityPct, 1, 100);
  const a = 17.625;
  const b = 243.04;
  const gamma = Math.log(rh / 100) + (a * tempC) / (b + tempC);
  const dew = (b * gamma) / (a - gamma);
  if (!Number.isFinite(dew)) return undefined;
  return roundTo(Math.min(dew, tempC), 2);
}

export function celsiusToFahrenheit(tempC: number): number {
  return roundTo(tempC * 1.8 + 32, 2);
}

export function kelvinToCelsius(tempK: number): number {
  return roundTo(tempK - 273.15, 2);
}

export function pascalToHpa(pressurePa: number): number {
  return roundTo(pressurePa / 100, 2);
}

export function hpaToInHg(pressureHpa: number): number {
  return roundTo(pressureHpa * HPA_TO_INHG, 3);
}

export function mmToInches(mm: number): number {
  return roundTo(mm * MM_TO_INCHES, 3);
}

export function msToMph(ms: number): number {
  return roundTo(ms * MS_TO_MPH, 2);
}

export function luxToSolarWm2(lux: number): number | undefined {
  if (!Number.isFinite(lux) || lux < 0) return undefined;
  return roundTo(clampValue(lux / LUX_TO_WM2_FACTOR, 0, 2000), 1);
}

export function luxToWuSolarWm2(lux: number): number | undefined {
  if (!Number.isFinite(lux) || lux < 0) return undefined;
  return roundTo(clampValue(lux * WU_LUX_TO_WM2_MULTIPLIER, 0, 2000), 1);
}

export function normalizeWindDirDeg(deg: number): number | undefined {
  if (!Number.isFinite(deg)) return undefined;
  const normalized = ((Math.round(deg) % 360) + 360) % 360;
  return normalized;
}

/**
 * Format timestamp (ms) menjadi "YYYY-MM-DD HH:MM:SS" dalam zona UTC.
 */
export function formatDateUtcForPws(timestampMs: number): string {
  const d = new Date(timestampMs);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const min = String(d.getUTCMinutes()).padStart(2, "0");
  const ss = String(d.getUTCSeconds()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss}`;
}

/**
 * Membersihkan parameter password/key dari URL atau teks error sebelum logging.
 */
export function redactPwsSecrets(text: string, secretsToMask: Array<string | undefined | null> = []): string {
  let clean = text.replace(/([?&](?:PASSWORD|password|key|windy-api-key)=)[^&\s]+/gi, "$1[REDACTED]");
  clean = clean.replace(/(Bearer\s+)[^\s,;]+/gi, "$1[REDACTED]");
  for (const secret of secretsToMask) {
    if (secret && secret.length > 0) {
      clean = clean.split(secret).join("[REDACTED]");
    }
  }
  return clean;
}

function isFiniteSensorNumber(val: unknown): val is number {
  return typeof val === "number" && Number.isFinite(val);
}

type NumericFallbackObsField =
  | "rain60mMm"
  | "rainDailyMm"
  | "windSpeedMs"
  | "windGustMs"
  | "windDirDeg"
  | "uvIndex"
  | "solarRadiationWm2";

interface FallbackFieldMapping {
  param: string;
  aliases?: readonly string[];
  obsField: NumericFallbackObsField;
}

const WINDY_FALLBACK_FIELD_MAP: readonly FallbackFieldMapping[] = [
  { param: "precip", obsField: "rain60mMm" },
  { param: "wind", obsField: "windSpeedMs" },
  { param: "gust", obsField: "windGustMs" },
  { param: "winddir", obsField: "windDirDeg" },
  { param: "uv", obsField: "uvIndex" },
  { param: "solarradiation", obsField: "solarRadiationWm2" },
];

const WU_FALLBACK_FIELD_MAP: readonly FallbackFieldMapping[] = [
  { param: "rainin", obsField: "rain60mMm" },
  { param: "dailyrainin", obsField: "rainDailyMm" },
  { param: "windspeedmph", obsField: "windSpeedMs" },
  { param: "windgustmph", obsField: "windGustMs" },
  { param: "winddir", obsField: "windDirDeg" },
  { param: "UV", aliases: ["uv"], obsField: "uvIndex" },
  { param: "solarradiation", obsField: "solarRadiationWm2" },
];

/**
 * Menerapkan prioritas resolusi nilai observasi:
 * 1) excludedParams -> jangan kirim (undefined)
 * 2) nilai sensor finite -> gunakan nilai asli
 * 3) kosong (null/undefined/NaN) + masuk zeroFallbackParams -> isi 0
 * 4) selain itu -> missing (undefined)
 */
export function applyZeroFallbackToObservation(
  obs: NormalizedSensorObservation,
  options: {
    provider: PwsProvider;
    excludedParams?: string[];
    zeroFallbackParams?: string[];
  }
): NormalizedSensorObservation {
  const excluded = new Set(sanitizeExcludedParams(options.excludedParams));
  const zeroFallback = new Set(sanitizeZeroFallbackParams(options.zeroFallbackParams));
  const resolved: NormalizedSensorObservation = { ...obs };

  const mapping =
    options.provider === "windy" ? WINDY_FALLBACK_FIELD_MAP : WU_FALLBACK_FIELD_MAP;

  for (const item of mapping) {
    const isExcluded =
      excluded.has(item.param) ||
      Boolean(item.aliases?.some((a) => excluded.has(a)));
    if (isExcluded) {
      resolved[item.obsField] = undefined;
      continue;
    }

    const current = resolved[item.obsField];
    if (isFiniteSensorNumber(current)) {
      continue;
    }

    const hasZeroFallback =
      zeroFallback.has(item.param) ||
      Boolean(item.aliases?.some((a) => zeroFallback.has(a)));
    resolved[item.obsField] = hasZeroFallback ? 0 : undefined;
  }

  return resolved;
}
