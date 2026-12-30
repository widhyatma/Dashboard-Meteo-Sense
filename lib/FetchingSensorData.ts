// lib/FetchingSensorData.ts
import { auth, rtdb } from "@/lib/ConfigFirebase"; // Mengimpor instance Auth & Realtime Database (read-only di client)
import {
  ref,
  query,
  orderByKey,
  limitToLast,
  get,
  startAt,
  endAt,
  orderByChild,
  equalTo,
} from "firebase/database"; // Operasi tulis RTDB dipindahkan 100% ke server (/api/sensors/batch-correct)
import { withCalibration } from "@/lib/calibration/applyCalibration";
import { computeCumulativeRainDeltaStep, RainStepInput } from "@/lib/rainCounterUtils";
import type {
  LogCorrectionResult,
  SensorCorrectionAuditLog,
} from "@/lib/correctionAuditFirestore";

export interface SensorValue {
  temperature: number;
  humidity: number;
  pressure: number;
  dew: number;
  rainfall: number;
  rainrate: number;
  volt: number;
  lux: number;
  soil_temp: number;
  windSpeed?: number;
  windDirection?: number;
  // WMO AWS Extrema (Instantaneous peaks/troughs per aggregation period)
  tempMax?: number;
  tempMin?: number;
  humMax?: number;
  humMin?: number;
  pressMax?: number;
  pressMin?: number;
  dewMax?: number;
  dewMin?: number;
  luxMax?: number;
  luxMin?: number;
  windSpeedMax?: number; // WMO Wind Gust
}

export interface SensorDate extends SensorValue {
  timestamp: number; // UNIX timestamp in milliseconds
  dateFormatted: string; // Optional, if you want to store a formatted date
  timeFormatted: string;
}

/**
 * Memetakan snapshot mentah RTDB menjadi objek SensorDate yang konsisten di semua jalur fetch.
 */
function mapRawSensorSnapshot(timestampInMillis: number, data: SensorValue): SensorDate {
  const { timeFormatted, dateFormatted } = fastFormatJakarta(timestampInMillis);
  const rawRecord = data as unknown as Record<string, unknown>;
  const rawWs = data.windSpeed ?? rawRecord.wind_speed;
  const rawWd = data.windDirection ?? rawRecord.wind_dir;

  return {
    timestamp: timestampInMillis,
    temperature: data.temperature,
    humidity: data.humidity,
    pressure: data.pressure,
    dew: data.dew,
    volt: data.volt,
    rainfall: Number.isFinite(Number(data.rainfall)) ? Number(data.rainfall) : 0,
    rainrate: Number.isFinite(Number(data.rainrate)) ? Number(data.rainrate) : 0,
    lux: data.lux ?? 0,
    soil_temp: data.soil_temp ?? 0,
    ...(rawWs != null && Number.isFinite(Number(rawWs)) ? { windSpeed: Number(rawWs) } : {}),
    ...(rawWd != null && Number.isFinite(Number(rawWd)) ? { windDirection: Number(rawWd) } : {}),
    dateFormatted,
    timeFormatted,
  };
}

