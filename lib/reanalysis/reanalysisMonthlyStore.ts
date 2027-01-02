// lib/reanalysis/reanalysisMonthlyStore.ts
import { doc, getDoc } from "firebase/firestore";
import { db } from "@/lib/ConfigFirebase";
import type { ReferenceGuidePoint } from "@/app/api/weather/reference-guide/route";
import { fastFormatJakarta } from "@/lib/FetchingSensorData";
import { KEBUMEN_REANALYSIS_COORDS } from "@/lib/nodeRole";

export interface ERA5SqliteResponse {
  latitude: number;
  longitude: number;
  elevation: number;
  timezone: string;
  utc_offset_seconds?: number;
  sourceModel: string;
  isLocalSqlite: boolean;
  totalRecords: number;
  hourlyTimestamps?: number[];
  hourly: {
    time: string[];
    temperature_2m: (number | null)[];
    relative_humidity_2m: (number | null)[];
    dew_point_2m: (number | null)[];
    surface_pressure: (number | null)[];
    pressure_msl: (number | null)[];
    rain: (number | null)[];
    precipitation: (number | null)[];
    wind_speed_10m: (number | null)[];
    wind_gusts_10m: (number | null)[];
    wind_direction_10m: (number | null)[];
    shortwave_radiation: (number | null)[];
    cloud_cover: (number | null)[];
    soil_temperature_0_to_7cm: (number | null)[];
    soil_moisture_0_to_7cm: (number | null)[];
  };
}

import {
  REANALYSIS_MONTHLY_COLLECTION,
  type ReanalysisMonthlyDocument,
  type ReanalysisCatalogDocument,
  type Reanalysis30mPoint,
  listUtcMonthsInRange,
  parseMonthlyDocPoints,
} from "@/lib/reanalysis/reanalysisMonthlyParser";

export {
  REANALYSIS_MONTHLY_COLLECTION,
  type ReanalysisMonthlyDocument,
  type ReanalysisCatalogDocument,
  type Reanalysis30mPoint,
  listUtcMonthsInRange,
  parseMonthlyDocPoints,
};

const MAX_MONTH_CACHE = 48;
const CURRENT_MONTH_TTL_MS = 15 * 60 * 1000; // 15 menit untuk bulan berjalan
const HISTORICAL_MONTH_TTL_MS = 24 * 60 * 60 * 1000; // 24 jam untuk bulan lampau

const monthCache = new Map<string, { fetchedAt: number; doc: ReanalysisMonthlyDocument | null }>();
const inFlightMonths = new Map<string, Promise<ReanalysisMonthlyDocument | null>>();

let catalogCache: { fetchedAt: number; doc: ReanalysisCatalogDocument | null } | null = null;

function getCurrentUtcMonthStr(): string {
  return new Date().toISOString().slice(0, 7);
}

function getRecentMutableMonthFloor(): string {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 7); // Bulan lalu + bulan berjalan (untuk jeda sinkron ERA5/IMERG ~5 hari)
}

export function clearReanalysisMonthlyCache(): void {
  monthCache.clear();
  catalogCache = null;
}

// Parsers and date-range month enumerators imported from reanalysisMonthlyParser.ts

export async function fetchReanalysisCatalog(forceRefresh = false): Promise<ReanalysisCatalogDocument | null> {
  const now = Date.now();
  if (!forceRefresh && catalogCache && now - catalogCache.fetchedAt < CURRENT_MONTH_TTL_MS) {
    return catalogCache.doc;
  }
  try {
    const snap = await getDoc(doc(db, REANALYSIS_MONTHLY_COLLECTION, "_catalog"));
    const data = snap.exists() ? (snap.data() as ReanalysisCatalogDocument) : null;
    catalogCache = { fetchedAt: now, doc: data };
    return data;
  } catch (err) {
    console.warn("[ReanalysisMonthlyStore] Gagal memuat _catalog:", err);
    return null;
  }
}

