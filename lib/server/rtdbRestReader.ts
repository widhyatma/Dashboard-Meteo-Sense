// lib/server/rtdbRestReader.ts
// Server-only stateless HTTP REST reader for Firebase Realtime Database.
// Avoids Firebase Web Client SDK WebSocket cold-start overhead on Vercel Fluid Compute.

import {
  fastFormatJakarta,
  type SensorDate,
  type SensorMetaData,
  type SensorValue,
} from "@/lib/FetchingSensorData";
import { withCalibration } from "@/lib/calibration/applyCalibration";
import { computeCumulativeRainDeltaStep, type RainStepInput } from "@/lib/rainCounterUtils";
import { getAdminOAuthAccessToken, getAdminRtdbBaseUrl } from "@/lib/pws-sync/firebaseAdmin";

export interface LatestSensorSnapshot {
  sensorId: string;
  TelemetryStatus: "online" | "offline";
  lastUpdate: number | null;
  latest: SensorDate | null;
}

const RTDB_REST_TIMEOUT_MS = 15_000;

function resolveRtdbBaseUrl(): string {
  try {
    return getAdminRtdbBaseUrl();
  } catch {
    const pubUrl = (process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL || "").trim().replace(/\/+$/, "");
    if (!pubUrl) {
      throw new Error("RTDB URL tidak dikonfigurasi.");
    }
    return pubUrl;
  }
}

async function resolveOptionalAuthHeader(): Promise<Record<string, string>> {
  try {
    const token = await getAdminOAuthAccessToken();
    return { Authorization: `Bearer ${token}` };
  } catch {
    return {};
  }
}