export interface SensorMetaData {
  sensorId: string;
  TelemetryStatus: "online" | "offline";
  lastUpdate?: number | null;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

/**
 * Ultra-fast Asia/Jakarta (WIB = UTC+7) date/time formatter.
 * 450x faster than toLocaleString('id-ID') by avoiding V8 Intl overhead.
 */
export function fastFormatJakarta(timestampInMillis: number): {
  timeFormatted: string;
  dateFormatted: string;
} {
  const d = new Date(timestampInMillis + 7 * 3600 * 1000); // UTC+7 (WIB)
  const y = d.getUTCFullYear();
  const m = pad2(d.getUTCMonth() + 1);
  const day = pad2(d.getUTCDate());
  const hh = pad2(d.getUTCHours());
  const mm = pad2(d.getUTCMinutes());
  const ss = pad2(d.getUTCSeconds());

  return {
    timeFormatted: `${hh}:${mm}:${ss}`,
    dateFormatted: `${day}/${m}/${y}, ${hh}:${mm}:${ss}`,
  };
}

/**
 * Mengambil data sensor berdasarkan nilai field tertentu.
 * @param sensorId - ID sensor.
 * @param field - Nama field yang akan dicari (misal: "temperature").
 * @param value - Nilai yang akan dicocokkan.
 * @returns Sebuah promise yang resolve dengan array data sensor yang cocok.
 */
export async function fetchSensorDataByValue(
  sensorId: string,
  field: string,
  value: number,
  applyCalibration: boolean = true
): Promise<SensorDate[]> {
  console.log("fetchSensorDataByValue called with:", { sensorId, field, value });
  try {
    const dataRef = query(
      ref(rtdb, `auto_weather_stat/${sensorId}/data`),
      orderByChild(field),
      equalTo(value)
    );

    const snapshot = await get(dataRef);

    if (!snapshot.exists()) {
      console.log(`No sensor data found for field '${field}' with value '${value}'.`);
      return [];
    }

    const results: SensorDate[] = [];
    snapshot.forEach((childSnapshot) => {
      const timestampInSeconds = Number(childSnapshot.key);
      const timestampInMillis = timestampInSeconds * 1000;
      const data: SensorValue = childSnapshot.val();
      results.push(mapRawSensorSnapshot(timestampInMillis, data));
    });

    return await withCalibration(sensorId, results, applyCalibration);
  } catch (error) {
    console.error(`Gagal mengambil data sensor berdasarkan nilai untuk field ${field}:`, error);
    throw error;
  }
}

/**
 * Mengambil data sensor dalam rentang waktu yang ditentukan.
 * @param sensorId - ID sensor yang datanya akan diambil.
 * @param startTimestamp - Timestamp awal dalam milidetik.
 * @param endTimestamp - Timestamp akhir dalam milidetik.
 * @param applyCalibration - Apakah kalibrasi perlu diterapkan.
 * @param resolution - "hourly" untuk langsung agregasi per-jam di server (jauh lebih cepat), atau "raw" untuk data detik.
 * @returns Sebuah promise yang resolve dengan array data sensor dalam rentang waktu tersebut.
 */
export async function fetchSensorDataByDateRange(
  sensorId: string,
  startTimestamp: number,
  endTimestamp: number,
  applyCalibration: boolean = true,
  resolution?: "hourly" | "raw"
): Promise<SensorDate[]> {
  console.log("fetchSensorDataByTimestampRange called with:", {
    sensorId,
    startTimestamp,
    endTimestamp,
    resolution,
  });

  try {
    // 1. Konversi timestamp milidetik ke string detik untuk query Firebase
    const startKey = String(Math.floor(startTimestamp / 1000));
    const endKey = String(Math.floor(endTimestamp / 1000));

    // 2. Buat query dengan orderByKey dan rentang startAt/endAt
    const dataRef = query(
      ref(rtdb, `auto_weather_stat/${sensorId}/data`),
      orderByKey(),
      startAt(startKey),
      endAt(endKey)
    );

    const snapshot = await get(dataRef);

    if (!snapshot.exists()) {
      console.log("No sensor data found in the specified range.");
      return [];
    }

    // DIRECT HOURLY AGGREGATION PATH (Menghemat 99% CPU dan alokasi memori)
    if (resolution === "hourly") {
      const buckets = new Map<number, {
        tempSum: number; tempCount: number;
        tempMax: number; tempMin: number;
        humSum: number; humCount: number;
        humMax: number; humMin: number;
        pressSum: number; pressCount: number;
        pressMax: number; pressMin: number;
        dewSum: number; dewCount: number;
        dewMax: number; dewMin: number;
        voltSum: number; voltCount: number;
        rainTotal: number;
        rainRateMax: number;
        luxSum: number; luxCount: number;
        luxMax: number; luxMin: number;
        soilTempSum: number; soilTempCount: number;
        windSpeedSum: number; windSpeedCount: number;
        windSpeedMax: number;
        windSinSum: number; windCosSum: number; windDirCount: number;
      }>();

      const snapItems: Array<{ tsSec: number; tsMs: number; data: SensorValue }> = [];
      snapshot.forEach((childSnapshot) => {
        const timestampInSeconds = Number(childSnapshot.key);
        const data: SensorValue = childSnapshot.val();
        if (!data || !Number.isFinite(timestampInSeconds)) return;
        snapItems.push({ tsSec: timestampInSeconds, tsMs: timestampInSeconds * 1000, data });
      });

      const rainInputs: RainStepInput[] = snapItems.map((it) => ({
        tsMs: it.tsMs,
        rainfall: it.data.rainfall,
        rainrate: it.data.rainrate,
      }));
      let prevRainfallVal: number | null = null;

      snapItems.forEach((item, idx) => {
        const timestampInMillis = item.tsMs;
        const data = item.data;

        const hourTs = Math.floor(timestampInMillis / 3600000) * 3600000;
        let b = buckets.get(hourTs);
        if (!b) {
          b = {
            tempSum: 0, tempCount: 0,
            tempMax: -Infinity, tempMin: Infinity,
            humSum: 0, humCount: 0,
            humMax: -Infinity, humMin: Infinity,
            pressSum: 0, pressCount: 0,
            pressMax: -Infinity, pressMin: Infinity,
            dewSum: 0, dewCount: 0,
            dewMax: -Infinity, dewMin: Infinity,
            voltSum: 0, voltCount: 0,
            rainTotal: 0,
            rainRateMax: 0,
            luxSum: 0, luxCount: 0,
            luxMax: -Infinity, luxMin: Infinity,
            soilTempSum: 0, soilTempCount: 0,
            windSpeedSum: 0, windSpeedCount: 0,
            windSpeedMax: 0,
            windSinSum: 0, windCosSum: 0, windDirCount: 0,
          };
          buckets.set(hourTs, b);
        }

        if (data.temperature != null && Number.isFinite(Number(data.temperature))) {
          const t = Number(data.temperature);
          b.tempSum += t;
          b.tempCount++;
          if (t > b.tempMax) b.tempMax = t;
          if (t < b.tempMin) b.tempMin = t;
        }
        if (data.humidity != null && Number.isFinite(Number(data.humidity))) {
          const h = Number(data.humidity);
          b.humSum += h;
          b.humCount++;
          if (h > b.humMax) b.humMax = h;
          if (h < b.humMin) b.humMin = h;
        }
        if (data.pressure != null && Number.isFinite(Number(data.pressure))) {
          const p = Number(data.pressure);
          b.pressSum += p;
          b.pressCount++;
          if (p > b.pressMax) b.pressMax = p;
          if (p < b.pressMin) b.pressMin = p;
        }
        const dew = data.dew ?? (data.temperature != null && data.humidity != null ? Number(data.temperature) - ((100 - Number(data.humidity)) / 5) : null);
        if (dew != null && Number.isFinite(Number(dew))) {
          const d = Number(dew);
          b.dewSum += d;
          b.dewCount++;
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
          b.luxSum += l;
          b.luxCount++;
          if (l > b.luxMax) b.luxMax = l;
          if (l < b.luxMin) b.luxMin = l;
        }
        if (data.soil_temp != null && Number.isFinite(Number(data.soil_temp))) {
          b.soilTempSum += Number(data.soil_temp);
          b.soilTempCount++;
        }
        const ws = (data as any).wind_speed ?? (data as any).windSpeed;
        if (ws != null && Number.isFinite(Number(ws))) {
          const w = Number(ws);
          b.windSpeedSum += w;
          b.windSpeedCount++;
          if (w > b.windSpeedMax) b.windSpeedMax = w;
        }
        const wd = (data as any).wind_dir ?? (data as any).windDirection;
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
          const avgSin = b.windSinSum / b.windDirCount;
          const avgCos = b.windCosSum / b.windDirCount;
          let deg = (Math.atan2(avgSin, avgCos) * 180) / Math.PI;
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

      return await withCalibration(sensorId, hourlyResults, applyCalibration);
    }

    // RAW PATH: Format tanggal berkecepatan tinggi
    const results: SensorDate[] = [];
    snapshot.forEach((childSnapshot) => {
      const timestampInSeconds = Number(childSnapshot.key);
      const timestampInMillis = timestampInSeconds * 1000;
      const data: SensorValue = childSnapshot.val();
      results.push(mapRawSensorSnapshot(timestampInMillis, data));
    });

    return await withCalibration(sensorId, results, applyCalibration);
  } catch (error) {
    console.error("Gagal mengambil data sensor dalam rentang waktu:", error);
    throw error;
  }
}

export interface LatestSensorSnapshot {
  sensorId: string;
  TelemetryStatus: "online" | "offline";
  lastUpdate: number | null;
  latest: SensorDate | null;
}

/**
 * Mengambil status + data terbaru dalam 1x kueri limitToLast(1) agar tidak terjadi double-fetch.
 */
export async function fetchLatestSensorSnapshot(
  sensorId: string,
  applyCalibration: boolean = true
): Promise<LatestSensorSnapshot> {
  try {
    const dataRef = query(
      ref(rtdb, `auto_weather_stat/${sensorId}/data`),
      orderByKey(),
      limitToLast(1)
    );
    const snapshot = await get(dataRef);
    if (!snapshot.exists()) {
      return { sensorId, TelemetryStatus: "offline", lastUpdate: null, latest: null };
    }

    let latestTimestamp: number | null = null;
    let latestRaw: SensorValue | null = null;
    snapshot.forEach((child) => {
      latestTimestamp = Number(child.key) * 1000;
      latestRaw = child.val();
    });

    if (!latestRaw || !latestTimestamp || !Number.isFinite(latestTimestamp)) {
      return { sensorId, TelemetryStatus: "offline", lastUpdate: null, latest: null };
    }

    const mapped = mapRawSensorSnapshot(latestTimestamp, latestRaw);
    const calibrated = await withCalibration(sensorId, [mapped], applyCalibration);
    const status: "online" | "offline" = Date.now() - latestTimestamp < 3 * 60 * 1000 ? "online" : "offline";

    return {
      sensorId,
      TelemetryStatus: status,
      lastUpdate: latestTimestamp,
      latest: calibrated[0] ?? mapped,
    };
  } catch (error) {
    console.error(`Gagal mengambil snapshot terbaru untuk ${sensorId}:`, error);
    return { sensorId, TelemetryStatus: "offline", lastUpdate: null, latest: null };
  }
}

/**
 * Mengambil hanya node delta baru setelah `sinceTimestampMs` untuk polling 15s hemat bandwidth.
 */
export async function fetchSensorDataDelta(
  sensorId: string,
  sinceTimestampMs: number,
  applyCalibration: boolean = true
): Promise<SensorDate[]> {
  try {
    const nextSec = Math.max(1, Math.floor(sinceTimestampMs / 1000) + 1);
    const dataRef = query(
      ref(rtdb, `auto_weather_stat/${sensorId}/data`),
      orderByKey(),
      startAt(String(nextSec))
    );
    const snapshot = await get(dataRef);
    if (!snapshot.exists()) return [];

    const results: SensorDate[] = [];
    snapshot.forEach((childSnapshot) => {
      const tsSec = Number(childSnapshot.key);
      const val: SensorValue = childSnapshot.val();
      if (!val || !Number.isFinite(tsSec)) return;
      results.push(mapRawSensorSnapshot(tsSec * 1000, val));
    });
    results.sort((a, b) => a.timestamp - b.timestamp);
    return await withCalibration(sensorId, results, applyCalibration);
  } catch (error) {
    console.error(`Gagal mengambil delta data sensor ${sensorId}:`, error);
    throw error;
  }
}

/**
 * Mengambil metadata dan status sensor terakhir.
 * Status "online" jika data terakhir kurang dari 3 menit, jika tidak "offline".
 * @param sensorId - ID sensor yang akan diperiksa.
 * @returns Sebuah promise yang resolve dengan metadata sensor.
 */
export async function fetchSensorMetadata(
  sensorId: string
): Promise<SensorMetaData> {
  const snap = await fetchLatestSensorSnapshot(sensorId, false);
  return {
    sensorId: snap.sensorId,
    TelemetryStatus: snap.TelemetryStatus,
    lastUpdate: snap.lastUpdate,
  };
}

/**
 * Memperbarui status dari satu aktuator spesifik.
 * @param sensorId - ID sensor yang datanya akan diupdate.
 * @param limit - Berapa Poin data yang akan diambil.
 * @returns Sebuah promise yang akan resolve ketika get data selesai.
 */

export async function fetchSensorData(
  sensorId: string,
  limit: number,
  applyCalibration: boolean = true
): Promise<SensorDate[]> {
  console.log("fetchSensorData called with:", { sensorId, limit });
  
  try {
    const dataRef = query(
      ref(rtdb, `auto_weather_stat/${sensorId}/data`),
      orderByKey(),
      limitToLast(limit)
    );

    const snapshot = await get(dataRef);

    if (!snapshot.exists()) {
      console.log("No sensor data found.");
      return [];
    }

    const results: SensorDate[] = [];

    snapshot.forEach((child) => {
      // 1. Ambil timestamp dari KEY (detik), dan konversi ke milidetik untuk JS
      const timestampInSeconds = Number(child.key);
      const timestampInMillis = timestampInSeconds * 1000;
      const data: SensorValue = child.val();
      results.push(mapRawSensorSnapshot(timestampInMillis, data));
    });

    // 4. Balik urutan array agar data terbaru berada di indeks pertama
    const reversedResults = results.reverse(); // FIX: Array reversed
    return await withCalibration(sensorId, reversedResults, applyCalibration);

  } 
  catch (error) {
    console.error("Gagal mengambil data sensor:", error);
    // Melempar kembali error
    throw error;
  }
}

export interface ServerBatchCorrectResult {
  updatedCount: number;
  auditResult: LogCorrectionResult | null;
  auditError?: string | null;
}

export interface FullAuditDiffEntry {
  ts: number;
  f: string;
  raw: number | null;
  clean: number | null;
}

export interface BatchRecordQualityFlag {
  timestampInSeconds: number;
  status: string;
  qc_flag: 0 | 1 | 2 | 3;
}

export interface ServerBatchAuditInput {
  timestamp?: number;
  actionCategory?: SensorCorrectionAuditLog["actionCategory"];
  field: string;
  affectedFields?: string[];
  fieldCounts?: Record<string, number>;
  method: string;
  parameters?: Record<string, unknown>;
  range: SensorCorrectionAuditLog["range"];
  pointCount: number;
  totalCheckedCount?: number;
  statsSummary?: SensorCorrectionAuditLog["statsSummary"];
  sampleDiffs?: SensorCorrectionAuditLog["sampleDiffs"];
  fullDiffs?: FullAuditDiffEntry[];
  notes?: string;
}

async function postSensorBatchCorrect(
  payload: Record<string, unknown>
): Promise<{
  ok: boolean;
  updatedCount?: number;
  auditResult?: LogCorrectionResult | null;
  auditError?: string;
  error?: string;
}> {
  await auth.authStateReady();
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error("Autentikasi Admin diperlukan untuk memodifikasi data sensor.");
  }

  const idToken = await currentUser.getIdToken();
  const res = await fetch("/api/sensors/batch-correct", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(payload),
  });

  const json = (await res.json().catch(() => null)) as {
    ok?: boolean;
    updatedCount?: number;
    auditResult?: LogCorrectionResult | null;
    auditError?: string;
    error?: string;
    issues?: Array<{ path?: string; message?: string }>;
  } | null;

  if (!res.ok || !json?.ok) {
    const issueMsg =
      json?.issues && json.issues.length > 0
        ? ` (${json.issues[0].path ? `${json.issues[0].path}: ` : ""}${json.issues[0].message || ""})`
        : "";
    throw new Error((json?.error || `Permintaan ditolak server (HTTP ${res.status}).`) + issueMsg);
  }

  return {
    ok: true,
    updatedCount: json.updatedCount ?? 0,
    auditResult: json.auditResult ?? null,
    auditError: json.auditError,
  };
}

/**
 * Menghapus semua data sensor untuk sensorId tertentu melalui server API (/api/sensors/batch-correct).
 * @param sensorId - ID sensor yang datanya akan dihapus.
 */
export async function deleteSensorData(sensorId: string): Promise<void> {
  await postSensorBatchCorrect({
    mode: "delete_all",
    sensorId,
    confirmDeleteAll: true,
    invalidateCache: true,
  });
}

/**
 * Mengedit data sensor berdasarkan timestamp melalui server API (/api/sensors/batch-correct).
 * @param sensorId - ID sensor.
 * @param timestamp - Timestamp (milidetik) data yang akan diedit.
 * @param newData - Data baru yang akan diupdate (partial).
 */
export async function editSensorDataByTimestamp(
  sensorId: string,
  timestamp: number,
  newData: Partial<SensorValue>
): Promise<void> {
  const timestampInSeconds = Math.floor(timestamp / 1000);
  const cleanFields: Record<string, number | string> = {};
  for (const [k, v] of Object.entries(newData as Record<string, unknown>)) {
    if (typeof v === "number" && Number.isFinite(v)) {
      cleanFields[k] = v;
    } else if (typeof v === "string" && v.trim()) {
      cleanFields[k] = v.trim();
    }
  }
  if (Object.keys(cleanFields).length === 0) return;

  await postSensorBatchCorrect({
    mode: "edit_record",
    sensorId,
    timestampInSeconds,
    fields: cleanFields,
    invalidateCache: true,
  });
}

/**
 * Menghapus data sensor berdasarkan timestamp melalui server API (/api/sensors/batch-correct).
 * @param sensorId - ID sensor.
 * @param timestamp - Timestamp (milidetik) data yang akan dihapus.
 */
export async function deleteSensorDataByTimestamp(
  sensorId: string,
  timestamp: number
): Promise<void> {
  const timestampInSeconds = Math.floor(timestamp / 1000);
  await postSensorBatchCorrect({
    mode: "delete_record",
    sensorId,
    timestampInSeconds,
    invalidateCache: true,
  });
}

export interface BatchSensorFieldUpdate {
  timestampInSeconds: number;
  field: string;
  newValue: number | string;
}

export type {
  SensorCorrectionAuditLog,
  CorrectionActionCategory,
  VariableStatsSummary,
  AuditSampleDiff,
  LogCorrectionResult,
  FetchAuditLogsOptions,
} from "@/lib/correctionAuditFirestore";
export {
  logSensorCorrection,
  fetchSensorCorrectionLogs,
  updateSensorCorrectionReviewNote,
} from "@/lib/correctionAuditFirestore";

export interface GapImputedNodePayload {
  timestampInSeconds: number;
  fields: Record<string, number | string | boolean | undefined>;
}

/**
 * Menghapus nilai undefined dan angka non-finit (NaN/Infinity) secara rekursif sebelum menulis ke Firebase RTDB.
 */
function stripUndefinedForRtdb<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .map((item) => stripUndefinedForRtdb(item))
      .filter((item) => item !== undefined) as unknown as T;
  }
  if (value !== null && typeof value === "object") {
    const cleaned: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      if (typeof v === "number" && !Number.isFinite(v)) continue;
      const sanitized = stripUndefinedForRtdb(v);
      if (sanitized !== undefined) {
        cleaned[k] = sanitized;
      }
    }
    return cleaned as T;
  }
  if (typeof value === "number" && !Number.isFinite(value)) {
    return undefined as unknown as T;
  }
  return value;
}

