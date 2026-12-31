// lib/climate-drivers/liveClimateFetcher.ts
import { getCache } from "@vercel/functions";
import { getRuntimeCached } from "@/lib/server/vercelCache";
import {
  EnsoData,
  MjoData,
  IodData,
  ClimateDriversSummary,
  ClimateSourceStatus,
  EnsoStatusType,
} from "./types";
import {
  SCIENTIFIC_PRODUCTS,
  MJO_PHASE_TIMELINE_BASE,
  getEnsoCategory,
  buildEnsoInterpretation,
  buildIodInterpretation,
  buildMjoInterpretation,
  createUnavailableEnsoData,
  createUnavailableIodData,
  createUnavailableMjoData,
} from "./climateData";

/**
 * Backend-only external data source URLs (HTTPS-first, never exposed in UI copy).
 */
const EXTERNAL_URLS = {
  ENSO_ONI: "https://www.cpc.ncep.noaa.gov/data/indices/oni.ascii.txt",
  ENSO_SSTOI: "https://www.cpc.ncep.noaa.gov/data/indices/sstoi.indices",
  ENSO_SOI: "https://www.cpc.ncep.noaa.gov/data/indices/soi",
  ENSO_WKSST: "https://www.cpc.ncep.noaa.gov/data/indices/wksst9120.for",
  ENSO_BACKUP_NINA34_ANOM: "https://psl.noaa.gov/data/correlation/nina34.anom.data",
  ENSO_BACKUP_SOI: "https://psl.noaa.gov/data/correlation/soi.data",

  IOD_PSL_DMI_PRIMARY: "https://psl.noaa.gov/data/timeseries/month/data/dmi.had.long.data",
  IOD_PSL_DMI_MIRROR: "https://psl.noaa.gov/gcos_wgsp/Timeseries/Data/dmi.had.long.data",
  IOD_PSL_WTIO_PRIMARY: "https://psl.noaa.gov/data/timeseries/month/data/dmiwest.had.long.data",
  IOD_PSL_WTIO_MIRROR: "https://psl.noaa.gov/gcos_wgsp/Timeseries/Data/dmiwest.had.long.data",
  IOD_PSL_SETIO_PRIMARY: "https://psl.noaa.gov/data/timeseries/month/data/dmieast.had.long.data",
  IOD_PSL_SETIO_MIRROR: "https://psl.noaa.gov/gcos_wgsp/Timeseries/Data/dmieast.had.long.data",
  IOD_WEEKLY_PRIMARY: "https://www.bom.gov.au/clim_data/IDCK000072/iod_1.txt",

  MJO_RMM_PRIMARY: "https://www.bom.gov.au/clim_data/IDCKGEM000/rmm.74toRealtime.txt",
  MJO_OMI_BACKUP: "https://psl.noaa.gov/mjo/mjoindex/omi.1x.txt",
} as const;

const DEFAULT_UA = "MeteoSense-Dashboard/2.2 (+https://meteo.jeris.web.id)";
const BROWSER_COMPAT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const IS_VERCEL = process.env.VERCEL === "1";
const TTL_ENSO_SEC = 3600; // 1h
const TTL_IOD_SEC = 3600; // 1h
const TTL_MJO_SEC = 6 * 3600; // 6h
const TTL_STALE_BACKUP_SEC = 7 * 24 * 3600; // 7 days last-known-good fallback
export const MAX_MJO_HISTORY_DAYS = 1825; // 5 years max retained in compact cache

const MONTH_NAMES_ID = [
  "Jan", "Feb", "Mar", "Apr", "Mei", "Jun",
  "Jul", "Agu", "Sep", "Okt", "Nov", "Des",
];

const SEASON_TO_CENTER_MONTH: Record<string, number> = {
  DJF: 1, JFM: 2, FMA: 3, MAM: 4,
  AMJ: 5, MJJ: 6, JJA: 7, JAS: 8,
  ASO: 9, SON: 10, OND: 11, NDJ: 12,
};

const MONTH_ABBR_EN: Record<string, number> = {
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6,
  JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12,
};

/**
 * Verified 1991-2020 12-month SST normal (°C) per Niño region
 * (used only when live sstoi.indices 30-year baseline cannot be derived dynamically).
 */
export const DEFAULT_NINO_CLIMATOLOGY_1991_2020: Record<
  "nino12" | "nino3" | "nino4" | "nino34",
  number[]
> = {
  nino12: [24.52, 26.1, 26.6, 25.73, 24.61, 23.18, 21.83, 20.86, 20.58, 20.87, 21.62, 22.84],
  nino3: [25.67, 26.38, 27.16, 27.57, 27.21, 26.64, 25.87, 25.22, 25.01, 25.09, 25.2, 25.27],
  nino4: [28.22, 28.1, 28.23, 28.51, 28.79, 28.84, 28.79, 28.69, 28.68, 28.68, 28.67, 28.45],
  nino34: [26.56, 26.73, 27.23, 27.81, 27.88, 27.71, 27.3, 26.9, 26.76, 26.77, 26.82, 26.64],
};

// Local in-memory stale backup mirror for non-Vercel dev
const localStaleStore = new Map<string, { value: unknown; savedAt: number }>();

async function saveStaleSnapshot<T>(key: string, value: T): Promise<void> {
  localStaleStore.set(key, { value, savedAt: Date.now() });
  if (IS_VERCEL) {
    try {
      const cache = getCache({ namespace: "meteo" });
      await cache.set(key, value, { ttl: TTL_STALE_BACKUP_SEC, tags: ["climate-stale"] });
    } catch {
      // Non-fatal
    }
  }
}

async function readStaleSnapshot<T>(key: string): Promise<T | null> {
  if (IS_VERCEL) {
    try {
      const cache = getCache({ namespace: "meteo" });
      const val = (await cache.get(key)) as T | null;
      if (val !== null && val !== undefined) return val;
    } catch {
      // Fall through to local
    }
  }
  const local = localStaleStore.get(key);
  if (local && Date.now() - local.savedAt < TTL_STALE_BACKUP_SEC * 1000) {
    return local.value as T;
  }
  return null;
}

