import { applyCalibrationToRecord } from "@/lib/calibration/calibrationEngine";
import {
  StationCalibrationDocumentSchema,
  type StationCalibrationDocument,
} from "@/lib/calibration/calibrationTypes";
import { computeCumulativeRainDeltaStep, type RainStepInput } from "@/lib/rainCounterUtils";
import {
  getAdminFirestore,
  getAdminOAuthAccessToken,
  getAdminRtdbBaseUrl,
} from "./firebaseAdmin";
import {
  clampValue,
  computeDewPointC,
  finiteOrUndefined,
  luxToSolarWm2,
  normalizeWindDirDeg,
  roundTo,
  type NormalizedSensorObservation,
  type RawRtdbTelemetryFields,
} from "./unitConverters";

export type { RawRtdbTelemetryFields };

export interface LatestNodeTelemetryResult {
  deviceId: string;
  observation: NormalizedSensorObservation | null;
  rawValues: RawRtdbTelemetryFields | null;
  lastSeenTimestampMs: number | null;
}

const WIB_OFFSET_MS = 7 * 3600 * 1000;
const CALIBRATION_COLLECTION = "sensor_calibration";

export function getStartOfWibDayMs(nowMs: number = Date.now()): number {
  const wibMs = nowMs + WIB_OFFSET_MS;
  return Math.floor(wibMs / 86400000) * 86400000 - WIB_OFFSET_MS;
}

async function fetchServerCalibration(
  deviceId: string
): Promise<StationCalibrationDocument | null> {
  try {
    const snap = await getAdminFirestore()
      .collection(CALIBRATION_COLLECTION)
      .doc(deviceId)
      .get();
    if (!snap.exists) return null;
    const parsed = StationCalibrationDocumentSchema.safeParse(snap.data());
    if (!parsed.success || !parsed.data.enabled) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

/**
 * Menghitung akumulasi hujan 60 menit terakhir dan sejak 00:00 WIB dari deret waktu RTDB
 * dengan proteksi counter reset / jitter menggunakan computeCumulativeRainDeltaStep.
 */
export function computeRainWindowsFromSeries(
  items: Array<{ tsMs: number; rainfall?: number; rainrate?: number }>,
  latestTsMs: number,
  startOfWibDayMs: number
): { rain60mMm: number | undefined; rainDailyMm: number | undefined } {
  if (items.length === 0) {
    return { rain60mMm: undefined, rainDailyMm: undefined };
  }

  const hasRainSensor = items.some(
    (it) => it.rainfall !== undefined || it.rainrate !== undefined
  );
  if (!hasRainSensor) {
    return { rain60mMm: undefined, rainDailyMm: undefined };
  }

  const start60mMs = latestTsMs - 3600 * 1000;
  const rainInputs: RainStepInput[] = items.map((it) => ({
    tsMs: it.tsMs,
    rainfall: it.rainfall,
    rainrate: it.rainrate,
  }));

  let prevValidRainfall: number | null = null;
  let rain60m = 0;
  let rainDaily = 0;

  for (let i = 0; i < items.length; i++) {
    const cur = items[i];
    const deltaSec = i > 0 ? Math.max(0, Math.round((cur.tsMs - items[i - 1].tsMs) / 1000)) : 60;
    const { delta, nextPrevValidRainfall } = computeCumulativeRainDeltaStep(
      rainInputs,
      i,
      prevValidRainfall,
      deltaSec
    );
    prevValidRainfall = nextPrevValidRainfall;

    // Titik paling awal sebelum jendela dipakai sebagai jangkar counter saja
    const isAnchorOnly =
      i === 0 && items.length > 1 && cur.tsMs < Math.min(start60mMs, startOfWibDayMs);
    if (isAnchorOnly) continue;

    if (cur.tsMs >= start60mMs && cur.tsMs <= latestTsMs) {
      rain60m += delta;
    }
    if (cur.tsMs >= startOfWibDayMs && cur.tsMs <= latestTsMs) {
      rainDaily += delta;
    }
  }

  return {
    rain60mMm: roundTo(Math.max(0, rain60m), 2),
    rainDailyMm: roundTo(Math.max(0, rainDaily), 2),
  };
}

/**
 * Mengambil node RTDB via authenticated REST API agar ringan dan bebas WebSocket hang di serverless.
 */
async function fetchRtdbRestJson(
  cleanId: string,
  params: Record<string, string | number>
): Promise<Record<string, Record<string, unknown>> | null> {
  const baseUrl = getAdminRtdbBaseUrl();
  const token = await getAdminOAuthAccessToken();
  const url = new URL(`${baseUrl}/auto_weather_stat/${encodeURIComponent(cleanId)}/data.json`);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, String(v));
  }

  const res = await fetch(url.toString(), {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(6000),
  });

  if (!res.ok) {
    throw new Error(`RTDB REST HTTP ${res.status}`);
  }
  const data = (await res.json()) as Record<string, Record<string, unknown>> | null;
  if (!data || typeof data !== "object") return null;
  return data;
}