/**
 * Melakukan pembaruan massal (batch update) secara aman melalui server API (/api/sensors/batch-correct)
 * dengan chunking otomatis, validasi fisika di server, pencatatan audit log terkoordinasi, & invalidasi cache.
 */
export async function batchUpdateSensorFields(
  sensorId: string,
  updates: BatchSensorFieldUpdate[],
  chunkSize: number = 250,
  options?: {
    auditLog?: ServerBatchAuditInput;
    recordFlags?: BatchRecordQualityFlag[];
  }
): Promise<ServerBatchCorrectResult> {
  if (!updates || updates.length === 0) {
    return { updatedCount: 0, auditResult: null, auditError: null };
  }
  const sanitizedUpdates = updates
    .filter(
      (item) =>
        Number.isFinite(item.timestampInSeconds) &&
        item.newValue !== undefined &&
        (typeof item.newValue !== "number" || Number.isFinite(item.newValue))
    )
    .map((item) => ({
      timestampInSeconds: Math.floor(item.timestampInSeconds),
      field: item.field,
      newValue: item.newValue,
    }));

  if (sanitizedUpdates.length === 0) {
    return { updatedCount: 0, auditResult: null, auditError: null };
  }

  const flagByTs = new Map<number, BatchRecordQualityFlag>();
  if (Array.isArray(options?.recordFlags)) {
    for (const rf of options!.recordFlags!) {
      if (Number.isFinite(rf.timestampInSeconds)) {
        flagByTs.set(Math.floor(rf.timestampInSeconds), {
          timestampInSeconds: Math.floor(rf.timestampInSeconds),
          status: rf.status,
          qc_flag: rf.qc_flag,
        });
      }
    }
  }
  const sentFlagTs = new Set<number>();

  const safeChunkSize = Math.min(350, Math.max(1, Math.floor(chunkSize)));
  let updatedCount = 0;
  let finalAuditResult: LogCorrectionResult | null = null;
  let finalAuditError: string | null = null;

  for (let i = 0; i < sanitizedUpdates.length; i += safeChunkSize) {
    const chunk = sanitizedUpdates.slice(i, i + safeChunkSize);
    const isLastChunk = i + safeChunkSize >= sanitizedUpdates.length;

    const chunkFlags: BatchRecordQualityFlag[] = [];
    for (const u of chunk) {
      if (!sentFlagTs.has(u.timestampInSeconds)) {
        const rf = flagByTs.get(u.timestampInSeconds);
        if (rf) {
          chunkFlags.push(rf);
          sentFlagTs.add(u.timestampInSeconds);
        }
      }
    }

    const resp = await postSensorBatchCorrect({
      mode: "field_updates",
      sensorId,
      updates: chunk,
      ...(chunkFlags.length > 0 ? { recordFlags: chunkFlags } : {}),
      invalidateCache: isLastChunk,
      ...(isLastChunk && options?.auditLog
        ? {
            auditLog: {
              ...options.auditLog,
              pointCount: sanitizedUpdates.length,
            },
          }
        : {}),
    });

    updatedCount += resp.updatedCount ?? chunk.length;
    if (isLastChunk) {
      finalAuditResult = resp.auditResult ?? null;
      finalAuditError = resp.auditError ?? null;
    }
  }

  return {
    updatedCount,
    auditResult: finalAuditResult,
    auditError: finalAuditError,
  };
}

