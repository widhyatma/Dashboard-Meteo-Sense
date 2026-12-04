// lib/reanalysis/reanalysisMonthlyParser.ts
export const REANALYSIS_MONTHLY_COLLECTION = "reanalysis_monthly";

export interface ReanalysisMonthlyDocument {
  version: number;
  month: string; // "YYYY-MM" (UTC)
  stationAlias?: string; // "id-11"
  lat: number;
  lon: number;
  source: string;
  resolutionMinutes: number;
  count: number;
  updatedAtMs: number;
  // v1: array UNIX epoch penuh; v2: t0 + dt + idx (opsional delta grid lebih ringkas)
  t?: number[];
  t0?: number;
  dt?: number;
  idx?: number[];
  ta: number[]; // temperature (°C)
  rh: number[]; // relative humidity (%)
  p: number[];  // pressure (hPa)
  td: number[]; // dew_point (°C)
  r: number[];  // BMKG daily cumulative rainfall (mm)
  rr: number[]; // rainrate (mm/h)
  ws: number[]; // wind_speed (m/s)
  wd: number[]; // wind_direction (deg)
  sr: number[]; // shortwave solar_radiation (W/m²)
}

export interface ReanalysisCatalogDocument {
  version: number;
  collection: string;
  stationAlias: string;
  lat: number;
  lon: number;
  source: string;
  resolutionMinutes: number;
  months: string[];
  earliestTsSec: number | null;
  latestTsSec: number | null;
  totalPoints30m: number;
  updatedAtMs: number;
}

export interface Reanalysis30mPoint {
  tsSec: number;
  tsMs: number;
  temperature: number;
  humidity: number;
  pressure: number;
  dewPoint: number;
  rainfall: number;
  rainrate: number;
  windSpeed: number;
  windDirection: number;
  solarRadiation: number;
}

/**
 * Menghasilkan daftar ID dokumen "YYYY-MM" (UTC) yang tumpang tindih dengan rentang [startMs, endMs].
 */
export function listUtcMonthsInRange(startMs: number, endMs: number): string[] {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    return [];
  }
  const startDate = new Date(startMs);
  const endDate = new Date(endMs);
  let year = startDate.getUTCFullYear();
  let month = startDate.getUTCMonth(); // 0..11
  const endYear = endDate.getUTCFullYear();
  const endMonth = endDate.getUTCMonth();

  const out: string[] = [];
  while (year < endYear || (year === endYear && month <= endMonth)) {
    out.push(`${year}-${String(month + 1).padStart(2, "0")}`);
    month += 1;
    if (month > 11) {
      month = 0;
      year += 1;
    }
    if (out.length >= 120) break; // safety guard (10 tahun maks per single query)
  }
  return out;
}

/**
 * Mengurai ReanalysisMonthlyDocument (parallel arrays) menjadi daftar titik 30-menit terurut.
 */
export function parseMonthlyDocPoints(
  docData: ReanalysisMonthlyDocument,
  startSec?: number,
  endSec?: number
): Reanalysis30mPoint[] {
  const ta = Array.isArray(docData.ta) ? docData.ta : [];
  const rh = Array.isArray(docData.rh) ? docData.rh : [];
  const p = Array.isArray(docData.p) ? docData.p : [];
  const td = Array.isArray(docData.td) ? docData.td : [];
  const r = Array.isArray(docData.r) ? docData.r : [];
  const rr = Array.isArray(docData.rr) ? docData.rr : [];
  const ws = Array.isArray(docData.ws) ? docData.ws : [];
  const wd = Array.isArray(docData.wd) ? docData.wd : [];
  const sr = Array.isArray(docData.sr) ? docData.sr : [];

  const hasExplicitT = Array.isArray(docData.t) && docData.t.length > 0;
  const hasDeltaGrid = !hasExplicitT && typeof docData.t0 === "number" && Number.isFinite(docData.t0);
  const dt = typeof docData.dt === "number" && docData.dt > 0 ? docData.dt : (docData.resolutionMinutes || 30) * 60;
  const idxArr = Array.isArray(docData.idx) ? docData.idx : null;
  const totalCount = hasExplicitT ? docData.t!.length : hasDeltaGrid ? (idxArr ? idxArr.length : ta.length) : 0;

  const points: Reanalysis30mPoint[] = [];
  for (let i = 0; i < totalCount; i++) {
    const tsSec = hasExplicitT
      ? Number(docData.t![i])
      : docData.t0! + (idxArr ? Number(idxArr[i]) : i) * dt;
    if (!Number.isFinite(tsSec)) continue;
    if (startSec !== undefined && tsSec < startSec) continue;
    if (endSec !== undefined && tsSec > endSec) continue;

    points.push({
      tsSec,
      tsMs: tsSec * 1000,
      temperature: Number(ta[i] ?? 0),
      humidity: Number(rh[i] ?? 0),
      pressure: Number(p[i] ?? 1012),
      dewPoint: Number(td[i] ?? 0),
      rainfall: Number(r[i] ?? 0),
      rainrate: Number(rr[i] ?? 0),
      windSpeed: Number(ws[i] ?? 0),
      windDirection: Number(wd[i] ?? 0),
      solarRadiation: Number(sr[i] ?? 0),
    });
  }
  return points;
}