/**
 * Membaca data terbaru + jendela hujan dari Firebase RTDB khusus untuk 1 node aktif.
 */
export async function fetchLatestNodeTelemetry(
  deviceId: string,
  nowMs: number = Date.now()
): Promise<LatestNodeTelemetryResult> {
  const cleanId = deviceId.trim();
  if (!cleanId) {
    return { deviceId: cleanId, observation: null, rawValues: null, lastSeenTimestampMs: null };
  }

  const startOfWibDayMs = getStartOfWibDayMs(nowMs);
  // Tambahkan buffer 10 menit sebelum 00:00 WIB / 60 menit lalu sebagai jangkar counter awal
  const anchorStartMs = Math.min(startOfWibDayMs, nowMs - 65 * 60 * 1000) - 10 * 60 * 1000;
  const startKey = String(Math.max(1, Math.floor(anchorStartMs / 1000)));

  const rangeData = await fetchRtdbRestJson(cleanId, {
    orderBy: '"$key"',
    startAt: JSON.stringify(startKey),
  });

  if (!rangeData || Object.keys(rangeData).length === 0) {
    // Fallback hemat 1 node saja untuk mendeteksi timestamp terakhir ketika perangkat sedang offline lama
    const tailData = await fetchRtdbRestJson(cleanId, {
      orderBy: '"$key"',
      limitToLast: 1,
    });
    if (!tailData) {
      return { deviceId: cleanId, observation: null, rawValues: null, lastSeenTimestampMs: null };
    }
    let lastTsMs: number | null = null;
    for (const k of Object.keys(tailData)) {
      const sec = Number(k);
      if (Number.isFinite(sec)) lastTsMs = sec * 1000;
    }
    return {
      deviceId: cleanId,
      observation: null,
      rawValues: null,
      lastSeenTimestampMs: lastTsMs,
    };
  }

  const series: Array<{ tsMs: number; raw: Record<string, unknown> }> = [];
  for (const [key, raw] of Object.entries(rangeData)) {
    const sec = Number(key);
    if (!Number.isFinite(sec) || !raw || typeof raw !== "object") continue;
    series.push({ tsMs: sec * 1000, raw });
  }

  if (series.length === 0) {
    return { deviceId: cleanId, observation: null, rawValues: null, lastSeenTimestampMs: null };
  }

  series.sort((a, b) => a.tsMs - b.tsMs);
  const latestItem = series[series.length - 1];
  const latestTsMs = latestItem.tsMs;

  const { rain60mMm, rainDailyMm } = computeRainWindowsFromSeries(
    series.map((item) => ({
      tsMs: item.tsMs,
      rainfall: finiteOrUndefined(item.raw.rainfall),
      rainrate: finiteOrUndefined(item.raw.rainrate),
    })),
    latestTsMs,
    startOfWibDayMs
  );

  // Terapkan kalibrasi stasiun bila aktif di Firestore sensor_calibration/{deviceId}
  const calibration = await fetchServerCalibration(cleanId);
  const rawLatest = latestItem.raw;
  const rawWs = finiteOrUndefined(rawLatest.windSpeed ?? rawLatest.wind_speed);
  const rawWd = finiteOrUndefined(rawLatest.windDirection ?? rawLatest.wind_dir);
  const rawGust = finiteOrUndefined(
    rawLatest.windSpeedMax ?? rawLatest.windGust ?? rawLatest.wind_gust
  );

  const directSolar = finiteOrUndefined(
    rawLatest.solarRadiation ?? rawLatest.solar_radiation
  );
  const uvRaw = finiteOrUndefined(rawLatest.uv ?? rawLatest.uvIndex ?? rawLatest.uv_index);

  const mappedForCalibration: Record<string, number | undefined> = {
    temperature: finiteOrUndefined(rawLatest.temperature),
    humidity: finiteOrUndefined(rawLatest.humidity),
    pressure: finiteOrUndefined(rawLatest.pressure),
    dew: finiteOrUndefined(rawLatest.dew),
    rainfall: finiteOrUndefined(rawLatest.rainfall) ?? 0,
    rainrate: finiteOrUndefined(rawLatest.rainrate) ?? 0,
    volt: finiteOrUndefined(rawLatest.volt),
    lux: finiteOrUndefined(rawLatest.lux),
    soil_temp: finiteOrUndefined(rawLatest.soil_temp),
    windSpeed: rawWs,
    windDirection: rawWd,
    windSpeedMax: rawGust,
    solarRadiation: directSolar,
    uvIndex: uvRaw,
  };

  const calibrated = (calibration
    ? applyCalibrationToRecord(mappedForCalibration as never, calibration)
    : mappedForCalibration) as Record<string, number | undefined>;

  const temperatureC = finiteOrUndefined(calibrated.temperature);
  const humidityRaw = finiteOrUndefined(calibrated.humidity);
  const humidityPct =
    humidityRaw !== undefined ? roundTo(clampValue(humidityRaw, 0, 100), 1) : undefined;
  const pressureHpa = finiteOrUndefined(calibrated.pressure);

  let dewPointC = finiteOrUndefined(calibrated.dew);
  if (dewPointC === undefined && temperatureC !== undefined && humidityPct !== undefined) {
    dewPointC = computeDewPointC(temperatureC, humidityPct);
  }
  if (dewPointC !== undefined && temperatureC !== undefined && dewPointC > temperatureC) {
    dewPointC = temperatureC;
  }

  const calibratedSolar = finiteOrUndefined(calibrated.solarRadiation);
  const calibratedLux = finiteOrUndefined(calibrated.lux);
  const hasDirectSolarRadiation = calibratedSolar !== undefined && calibratedSolar >= 0;
  const solarRadiationWm2 =
    hasDirectSolarRadiation
      ? roundTo(clampValue(calibratedSolar, 0, 2000), 1)
      : calibratedLux !== undefined && calibratedLux >= 0
      ? luxToSolarWm2(calibratedLux)
      : undefined;

  const calibratedUv = finiteOrUndefined(calibrated.uvIndex);
  const uvIndex =
    calibratedUv !== undefined && calibratedUv >= 0
      ? roundTo(clampValue(calibratedUv, 0, 70), 1)
      : undefined;

  const soilTempC = finiteOrUndefined(calibrated.soil_temp);
  const rawRainfallMm = finiteOrUndefined(rawLatest.rainfall);
  const windSpeedMs = finiteOrUndefined(calibrated.windSpeed);
  const windGustMs = finiteOrUndefined(calibrated.windSpeedMax);
  const windDirRaw = finiteOrUndefined(calibrated.windDirection);
  const windDirDeg = windDirRaw !== undefined ? normalizeWindDirDeg(windDirRaw) : undefined;

  return {
    deviceId: cleanId,
    lastSeenTimestampMs: latestTsMs,
    rawValues: {
      temperature: mappedForCalibration.temperature ?? null,
      dew: mappedForCalibration.dew ?? null,
      humidity: mappedForCalibration.humidity ?? null,
      pressure: mappedForCalibration.pressure ?? null,
      windSpeed: rawWs ?? null,
      windGust: rawGust ?? null,
      windDir: rawWd ?? null,
      rainfall: rawRainfallMm ?? null,
      rainrate: finiteOrUndefined(rawLatest.rainrate) ?? null,
      rain60mMm: rain60mMm ?? null,
      rainDailyMm: rainDailyMm ?? null,
      lux: mappedForCalibration.lux ?? null,
      soilTemp: mappedForCalibration.soil_temp ?? null,
      solarRadiation: directSolar ?? null,
      uvIndex: uvRaw ?? null,
    },
    observation: {
      timestampMs: latestTsMs,
      temperatureC,
      dewPointC,
      humidityPct,
      pressureHpa,
      windSpeedMs,
      windGustMs,
      windDirDeg,
      rain60mMm,
      rainDailyMm,
      rawRainfallMm,
      soilTempC,
      rawLux: calibratedLux ?? mappedForCalibration.lux,
      hasDirectSolarRadiation,
      uvIndex,
      solarRadiationWm2,
      rawTelemetry: {
        temperatureC: mappedForCalibration.temperature,
        dewPointC: mappedForCalibration.dew,
        humidityPct: mappedForCalibration.humidity,
        pressureHpa: mappedForCalibration.pressure,
      },
    },
  };
}