/**
 * Menulis sekumpulan node hasil Gap Imputation melalui server API (/api/sensors/batch-correct)
 * dengan chunking otomatis, validasi fisika di server, pencatatan audit log terkoordinasi, & invalidasi cache.
 */
export async function batchWriteGapImputedNodes(
  sensorId: string,
  nodes: GapImputedNodePayload[],
  maxPathsPerChunk: number = 900,
  options?: { auditLog?: ServerBatchAuditInput }
): Promise<ServerBatchCorrectResult> {
  if (!nodes || nodes.length === 0) {
    return { updatedCount: 0, auditResult: null, auditError: null };
  }

  const sanitizedNodes: Array<{
    timestampInSeconds: number;
    fields: Record<string, number | string | boolean>;
  }> = [];

  for (const node of nodes) {
    if (!Number.isFinite(node.timestampInSeconds)) continue;
    const secKey = Math.floor(node.timestampInSeconds);
    const cleanFields = stripUndefinedForRtdb(node.fields);
    const entries = Object.entries(cleanFields).filter(
      ([, v]) => v !== undefined && (typeof v !== "number" || Number.isFinite(v))
    );
    if (entries.length === 0) continue;

    const cleanMap: Record<string, number | string | boolean> = {};
    for (const [k, v] of entries) {
      if (v !== undefined) {
        cleanMap[k] = v as number | string | boolean;
      }
    }
    sanitizedNodes.push({ timestampInSeconds: secKey, fields: cleanMap });
  }

  if (sanitizedNodes.length === 0) {
    return { updatedCount: 0, auditResult: null, auditError: null };
  }

  const safeMaxPaths = Math.min(1400, Math.max(50, Math.floor(maxPathsPerChunk)));
  const safeMaxNodes = 200;
  const chunks: Array<typeof sanitizedNodes> = [];
  let currentChunk: typeof sanitizedNodes = [];
  let currentPathCount = 0;

  for (const node of sanitizedNodes) {
    const fieldCount = Object.keys(node.fields).length;
    if (
      currentChunk.length > 0 &&
      (currentPathCount + fieldCount > safeMaxPaths || currentChunk.length >= safeMaxNodes)
    ) {
      chunks.push(currentChunk);
      currentChunk = [];
      currentPathCount = 0;
    }
    currentChunk.push(node);
    currentPathCount += fieldCount;
  }
  if (currentChunk.length > 0) {
    chunks.push(currentChunk);
  }

  let writtenNodeCount = 0;
  let finalAuditResult: LogCorrectionResult | null = null;
  let finalAuditError: string | null = null;

  for (let idx = 0; idx < chunks.length; idx++) {
    const chunk = chunks[idx];
    const isLastChunk = idx === chunks.length - 1;

    const resp = await postSensorBatchCorrect({
      mode: "gap_nodes",
      sensorId,
      nodes: chunk,
      invalidateCache: isLastChunk,
      ...(isLastChunk && options?.auditLog
        ? {
            auditLog: {
              ...options.auditLog,
              pointCount: sanitizedNodes.length,
            },
          }
        : {}),
    });

    writtenNodeCount += resp.updatedCount ?? chunk.length;
    if (isLastChunk) {
      finalAuditResult = resp.auditResult ?? null;
      finalAuditError = resp.auditError ?? null;
    }
  }

  return {
    updatedCount: writtenNodeCount,
    auditResult: finalAuditResult,
    auditError: finalAuditError,
  };
}