export async function fetchReanalysisMonthDoc(
  monthStr: string,
  forceRefresh: boolean | "recent" = false
): Promise<ReanalysisMonthlyDocument | null> {
  const now = Date.now();
  const isCurrentOrRecent = monthStr >= getRecentMutableMonthFloor();
  const ttl = isCurrentOrRecent ? CURRENT_MONTH_TTL_MS : HISTORICAL_MONTH_TTL_MS;
  const shouldBypassCache =
    forceRefresh === true || (forceRefresh === "recent" && isCurrentOrRecent);

  if (!shouldBypassCache) {
    const cached = monthCache.get(monthStr);
    if (cached && now - cached.fetchedAt < ttl) {
      return cached.doc;
    }
    const existingFlight = inFlightMonths.get(monthStr);
    if (existingFlight) {
      return existingFlight;
    }
  }

  const promise = (async (): Promise<ReanalysisMonthlyDocument | null> => {
    try {
      const snap = await getDoc(doc(db, REANALYSIS_MONTHLY_COLLECTION, monthStr));
      const data = snap.exists() ? (snap.data() as ReanalysisMonthlyDocument) : null;
      if (monthCache.size >= MAX_MONTH_CACHE) {
        const oldestKey = monthCache.keys().next().value;
        if (oldestKey) monthCache.delete(oldestKey);
      }
      monthCache.set(monthStr, { fetchedAt: Date.now(), doc: data });
      return data;
    } catch (err) {
      console.warn(`[ReanalysisMonthlyStore] Gagal memuat dokumen ${monthStr}:`, err);
      return null;
    } finally {
      inFlightMonths.delete(monthStr);
    }
  })();

  inFlightMonths.set(monthStr, promise);
  return promise;
}

// parseMonthlyDocPoints imported from reanalysisMonthlyParser.ts

/**
 * Memuat deret waktu reanalisis beresolusi 30 menit untuk validator Koreksi Data & Imputasi.
 */
export async function fetchReanalysis30mRangeFromFirestore(
  startMs: number,
  endMs: number,
  forceRefresh: boolean | "recent" = false
): Promise<{ points: ReferenceGuidePoint[]; sourceLabel: string }> {
  const months = listUtcMonthsInRange(startMs, endMs);
  if (months.length === 0) {
    return { points: [], sourceLabel: "Firestore Reanalisis (reanalysis_monthly)" };
  }

  const startSec = Math.floor(startMs / 1000);
  const endSec = Math.floor(endMs / 1000);
  const docs = await Promise.all(months.map((m) => fetchReanalysisMonthDoc(m, forceRefresh)));

  const merged: Reanalysis30mPoint[] = [];
  let sourceLabel = "Reanalisis Kebumen (GEE ERA5-Land + GPM IMERG V07 · EQM)";
  for (const d of docs) {
    if (!d) continue;
    if (d.source) sourceLabel = d.source;
    merged.push(...parseMonthlyDocPoints(d, startSec, endSec));
  }
  merged.sort((a, b) => a.tsSec - b.tsSec);

  const points: ReferenceGuidePoint[] = merged.map((pt) => {
    const { timeFormatted, dateFormatted } = fastFormatJakarta(pt.tsMs);
    return {
      timestamp: pt.tsMs,
      timeFormatted,
      dateFormatted,
      temperature: Number(pt.temperature.toFixed(2)),
      humidity: Number(pt.humidity.toFixed(1)),
      pressure: Number(pt.pressure.toFixed(2)),
      dew: Number(pt.dewPoint.toFixed(2)),
      rainfall: Number(pt.rainfall.toFixed(2)),
      rainrate: Number(pt.rainrate.toFixed(2)),
      windSpeed: Number(pt.windSpeed.toFixed(2)),
      lux: Number((pt.solarRadiation * 115.0).toFixed(1)),
    };
  });

  return { points, sourceLabel };
}

