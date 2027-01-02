// lib/rainfall-qc/rainfallReviewEngine.ts
// Engine pure-TypeScript (Vercel-safe, client-side) untuk peninjauan, QC, perbaikan drop semu,
// agregasi SUM per jam/harian, dan evaluasi curah hujan terhadap data pembanding.
// Diadaptasi dari logika Meteo-Sense-Administrator (scientific_qc.py & rtdb_service.py).

import type { SensorDate } from "../FetchingSensorData";
import { computeCumulativeRainDeltaStep, type RainStepInput } from "../rainCounterUtils";
import { resolveVariableBounds } from "../meteorologicalQcBounds";
import type { ReferenceGuidePoint } from "../../app/api/weather/reference-guide/route";

export type RainfallCorrectionMode = "repair_anomalies" | "reset_zero";
export type RainfallRefMode = "reference_model" | "neighbor_aws" | "none";

export type RainfallFlagCode =
  | "MISSING_NULL"
  | "SENTINEL_ERROR"
  | "NEGATIVE_VALUE"
  | "OUT_OF_BOUNDS"
  | "TRANSIENT_ZERO_DROP"
  | "EXTREME_SPIKE"
  | "RATE_ACCUM_MISMATCH"
  | "UTC_DAILY_RESET_VALID"
  | "TRACE_TTU"
  | "CALIBRATION_ZERO_RESET";

export type RainfallRowSeverity = "valid" | "info" | "repaired" | "flagged";

export interface RainfallReviewPoint {
  index: number;
  timestampMs: number;
  timestampSec: number;
  wibDate: string; // YYYY-MM-DD (WIB)
  wibTime: string; // HH:mm:ss (WIB)
  wibDateTime: string; // YYYY-MM-DD HH:mm:ss WIB
  utcDateTime: string; // YYYY-MM-DD HH:mm:ss UTC
  hourKeyWib: string; // YYYY-MM-DD HH:00
  synopticDateUtc: string; // YYYY-MM-DD (00:00-24:00 UTC = 07:00-07:00 WIB)
  rainfallBefore: number | null;
  rainfallAfter: number | null;
  rainrateBefore: number | null;
  rainrateAfter: number | null;
  deltaBeforeMm: number;
  deltaAfterMm: number;
  isModified: boolean;
  isFlagged: boolean;
  isTraceTtu: boolean;
  severity: RainfallRowSeverity;
  flags: RainfallFlagCode[];
  notes: string;
}

export interface HourlyRainfallBucket {
  hourKeyWib: string; // YYYY-MM-DD HH:00
  wibDate: string;
  hourLabel: string; // HH:00
  timestampMs: number; // start of WIB hour in epoch ms
  sampleCount: number;
  validCount: number;
  flaggedCount: number;
  repairedCount: number;
  sumBeforeMm: number;
  sumAfterMm: number;
  deltaCorrectionMm: number;
  maxRainrateBefore: number;
  maxRainrateAfter: number;
  referenceMm: number | null;
  diffVsRefMm: number | null;
  isTraceTtu: boolean;
  isRainHour: boolean;
  flags: RainfallFlagCode[];
}

export interface DailyRainfallSummary {
  synopticDateUtc: string; // YYYY-MM-DD (07:00 WIB -> 07:00 WIB +1d)
  periodLabelWib: string;
  sampleCount: number;
  rainyHoursCount: number;
  flaggedCount: number;
  repairedCount: number;
  totalBeforeMm: number;
  totalAfterMm: number;
  referenceTotalMm: number | null;
  peakHourlyMm: number;
  peakRainrateMmHr: number;
  isTraceTtu: boolean;
  intensityClass: string;
}

export interface RainfallReferenceMetrics {
  available: boolean;
  sourceLabel: string;
  pairedHours: number;
  refTotalMm: number;
  correctedPairedTotalMm: number;
  biasTotalMm: number; // corrected - ref
  maeMmPerHour: number | null;
  rmseMmPerHour: number | null;
  pearsonR: number | null;
  rainThresholdMm: number;
  hit: number;
  miss: number;
  falseAlarm: number;
  correctNegative: number;
}

export interface RainfallStaleStatus {
  isStale: boolean;
  latestTimestampMs: number | null;
  latestWibLabel: string | null;
  lagMinutes: number | null;
  message: string | null;
}

export interface RainfallReviewSummary {
  totalRecords: number;
  validRecords: number;
  missingRecords: number;
  flaggedRecords: number;
  repairedRecords: number;
  transientDropCount: number;
  sentinelOrNegativeCount: number;
  extremeSpikeCount: number;
  utcResetCount: number;
  traceTtuCount: number;
  totalBeforeMm: number;
  totalAfterMm: number;
  ghostRainReducedMm: number;
  isPeriodTraceTtu: boolean;
  peakRainrateBeforeMmHr: number;
  peakRainrateAfterMmHr: number;
  peakHourlyAfterMm: number;
  peakHourlyWibLabel: string | null;
  rainyHoursCount: number;
  rainyDaysCount: number;
  maxDailyAfterMm: number;
  dominantIntensityClass: string;
  hasRainActivity: boolean;
  coveragePct: number;
}

export interface RainfallReviewResult {
  mode: RainfallCorrectionMode;
  refMode: RainfallRefMode;
  points: RainfallReviewPoint[];
  hourly: HourlyRainfallBucket[];
  daily: DailyRainfallSummary[];
  summary: RainfallReviewSummary;
  referenceMetrics: RainfallReferenceMetrics;
  staleStatus: RainfallStaleStatus;
}

export interface AnalyzeRainfallReviewParams {
  rawRecords: SensorDate[];
  mode?: RainfallCorrectionMode;
  refMode?: RainfallRefMode;
  referenceGuidePoints?: ReferenceGuidePoint[];
  referenceModelLabel?: string;
  refStationRecords?: SensorDate[];
  refStationLabel?: string;
  rangeStartMs?: number;
  rangeEndMs?: number;
  nowMs?: number;
  utcResetWindowSec?: number;
  maxDropMinutes?: number;
  staleThresholdMinutes?: number;
}