export interface FetchTextOptions {
  timeoutMs?: number;
  retries?: number;
  browserUa?: boolean;
  rangeHeader?: string;
}

export async function fetchTextWithRetry(
  url: string,
  options: FetchTextOptions = {}
): Promise<string> {
  const { timeoutMs = 9000, retries = 2, browserUa = false, rangeHeader } = options;
  let lastError: Error | null = null;

  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      const headers: Record<string, string> = {
        "User-Agent": browserUa ? BROWSER_COMPAT_UA : DEFAULT_UA,
        Accept: "text/plain, text/ascii, */*",
      };
      if (rangeHeader) {
        headers.Range = rangeHeader;
      }

      const res = await fetch(url, {
        cache: "no-store",
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (res.ok || res.status === 206) {
        return await res.text();
      }
      throw new Error(`HTTP ${res.status}`);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt < retries - 1) {
        await new Promise((r) => setTimeout(r, 600 * Math.pow(2, attempt)));
      }
    }
  }

  throw lastError || new Error("Upstream fetch failed");
}

function roundTo(value: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

function parseFiniteFloat(raw: string | undefined, sentinelAbs = 90): number | null {
  if (!raw) return null;
  const n = Number.parseFloat(raw.trim());
  if (!Number.isFinite(n) || Math.abs(n) >= sentinelAbs) return null;
  return roundTo(n, 3);
}

function formatDateId(year: number, month: number, day?: number): string {
  const mName = MONTH_NAMES_ID[month - 1] || String(month);
  return day ? `${day} ${mName} ${year}` : `${mName} ${year}`;
}

/**
 * Parses standard monthly matrix text format (YEAR m1 m2 ... m12).
 */
function parseMonthlyMatrixText(
  text: string,
  sentinelAbs = 50
): Array<{ year: number; month: number; ym: string; value: number }> {
  const rows: Array<{ year: number; month: number; ym: string; value: number }> = [];
  const lines = text.split(/\r?\n/);

  for (const line of lines) {
    if (!/^\s*\d{4}\s+/.test(line)) continue;
    const trimmed = line.trim();
    const yearMatch = trimmed.match(/^(\d{4})\s+(.*)$/);
    if (!yearMatch) continue;
    const year = Number.parseInt(yearMatch[1], 10);
    if (!Number.isFinite(year) || year < 1850 || year > 2100) continue;

    // Extract floats even when negative sentinels like -999.9 are glued together
    const tokens = yearMatch[2].match(/-?\d+(?:\.\d+)?/g) || [];
    if (tokens.length < 12) continue;

    for (let m = 0; m < 12; m++) {
      const val = Number.parseFloat(tokens[m]);
      if (Number.isFinite(val) && Math.abs(val) < sentinelAbs) {
        rows.push({
          year,
          month: m + 1,
          ym: `${year}-${String(m + 1).padStart(2, "0")}`,
          value: roundTo(val, 3),
        });
      }
    }
  }

  return rows;
}

/**
 * Computes MJO Wheeler-Hendon phase (1..8) from (rmm1, rmm2).
 */
function computeMjoPhase(rmm1: number, rmm2: number): number {
  // Angle in (-pi, pi] measured counterclockwise from +rmm1 axis
  // Standard Wheeler-Hendon octants:
  // Phase 1: [-180, -135), Phase 2: [-135, -90), Phase 3: [-90, -45), Phase 4: [-45, 0)
  // Phase 5: [0, 45), Phase 6: [45, 90), Phase 7: [90, 135), Phase 8: [135, 180]
  const deg = (Math.atan2(rmm2, rmm1) * 180) / Math.PI;
  const shifted = deg + 180; // [0, 360]
  const idx = Math.floor(shifted / 45) % 8;
  return idx + 1;
}

// ============================================================================
// CANONICAL DATA SHAPES (STORED IN COMPACT RUNTIME CACHE)
// ============================================================================

export interface EnsoHistoryRecord {
  dateStr: string;
  year: number;
  month: number;
  day?: number;
  nino12: number | null;
  nino3: number | null;
  nino34: number | null;
  nino4: number | null;
  oni: number | null;
  soi: number | null;
  sst?: number | null;
  anomaly?: number | null;
  status: string;
}

export interface CanonicalEnsoBundle {
  enso: EnsoData;
  history: EnsoHistoryRecord[];
  climatology1991_2020: Record<"nino12" | "nino3" | "nino4" | "nino34", number[]>;
  fetchedAtIso: string;
}

export interface IodHistoryRecord {
  dateStr: string;
  year: number;
  month: number;
  day: number;
  dmi: number | null;
  status: string;
}

export interface CanonicalIodBundle {
  iod: IodData;
  history: IodHistoryRecord[];
  latestWtioAnomaly: number | null;
  latestSetioAnomaly: number | null;
  fetchedAtIso: string;
}

export interface MjoHistoryRecord {
  date: string;
  year: number;
  month: number;
  day: number;
  rmm1: number | null;
  rmm2: number | null;
  phase: number | null;
  amplitude: number | null;
  status: string;
}

export interface CanonicalMjoBundle {
  mjo: MjoData;
  /** Compact 5-year daily history (max 1,825 rows), ordered chronologically ascending */
  historyAsc: MjoHistoryRecord[];
  rawBytesBeforeTrim: number;
  fetchedAtIso: string;
}

// ============================================================================
// 1. CANONICAL ENSO FETCHER (SINGLE SOURCE OF TRUTH)
// ============================================================================

async function buildLiveEnsoBundle(): Promise<CanonicalEnsoBundle | null> {
  const [oniRes, sstoiRes, soiRes, wksstRes] = await Promise.allSettled([
    fetchTextWithRetry(EXTERNAL_URLS.ENSO_ONI, { timeoutMs: 9000, retries: 2 }),
    fetchTextWithRetry(EXTERNAL_URLS.ENSO_SSTOI, { timeoutMs: 9000, retries: 2 }),
    fetchTextWithRetry(EXTERNAL_URLS.ENSO_SOI, { timeoutMs: 9000, retries: 2 }),
    fetchTextWithRetry(EXTERNAL_URLS.ENSO_WKSST, { timeoutMs: 9000, retries: 2 }),
  ]);

  let isFallback = false;

  // A. Parse 3-month running mean ONI
  const oniByYm = new Map<string, number>();
  const allOniSeasons: Array<{ date: string; ym: string; oni: number; anomaly: number }> = [];
  if (oniRes.status === "fulfilled") {
    const lines = oniRes.value.split(/\r?\n/);
    for (const line of lines) {
      if (!/^\s*[A-Z]{3}\s+\d{4}\s+/.test(line)) continue;
      const p = line.trim().split(/\s+/);
      const season = p[0];
      const year = Number.parseInt(p[1], 10);
      const anom = parseFiniteFloat(p[3], 50);
      const centerMonth = SEASON_TO_CENTER_MONTH[season];
      if (!Number.isFinite(year) || !centerMonth || anom === null) continue;
      const ym = `${year}-${String(centerMonth).padStart(2, "0")}`;
      oniByYm.set(ym, anom);
      allOniSeasons.push({ date: `${year} ${season}`, ym, oni: anom, anomaly: anom });
    }
  }

  // B. Parse SOI (with secondary backup)
  const soiByYm = new Map<string, number>();
  let soiRows: Array<{ year: number; month: number; ym: string; value: number }> = [];
  if (soiRes.status === "fulfilled") {
    soiRows = parseMonthlyMatrixText(soiRes.value, 50);
  }
  if (soiRows.length === 0) {
    try {
      const backupSoiText = await fetchTextWithRetry(EXTERNAL_URLS.ENSO_BACKUP_SOI, {
        timeoutMs: 8000,
        retries: 1,
      });
      soiRows = parseMonthlyMatrixText(backupSoiText, 50);
      if (soiRows.length > 0) isFallback = true;
    } catch {
      // Optional
    }
  }
  for (const row of soiRows) {
    soiByYm.set(row.ym, row.value);
  }

  // C. Parse monthly SSTOI (all 4 Niño regions + 1991-2020 12-month SST climatology)
  const monthlyRecords: EnsoHistoryRecord[] = [];
  const climSums = {
    nino12: Array(12).fill(0),
    nino3: Array(12).fill(0),
    nino4: Array(12).fill(0),
    nino34: Array(12).fill(0),
  };
  const climCounts = Array(12).fill(0);

  if (sstoiRes.status === "fulfilled") {
    const lines = sstoiRes.value.split(/\r?\n/);
    for (const line of lines) {
      if (!/^\s*\d{4}\s+\d{1,2}\s+/.test(line)) continue;
      const p = line.trim().split(/\s+/);
      const year = Number.parseInt(p[0], 10);
      const month = Number.parseInt(p[1], 10);
      if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) continue;

      const sst12 = parseFiniteFloat(p[2], 90);
      const nino12 = parseFiniteFloat(p[3], 50);
      const sst3 = parseFiniteFloat(p[4], 90);
      const nino3 = parseFiniteFloat(p[5], 50);
      const sst4 = parseFiniteFloat(p[6], 90);
      const nino4 = parseFiniteFloat(p[7], 50);
      const sst34 = parseFiniteFloat(p[8], 90);
      const nino34 = parseFiniteFloat(p[9], 50);

      if (
        year >= 1991 &&
        year <= 2020 &&
        sst12 !== null &&
        nino12 !== null &&
        sst3 !== null &&
        nino3 !== null &&
        sst4 !== null &&
        nino4 !== null &&
        sst34 !== null &&
        nino34 !== null
      ) {
        const mIdx = month - 1;
        climSums.nino12[mIdx] += sst12 - nino12;
        climSums.nino3[mIdx] += sst3 - nino3;
        climSums.nino4[mIdx] += sst4 - nino4;
        climSums.nino34[mIdx] += sst34 - nino34;
        climCounts[mIdx] += 1;
      }

      const ym = `${year}-${String(month).padStart(2, "0")}`;
      const oni = oniByYm.get(ym) ?? null;
      const soi = soiByYm.get(ym) ?? null;
      const categorySource = oni ?? nino34;
      const status = categorySource !== null ? getEnsoCategory(categorySource) : "Tidak Tersedia";

      monthlyRecords.push({
        dateStr: ym,
        year,
        month,
        nino12,
        nino3,
        nino34,
        nino4,
        oni,
        soi,
        sst: sst34,
        anomaly: nino34,
        status,
      });
    }
  }

  // Backup monthly Niño 3.4 anomaly if primary sstoi.indices failed
  if (monthlyRecords.length === 0) {
    try {
      const backupText = await fetchTextWithRetry(EXTERNAL_URLS.ENSO_BACKUP_NINA34_ANOM, {
        timeoutMs: 8000,
        retries: 1,
      });
      const backupRows = parseMonthlyMatrixText(backupText, 50);
      for (const row of backupRows) {
        const oni = oniByYm.get(row.ym) ?? null;
        const soi = soiByYm.get(row.ym) ?? null;
        const status = getEnsoCategory(oni ?? row.value);
        monthlyRecords.push({
          dateStr: row.ym,
          year: row.year,
          month: row.month,
          nino12: null,
          nino3: null,
          nino34: row.value,
          nino4: null,
          oni,
          soi,
          anomaly: row.value,
          status,
        });
      }
      if (monthlyRecords.length > 0) isFallback = true;
    } catch {
      // Fall through
    }
  }

  // D. Parse weekly SST updates (wksst9120.for) for freshest current anomalies
  // Column order: Nino1+2 (SST, SSTA), Nino3 (SST, SSTA), Nino34 (SST, SSTA), Nino4 (SST, SSTA)
  let latestWeekly: {
    dateStr: string;
    year: number;
    month: number;
    day: number;
    nino12: number;
    nino3: number;
    nino34: number;
    nino4: number;
  } | null = null;

  if (wksstRes.status === "fulfilled") {
    const lines = wksstRes.value.split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i--) {
      const match = lines[i].match(/^\s*(\d{2})([A-Z]{3})(\d{4})\s+(.+)$/);
      if (!match) continue;
      const day = Number.parseInt(match[1], 10);
      const month = MONTH_ABBR_EN[match[2]];
      const year = Number.parseInt(match[3], 10);
      const nums = (match[4].match(/-?\d+\.\d+/g) || []).map((v) => Number.parseFloat(v));
      if (!month || nums.length < 8) continue;
      latestWeekly = {
        dateStr: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
        year,
        month,
        day,
        nino12: roundTo(nums[1], 2),
        nino3: roundTo(nums[3], 2),
        nino34: roundTo(nums[5], 2),
        nino4: roundTo(nums[7], 2),
      };
      break;
    }
  }

  if (monthlyRecords.length === 0 && allOniSeasons.length === 0 && !latestWeekly) {
    return null;
  }

  // Compute dynamic 1991-2020 climatology if complete, else fallback to verified constant
  const hasFullClim = climCounts.every((c) => c >= 25);
  const climatology1991_2020: Record<"nino12" | "nino3" | "nino4" | "nino34", number[]> = hasFullClim
    ? {
        nino12: climSums.nino12.map((s, i) => roundTo(s / climCounts[i], 2)),
        nino3: climSums.nino3.map((s, i) => roundTo(s / climCounts[i], 2)),
        nino4: climSums.nino4.map((s, i) => roundTo(s / climCounts[i], 2)),
        nino34: climSums.nino34.map((s, i) => roundTo(s / climCounts[i], 2)),
      }
    : DEFAULT_NINO_CLIMATOLOGY_1991_2020;

  const recent24Monthly = monthlyRecords.slice(-24);
  const lastMonthly = monthlyRecords[monthlyRecords.length - 1] ?? null;
  const recent24Oni = allOniSeasons.slice(-24).map(({ date, oni, anomaly }) => ({ date, oni, anomaly }));
  const lastOni = allOniSeasons[allOniSeasons.length - 1] ?? null;
  const recent24Soi = soiRows.slice(-24).map(({ ym, value }) => ({ date: ym, value }));
  const lastSoi = soiRows[soiRows.length - 1] ?? null;

  const nino12 = latestWeekly?.nino12 ?? lastMonthly?.nino12 ?? null;
  const nino3 = latestWeekly?.nino3 ?? lastMonthly?.nino3 ?? null;
  const nino34 = latestWeekly?.nino34 ?? lastMonthly?.nino34 ?? null;
  const nino4 = latestWeekly?.nino4 ?? lastMonthly?.nino4 ?? null;
  const latestOni = lastOni?.oni ?? null;
  const latestSoi = lastSoi?.value ?? null;

  const statusMetric = nino34 ?? latestOni;
  const status: EnsoStatusType =
    statusMetric !== null ? (getEnsoCategory(statusMetric) as EnsoStatusType) : "Tidak Tersedia";

  const dataPeriod = latestWeekly
    ? `${latestWeekly.dateStr} (SST Mingguan)`
    : lastMonthly
    ? `${lastMonthly.dateStr} (Bulanan)`
    : lastOni?.date ?? "—";

  const lastUpdated = latestWeekly
    ? formatDateId(latestWeekly.year, latestWeekly.month, latestWeekly.day)
    : lastMonthly
    ? formatDateId(lastMonthly.year, lastMonthly.month)
    : lastOni?.date ?? "—";

  const fmtSigned = (v: number | null) =>
    v === null ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(2)}°C`;

  const summary = `Pemantauan anomali SST 4 wilayah Pasifik Ekuator mencatat Niño 1+2 (${fmtSigned(nino12)}), Niño 3 (${fmtSigned(nino3)}), Niño 3.4 (${fmtSigned(nino34)}), dan Niño 4 (${fmtSigned(nino4)})${latestOni !== null ? ` dengan indeks ONI 3-bulanan ${fmtSigned(latestOni)}` : ""}. Status ENSO saat ini: ${status}.`;

  const currentAssessment = `Indeks Niño 3.4 terkini tercatat ${fmtSigned(nino34)}${latestOni !== null ? ` dan indeks ONI rata-rata 3 bulan berada di ${fmtSigned(latestOni)}` : ""}${latestSoi !== null ? ` (SOI: ${latestSoi >= 0 ? "+" : ""}${latestSoi.toFixed(1)})` : ""}, yang mengonfirmasi kondisi ${status}.`;

  const enso: EnsoData = {
    sourceStatus: "live",
    isFallback,
    lastUpdated,
    dataPeriod,
    cacheLayer: "origin",
    sourceNote: isFallback
      ? "Sebagian parameter diambil dari seri bulanan cadangan karena umpan primer sebagian tidak merespons."
      : "Observasi SST mingguan/bulanan, indeks ONI 3-bulanan, dan SOI operasional terkini.",
    status,
    oni: latestOni,
    nino12,
    nino3,
    nino34,
    nino4,
    soi: latestSoi,
    dataSource: SCIENTIFIC_PRODUCTS.ENSO.name,
    sourceUrl: "",
    summary,
    historicalOni: recent24Oni,
    historicalNino12: recent24Monthly
      .filter((r) => r.nino12 !== null)
      .map((r) => ({ date: r.dateStr, value: r.nino12 as number })),
    historicalNino3: recent24Monthly
      .filter((r) => r.nino3 !== null)
      .map((r) => ({ date: r.dateStr, value: r.nino3 as number })),
    historicalNino34: recent24Monthly
      .filter((r) => r.nino34 !== null)
      .map((r) => ({ date: r.dateStr, value: r.nino34 as number })),
    historicalNino4: recent24Monthly
      .filter((r) => r.nino4 !== null)
      .map((r) => ({ date: r.dateStr, value: r.nino4 as number })),
    historicalSoi: recent24Soi,
    interpretation: buildEnsoInterpretation(currentAssessment),
  };

  return {
    enso,
    history: monthlyRecords,
    climatology1991_2020,
    fetchedAtIso: new Date().toISOString(),
  };
}

export async function fetchCanonicalEnso(forceRefresh = false): Promise<CanonicalEnsoBundle> {
  const staleKey = "climate:stale:enso:v2";
  try {
    const { value, layer } = await getRuntimeCached<CanonicalEnsoBundle | null>(
      "climate:enso:canonical:v2",
      { ttlSeconds: TTL_ENSO_SEC, tags: ["climate", "climate-enso"], bypass: forceRefresh, name: "climate-enso" },
      buildLiveEnsoBundle
    );

    if (value) {
      if (layer === "origin") {
        await saveStaleSnapshot(staleKey, value);
      }
      return {
        ...value,
        enso: { ...value.enso, cacheLayer: layer },
      };
    }
  } catch (err) {
    console.warn("[climate-fetcher] ENSO live fetch failed:", err);
  }

  const stale = await readStaleSnapshot<CanonicalEnsoBundle>(staleKey);
  if (stale) {
    return {
      ...stale,
      enso: {
        ...stale.enso,
        sourceStatus: "stale-cache",
        isFallback: true,
        cacheLayer: "stale-cache",
        sourceNote: "Menampilkan salinan cache terakhir yang valid karena sumber observasi ENSO sedang tidak dapat dijangkau.",
      },
    };
  }

  return {
    enso: createUnavailableEnsoData(),
    history: [],
    climatology1991_2020: DEFAULT_NINO_CLIMATOLOGY_1991_2020,
    fetchedAtIso: new Date().toISOString(),
  };
}

export async function fetchLiveEnsoData(forceRefresh = false): Promise<EnsoData> {
  const bundle = await fetchCanonicalEnso(forceRefresh);
  return bundle.enso;
}

// ============================================================================
// 2. CANONICAL IOD (DMI) FETCHER (SINGLE SOURCE OF TRUTH)
// ============================================================================

async function fetchPslWithMirror(primary: string, mirror: string): Promise<string | null> {
  try {
    return await fetchTextWithRetry(primary, { timeoutMs: 8000, retries: 2 });
  } catch {
    try {
      return await fetchTextWithRetry(mirror, { timeoutMs: 8000, retries: 1 });
    } catch {
      return null;
    }
  }
}

async function buildLiveIodBundle(): Promise<CanonicalIodBundle | null> {
  const [dmiMonthlyText, wtioText, setioText, weeklyRes] = await Promise.all([
    fetchPslWithMirror(EXTERNAL_URLS.IOD_PSL_DMI_PRIMARY, EXTERNAL_URLS.IOD_PSL_DMI_MIRROR),
    fetchPslWithMirror(EXTERNAL_URLS.IOD_PSL_WTIO_PRIMARY, EXTERNAL_URLS.IOD_PSL_WTIO_MIRROR),
    fetchPslWithMirror(EXTERNAL_URLS.IOD_PSL_SETIO_PRIMARY, EXTERNAL_URLS.IOD_PSL_SETIO_MIRROR),
    fetchTextWithRetry(EXTERNAL_URLS.IOD_WEEKLY_PRIMARY, {
      timeoutMs: 8000,
      retries: 2,
      browserUa: true,
    }).catch(() => null),
  ]);

  // A. Parse resilient monthly DMI + WTIO + SETIO from primary monthly climatology archive
  const monthlyDmiRows = dmiMonthlyText ? parseMonthlyMatrixText(dmiMonthlyText, 20) : [];
  const monthlyWtioRows = wtioText ? parseMonthlyMatrixText(wtioText, 20) : [];
  const monthlySetioRows = setioText ? parseMonthlyMatrixText(setioText, 20) : [];

  const latestWtioAnomaly =
    monthlyWtioRows.length > 0 ? monthlyWtioRows[monthlyWtioRows.length - 1].value : null;
  const latestSetioAnomaly =
    monthlySetioRows.length > 0 ? monthlySetioRows[monthlySetioRows.length - 1].value : null;

  // B. Parse weekly DMI update (HTTPS + browser-compatible UA)
  const weeklyRows: Array<{
    dateStr: string;
    year: number;
    month: number;
    day: number;
    ym: string;
    val: number;
  }> = [];

  if (weeklyRes) {
    const lines = weeklyRes.split(/\r?\n/).filter((l) => l.includes(","));
    for (const line of lines) {
      const parts = line.trim().split(",");
      if (parts.length < 3) continue;
      const end = parts[1].trim();
      const val = parseFiniteFloat(parts[2], 20);
      if (end.length < 8 || val === null) continue;
      const year = Number.parseInt(end.slice(0, 4), 10);
      const month = Number.parseInt(end.slice(4, 6), 10);
      const day = Number.parseInt(end.slice(6, 8), 10);
      if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) continue;
      weeklyRows.push({
        dateStr: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
        year,
        month,
        day,
        ym: `${year}-${String(month).padStart(2, "0")}`,
        val,
      });
    }
  }

  if (monthlyDmiRows.length === 0 && weeklyRows.length === 0) {
    return null;
  }

  // Merge monthly series: monthly archive backbone + weekly monthly averages for newer months
  const monthlyMergedMap = new Map<string, number>();
  for (const row of monthlyDmiRows) {
    monthlyMergedMap.set(row.ym, row.value);
  }
  const weeklyByMonth = new Map<string, number[]>();
  for (const w of weeklyRows) {
    if (!weeklyByMonth.has(w.ym)) weeklyByMonth.set(w.ym, []);
    weeklyByMonth.get(w.ym)!.push(w.val);
  }
  const lastArchiveYm = monthlyDmiRows[monthlyDmiRows.length - 1]?.ym || "";
  for (const [ym, vals] of weeklyByMonth.entries()) {
    if (ym > lastArchiveYm || !monthlyMergedMap.has(ym)) {
      const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
      monthlyMergedMap.set(ym, roundTo(avg, 2));
    }
  }

  const sortedMonthlyEntries = Array.from(monthlyMergedMap.entries()).sort((a, b) =>
    a[0].localeCompare(b[0])
  );

  // Latest DMI: prefer weekly if available and newer than monthly archive
  const latestWeekly = weeklyRows[weeklyRows.length - 1] ?? null;
  const latestMonthly = monthlyDmiRows[monthlyDmiRows.length - 1] ?? null;
  const useWeekly =
    latestWeekly !== null && (!latestMonthly || latestWeekly.ym >= latestMonthly.ym);

  const latestDmi = useWeekly
    ? roundTo(latestWeekly!.val, 2)
    : roundTo(latestMonthly!.value, 2);

  const isFallback = !useWeekly;
  const status: "Positive" | "Negative" | "Neutral" =
    latestDmi >= 0.4 ? "Positive" : latestDmi <= -0.4 ? "Negative" : "Neutral";

  const dataPeriod = useWeekly
    ? `${latestWeekly!.dateStr} (Mingguan)`
    : `${latestMonthly!.ym} (Bulanan)`;
  const lastUpdated = useWeekly
    ? formatDateId(latestWeekly!.year, latestWeekly!.month, latestWeekly!.day)
    : formatDateId(latestMonthly!.year, latestMonthly!.month);

  // Historical DMI chart (last 14 months)
  const historicalDmi = sortedMonthlyEntries.slice(-14).map(([date, dmi]) => ({
    date,
    dmi: roundTo(dmi, 2),
  }));

  // Quarterly aggregates (last 5 quarters)
  const quarterMap = new Map<string, number[]>();
  for (const [ym, val] of sortedMonthlyEntries) {
    const [yStr, mStr] = ym.split("-");
    const q = Math.ceil(Number.parseInt(mStr, 10) / 3);
    const key = `${yStr} Q${q}`;
    if (!quarterMap.has(key)) quarterMap.set(key, []);
    quarterMap.get(key)!.push(val);
  }
  const quarterKeys = Array.from(quarterMap.keys()).slice(-5);
  const historicalPeriods = quarterKeys.map((qKey, idx) => {
    const vals = quarterMap.get(qKey)!;
    const avg = roundTo(vals.reduce((a, b) => a + b, 0) / vals.length, 2);
    const isLatest = idx === quarterKeys.length - 1;
    const type: "Positive" | "Negative" | "Neutral" =
      avg >= 0.4 ? "Positive" : avg <= -0.4 ? "Negative" : "Neutral";
    return { date: isLatest ? `${qKey} (Kini)` : qKey, dmi: avg, type };
  });

  // Full history records: resilient monthly archive + newer weekly observations (or weekly primary if present)
  const history: IodHistoryRecord[] =
    weeklyRows.length > 0
      ? weeklyRows.map((w) => ({
          dateStr: w.dateStr,
          year: w.year,
          month: w.month,
          day: w.day,
          dmi: roundTo(w.val, 2),
          status:
            w.val >= 0.4 ? "IOD Positif" : w.val <= -0.4 ? "IOD Negatif" : "IOD Netral",
        }))
      : monthlyDmiRows.map((m) => ({
          dateStr: m.ym,
          year: m.year,
          month: m.month,
          day: 1,
          dmi: roundTo(m.value, 2),
          status:
            m.value >= 0.4 ? "IOD Positif" : m.value <= -0.4 ? "IOD Negatif" : "IOD Netral",
        }));

  const statusLabelId =
    status === "Positive" ? "IOD Positif" : status === "Negative" ? "IOD Negatif" : "IOD Netral";

  const iod: IodData = {
    sourceStatus: "live",
    isFallback,
    lastUpdated,
    dataPeriod,
    cacheLayer: "origin",
    sourceNote: useWeekly
      ? "Observasi mingguan DMI terkini dipadukan dengan seri historis bulanan Samudra Hindia."
      : "Menggunakan seri bulanan DMI Samudra Hindia (umpan mingguan sementara tidak merespons).",
    dmi: latestDmi,
    wtioAnomaly: latestWtioAnomaly !== null ? roundTo(latestWtioAnomaly, 2) : null,
    setioAnomaly: latestSetioAnomaly !== null ? roundTo(latestSetioAnomaly, 2) : null,
    status,
    dataSource: SCIENTIFIC_PRODUCTS.IOD.name,
    sourceUrl: "",
    summary: `Indeks Dipol Samudra Hindia (DMI) terkini tercatat ${latestDmi >= 0 ? "+" : ""}${latestDmi.toFixed(2)}°C (${statusLabelId}).`,
    historicalDmi,
    historicalPeriods,
    interpretation: buildIodInterpretation(
      `Indeks DMI terkini tercatat ${latestDmi >= 0 ? "+" : ""}${latestDmi.toFixed(2)}°C (${
        status === "Positive"
          ? "melebihi ambang +0.40°C"
          : status === "Negative"
          ? "di bawah ambang -0.40°C"
          : "berada dalam rentang netral ±0.40°C"
      }), mengonfirmasi fase ${statusLabelId}.`
    ),
  };

  return {
    iod,
    history,
    latestWtioAnomaly,
    latestSetioAnomaly,
    fetchedAtIso: new Date().toISOString(),
  };
}

export async function fetchCanonicalIod(forceRefresh = false): Promise<CanonicalIodBundle> {
  const staleKey = "climate:stale:iod:v2";
  try {
    const { value, layer } = await getRuntimeCached<CanonicalIodBundle | null>(
      "climate:iod:canonical:v2",
      { ttlSeconds: TTL_IOD_SEC, tags: ["climate", "climate-iod"], bypass: forceRefresh, name: "climate-iod" },
      buildLiveIodBundle
    );

    if (value) {
      if (layer === "origin") {
        await saveStaleSnapshot(staleKey, value);
      }
      return {
        ...value,
        iod: { ...value.iod, cacheLayer: layer },
      };
    }
  } catch (err) {
    console.warn("[climate-fetcher] IOD live fetch failed:", err);
  }

  const stale = await readStaleSnapshot<CanonicalIodBundle>(staleKey);
  if (stale) {
    return {
      ...stale,
      iod: {
        ...stale.iod,
        sourceStatus: "stale-cache",
        isFallback: true,
        cacheLayer: "stale-cache",
        sourceNote: "Menampilkan salinan cache terakhir yang valid karena sumber observasi IOD sedang tidak dapat dijangkau.",
      },
    };
  }

  return {
    iod: createUnavailableIodData(),
    history: [],
    latestWtioAnomaly: null,
    latestSetioAnomaly: null,
    fetchedAtIso: new Date().toISOString(),
  };
}

export async function fetchLiveIodData(forceRefresh = false): Promise<IodData> {
  const bundle = await fetchCanonicalIod(forceRefresh);
  return bundle.iod;
}

// ============================================================================
// 3. CANONICAL MJO FETCHER (SINGLE SOURCE OF TRUTH, <= 5-YEAR COMPACT CACHE)
// ============================================================================

function classifyMjoStatusLabel(phase: number | null, amplitude: number | null): string {
  if (amplitude === null || phase === null || amplitude < 1.0) {
    return "MJO Netral / Lemah";
  }
  if (phase === 4 || phase === 5) return `Aktif di Indonesia (Fase ${phase})`;
  if (phase === 3 || phase === 6) return `Transisi ke Indonesia (Fase ${phase})`;
  return `Aktif di Luar Indonesia (Fase ${phase})`;
}

async function buildLiveMjoBundle(): Promise<CanonicalMjoBundle | null> {
  const records: MjoHistoryRecord[] = [];
  let isFallback = false;
  let rawBytesBeforeTrim = 0;

  // Primary: Daily RMM (HTTPS + browser-compatible UA, cache: "no-store" to bypass 2 MB Next.js Data Cache limit)
  try {
    const rawText = await fetchTextWithRetry(EXTERNAL_URLS.MJO_RMM_PRIMARY, {
      timeoutMs: 11000,
      retries: 2,
      browserUa: true,
    });
    rawBytesBeforeTrim = Buffer.byteLength(rawText, "utf8");

    const dataLines = rawText
      .split(/\r?\n/)
      .filter((l) => /^\s*\d{4}\s+\d{1,2}\s+\d{1,2}\s+/.test(l));

    // Trim strictly in memory to the latest MAX_MJO_HISTORY_DAYS (5 years = 1,825 days)
    const recentLines = dataLines.slice(-MAX_MJO_HISTORY_DAYS);

    for (const line of recentLines) {
      const p = line.trim().split(/\s+/);
      const year = Number.parseInt(p[0], 10);
      const month = Number.parseInt(p[1], 10);
      const day = Number.parseInt(p[2], 10);
      const rmm1 = parseFiniteFloat(p[3], 50);
      const rmm2 = parseFiniteFloat(p[4], 50);
      const phaseParsed = Number.parseInt(p[5] || "", 10);
      let amplitude = parseFiniteFloat(p[6], 50);

      if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) continue;
      if (rmm1 === null || rmm2 === null) continue;

      if (amplitude === null) {
        amplitude = roundTo(Math.sqrt(rmm1 * rmm1 + rmm2 * rmm2), 3);
      }
      const phase =
        Number.isFinite(phaseParsed) && phaseParsed >= 1 && phaseParsed <= 8
          ? phaseParsed
          : computeMjoPhase(rmm1, rmm2);

      const date = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      records.push({
        date,
        year,
        month,
        day,
        rmm1,
        rmm2,
        phase,
        amplitude: roundTo(amplitude, 2),
        status: classifyMjoStatusLabel(phase, amplitude),
      });
    }
  } catch (err) {
    console.warn("[climate-fetcher] Primary MJO RMM fetch failed, trying OMI backup:", err);
  }

  // Secondary independent fallback: OMI daily index (supports HTTP Range partial download!)
  if (records.length === 0) {
    try {
      const omiText = await fetchTextWithRetry(EXTERNAL_URLS.MJO_OMI_BACKUP, {
        timeoutMs: 9000,
        retries: 2,
        rangeHeader: "bytes=-131072",
      });
      rawBytesBeforeTrim = Buffer.byteLength(omiText, "utf8");
      const lines = omiText
        .split(/\r?\n/)
        .filter((l) => /^\s*\d{4}\s+\d{1,2}\s+\d{1,2}\s+/.test(l))
        .slice(-MAX_MJO_HISTORY_DAYS);

      for (const line of lines) {
        const p = line.trim().split(/\s+/);
        const year = Number.parseInt(p[0], 10);
        const month = Number.parseInt(p[1], 10);
        const day = Number.parseInt(p[2], 10);
        const pc1 = parseFiniteFloat(p[3], 50);
        const pc2 = parseFiniteFloat(p[4], 50);
        const amp = parseFiniteFloat(p[5], 50);
        if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) continue;
        if (pc1 === null || pc2 === null) continue;

        // Kiladis et al. (2014) orientation alignment with Wheeler-Hendon phase space
        const rmm1 = roundTo(pc2, 3);
        const rmm2 = roundTo(-pc1, 3);
        const amplitude = amp !== null ? roundTo(amp, 2) : roundTo(Math.sqrt(rmm1 * rmm1 + rmm2 * rmm2), 2);
        const phase = computeMjoPhase(rmm1, rmm2);
        const date = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

        records.push({
          date,
          year,
          month,
          day,
          rmm1,
          rmm2,
          phase,
          amplitude,
          status: classifyMjoStatusLabel(phase, amplitude),
        });
      }
      if (records.length > 0) {
        isFallback = true;
      }
    } catch (err) {
      console.warn("[climate-fetcher] Secondary MJO OMI backup also failed:", err);
    }
  }

  if (records.length === 0) return null;

  const recent60 = records.slice(-60);
  const recent30 = recent60.slice(-30);
  const latest = recent30[recent30.length - 1];

  const amp = latest.amplitude ?? 0;
  const phase = latest.phase ?? 1;
  const status: "Active" | "Inactive" = amp >= 1.0 ? "Active" : "Inactive";
  const convectionOverMC: "Enhanced" | "Suppressed" | "Neutral" =
    status === "Active" && (phase === 4 || phase === 5)
      ? "Enhanced"
      : status === "Active" && (phase === 1 || phase === 8)
      ? "Suppressed"
      : "Neutral";

  const lastUpdated = formatDateId(latest.year, latest.month, latest.day);
  const phaseTimeline = MJO_PHASE_TIMELINE_BASE.map((item) => ({
    ...item,
    amplitude: item.phase === phase ? amp : 0,
  }));

  const mjo: MjoData = {
    sourceStatus: "live",
    isFallback,
    lastUpdated,
    dataPeriod: `${latest.date} (Harian)`,
    cacheLayer: "origin",
    sourceNote: isFallback
      ? "Menggunakan indeks OLR intraseasonal harian (cadangan sekunder) karena umpan RMM harian sementara tidak merespons."
      : "Observasi harian indeks multivariat RMM1 & RMM2 terkini (disimpan ringkas maksimal 5 tahun).",
    phase,
    amplitude: roundTo(amp, 2),
    status,
    convectionOverMC,
    rmm1: latest.rmm1,
    rmm2: latest.rmm2,
    dataSource: SCIENTIFIC_PRODUCTS.MJO.name,
    sourceUrl: "",
    summary: `Observasi indeks MJO harian mencatat Fase ${phase} dengan Amplitudo ${amp.toFixed(2)} (${status === "Active" ? "Aktif" : "Tidak Aktif"}). Pengaruh konveksi di Benua Maritim Indonesia: ${convectionOverMC}.`,
    phaseDiagram: recent30.map((r) => ({
      date: r.date,
      rmm1: r.rmm1 ?? 0,
      rmm2: r.rmm2 ?? 0,
      phase: r.phase ?? 1,
      amplitude: r.amplitude ?? 0,
    })),
    historicalAmplitude: recent30.map((r) => ({
      date: r.date,
      amplitude: r.amplitude ?? 0,
      phase: r.phase ?? 1,
    })),
    phaseTimeline,
    interpretation: buildMjoInterpretation(
      `MJO terkini berada pada Fase ${phase} dengan amplitudo ${amp.toFixed(2)} (${
        status === "Active" ? "aktif" : "lemah / tidak aktif"
      }). Kondisi konveksi di wilayah Indonesia berada pada kategori ${convectionOverMC}.`
    ),
  };

  return {
    mjo,
    historyAsc: records,
    rawBytesBeforeTrim,
    fetchedAtIso: new Date().toISOString(),
  };
}

export async function fetchCanonicalMjo(forceRefresh = false): Promise<CanonicalMjoBundle> {
  const staleKey = "climate:stale:mjo:v2";
  try {
    const { value, layer } = await getRuntimeCached<CanonicalMjoBundle | null>(
      "climate:mjo:canonical:v2",
      { ttlSeconds: TTL_MJO_SEC, tags: ["climate", "climate-mjo"], bypass: forceRefresh, name: "climate-mjo" },
      buildLiveMjoBundle
    );

    if (value) {
      if (layer === "origin") {
        await saveStaleSnapshot(staleKey, value);
      }
      return {
        ...value,
        mjo: { ...value.mjo, cacheLayer: layer },
      };
    }
  } catch (err) {
    console.warn("[climate-fetcher] MJO live fetch failed:", err);
  }

  const stale = await readStaleSnapshot<CanonicalMjoBundle>(staleKey);
  if (stale) {
    return {
      ...stale,
      mjo: {
        ...stale.mjo,
        sourceStatus: "stale-cache",
        isFallback: true,
        cacheLayer: "stale-cache",
        sourceNote: "Menampilkan salinan cache terakhir yang valid karena sumber observasi MJO sedang tidak dapat dijangkau.",
      },
    };
  }

  return {
    mjo: createUnavailableMjoData(),
    historyAsc: [],
    rawBytesBeforeTrim: 0,
    fetchedAtIso: new Date().toISOString(),
  };
}

export async function fetchLiveMjoData(forceRefresh = false): Promise<MjoData> {
  const bundle = await fetchCanonicalMjo(forceRefresh);
  return bundle.mjo;
}

// ============================================================================
// 4. UNIFIED SUMMARY BUILDER
// ============================================================================

export async function fetchClimateDriversSummary(
  forceRefresh = false
): Promise<ClimateDriversSummary> {
  const [enso, mjo, iod] = await Promise.all([
    fetchLiveEnsoData(forceRefresh),
    fetchLiveMjoData(forceRefresh),
    fetchLiveIodData(forceRefresh),
  ]);

  const statuses: ClimateSourceStatus[] = [enso.sourceStatus, mjo.sourceStatus, iod.sourceStatus];
  const overallStatus: ClimateSourceStatus = statuses.every((s) => s === "unavailable")
    ? "unavailable"
    : statuses.some((s) => s !== "live")
    ? "stale-cache"
    : "live";

  const isFallback = enso.isFallback || mjo.isFallback || iod.isFallback;

  return {
    sourceStatus: overallStatus,
    isFallback,
    lastUpdated: [mjo.lastUpdated, iod.lastUpdated, enso.lastUpdated].find(
      (v) => v && v !== "Tidak tersedia" && v !== "—"
    ) || "Tidak tersedia",
    dataPeriod: `ENSO ${enso.dataPeriod} · IOD ${iod.dataPeriod} · MJO ${mjo.dataPeriod}`,
    enso: {
      status: enso.status,
      oni: enso.oni,
      nino34: enso.nino34,
      description: enso.summary,
      dataSource: enso.dataSource,
      sourceStatus: enso.sourceStatus,
      isFallback: enso.isFallback,
      dataPeriod: enso.dataPeriod,
    },
    mjo: {
      phase: mjo.phase,
      amplitude: mjo.amplitude,
      status: mjo.status,
      convectionOverMC: mjo.convectionOverMC,
      description: mjo.summary,
      dataSource: mjo.dataSource,
      sourceStatus: mjo.sourceStatus,
      isFallback: mjo.isFallback,
      dataPeriod: mjo.dataPeriod,
    },
    iod: {
      dmi: iod.dmi,
      status: iod.status,
      description: iod.summary,
      dataSource: iod.dataSource,
      sourceStatus: iod.sourceStatus,
      isFallback: iod.isFallback,
      dataPeriod: iod.dataPeriod,
    },
  };
}