function toWibHourString(tsMs: number): string {
  const d = new Date(tsMs + 7 * 3600 * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  const hh = String(d.getUTCHours()).padStart(2, "0");
  return `${y}-${m}-${day}T${hh}:00`;
}

/**
 * Mengagregasi data 30 menit dari koleksi `reanalysis_monthly` menjadi seri per-jam
 * yang kompatibel 100% dengan skema `ERA5SqliteResponse` pada `/api/reanalysis/data`.
 */
export async function fetchReanalysisHourlyForValidation(
  startDate: string, // YYYY-MM-DD (WIB)
  endDate: string,   // YYYY-MM-DD (WIB)
  targetLat: number = KEBUMEN_REANALYSIS_COORDS.lat,
  targetLng: number = KEBUMEN_REANALYSIS_COORDS.lng,
  forceRefresh: boolean | "recent" = false
): Promise<(ERA5SqliteResponse & { hourlyTimestamps?: number[] }) | null> {
  const startMs = Date.parse(`${startDate}T00:00:00+07:00`);
  const endMs = Date.parse(`${endDate}T23:59:59+07:00`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    return null;
  }

  const months = listUtcMonthsInRange(startMs, endMs);
  if (months.length === 0) return null;

  const startSec = Math.floor(startMs / 1000);
  const endSec = Math.floor(endMs / 1000);
  const docs = await Promise.all(months.map((m) => fetchReanalysisMonthDoc(m, forceRefresh)));

  const raw30m: Reanalysis30mPoint[] = [];
  let sourceName = "Reanalisis Kebumen (Firestore: GEE ERA5-Land + GPM IMERG EQM)";
  for (const d of docs) {
    if (!d) continue;
    if (d.source) sourceName = `Firestore Reanalisis (${d.source})`;
    raw30m.push(...parseMonthlyDocPoints(d, startSec, endSec));
  }

  if (raw30m.length === 0) {
    return null;
  }

  raw30m.sort((a, b) => a.tsSec - b.tsSec);

  type HourBucket = {
    count: number;
    tempSum: number;
    humSum: number;
    dewSum: number;
    pressSum: number;
    rainMm: number;
    wsSum: number;
    wsMax: number;
    uSum: number;
    vSum: number;
    radSum: number;
  };

  const buckets = new Map<number, HourBucket>();

  for (const pt of raw30m) {
    const hourMs = Math.floor(pt.tsMs / 3600000) * 3600000;
    let b = buckets.get(hourMs);
    if (!b) {
      b = {
        count: 0,
        tempSum: 0,
        humSum: 0,
        dewSum: 0,
        pressSum: 0,
        rainMm: 0,
        wsSum: 0,
        wsMax: 0,
        uSum: 0,
        vSum: 0,
        radSum: 0,
      };
      buckets.set(hourMs, b);
    }
    b.count += 1;
    b.tempSum += pt.temperature;
    b.humSum += pt.humidity;
    b.dewSum += pt.dewPoint;
    b.pressSum += pt.pressure;
    // Step 30 menit: integrasi rainrate (mm/h) * 0.5h = mm per 30-menit
    b.rainMm += Math.max(0, pt.rainrate) * 0.5;
    b.wsSum += pt.windSpeed;
    if (pt.windSpeed > b.wsMax) b.wsMax = pt.windSpeed;
    const rad = (pt.windDirection * Math.PI) / 180;
    b.uSum += Math.sin(rad);
    b.vSum += Math.cos(rad);
    b.radSum += pt.solarRadiation;
  }

  const sortedHours = Array.from(buckets.keys()).sort((a, b) => a - b);

  const times: string[] = [];
  const hourlyTimestamps: number[] = [];
  const temp: (number | null)[] = [];
  const hum: (number | null)[] = [];
  const dew: (number | null)[] = [];
  const press: (number | null)[] = [];
  const pressMsl: (number | null)[] = [];
  const rainArr: (number | null)[] = [];
  const ws: (number | null)[] = [];
  const wg: (number | null)[] = [];
  const wd: (number | null)[] = [];
  const radArr: (number | null)[] = [];
  const cloud: (number | null)[] = [];
  const soilT: (number | null)[] = [];
  const soilM: (number | null)[] = [];

  for (const hourMs of sortedHours) {
    const b = buckets.get(hourMs)!;
    const n = Math.max(1, b.count);
    let deg = (Math.atan2(b.uSum / n, b.vSum / n) * 180) / Math.PI;
    if (deg < 0) deg += 360;

    times.push(toWibHourString(hourMs));
    hourlyTimestamps.push(hourMs);
    temp.push(Number((b.tempSum / n).toFixed(2)));
    hum.push(Number((b.humSum / n).toFixed(1)));
    dew.push(Number((b.dewSum / n).toFixed(2)));
    const pVal = Number((b.pressSum / n).toFixed(1));
    press.push(pVal);
    pressMsl.push(pVal);
    rainArr.push(Number(b.rainMm.toFixed(2)));
    ws.push(Number((b.wsSum / n).toFixed(2)));
    wg.push(Number(b.wsMax.toFixed(2)));
    wd.push(Math.round(deg) % 360);
    radArr.push(Number((b.radSum / n).toFixed(1)));
    cloud.push(null);
    soilT.push(null);
    soilM.push(null);
  }

  return {
    latitude: targetLat,
    longitude: targetLng,
    elevation: 23,
    timezone: "Asia/Jakarta",
    sourceModel: sourceName,
    isLocalSqlite: false,
    totalRecords: sortedHours.length,
    hourlyTimestamps,
    hourly: {
      time: times,
      temperature_2m: temp,
      relative_humidity_2m: hum,
      dew_point_2m: dew,
      surface_pressure: press,
      pressure_msl: pressMsl,
      rain: rainArr,
      precipitation: rainArr,
      wind_speed_10m: ws,
      wind_gusts_10m: wg,
      wind_direction_10m: wd,
      shortwave_radiation: radArr,
      cloud_cover: cloud,
      soil_temperature_0_to_7cm: soilT,
      soil_moisture_0_to_7cm: soilM,
    },
  };
}