async function fetchRtdbRestNode<T>(
  path: string,
  params?: Record<string, string>,
  timeoutMs: number = RTDB_REST_TIMEOUT_MS
): Promise<T | null> {
  const baseUrl = resolveRtdbBaseUrl();
  const cleanPath = path.replace(/^\/+/, "");
  const url = new URL(`${baseUrl}/${cleanPath}.json`);

  if (params) {
    for (const [k, v] of Object.entries(params)) {
      url.searchParams.set(k, v);
    }
  }

  const authHeaders = await resolveOptionalAuthHeader();
  const res = await fetch(url.toString(), {
    method: "GET",
    headers: {
      Accept: "application/json",
      ...authHeaders,
    },
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    throw new Error(`RTDB REST HTTP ${res.status} (${cleanPath})`);
  }

  const data = (await res.json()) as T | null;
  return data;
}

const RTDB_FIELD_ALIAS_TO_CANONICAL: Record<string, string> = {
  temperature: "temperature",
  temp: "temperature",
  humidity: "humidity",
  humi: "humidity",
  pressure: "pressure",
  press: "pressure",
  dew: "dew",
  dewpoint: "dew",
  rainfall: "rainfall",
  rainrate: "rainrate",
  tips: "tips",
  lux: "lux",
  soil_temp: "soil_temp",
  volt: "volt",
  windSpeed: "windSpeed",
  wind_speed: "windSpeed",
  windDirection: "windDirection",
  wind_dir: "windDirection",
};

function readRawAliasNumber(
  rawRecord: Record<string, unknown>,
  keys: string[]
): number | undefined {
  for (const k of keys) {
    const v = rawRecord[k];
    if (v !== undefined && v !== null && v !== "") {
      const n = Number(v);
      if (Number.isFinite(n)) return n;
    }
  }
  return undefined;
}

function extractPresentCanonicalFields(
  entries: Array<{ data: SensorValue }>
): string[] {
  const present = new Set<string>();
  for (let i = 0; i < entries.length; i++) {
    const raw = entries[i].data as unknown as Record<string, unknown>;
    if (!raw || typeof raw !== "object") continue;
    for (const [k, v] of Object.entries(raw)) {
      if (v === undefined || v === null || v === "") continue;
      const num = Number(v);
      if (!Number.isFinite(num)) continue;
      const canonical =
        RTDB_FIELD_ALIAS_TO_CANONICAL[k] ??
        RTDB_FIELD_ALIAS_TO_CANONICAL[k.toLowerCase()];
      if (canonical) {
        present.add(canonical);
      }
    }
  }
  return Array.from(present);
}

function mapRawSensorSnapshot(timestampInMillis: number, data: SensorValue): SensorDate {
  const { timeFormatted, dateFormatted } = fastFormatJakarta(timestampInMillis);
  const rawRecord = data as unknown as Record<string, unknown>;
  const tempVal = readRawAliasNumber(rawRecord, ["temperature", "temp"]);
  const humVal = readRawAliasNumber(rawRecord, ["humidity", "humi"]);
  const pressVal = readRawAliasNumber(rawRecord, ["pressure", "press"]);
  const dewVal = readRawAliasNumber(rawRecord, ["dew", "dewpoint"]);
  const voltVal = readRawAliasNumber(rawRecord, ["volt"]);
  const rainVal = readRawAliasNumber(rawRecord, ["rainfall"]);
  const rainRateVal = readRawAliasNumber(rawRecord, ["rainrate"]);
  const luxVal = readRawAliasNumber(rawRecord, ["lux"]);
  const soilVal = readRawAliasNumber(rawRecord, ["soil_temp"]);
  const rawWs = readRawAliasNumber(rawRecord, ["windSpeed", "wind_speed"]);
  const rawWd = readRawAliasNumber(rawRecord, ["windDirection", "wind_dir"]);

  return {
    timestamp: timestampInMillis,
    temperature: (tempVal ?? data.temperature) as number,
    humidity: (humVal ?? data.humidity) as number,
    pressure: (pressVal ?? data.pressure) as number,
    dew: (dewVal ?? data.dew) as number,
    volt: (voltVal ?? data.volt) as number,
    rainfall: rainVal ?? 0,
    rainrate: rainRateVal ?? 0,
    lux: luxVal ?? 0,
    soil_temp: soilVal ?? 0,
    ...(rawWs != null ? { windSpeed: rawWs } : {}),
    ...(rawWd != null ? { windDirection: rawWd } : {}),
    dateFormatted,
    timeFormatted,
  };
}

function parseSortedEntries(
  rawMap: Record<string, SensorValue> | null
): Array<{ tsSec: number; tsMs: number; data: SensorValue }> {
  if (!rawMap || typeof rawMap !== "object") return [];
  const items: Array<{ tsSec: number; tsMs: number; data: SensorValue }> = [];
  for (const [key, val] of Object.entries(rawMap)) {
    const tsSec = Number(key);
    if (!val || typeof val !== "object" || !Number.isFinite(tsSec)) continue;
    items.push({ tsSec, tsMs: tsSec * 1000, data: val });
  }
  items.sort((a, b) => a.tsSec - b.tsSec);
  return items;
}

export async function fetchRtdbLatestSnapshotRest(
  sensorId: string,
  applyCalibration: boolean = true
): Promise<LatestSensorSnapshot> {
  try {
    const rawMap = await fetchRtdbRestNode<Record<string, SensorValue>>(
      `auto_weather_stat/${encodeURIComponent(sensorId)}/data`,
      {
        orderBy: '"$key"',
        limitToLast: "1",
      },
      8000
    );

    const entries = parseSortedEntries(rawMap);
    if (entries.length === 0) {
      return { sensorId, TelemetryStatus: "offline", lastUpdate: null, latest: null };
    }

    const last = entries[entries.length - 1];
    const mapped = mapRawSensorSnapshot(last.tsMs, last.data);
    const calibrated = await withCalibration(sensorId, [mapped], applyCalibration);
    const status: "online" | "offline" =
      Date.now() - last.tsMs < 3 * 60 * 1000 ? "online" : "offline";

    return {
      sensorId,
      TelemetryStatus: status,
      lastUpdate: last.tsMs,
      latest: calibrated[0] ?? mapped,
    };
  } catch (error) {
    console.error(`[rtdbRestReader] Gagal mengambil snapshot terbaru untuk ${sensorId}:`, error);
    return { sensorId, TelemetryStatus: "offline", lastUpdate: null, latest: null };
  }
}

export async function fetchRtdbMetadataRest(sensorId: string): Promise<SensorMetaData> {
  const snap = await fetchRtdbLatestSnapshotRest(sensorId, false);
  return {
    sensorId: snap.sensorId,
    TelemetryStatus: snap.TelemetryStatus,
    lastUpdate: snap.lastUpdate,
  };
}

export async function fetchRtdbLatestRest(
  sensorId: string,
  limit: number,
  applyCalibration: boolean = true
): Promise<SensorDate[]> {
  const safeLimit = Math.max(1, Math.min(20_000, Math.floor(limit)));
  const rawMap = await fetchRtdbRestNode<Record<string, SensorValue>>(
    `auto_weather_stat/${encodeURIComponent(sensorId)}/data`,
    {
      orderBy: '"$key"',
      limitToLast: String(safeLimit),
    }
  );

  const entries = parseSortedEntries(rawMap);
  if (entries.length === 0) return [];

  // Reverse so newest item is first (matches fetchSensorData contract)
  const results = entries.reverse().map((e) => mapRawSensorSnapshot(e.tsMs, e.data));
  return await withCalibration(sensorId, results, applyCalibration);
}

export async function fetchRtdbDeltaRest(
  sensorId: string,
  sinceTimestampMs: number,
  applyCalibration: boolean = true
): Promise<SensorDate[]> {
  const nextSec = Math.max(1, Math.floor(sinceTimestampMs / 1000) + 1);
  const rawMap = await fetchRtdbRestNode<Record<string, SensorValue>>(
    `auto_weather_stat/${encodeURIComponent(sensorId)}/data`,
    {
      orderBy: '"$key"',
      startAt: `"${nextSec}"`,
    }
  );

  const entries = parseSortedEntries(rawMap);
  if (entries.length === 0) return [];

  const results = entries.map((e) => mapRawSensorSnapshot(e.tsMs, e.data));
  return await withCalibration(sensorId, results, applyCalibration);
}

export async function fetchRtdbByValueRest(
  sensorId: string,
  field: string,
  value: number,
  applyCalibration: boolean = true
): Promise<SensorDate[]> {
  const rawMap = await fetchRtdbRestNode<Record<string, SensorValue>>(
    `auto_weather_stat/${encodeURIComponent(sensorId)}/data`,
    {
      orderBy: JSON.stringify(field),
      equalTo: String(value),
    }
  );

  const entries = parseSortedEntries(rawMap);
  if (entries.length === 0) return [];

  const results = entries.map((e) => mapRawSensorSnapshot(e.tsMs, e.data));
  return await withCalibration(sensorId, results, applyCalibration);
}

export interface RtdbRangeWithMetaResult {
  data: SensorDate[];
  presentFields: string[];
}

export async function fetchRtdbRangeWithMetaRest(
  sensorId: string,
  startTimestamp: number,
  endTimestamp: number,
  applyCalibration: boolean = true,
  resolution?: "hourly" | "raw"
): Promise<RtdbRangeWithMetaResult> {
  const startKey = String(Math.floor(startTimestamp / 1000));
  const endKey = String(Math.floor(endTimestamp / 1000));

  const rawMap = await fetchRtdbRestNode<Record<string, SensorValue>>(
    `auto_weather_stat/${encodeURIComponent(sensorId)}/data`,
    {
      orderBy: '"$key"',
      startAt: `"${startKey}"`,
      endAt: `"${endKey}"`,
    },
    30_000
  );

  const snapItems = parseSortedEntries(rawMap);
  if (snapItems.length === 0) {
    return { data: [], presentFields: [] };
  }

  const presentFields = extractPresentCanonicalFields(snapItems);

  if (resolution === "hourly") {
    const buckets = new Map<
      number,
      {
        tempSum: number; tempCount: number; tempMax: number; tempMin: number;
        humSum: number; humCount: number; humMax: number; humMin: number;
        pressSum: number; pressCount: number; pressMax: number; pressMin: number;
        dewSum: number; dewCount: number; dewMax: number; dewMin: number;
        voltSum: number; voltCount: number;
        rainTotal: number; rainRateMax: number;
        luxSum: number; luxCount: number; luxMax: number; luxMin: number;
        soilTempSum: number; soilTempCount: number;
        windSpeedSum: number; windSpeedCount: number; windSpeedMax: number;
        windSinSum: number; windCosSum: number; windDirCount: number;
      }
    >();

    const rainInputs: RainStepInput[] = snapItems.map((it) => ({
      tsMs: it.tsMs,
      rainfall: it.data.rainfall,
      rainrate: it.data.rainrate,
    }));
    let prevRainfallVal: number | null = null;

    snapItems.forEach((item, idx) => {
      const data = item.data;
      const hourTs = Math.floor(item.tsMs / 3_600_000) * 3_600_000;
      let b = buckets.get(hourTs);
      if (!b) {
        b = {
          tempSum: 0, tempCount: 0, tempMax: -Infinity, tempMin: Infinity,
          humSum: 0, humCount: 0, humMax: -Infinity, humMin: Infinity,
          pressSum: 0, pressCount: 0, pressMax: -Infinity, pressMin: Infinity,
          dewSum: 0, dewCount: 0, dewMax: -Infinity, dewMin: Infinity,
          voltSum: 0, voltCount: 0,
          rainTotal: 0, rainRateMax: 0,
          luxSum: 0, luxCount: 0, luxMax: -Infinity, luxMin: Infinity,
          soilTempSum: 0, soilTempCount: 0,
          windSpeedSum: 0, windSpeedCount: 0, windSpeedMax: 0,
          windSinSum: 0, windCosSum: 0, windDirCount: 0,
        };
        buckets.set(hourTs, b);
      }

      if (data.temperature != null && Number.isFinite(Number(data.temperature))) {
        const t = Number(data.temperature);
        b.tempSum += t; b.tempCount++;
        if (t > b.tempMax) b.tempMax = t;
        if (t < b.tempMin) b.tempMin = t;
      }
      if (data.humidity != null && Number.isFinite(Number(data.humidity))) {
        const h = Number(data.humidity);
        b.humSum += h; b.humCount++;
        if (h > b.humMax) b.humMax = h;
        if (h < b.humMin) b.humMin = h;
      }
      if (data.pressure != null && Number.isFinite(Number(data.pressure))) {
        const p = Number(data.pressure);
        b.pressSum += p; b.pressCount++;
        if (p > b.pressMax) b.pressMax = p;
        if (p < b.pressMin) b.pressMin = p;
      }
      const dew =
        data.dew ??
        (data.temperature != null && data.humidity != null
          ? Number(data.temperature) - (100 - Number(data.humidity)) / 5
          : null);
      if (dew != null && Number.isFinite(Number(dew))) {
        const d = Number(dew);
        b.dewSum += d; b.dewCount++;
        if (d > b.dewMax) b.dewMax = d;
        if (d < b.dewMin) b.dewMin = d;
      }
      if (data.volt != null && Number.isFinite(Number(data.volt))) {
        b.voltSum += Number(data.volt);
        b.voltCount++;
      }

      const deltaSec = idx > 0 ? Math.max(0, item.tsSec - snapItems[idx - 1].tsSec) : 60;
      const { delta: rainStepDelta, nextPrevValidRainfall } = computeCumulativeRainDeltaStep(
        rainInputs,
        idx,
        prevRainfallVal,
        deltaSec
      );
      b.rainTotal += rainStepDelta;
      prevRainfallVal = nextPrevValidRainfall;

      if (data.rainrate != null && Number.isFinite(Number(data.rainrate))) {
        if (Number(data.rainrate) > b.rainRateMax) b.rainRateMax = Number(data.rainrate);
      }
      if (data.lux != null && Number.isFinite(Number(data.lux))) {
        const l = Number(data.lux);
        b.luxSum += l; b.luxCount++;
        if (l > b.luxMax) b.luxMax = l;
        if (l < b.luxMin) b.luxMin = l;
      }
      if (data.soil_temp != null && Number.isFinite(Number(data.soil_temp))) {
        b.soilTempSum += Number(data.soil_temp);
        b.soilTempCount++;
      }
      const rawRecord = data as unknown as Record<string, unknown>;
      const ws = rawRecord.wind_speed ?? rawRecord.windSpeed;
      if (ws != null && Number.isFinite(Number(ws))) {
        const w = Number(ws);
        b.windSpeedSum += w; b.windSpeedCount++;
        if (w > b.windSpeedMax) b.windSpeedMax = w;
      }
      const wd = rawRecord.wind_dir ?? rawRecord.windDirection;
      if (wd != null && Number.isFinite(Number(wd))) {
        const rad = (Number(wd) * Math.PI) / 180;
        b.windSinSum += Math.sin(rad);
        b.windCosSum += Math.cos(rad);
        b.windDirCount++;
      }
    });

    const sortedHours = Array.from(buckets.keys()).sort((a, b) => a - b);
    const hourlyResults: SensorDate[] = sortedHours.map((ts) => {
      const b = buckets.get(ts)!;
      let windDir = 0;
      if (b.windDirCount > 0) {
        let deg = (Math.atan2(b.windSinSum / b.windDirCount, b.windCosSum / b.windDirCount) * 180) / Math.PI;
        if (deg < 0) deg += 360;
        windDir = Math.round(deg);
      }
      const { timeFormatted, dateFormatted } = fastFormatJakarta(ts);
      return {
        timestamp: ts,
        temperature: b.tempCount > 0 ? Number((b.tempSum / b.tempCount).toFixed(2)) : 0,
        tempMax: b.tempCount > 0 && b.tempMax !== -Infinity ? Number(b.tempMax.toFixed(2)) : undefined,
        tempMin: b.tempCount > 0 && b.tempMin !== Infinity ? Number(b.tempMin.toFixed(2)) : undefined,
        humidity: b.humCount > 0 ? Number((b.humSum / b.humCount).toFixed(1)) : 0,
        humMax: b.humCount > 0 && b.humMax !== -Infinity ? Number(b.humMax.toFixed(1)) : undefined,
        humMin: b.humCount > 0 && b.humMin !== Infinity ? Number(b.humMin.toFixed(1)) : undefined,
        pressure: b.pressCount > 0 ? Number((b.pressSum / b.pressCount).toFixed(2)) : 0,
        pressMax: b.pressCount > 0 && b.pressMax !== -Infinity ? Number(b.pressMax.toFixed(2)) : undefined,
        pressMin: b.pressCount > 0 && b.pressMin !== Infinity ? Number(b.pressMin.toFixed(2)) : undefined,
        dew: b.dewCount > 0 ? Number((b.dewSum / b.dewCount).toFixed(2)) : 0,
        dewMax: b.dewCount > 0 && b.dewMax !== -Infinity ? Number(b.dewMax.toFixed(2)) : undefined,
        dewMin: b.dewCount > 0 && b.dewMin !== Infinity ? Number(b.dewMin.toFixed(2)) : undefined,
        volt: b.voltCount > 0 ? Number((b.voltSum / b.voltCount).toFixed(2)) : 0,
        rainfall: Number(b.rainTotal.toFixed(2)),
        rainrate: Number(b.rainRateMax.toFixed(2)),
        lux: b.luxCount > 0 ? Number((b.luxSum / b.luxCount).toFixed(1)) : 0,
        luxMax: b.luxCount > 0 && b.luxMax !== -Infinity ? Number(b.luxMax.toFixed(1)) : undefined,
        luxMin: b.luxCount > 0 && b.luxMin !== Infinity ? Number(b.luxMin.toFixed(1)) : undefined,
        soil_temp: b.soilTempCount > 0 ? Number((b.soilTempSum / b.soilTempCount).toFixed(2)) : 0,
        windSpeed: b.windSpeedCount > 0 ? Number((b.windSpeedSum / b.windSpeedCount).toFixed(2)) : 0,
        windSpeedMax: Number(b.windSpeedMax.toFixed(2)),
        windDirection: windDir,
        dateFormatted,
        timeFormatted,
      };
    });

    const calibratedHourly = await withCalibration(sensorId, hourlyResults, applyCalibration);
    return { data: calibratedHourly, presentFields };
  }

  const results = snapItems.map((it) => mapRawSensorSnapshot(it.tsMs, it.data));
  const calibratedRaw = await withCalibration(sensorId, results, applyCalibration);
  return { data: calibratedRaw, presentFields };
}

export async function fetchRtdbRangeRest(
  sensorId: string,
  startTimestamp: number,
  endTimestamp: number,
  applyCalibration: boolean = true,
  resolution?: "hourly" | "raw"
): Promise<SensorDate[]> {
  const { data } = await fetchRtdbRangeWithMetaRest(
    sensorId,
    startTimestamp,
    endTimestamp,
    applyCalibration,
    resolution
  );
  return data;
}