const WIB_OFFSET_MS = 7 * 3600 * 1000;
const DAY_SEC = 86400;
const HOUR_MS = 3600 * 1000;
const MAX_STEP_DELTA_MM = 50.0;
const TRACE_TTU_UPPER_MM = 0.1;
const RAIN_HOUR_THRESHOLD_MM = 0.2;

const SENTINEL_VALUES = new Set([-9999, -999, -99.9, 8888, 9999, 9999.9]);

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

function formatWibParts(tsMs: number): {
  wibDate: string;
  wibTime: string;
  wibDateTime: string;
  hourKeyWib: string;
  hourLabel: string;
  hourStartMs: number;
} {
  const d = new Date(tsMs + WIB_OFFSET_MS);
  const yyyy = d.getUTCFullYear();
  const mm = pad2(d.getUTCMonth() + 1);
  const dd = pad2(d.getUTCDate());
  const hh = pad2(d.getUTCHours());
  const mi = pad2(d.getUTCMinutes());
  const ss = pad2(d.getUTCSeconds());
  const wibDate = `${yyyy}-${mm}-${dd}`;
  const wibTime = `${hh}:${mi}:${ss}`;
  const hourStartMs = Date.UTC(yyyy, d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), 0, 0) - WIB_OFFSET_MS;
  return {
    wibDate,
    wibTime,
    wibDateTime: `${wibDate} ${wibTime}`,
    hourKeyWib: `${wibDate} ${hh}:00`,
    hourLabel: `${hh}:00`,
    hourStartMs,
  };
}

function formatUtcParts(tsMs: number): { utcDateTime: string; synopticDateUtc: string } {
  const d = new Date(tsMs);
  const yyyy = d.getUTCFullYear();
  const mm = pad2(d.getUTCMonth() + 1);
  const dd = pad2(d.getUTCDate());
  const hh = pad2(d.getUTCHours());
  const mi = pad2(d.getUTCMinutes());
  const ss = pad2(d.getUTCSeconds());
  const synopticDateUtc = `${yyyy}-${mm}-${dd}`;
  return {
    utcDateTime: `${synopticDateUtc} ${hh}:${mi}:${ss}`,
    synopticDateUtc,
  };
}

