/**
 * Helper pengambil data Open-Meteo Forecast API sebagai pelengkap (gap-fill)
 * variabel meteorologi yang belum dimiliki atau sedang kosong pada sensor fisik PWS Windy.
 *
 * Catatan penting kontrak Open-Meteo:
 * - `wind_speed_unit=ms` WAJIB diset agar kecepatan & hembusan angin langsung dalam m/s
 *   (default Open-Meteo adalah km/h, sedangkan Windy PWS API v2.0 memakai m/s).
 * - `uv_index` TIDAK didukung di parameter `current` (akan menghasilkan HTTP 400),
 *   sehingga diambil via `hourly=uv_index` lalu dicocokkan dengan jam UTC berjalan.
 */

export const OPEN_METEO_FORECAST_ENDPOINT = "https://api.open-meteo.com/v1/forecast";
export const OPEN_METEO_DEFAULT_TIMEOUT_MS = 4500;
export const DEFAULT_OPEN_METEO_LAT = -7.7365;
export const DEFAULT_OPEN_METEO_LON = 109.6459;

const CURRENT_VARIABLES = [
  "temperature_2m",
  "relative_humidity_2m",
  "dew_point_2m",
  "surface_pressure",
  "pressure_msl",
  "precipitation",
  "wind_speed_10m",
  "wind_direction_10m",
  "wind_gusts_10m",
  "shortwave_radiation",
].join(",");

export interface OpenMeteoCurrentSnapshot {
  latitude: number;
  longitude: number;
  fetchedAt: string;
  observedTimeUtc: string | null;
  temperatureC?: number;
  humidityPct?: number;
  dewPointC?: number;
  surfacePressureHpa?: number;
  pressureMslHpa?: number;
  precipitationMm?: number;
  windSpeedMs?: number;
  windDirDeg?: number;
  windGustMs?: number;
  solarRadiationWm2?: number;
  uvIndex?: number;
}

export interface OpenMeteoFetchResult {
  ok: boolean;
  data: OpenMeteoCurrentSnapshot | null;
  warning: string | null;
  cacheKey: string;
  usedDefaultCoordinates: boolean;
}

export interface OpenMeteoRunCache {
  getForCoordinates: (
    lat?: number | null,
    lon?: number | null,
    nowMs?: number
  ) => Promise<OpenMeteoFetchResult>;
  size: () => number;
}

function finiteNumberOrUndefined(val: unknown): number | undefined {
  if (val === null || val === undefined || val === "") return undefined;
  const n = typeof val === "number" ? val : Number(val);
  return Number.isFinite(n) ? n : undefined;
}

function resolveEnvDefaultNumber(envName: string, fallback: number): number {
  const raw = process.env[envName];
  if (!raw) return fallback;
  const n = Number(raw.trim());
  return Number.isFinite(n) ? n : fallback;
}

export function isOpenMeteoEnrichmentGloballyEnabled(): boolean {
  const raw = process.env.WINDY_OPEN_METEO_ENRICH?.trim().toLowerCase();
  if (raw === "false" || raw === "0" || raw === "off" || raw === "no") {
    return false;
  }
  return true;
}

export function resolveStationCoordinates(
  lat?: number | null,
  lon?: number | null
): { latitude: number; longitude: number; usedDefaultCoordinates: boolean } {
  const validLat =
    typeof lat === "number" && Number.isFinite(lat) && lat >= -90 && lat <= 90 ? lat : null;
  const validLon =
    typeof lon === "number" && Number.isFinite(lon) && lon >= -180 && lon <= 180 ? lon : null;

  if (validLat !== null && validLon !== null) {
    return {
      latitude: validLat,
      longitude: validLon,
      usedDefaultCoordinates: false,
    };
  }

  return {
    latitude: resolveEnvDefaultNumber("OPEN_METEO_DEFAULT_LAT", DEFAULT_OPEN_METEO_LAT),
    longitude: resolveEnvDefaultNumber("OPEN_METEO_DEFAULT_LON", DEFAULT_OPEN_METEO_LON),
    usedDefaultCoordinates: true,
  };
}