function readRawNumeric(rec: Record<string, unknown>, keys: string[]): number | null {
  for (const k of keys) {
    const raw = rec[k];
    if (raw === undefined || raw === null || raw === "") continue;
    const n = Number(raw);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function isSentinelNumber(val: number): boolean {
  if (SENTINEL_VALUES.has(val)) return true;
  if (Math.abs(val - 9999) < 0.05 || Math.abs(val + 9999) < 0.05) return true;
  if (Math.abs(val - 8888) < 0.05 || Math.abs(val + 999) < 0.05) return true;
  return false;
}

function pushFlag(flags: RainfallFlagCode[], code: RainfallFlagCode): void {
  if (!flags.includes(code)) flags.push(code);
}

/**
 * Klasifikasi intensitas curah hujan 24 jam (terminologi operasional netral).
 */
export function classifyDailyRainIntensity(totalMm: number, isTraceTtu: boolean = false): string {
  if (isTraceTtu || (totalMm > 0 && totalMm < TRACE_TTU_UPPER_MM)) return "TTU (Trace)";
  if (totalMm <= 0) return "Tidak Ada";
  if (totalMm < 5) return "Sangat Ringan";
  if (totalMm < 20) return "Ringan";
  if (totalMm < 50) return "Sedang";
  if (totalMm < 100) return "Lebat";
  if (totalMm < 150) return "Sangat Lebat";
  return "Ekstrem";
}

export function getRainfallFlagLabel(code: RainfallFlagCode): string {
  switch (code) {
    case "MISSING_NULL":
      return "Data Kosong";
    case "SENTINEL_ERROR":
      return "Nilai Sentinel";
    case "NEGATIVE_VALUE":
      return "Nilai Negatif";
    case "OUT_OF_BOUNDS":
      return "Di Luar Batas Fisik";
    case "TRANSIENT_ZERO_DROP":
      return "Drop Counter Semu";
    case "EXTREME_SPIKE":
      return "Lonjakan Ekstrem";
    case "RATE_ACCUM_MISMATCH":
      return "Selisih Laju vs Akumulasi";
    case "UTC_DAILY_RESET_VALID":
      return "Reset Harian 00:00 UTC";
    case "TRACE_TTU":
      return "TTU (Trace <0.1 mm)";
    case "CALIBRATION_ZERO_RESET":
      return "Reset Kalibrasi 0.0";
  }
}

/**
 * Menghitung delta kumulatif mentah (sebelum perbaikan drop semu) agar hujan hantu dari drop counter
 * terlihat jujur dalam perbandingan Before vs After (selaras rtdb_service.py).
 */
function computeNaiveRawDeltas(
  tsArr: number[],
  rfArr: Array<number | null>,
  rrArr: Array<number | null>
): number[] {
  const n = tsArr.length;
  const out = new Array<number>(n).fill(0);
  let prevValid: number | null = null;

  for (let i = 0; i < n; i++) {
    const cur = rfArr[i];
    if (cur === null || !Number.isFinite(cur) || cur < 0 || cur > 1000 || isSentinelNumber(cur)) {
      const dtSec = i > 0 ? (tsArr[i] - tsArr[i - 1]) / 1000 : 0;
      const rr = rrArr[i];
      if (dtSec > 0 && dtSec <= 1800 && rr !== null && rr >= 0 && rr <= 300) {
        out[i] = Number((rr * (dtSec / 3600)).toFixed(4));
      }
      continue;
    }

    if (prevValid === null) {
      out[i] = cur <= 5.0 ? Number(cur.toFixed(4)) : 0;
      prevValid = cur;
      continue;
    }

    const diff = cur - prevValid;
    if (diff >= 0 && diff <= MAX_STEP_DELTA_MM) {
      out[i] = Number(diff.toFixed(4));
    } else if (diff < -1.0 && cur <= 5.0) {
      // Pada raw tanpa perbaikan drop, penurunan ke <= 5 mm mereset baseline sehingga
      // saat counter pulih kembali ke plateau lama, lonjakan pemulihan terhitung sebagai hujan hantu.
      out[i] = Number(cur.toFixed(4));
    }
    prevValid = cur;
  }

  return out;
}

/**
 * Memetakan data pembanding ke map `hourKeyWib -> totalMm (SUM)`.
 * - Untuk `reference_model`: otomatis membedakan grid 30-menit (SUM 2 slot per jam) vs 1-jam (nilai per jam).
 * - Untuk `neighbor_aws`: menghitung delta counter terlindungi lalu di-SUM per jam WIB.
 */
function buildHourlyReferenceMap(
  refMode: RainfallRefMode,
  referenceGuidePoints: ReferenceGuidePoint[],
  refStationRecords: SensorDate[]
): Map<string, number> {
  const refByHour = new Map<string, number>();
  if (refMode === "none") return refByHour;

  if (refMode === "reference_model" && referenceGuidePoints.length > 0) {
    const sorted = [...referenceGuidePoints]
      .filter((p) => Number.isFinite(p.timestamp))
      .sort((a, b) => a.timestamp - b.timestamp);

    // Deteksi apakah referensi berbentuk 30-menitan (mis. Firestore reanalysis_monthly) atau per jam (Open-Meteo)
    const dts: number[] = [];
    for (let i = 1; i < Math.min(sorted.length, 40); i++) {
      const dtMin = (sorted[i].timestamp - sorted[i - 1].timestamp) / 60_000;
      if (dtMin > 0 && dtMin <= 180) dts.push(dtMin);
    }
    dts.sort((a, b) => a - b);
    const medianDtMin = dts.length > 0 ? dts[Math.floor(dts.length / 2)] : 60;
    const isSubHourly = medianDtMin <= 45;

    if (isSubHourly) {
      // Reanalisis 30m menyimpan akumulasi kumulatif atau inkremen per slot — gunakan deteksi aman:
      // bila seri monotonik naik harian, pakai delta; bila sudah inkremen non-monotonik, langsung SUM.
      const rainInputs: RainStepInput[] = sorted.map((p) => ({
        tsMs: p.timestamp,
        rainfall: p.rainfall ?? null,
        rainrate: p.rainrate ?? null,
      }));
      let monotonicSteps = 0;
      let positiveSteps = 0;
      for (let i = 1; i < sorted.length; i++) {
        const a = sorted[i - 1].rainfall;
        const b = sorted[i].rainfall;
        if (a != null && b != null && b > 0 && a > 0) {
          positiveSteps++;
          if (b >= a) monotonicSteps++;
        }
      }
      const looksCumulative = positiveSteps >= 4 && monotonicSteps / positiveSteps >= 0.85;

      let prevValid: number | null = null;
      for (let i = 0; i < sorted.length; i++) {
        const p = sorted[i];
        let stepMm = 0;
        if (looksCumulative) {
          const dtSec = i > 0 ? (p.timestamp - sorted[i - 1].timestamp) / 1000 : 1800;
          const res = computeCumulativeRainDeltaStep(rainInputs, i, prevValid, dtSec, 3600);
          stepMm = res.delta;
          prevValid = res.nextPrevValidRainfall;
        } else {
          const v = Number(p.rainfall ?? 0);
          stepMm = Number.isFinite(v) && v >= 0 && v <= 200 ? v : 0;
        }
        const { hourKeyWib } = formatWibParts(p.timestamp);
        refByHour.set(hourKeyWib, Number(((refByHour.get(hourKeyWib) ?? 0) + stepMm).toFixed(4)));
      }
    } else {
      // Data jam-jaman Open-Meteo `precipitation` (mm per jam)
      for (const p of sorted) {
        const v = Number(p.rainfall);
        if (!Number.isFinite(v) || v < 0) continue;
        const { hourKeyWib } = formatWibParts(p.timestamp);
        refByHour.set(hourKeyWib, Number(((refByHour.get(hourKeyWib) ?? 0) + v).toFixed(4)));
      }
    }
    return refByHour;
  }

  if (refMode === "neighbor_aws" && refStationRecords.length > 0) {
    const sorted = [...refStationRecords]
      .filter((r) => Number.isFinite(r.timestamp))
      .sort((a, b) => a.timestamp - b.timestamp);
    const rainInputs: RainStepInput[] = sorted.map((r) => ({
      tsMs: r.timestamp,
      rainfall: readRawNumeric(r as unknown as Record<string, unknown>, ["rainfall", "rain"]),
      rainrate: readRawNumeric(r as unknown as Record<string, unknown>, ["rainrate", "rain_rate"]),
    }));
    let prevValid: number | null = null;
    for (let i = 0; i < sorted.length; i++) {
      const dtSec = i > 0 ? (sorted[i].timestamp - sorted[i - 1].timestamp) / 1000 : 0;
      const { delta, nextPrevValidRainfall } = computeCumulativeRainDeltaStep(
        rainInputs,
        i,
        prevValid,
        dtSec
      );
      prevValid = nextPrevValidRainfall;
      const { hourKeyWib } = formatWibParts(sorted[i].timestamp);
      refByHour.set(hourKeyWib, Number(((refByHour.get(hourKeyWib) ?? 0) + delta).toFixed(4)));
    }
  }

  return refByHour;
}

function computePearsonR(xs: number[], ys: number[]): number | null {
  const n = xs.length;
  if (n < 3) return null;
  const meanX = xs.reduce((a, b) => a + b, 0) / n;
  const meanY = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  if (denX <= 1e-12 || denY <= 1e-12) return null;
  const r = num / Math.sqrt(denX * denY);
  return Number.isFinite(r) ? Number(Math.max(-1, Math.min(1, r)).toFixed(3)) : null;
}

export function analyzeRainfallReview(params: AnalyzeRainfallReviewParams): RainfallReviewResult {
  const {
    rawRecords,
    mode = "repair_anomalies",
    refMode = "reference_model",
    referenceGuidePoints = [],
    referenceModelLabel = "Model Referensi",
    refStationRecords = [],
    refStationLabel = "AWS Tetangga",
    rangeStartMs,
    rangeEndMs,
    nowMs = Date.now(),
    utcResetWindowSec = 900, // ±15 menit sekitar 00:00 UTC (07:00 WIB)
    maxDropMinutes = 30,
    staleThresholdMinutes = 180,
  } = params;

  const rfBounds = resolveVariableBounds("rainfall");
  const rrBounds = resolveVariableBounds("rainrate");

  // Filter masa depan (> nowMs + 5 menit) & urutkan kronologis
  const sorted = [...rawRecords]
    .filter((r) => Number.isFinite(r.timestamp) && r.timestamp <= nowMs + 5 * 60_000)
    .sort((a, b) => a.timestamp - b.timestamp);

  const n = sorted.length;
  if (n === 0) {
    return {
      mode,
      refMode,
      points: [],
      hourly: [],
      daily: [],
      summary: {
        totalRecords: 0,
        validRecords: 0,
        missingRecords: 0,
        flaggedRecords: 0,
        repairedRecords: 0,
        transientDropCount: 0,
        sentinelOrNegativeCount: 0,
        extremeSpikeCount: 0,
        utcResetCount: 0,
        traceTtuCount: 0,
        totalBeforeMm: 0,
        totalAfterMm: 0,
        ghostRainReducedMm: 0,
        isPeriodTraceTtu: false,
        peakRainrateBeforeMmHr: 0,
        peakRainrateAfterMmHr: 0,
        peakHourlyAfterMm: 0,
        peakHourlyWibLabel: null,
        rainyHoursCount: 0,
        rainyDaysCount: 0,
        maxDailyAfterMm: 0,
        dominantIntensityClass: "Tidak Ada",
        hasRainActivity: false,
        coveragePct: 0,
      },
      referenceMetrics: {
        available: false,
        sourceLabel:
          refMode === "neighbor_aws"
            ? refStationLabel
            : refMode === "reference_model"
              ? referenceModelLabel
              : "Tanpa Pembanding",
        pairedHours: 0,
        refTotalMm: 0,
        correctedPairedTotalMm: 0,
        biasTotalMm: 0,
        maeMmPerHour: null,
        rmseMmPerHour: null,
        pearsonR: null,
        rainThresholdMm: RAIN_HOUR_THRESHOLD_MM,
        hit: 0,
        miss: 0,
        falseAlarm: 0,
        correctNegative: 0,
      },
      staleStatus: {
        isStale: false,
        latestTimestampMs: null,
        latestWibLabel: null,
        lagMinutes: null,
        message: null,
      },
    };
  }

  const tsArr: number[] = new Array(n);
  const rfBefore: Array<number | null> = new Array(n);
  const rrBefore: Array<number | null> = new Array(n);
  const rfAfter: Array<number | null> = new Array(n);
  const rrAfter: Array<number | null> = new Array(n);
  const flagsPerRow: RainfallFlagCode[][] = Array.from({ length: n }, () => []);
  const notesPerRow: string[] = new Array(n).fill("");

  let missingRecords = 0;
  let sentinelOrNegativeCount = 0;
  let transientDropCount = 0;
  let extremeSpikeCount = 0;
  let utcResetCount = 0;

  // Langkah 1: Baca nilai mentah & sanitasi nilai kosong, sentinel, negatif, dan di luar batas fisik
  for (let i = 0; i < n; i++) {
    const rec = sorted[i];
    const obj = rec as unknown as Record<string, unknown>;
    tsArr[i] = rec.timestamp;

    const rawRf = readRawNumeric(obj, ["rainfall", "rain"]);
    const rawRr = readRawNumeric(obj, ["rainrate", "rain_rate"]);
    rfBefore[i] = rawRf;
    rrBefore[i] = rawRr;

    let cleanRf = rawRf;
    let cleanRr = rawRr;

    if (rawRf === null) {
      missingRecords++;
      pushFlag(flagsPerRow[i], "MISSING_NULL");
      notesPerRow[i] = "Pembacaan curah hujan kosong/null";
    } else if (isSentinelNumber(rawRf)) {
      sentinelOrNegativeCount++;
      pushFlag(flagsPerRow[i], "SENTINEL_ERROR");
      cleanRf = null;
      notesPerRow[i] = `Nilai sentinel (${rawRf}) dibersihkan`;
    } else if (rawRf < rfBounds.physicalMin) {
      sentinelOrNegativeCount++;
      pushFlag(flagsPerRow[i], "NEGATIVE_VALUE");
      cleanRf = 0;
      notesPerRow[i] = `Nilai negatif (${rawRf} mm) dijepit ke 0.0 mm`;
    } else if (rawRf > rfBounds.physicalMax) {
      pushFlag(flagsPerRow[i], "OUT_OF_BOUNDS");
      cleanRf = null;
      notesPerRow[i] = `Melebihi batas fisik (${rawRf} > ${rfBounds.physicalMax} mm)`;
    }

    if (rawRr !== null) {
      if (isSentinelNumber(rawRr)) {
        sentinelOrNegativeCount++;
        pushFlag(flagsPerRow[i], "SENTINEL_ERROR");
        cleanRr = 0;
        notesPerRow[i] = notesPerRow[i]
          ? `${notesPerRow[i]}; sentinel rainrate (${rawRr})`
          : `Nilai sentinel laju hujan (${rawRr}) dibersihkan`;
      } else if (rawRr < rrBounds.physicalMin) {
        sentinelOrNegativeCount++;
        pushFlag(flagsPerRow[i], "NEGATIVE_VALUE");
        cleanRr = 0;
        notesPerRow[i] = notesPerRow[i]
          ? `${notesPerRow[i]}; rainrate negatif (${rawRr})`
          : `Laju hujan negatif (${rawRr} mm/jam) dijepit ke 0.0`;
      } else if (rawRr > rrBounds.physicalMax) {
        pushFlag(flagsPerRow[i], "OUT_OF_BOUNDS");
        cleanRr = null;
        notesPerRow[i] = notesPerRow[i]
          ? `${notesPerRow[i]}; rainrate > ${rrBounds.physicalMax}`
          : `Laju hujan melebihi batas fisik (${rawRr} > ${rrBounds.physicalMax} mm/jam)`;
      } else if (rawRr > rrBounds.tropicalMax) {
        extremeSpikeCount++;
        pushFlag(flagsPerRow[i], "EXTREME_SPIKE");
        notesPerRow[i] = notesPerRow[i]
          ? `${notesPerRow[i]}; laju hujan ekstrem (${rawRr} mm/jam)`
          : `Laju hujan sangat ekstrem (${rawRr} > ${rrBounds.tropicalMax} mm/jam)`;
      }
    }

    rfAfter[i] = cleanRf;
    rrAfter[i] = cleanRr;
  }

  // Langkah 2: Deteksi Reset Harian UTC Sah & Perbaikan Transient Zero-Drop
  // (Adaptasi langsung dari scientific_qc.py: detect_and_repair_rain_counter_drops)
  const maxDropMs = Math.max(60_000, maxDropMinutes * 60_000);
  if (mode === "repair_anomalies") {
    let i = 1;
    while (i < n) {
      const curTs = tsArr[i];
      const prevTs = tsArr[i - 1];
      const curRf = rfAfter[i];
      const prevRf = rfAfter[i - 1];

      if (curRf === null || prevRf === null) {
        i++;
        continue;
      }

      const curSec = Math.floor(curTs / 1000);
      const secOfDay = ((curSec % DAY_SEC) + DAY_SEC) % DAY_SEC;
      const nearUtcReset =
        secOfDay <= utcResetWindowSec || secOfDay >= DAY_SEC - utcResetWindowSec;
      const curDay = Math.floor(curSec / DAY_SEC);
      const prevDay = Math.floor(Math.floor(prevTs / 1000) / DAY_SEC);

      // Reset harian 00:00 UTC (07:00 WIB) yang sah
      if (
        curRf < prevRf &&
        curRf >= 0 &&
        curRf <= 5.0 &&
        (curDay > prevDay || nearUtcReset)
      ) {
        utcResetCount++;
        pushFlag(flagsPerRow[i], "UTC_DAILY_RESET_VALID");
        if (!notesPerRow[i]) {
          notesPerRow[i] = `Reset counter harian 00:00 UTC sah (${prevRf.toFixed(2)} → ${curRf.toFixed(2)} mm)`;
        }
        i++;
        continue;
      }

      // Cek lonjakan ekstrem searah (> 50 mm dalam 1 langkah)
      const stepDiff = curRf - prevRf;
      if (stepDiff > MAX_STEP_DELTA_MM) {
        extremeSpikeCount++;
        pushFlag(flagsPerRow[i], "EXTREME_SPIKE");
        // Jika titik berikutnya kembali ke plateau prevRf, pulihkan ke prevRf
        const nextRf = i + 1 < n ? rfAfter[i + 1] : null;
        if (nextRf !== null && Math.abs(nextRf - prevRf) <= 5.0) {
          rfAfter[i] = Number(prevRf.toFixed(3));
          notesPerRow[i] = `Lonjakan palsu (+${stepDiff.toFixed(2)} mm) dikembalikan ke ${prevRf.toFixed(2)} mm`;
        } else {
          notesPerRow[i] = `Lonjakan ekstrem +${stepDiff.toFixed(2)} mm dalam 1 langkah (perlu tinjauan)`;
        }
        i++;
        continue;
      }

      // Deteksi Transient Zero-Drop di luar jendela 00:00 UTC
      if (!nearUtcReset && prevRf > 0.1 && prevRf - curRf > 0.5 && curRf <= 5.0) {
        let recoverIdx = -1;
        for (let j = i + 1; j < n && tsArr[j] - curTs <= maxDropMs; j++) {
          const candRf = rfAfter[j];
          if (candRf === null) continue;
          const candDay = Math.floor(Math.floor(tsArr[j] / 1000) / DAY_SEC);
          if (candDay !== curDay) break;
          if (candRf >= prevRf - 0.1) {
            recoverIdx = j;
            break;
          }
        }

        if (recoverIdx !== -1) {
          const v0 = prevRf;
          const v1 = rfAfter[recoverIdx] as number;
          const t0 = prevTs;
          const t1 = tsArr[recoverIdx];
          const spanT = Math.max(1, t1 - t0);

          const rrLeft = rrAfter[i - 1];
          const rrRight = rrAfter[recoverIdx];
          const rrValidBounds =
            rrLeft !== null && rrRight !== null && rrLeft > 0.05 && rrRight > 0.05;

          for (let k = i; k < recoverIdx; k++) {
            const alpha = Math.min(1, Math.max(0, (tsArr[k] - t0) / spanT));
            rfAfter[k] = Number((v0 + alpha * (v1 - v0)).toFixed(3));
            if (rrValidBounds && (rrAfter[k] === null || (rrAfter[k] as number) <= 0.01)) {
              rrAfter[k] = Number(((rrLeft as number) + alpha * ((rrRight as number) - (rrLeft as number))).toFixed(3));
            }
            transientDropCount++;
            pushFlag(flagsPerRow[k], "TRANSIENT_ZERO_DROP");
            notesPerRow[k] = `Drop counter semu (${rfBefore[k] ?? "null"} → ${rfAfter[k]} mm) direkonstruksi linear`;
          }
          i = recoverIdx + 1;
          continue;
        }
      }

      i++;
    }
  } else {
    // Mode "reset_zero": nolkan seluruh pembacaan hujan non-nol pada periode terpilih (untuk kalibrasi/hujan palsu)
    for (let i = 0; i < n; i++) {
      const hadRain = (rfBefore[i] ?? 0) !== 0 || (rrBefore[i] ?? 0) !== 0;
      rfAfter[i] = 0;
      rrAfter[i] = 0;
      if (hadRain) {
        pushFlag(flagsPerRow[i], "CALIBRATION_ZERO_RESET");
        notesPerRow[i] = "Simulasi reset curah hujan & laju hujan ke 0.0 (kalibrasi)";
      }
    }
  }

  // Langkah 3: Hitung delta per langkah (Before naive vs After terproteksi)
  const deltasBefore = computeNaiveRawDeltas(tsArr, rfBefore, rrBefore);
  const afterStepInputs: RainStepInput[] = tsArr.map((tsMs, idx) => ({
    tsMs,
    rainfall: rfAfter[idx],
    rainrate: rrAfter[idx],
  }));
  const deltasAfter = new Array<number>(n).fill(0);
  let prevProtected: number | null = null;
  for (let i = 0; i < n; i++) {
    const dtSec = i > 0 ? (tsArr[i] - tsArr[i - 1]) / 1000 : 0;
    const { delta, nextPrevValidRainfall } = computeCumulativeRainDeltaStep(
      afterStepInputs,
      i,
      prevProtected,
      dtSec
    );
    deltasAfter[i] = Number(delta.toFixed(4));
    prevProtected = nextPrevValidRainfall;
  }

  // Langkah 4: Deteksi mismatch rainrate aktif tanpa kenaikan counter (>= 10 mnt berturut-turut) & TTU
  let mismatchStreakStartTs: number | null = null;
  let mismatchIndices: number[] = [];
  let traceTtuCount = 0;

  if (mode === "repair_anomalies") {
    for (let i = 0; i < n; i++) {
      const rr = rrAfter[i];
      const dAfter = deltasAfter[i];
      if (rr !== null && rr >= 5.0 && dAfter <= 0 && rfAfter[i] !== null) {
        if (mismatchStreakStartTs === null) mismatchStreakStartTs = tsArr[i];
        mismatchIndices.push(i);
      } else {
        if (
          mismatchStreakStartTs !== null &&
          mismatchIndices.length >= 3 &&
          tsArr[mismatchIndices[mismatchIndices.length - 1]] - mismatchStreakStartTs >= 10 * 60_000
        ) {
          for (const idx of mismatchIndices) {
            pushFlag(flagsPerRow[idx], "RATE_ACCUM_MISMATCH");
            if (!notesPerRow[idx]) {
              notesPerRow[idx] = `Laju hujan ${rrAfter[idx]} mm/jam namun akumulasi datar ≥10 mnt`;
            }
          }
        }
        mismatchStreakStartTs = null;
        mismatchIndices = [];
      }
    }
    if (
      mismatchStreakStartTs !== null &&
      mismatchIndices.length >= 3 &&
      tsArr[mismatchIndices[mismatchIndices.length - 1]] - mismatchStreakStartTs >= 10 * 60_000
    ) {
      for (const idx of mismatchIndices) {
        pushFlag(flagsPerRow[idx], "RATE_ACCUM_MISMATCH");
        if (!notesPerRow[idx]) {
          notesPerRow[idx] = `Laju hujan ${rrAfter[idx]} mm/jam namun akumulasi datar ≥10 mnt`;
        }
      }
    }
  }

  // Langkah 5: Rakit titik-titik hasil tinjauan
  const points: RainfallReviewPoint[] = new Array(n);
  let validRecords = 0;
  let flaggedRecords = 0;
  let repairedRecords = 0;
  let peakRainrateBefore = 0;
  let peakRainrateAfter = 0;
  let hasRainActivity = false;

  for (let i = 0; i < n; i++) {
    const wib = formatWibParts(tsArr[i]);
    const utc = formatUtcParts(tsArr[i]);
    const flags = flagsPerRow[i];

    const dAfter = deltasAfter[i];
    const isTraceTtu = dAfter > 0 && dAfter < TRACE_TTU_UPPER_MM;
    if (isTraceTtu) {
      traceTtuCount++;
      pushFlag(flags, "TRACE_TTU");
    }

    const rfChanged =
      rfBefore[i] !== rfAfter[i] &&
      !(rfBefore[i] !== null && rfAfter[i] !== null && Math.abs((rfBefore[i] as number) - (rfAfter[i] as number)) < 1e-4);
    const rrChanged =
      rrBefore[i] !== rrAfter[i] &&
      !(rrBefore[i] !== null && rrAfter[i] !== null && Math.abs((rrBefore[i] as number) - (rrAfter[i] as number)) < 1e-4);
    const isModified = rfChanged || rrChanged;

    const hasProblemFlag = flags.some(
      (f) => f !== "UTC_DAILY_RESET_VALID" && f !== "TRACE_TTU"
    );
    const isFlagged = hasProblemFlag;

    let severity: RainfallRowSeverity = "valid";
    if (isModified) {
      severity = "repaired";
      repairedRecords++;
    } else if (hasProblemFlag) {
      severity = "flagged";
    } else if (flags.length > 0) {
      severity = "info";
    }

    if (isFlagged) flaggedRecords++;
    if (!hasProblemFlag && rfBefore[i] !== null) validRecords++;

    if (rrBefore[i] !== null && (rrBefore[i] as number) > peakRainrateBefore && (rrBefore[i] as number) <= 500) {
      peakRainrateBefore = rrBefore[i] as number;
    }
    if (rrAfter[i] !== null && (rrAfter[i] as number) > peakRainrateAfter) {
      peakRainrateAfter = rrAfter[i] as number;
    }
    if ((rfBefore[i] ?? 0) > 0 || (rrBefore[i] ?? 0) > 0 || dAfter > 0) {
      hasRainActivity = true;
    }

    points[i] = {
      index: i,
      timestampMs: tsArr[i],
      timestampSec: Math.floor(tsArr[i] / 1000),
      wibDate: wib.wibDate,
      wibTime: wib.wibTime,
      wibDateTime: `${wib.wibDateTime} WIB`,
      utcDateTime: `${utc.utcDateTime} UTC`,
      hourKeyWib: wib.hourKeyWib,
      synopticDateUtc: utc.synopticDateUtc,
      rainfallBefore: rfBefore[i],
      rainfallAfter: rfAfter[i],
      rainrateBefore: rrBefore[i],
      rainrateAfter: rrAfter[i],
      deltaBeforeMm: deltasBefore[i],
      deltaAfterMm: dAfter,
      isModified,
      isFlagged,
      isTraceTtu,
      severity,
      flags,
      notes: notesPerRow[i] || (isTraceTtu ? "Hujan sangat kecil / TTU (<0.1 mm)" : "Valid"),
    };
  }

  // Langkah 6: Agregasi SUM Per Jam WIB + Pasangkan Referensi Per Jam
  const refByHour = buildHourlyReferenceMap(refMode, referenceGuidePoints, refStationRecords);
  const hourlyMap = new Map<
    string,
    {
      wibDate: string;
      hourLabel: string;
      timestampMs: number;
      sampleCount: number;
      validCount: number;
      flaggedCount: number;
      repairedCount: number;
      sumBefore: number;
      sumAfter: number;
      maxRrBefore: number;
      maxRrAfter: number;
      flags: RainfallFlagCode[];
    }
  >();

  for (const pt of points) {
    const wib = formatWibParts(pt.timestampMs);
    let b = hourlyMap.get(pt.hourKeyWib);
    if (!b) {
      b = {
        wibDate: pt.wibDate,
        hourLabel: wib.hourLabel,
        timestampMs: wib.hourStartMs,
        sampleCount: 0,
        validCount: 0,
        flaggedCount: 0,
        repairedCount: 0,
        sumBefore: 0,
        sumAfter: 0,
        maxRrBefore: 0,
        maxRrAfter: 0,
        flags: [],
      };
      hourlyMap.set(pt.hourKeyWib, b);
    }
    b.sampleCount++;
    if (!pt.isFlagged && pt.rainfallBefore !== null) b.validCount++;
    if (pt.isFlagged) b.flaggedCount++;
    if (pt.isModified) b.repairedCount++;
    b.sumBefore += pt.deltaBeforeMm;
    b.sumAfter += pt.deltaAfterMm;
    if (pt.rainrateBefore !== null && pt.rainrateBefore <= 500) {
      b.maxRrBefore = Math.max(b.maxRrBefore, pt.rainrateBefore);
    }
    if (pt.rainrateAfter !== null) {
      b.maxRrAfter = Math.max(b.maxRrAfter, pt.rainrateAfter);
    }
    for (const f of pt.flags) pushFlag(b.flags, f);
  }

  const hourly: HourlyRainfallBucket[] = Array.from(hourlyMap.entries())
    .sort((a, b) => a[1].timestampMs - b[1].timestampMs)
    .map(([hourKeyWib, b]) => {
      const sumBeforeMm = Number(b.sumBefore.toFixed(2));
      const sumAfterMm = Number(b.sumAfter.toFixed(2));
      const refVal = refByHour.has(hourKeyWib) ? Number((refByHour.get(hourKeyWib) as number).toFixed(2)) : null;
      const isTraceTtu = sumAfterMm > 0 && sumAfterMm < TRACE_TTU_UPPER_MM;
      return {
        hourKeyWib,
        wibDate: b.wibDate,
        hourLabel: b.hourLabel,
        timestampMs: b.timestampMs,
        sampleCount: b.sampleCount,
        validCount: b.validCount,
        flaggedCount: b.flaggedCount,
        repairedCount: b.repairedCount,
        sumBeforeMm,
        sumAfterMm,
        deltaCorrectionMm: Number((sumAfterMm - sumBeforeMm).toFixed(2)),
        maxRainrateBefore: Number(b.maxRrBefore.toFixed(2)),
        maxRainrateAfter: Number(b.maxRrAfter.toFixed(2)),
        referenceMm: refVal,
        diffVsRefMm: refVal !== null ? Number((sumAfterMm - refVal).toFixed(2)) : null,
        isTraceTtu,
        isRainHour: sumAfterMm >= RAIN_HOUR_THRESHOLD_MM,
        flags: b.flags,
      };
    });

  // Langkah 7: Agregasi SUM Harian Sinoptik UTC (00:00–24:00 UTC = 07:00–07:00 WIB)
  const dailyMap = new Map<
    string,
    {
      sampleCount: number;
      flaggedCount: number;
      repairedCount: number;
      totalBefore: number;
      totalAfter: number;
      peakRr: number;
      hourlySums: Map<string, number>;
      refHoursSeen: Set<string>;
      refTotal: number;
      hasRef: boolean;
    }
  >();

  for (const pt of points) {
    let d = dailyMap.get(pt.synopticDateUtc);
    if (!d) {
      d = {
        sampleCount: 0,
        flaggedCount: 0,
        repairedCount: 0,
        totalBefore: 0,
        totalAfter: 0,
        peakRr: 0,
        hourlySums: new Map(),
        refHoursSeen: new Set(),
        refTotal: 0,
        hasRef: false,
      };
      dailyMap.set(pt.synopticDateUtc, d);
    }
    d.sampleCount++;
    if (pt.isFlagged) d.flaggedCount++;
    if (pt.isModified) d.repairedCount++;
    d.totalBefore += pt.deltaBeforeMm;
    d.totalAfter += pt.deltaAfterMm;
    if (pt.rainrateAfter !== null) d.peakRr = Math.max(d.peakRr, pt.rainrateAfter);
    d.hourlySums.set(pt.hourKeyWib, (d.hourlySums.get(pt.hourKeyWib) ?? 0) + pt.deltaAfterMm);
    if (!d.refHoursSeen.has(pt.hourKeyWib) && refByHour.has(pt.hourKeyWib)) {
      d.refHoursSeen.add(pt.hourKeyWib);
      d.refTotal += refByHour.get(pt.hourKeyWib) as number;
      d.hasRef = true;
    }
  }

  const daily: DailyRainfallSummary[] = Array.from(dailyMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([synopticDateUtc, d]) => {
      const totalBeforeMm = Number(d.totalBefore.toFixed(2));
      const totalAfterMm = Number(d.totalAfter.toFixed(2));
      let peakHourlyMm = 0;
      let rainyHoursCount = 0;
      for (const hv of d.hourlySums.values()) {
        if (hv > peakHourlyMm) peakHourlyMm = hv;
        if (hv >= RAIN_HOUR_THRESHOLD_MM) rainyHoursCount++;
      }
      const isTraceTtu = totalAfterMm > 0 && totalAfterMm < TRACE_TTU_UPPER_MM;
      const nextDateMs = Date.parse(`${synopticDateUtc}T00:00:00Z`) + 86400_000;
      const nextDateStr = new Date(nextDateMs).toISOString().slice(0, 10);
      return {
        synopticDateUtc,
        periodLabelWib: `${synopticDateUtc} 07:00 – ${nextDateStr} 07:00 WIB`,
        sampleCount: d.sampleCount,
        rainyHoursCount,
        flaggedCount: d.flaggedCount,
        repairedCount: d.repairedCount,
        totalBeforeMm,
        totalAfterMm,
        referenceTotalMm: d.hasRef ? Number(d.refTotal.toFixed(2)) : null,
        peakHourlyMm: Number(peakHourlyMm.toFixed(2)),
        peakRainrateMmHr: Number(d.peakRr.toFixed(2)),
        isTraceTtu,
        intensityClass: classifyDailyRainIntensity(totalAfterMm, isTraceTtu),
      };
    });

  // Langkah 8: Evaluasi Statistik vs Referensi (Berpasangan per Jam)
  const pairedObs: number[] = [];
  const pairedRef: number[] = [];
  let hit = 0;
  let miss = 0;
  let falseAlarm = 0;
  let correctNegative = 0;

  for (const h of hourly) {
    if (h.referenceMm === null) continue;
    pairedObs.push(h.sumAfterMm);
    pairedRef.push(h.referenceMm);
    const obsWet = h.sumAfterMm >= RAIN_HOUR_THRESHOLD_MM;
    const refWet = h.referenceMm >= RAIN_HOUR_THRESHOLD_MM;
    if (obsWet && refWet) hit++;
    else if (!obsWet && refWet) miss++;
    else if (obsWet && !refWet) falseAlarm++;
    else correctNegative++;
  }

  const pairedHours = pairedObs.length;
  const sourceLabel =
    refMode === "neighbor_aws"
      ? refStationLabel
      : refMode === "reference_model"
        ? referenceModelLabel
        : "Tanpa Pembanding";

  let maeMmPerHour: number | null = null;
  let rmseMmPerHour: number | null = null;
  let pearsonR: number | null = null;
  let refTotalMm = 0;
  let correctedPairedTotalMm = 0;

  if (pairedHours > 0) {
    refTotalMm = Number(pairedRef.reduce((a, b) => a + b, 0).toFixed(2));
    correctedPairedTotalMm = Number(pairedObs.reduce((a, b) => a + b, 0).toFixed(2));
    let sumAbs = 0;
    let sumSq = 0;
    for (let i = 0; i < pairedHours; i++) {
      const err = pairedObs[i] - pairedRef[i];
      sumAbs += Math.abs(err);
      sumSq += err * err;
    }
    maeMmPerHour = Number((sumAbs / pairedHours).toFixed(2));
    rmseMmPerHour = Number(Math.sqrt(sumSq / pairedHours).toFixed(2));
    pearsonR = computePearsonR(pairedObs, pairedRef);
  }

  const referenceMetrics: RainfallReferenceMetrics = {
    available: refMode !== "none" && pairedHours > 0,
    sourceLabel,
    pairedHours,
    refTotalMm,
    correctedPairedTotalMm,
    biasTotalMm: Number((correctedPairedTotalMm - refTotalMm).toFixed(2)),
    maeMmPerHour,
    rmseMmPerHour,
    pearsonR,
    rainThresholdMm: RAIN_HOUR_THRESHOLD_MM,
    hit,
    miss,
    falseAlarm,
    correctNegative,
  };

  // Langkah 9: Status Kelengkapan & Peringatan Data Basi (Stale)
  const latestTimestampMs = tsArr[n - 1];
  const latestWib = formatWibParts(latestTimestampMs);
  const effectiveEnd = Math.min(rangeEndMs ?? nowMs, nowMs);
  const lagMinutes = Math.max(0, Math.round((effectiveEnd - latestTimestampMs) / 60_000));
  const isStale = lagMinutes > staleThresholdMinutes;
  const staleStatus: RainfallStaleStatus = {
    isStale,
    latestTimestampMs,
    latestWibLabel: `${latestWib.wibDateTime} WIB`,
    lagMinutes,
    message: isStale
      ? `Data terakhir tercatat ${latestWib.wibDateTime} WIB (tertinggal ${(lagMinutes / 60).toFixed(1)} jam dari batas akhir rentang).`
      : null,
  };

  // Hitung kelengkapan slot jam terhadap rentang waktu
  const spanStart = rangeStartMs ?? tsArr[0];
  const expectedHours = Math.max(1, Math.ceil(Math.max(HOUR_MS, effectiveEnd - spanStart) / HOUR_MS));
  const coveragePct = Number(Math.min(100, (hourly.length / expectedHours) * 100).toFixed(1));

  // Total & Puncak Periode
  const totalBeforeMm = Number(points.reduce((acc, p) => acc + p.deltaBeforeMm, 0).toFixed(2));
  const totalAfterMm = Number(points.reduce((acc, p) => acc + p.deltaAfterMm, 0).toFixed(2));
  const ghostRainReducedMm = Number(Math.max(0, totalBeforeMm - totalAfterMm).toFixed(2));
  const isPeriodTraceTtu = totalAfterMm > 0 && totalAfterMm < TRACE_TTU_UPPER_MM;

  let peakHourlyAfterMm = 0;
  let peakHourlyWibLabel: string | null = null;
  let rainyHoursCount = 0;
  for (const h of hourly) {
    if (h.sumAfterMm > peakHourlyAfterMm) {
      peakHourlyAfterMm = h.sumAfterMm;
      peakHourlyWibLabel = `${h.hourKeyWib} WIB`;
    }
    if (h.isRainHour) rainyHoursCount++;
  }

  let maxDailyAfterMm = 0;
  let rainyDaysCount = 0;
  for (const d of daily) {
    if (d.totalAfterMm > maxDailyAfterMm) maxDailyAfterMm = d.totalAfterMm;
    if (d.totalAfterMm >= RAIN_HOUR_THRESHOLD_MM) rainyDaysCount++;
  }

  const dominantIntensityClass = classifyDailyRainIntensity(
    maxDailyAfterMm > 0 ? maxDailyAfterMm : totalAfterMm,
    isPeriodTraceTtu
  );

  return {
    mode,
    refMode,
    points,
    hourly,
    daily,
    summary: {
      totalRecords: n,
      validRecords,
      missingRecords,
      flaggedRecords,
      repairedRecords,
      transientDropCount,
      sentinelOrNegativeCount,
      extremeSpikeCount,
      utcResetCount,
      traceTtuCount,
      totalBeforeMm,
      totalAfterMm,
      ghostRainReducedMm,
      isPeriodTraceTtu,
      peakRainrateBeforeMmHr: Number(peakRainrateBefore.toFixed(2)),
      peakRainrateAfterMmHr: Number(peakRainrateAfter.toFixed(2)),
      peakHourlyAfterMm: Number(peakHourlyAfterMm.toFixed(2)),
      peakHourlyWibLabel,
      rainyHoursCount,
      rainyDaysCount,
      maxDailyAfterMm: Number(maxDailyAfterMm.toFixed(2)),
      dominantIntensityClass,
      hasRainActivity,
      coveragePct,
    },
    referenceMetrics,
    staleStatus,
  };
}