/**
 * Kunci deduplikasi koordinat dibulatkan ke 2 desimal (~1,1 km, masih jauh lebih rapat
 * dari resolusi grid Open-Meteo) agar stasiun berdekatan berbagi 1x fetch per siklus cron.
 */
export function buildOpenMeteoCoordKey(lat: number, lon: number): string {
  return `${lat.toFixed(2)},${lon.toFixed(2)}`;
}

export function buildOpenMeteoForecastUrl(lat: number, lon: number): string {
  const params = new URLSearchParams({
    latitude: String(Number(lat.toFixed(5))),
    longitude: String(Number(lon.toFixed(5))),
    current: CURRENT_VARIABLES,
    hourly: "uv_index",
    wind_speed_unit: "ms",
    timezone: "UTC",
    forecast_days: "1",
  });
  return `${OPEN_METEO_FORECAST_ENDPOINT}?${params.toString()}`;
}

/**
 * Memilih nilai `hourly.uv_index` yang jam UTC-nya paling cocok dengan `nowMs`.
 * Open-Meteo mengembalikan array `hourly.time` berformat `"YYYY-MM-DDTHH:00"` (UTC).
 */
export function selectCurrentUtcHourlyUv(
  hourly: unknown,
  nowMs: number = Date.now()
): number | undefined {
  if (!hourly || typeof hourly !== "object") return undefined;
  const obj = hourly as Record<string, unknown>;
  const times = Array.isArray(obj.time) ? obj.time : null;
  const uvArr = Array.isArray(obj.uv_index) ? obj.uv_index : null;
  if (!times || !uvArr || times.length === 0) return undefined;

  const d = new Date(nowMs);
  const pad = (n: number) => String(n).padStart(2, "0");
  const targetHourStr = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(
    d.getUTCDate()
  )}T${pad(d.getUTCHours())}:00`;

  const exactIdx = times.indexOf(targetHourStr);
  if (exactIdx >= 0) {
    const uvVal = finiteNumberOrUndefined(uvArr[exactIdx]);
    if (uvVal !== undefined && uvVal >= 0) return uvVal;
  }

  // Fallback: cari timestamp jam UTC terdekat dalam selisih <= 90 menit
  let bestIdx = -1;
  let bestDiffMs = Number.POSITIVE_INFINITY;
  for (let i = 0; i < times.length; i++) {
    const rawTime = times[i];
    if (typeof rawTime !== "string") continue;
    const iso = rawTime.endsWith("Z") ? rawTime : `${rawTime}:00Z`.replace(/:00:00Z$/, ":00Z");
    const parsedMs = Date.parse(iso);
    if (Number.isNaN(parsedMs)) continue;
    const diff = Math.abs(parsedMs - nowMs);
    if (diff < bestDiffMs) {
      bestDiffMs = diff;
      bestIdx = i;
    }
  }

  if (bestIdx >= 0 && bestDiffMs <= 90 * 60 * 1000) {
    const uvVal = finiteNumberOrUndefined(uvArr[bestIdx]);
    if (uvVal !== undefined && uvVal >= 0) return uvVal;
  }

  return undefined;
}

export function parseOpenMeteoResponse(
  rawJson: unknown,
  coords: { latitude: number; longitude: number },
  nowMs: number = Date.now()
): OpenMeteoCurrentSnapshot | null {
  if (!rawJson || typeof rawJson !== "object") return null;
  const root = rawJson as Record<string, unknown>;
  const current =
    root.current && typeof root.current === "object"
      ? (root.current as Record<string, unknown>)
      : null;

  if (!current) return null;

  const uvIndex = selectCurrentUtcHourlyUv(root.hourly, nowMs);

  return {
    latitude: finiteNumberOrUndefined(root.latitude) ?? coords.latitude,
    longitude: finiteNumberOrUndefined(root.longitude) ?? coords.longitude,
    fetchedAt: new Date(nowMs).toISOString(),
    observedTimeUtc: typeof current.time === "string" ? current.time : null,
    temperatureC: finiteNumberOrUndefined(current.temperature_2m),
    humidityPct: finiteNumberOrUndefined(current.relative_humidity_2m),
    dewPointC: finiteNumberOrUndefined(current.dew_point_2m),
    surfacePressureHpa: finiteNumberOrUndefined(current.surface_pressure),
    pressureMslHpa: finiteNumberOrUndefined(current.pressure_msl),
    precipitationMm: finiteNumberOrUndefined(current.precipitation),
    windSpeedMs: finiteNumberOrUndefined(current.wind_speed_10m),
    windDirDeg: finiteNumberOrUndefined(current.wind_direction_10m),
    windGustMs: finiteNumberOrUndefined(current.wind_gusts_10m),
    solarRadiationWm2: finiteNumberOrUndefined(current.shortwave_radiation),
    uvIndex,
  };
}

export async function fetchOpenMeteoCurrent(
  lat?: number | null,
  lon?: number | null,
  options?: {
    timeoutMs?: number;
    nowMs?: number;
    fetchImpl?: typeof fetch;
  }
): Promise<OpenMeteoFetchResult> {
  const { latitude, longitude, usedDefaultCoordinates } = resolveStationCoordinates(lat, lon);
  const cacheKey = buildOpenMeteoCoordKey(latitude, longitude);
  const timeoutMs = options?.timeoutMs ?? OPEN_METEO_DEFAULT_TIMEOUT_MS;
  const nowMs = options?.nowMs ?? Date.now();
  const fetchFn = options?.fetchImpl ?? fetch;

  const url = buildOpenMeteoForecastUrl(latitude, longitude);

  try {
    const res = await fetchFn(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      return {
        ok: false,
        data: null,
        warning: `Open-Meteo HTTP ${res.status}: ${(errBody || res.statusText).slice(0, 120)}`,
        cacheKey,
        usedDefaultCoordinates,
      };
    }

    const json = (await res.json()) as unknown;
    const parsed = parseOpenMeteoResponse(json, { latitude, longitude }, nowMs);
    if (!parsed) {
      return {
        ok: false,
        data: null,
        warning: "Respons Open-Meteo tidak memuat objek current yang valid.",
        cacheKey,
        usedDefaultCoordinates,
      };
    }

    return {
      ok: true,
      data: parsed,
      warning: null,
      cacheKey,
      usedDefaultCoordinates,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Gagal menghubungi Open-Meteo.";
    return {
      ok: false,
      data: null,
      warning: `Open-Meteo fallback dilewati: ${msg.slice(0, 140)}`,
      cacheKey,
      usedDefaultCoordinates,
    };
  }
}

/**
 * Cache/deduplikasi per siklus eksekusi cron atau manual sync.
 * Jika beberapa stasiun berada di koordinat sama/berdekatan (3 desimal ≈ 110 m),
 * Open-Meteo hanya dipanggil 1x secara paralel-aman (Promise sharing).
 */
export function createOpenMeteoRunCache(options?: {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): OpenMeteoRunCache {
  const inflight = new Map<string, Promise<OpenMeteoFetchResult>>();

  return {
    getForCoordinates(lat?: number | null, lon?: number | null, nowMs?: number) {
      const { latitude, longitude } = resolveStationCoordinates(lat, lon);
      const key = buildOpenMeteoCoordKey(latitude, longitude);
      const existing = inflight.get(key);
      if (existing) {
        return existing;
      }
      const promise = fetchOpenMeteoCurrent(latitude, longitude, {
        timeoutMs: options?.timeoutMs,
        nowMs,
        fetchImpl: options?.fetchImpl,
      });
      inflight.set(key, promise);
      return promise;
    },
    size() {
      return inflight.size;
    },
  };
}
