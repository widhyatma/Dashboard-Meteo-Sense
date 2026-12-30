// components/koreksi-data/imputationQc.ts
// Pure, framework-agnostic automated QC checks for 1-minute meteorological gap imputation.

import { resolveVariableBounds } from "@/lib/meteorologicalQcBounds";

export type ImputationQcStatus = "valid" | "suspect";

export interface ImputationQcEvaluation {
  qcStatus: ImputationQcStatus;
  qcReasons: string[];
}

export interface ImputationQcSummary {
  totalImputed: number;
  validCount: number;
  suspectCount: number;
}

export interface ImputationQcResult {
  byTimestamp: Map<number, ImputationQcEvaluation>;
  summary: ImputationQcSummary;
}

export interface GrossRangeRule {
  min?: number;
  max?: number;
  label: string;
  unit: string;
}

export interface StepRule {
  maxDeltaPerMinute: number;
  unit: string;
}

export interface ImputationQcConfig {
  grossRange: Record<string, GrossRangeRule>;
  maxStepPerMinute: Record<string, StepRule>;
  localDeviation: {
    windowMinutes: number;
    expandedWindowMinutes: number;
    madZThreshold: number;
    madScaleFactor: number;
    minSamples: number;
    shortGapMaxMinutes: number;
    shortGapOvershootRatio: number;
    shortGapMinMargin: Record<string, number>;
  };
  crossParameter: {
    dewAboveTempTolerance: number;
    nightStartHourWib: number;
    nightEndHourWib: number;
    nightMaxLux: number;
  };
}

/**
 * Konfigurasi ambang QC default terpusat agar mudah disesuaikan di satu tempat.
 */
export const DEFAULT_IMPUTATION_QC_CONFIG: ImputationQcConfig = {
  grossRange: {
    temperature: { min: -10, max: 55, label: "Suhu Udara", unit: "°C" },
    humidity: { min: 0, max: 100, label: "RH", unit: "%" },
    pressure: { min: 965.24, max: 1055.24, label: "Tekanan Udara", unit: "hPa" },
    dew: { min: -15, max: 45, label: "Titik Embun", unit: "°C" },
    dewpoint: { min: -15, max: 45, label: "Titik Embun", unit: "°C" },
    rainfall: { min: 0, max: 1000, label: "Curah Hujan", unit: "mm" },
    rainrate: { min: 0, max: 500, label: "Laju Hujan", unit: "mm/jam" },
    lux: { min: 0, max: 200000, label: "Intensitas Cahaya", unit: "lux" },
    soil_temp: { min: -5, max: 65, label: "Suhu Tanah", unit: "°C" },
    windSpeed: { min: 0, max: 75, label: "Kecepatan Angin", unit: "m/s" },
    wind_speed: { min: 0, max: 75, label: "Kecepatan Angin", unit: "m/s" },
    volt: { min: 2.4, max: 28, label: "Tegangan", unit: "V" },
  },
  maxStepPerMinute: {
    temperature: { maxDeltaPerMinute: 2.0, unit: "°C" },
    humidity: { maxDeltaPerMinute: 15.0, unit: "%" },
    pressure: { maxDeltaPerMinute: 1.5, unit: "hPa" },
    dew: { maxDeltaPerMinute: 2.0, unit: "°C" },
    dewpoint: { maxDeltaPerMinute: 2.0, unit: "°C" },
    soil_temp: { maxDeltaPerMinute: 1.2, unit: "°C" },
    volt: { maxDeltaPerMinute: 1.5, unit: "V" },
  },
  localDeviation: {
    windowMinutes: 20,
    expandedWindowMinutes: 30,
    madZThreshold: 3.5,
    madScaleFactor: 1.4826,
    minSamples: 5,
    shortGapMaxMinutes: 15,
    shortGapOvershootRatio: 0.25,
    shortGapMinMargin: {
      temperature: 0.8,
      humidity: 5.0,
      pressure: 0.8,
      dew: 0.8,
      dewpoint: 0.8,
      soil_temp: 0.8,
      rainfall: 1.0,
      rainrate: 5.0,
      lux: 500,
      windSpeed: 2.0,
      volt: 0.5,
    },
  },
  crossParameter: {
    dewAboveTempTolerance: 0.05,
    nightStartHourWib: 19,
    nightEndHourWib: 5,
    nightMaxLux: 50,
  },
};

export interface QcGridPointInput {
  timestamp: number;
  rawVal: number | null;
  imputedVal: number;
  isOriginal: boolean;
  isImputed: boolean;
  temperature?: number;
  humidity?: number;
  pressure?: number;
  dew?: number;
  dewpoint?: number;
  rainfall?: number;
  rainrate?: number;
  lux?: number;
  soil_temp?: number;
  windSpeed?: number;
  volt?: number;
}

export interface QcGapSegmentInput {
  startIndex: number;
  endIndex: number;
  startTs: number;
  endTs: number;
  durationMinutes: number;
  valBefore: number | null;
  valAfter: number | null;
}

export interface QcRawRecordLike {
  timestamp: number;
  temperature?: number;
  humidity?: number;
  pressure?: number;
  dew?: number;
  dewpoint?: number;
  lux?: number;
  windSpeed?: number;
  wind_speed?: number;
}

const WIB_OFFSET_MS = 7 * 3600 * 1000;
const MINUTE_MS = 60 * 1000;

function snapMinute(tsMs: number): number {
  return Math.round(tsMs / MINUTE_MS) * MINUTE_MS;
}

function readOptionalFinite(rec: Record<string, unknown> | undefined, key: string): number | null {
  if (!rec) return null;
  let raw = rec[key];
  if ((raw === undefined || raw === null) && (key === "dew" || key === "dewpoint")) {
    raw = key === "dew" ? rec.dewpoint : rec.dew;
  }
  if ((raw === undefined || raw === null) && (key === "windSpeed" || key === "wind_speed")) {
    raw = key === "windSpeed" ? rec.wind_speed : rec.windSpeed;
  }
  if (raw === undefined || raw === null || raw === "") return null;
  const num = Number(raw);
  return Number.isFinite(num) ? num : null;
}

function computeMedian(sortedAsc: number[]): number {
  const n = sortedAsc.length;
  if (n === 0) return NaN;
  const mid = Math.floor(n / 2);
  if (n % 2 === 1) return sortedAsc[mid];
  return (sortedAsc[mid - 1] + sortedAsc[mid]) / 2;
}

function computeMedianAndMad(values: number[]): { median: number; mad: number } {
  if (values.length === 0) return { median: NaN, mad: NaN };
  const sorted = [...values].sort((a, b) => a - b);
  const median = computeMedian(sorted);
  const absDevs = sorted.map((v) => Math.abs(v - median)).sort((a, b) => a - b);
  const mad = computeMedian(absDevs);
  return { median, mad };
}

function getWibHourMinute(tsMs: number): { hour: number; minute: number; hhmm: string } {
  const wib = new Date(tsMs + WIB_OFFSET_MS);
  const hour = wib.getUTCHours();
  const minute = wib.getUTCMinutes();
  const hh = String(hour).padStart(2, "0");
  const mm = String(minute).padStart(2, "0");
  return { hour, minute, hhmm: `${hh}:${mm}` };
}

function formatSignedDelta(delta: number, unit: string): string {
  const sign = delta >= 0 ? "+" : "";
  return `${sign}${delta.toFixed(1)}${unit}`;
}

function getPointValue(pt: QcGridPointInput): number | null {
  const v = pt.isOriginal ? pt.rawVal : pt.imputedVal;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/**
 * Menjalankan 4 uji QC otomatis (Gross Range, Step Check, Local MAD / Short-Gap Overshoot,
 * dan Cross-Parameter Consistency) pada seluruh titik hasil imputasi dalam grid 1-menit.
 */
export function evaluateImputationGridQc(
  grid: QcGridPointInput[],
  segments: QcGapSegmentInput[],
  varKey: string,
  rawRecords: QcRawRecordLike[] = [],
  config: ImputationQcConfig = DEFAULT_IMPUTATION_QC_CONFIG,
  elevationM?: number
): ImputationQcResult {
  const byTimestamp = new Map<number, ImputationQcEvaluation>();
  let totalImputed = 0;
  let validCount = 0;
  let suspectCount = 0;

  if (!grid || grid.length === 0) {
    return {
      byTimestamp,
      summary: { totalImputed: 0, validCount: 0, suspectCount: 0 },
    };
  }

  // Indeks data asli per menit untuk pemeriksaan cross-parameter bila tersedia
  const rawByMinute = new Map<number, QcRawRecordLike>();
  for (let i = 0; i < rawRecords.length; i++) {
    const r = rawRecords[i];
    if (typeof r.timestamp === "number" && Number.isFinite(r.timestamp)) {
      rawByMinute.set(snapMinute(r.timestamp), r);
    }
  }

  // Peta indeks grid -> segmen gap yang melingkupinya
  const segmentByIndex = new Map<number, QcGapSegmentInput>();
  for (let s = 0; s < segments.length; s++) {
    const seg = segments[s];
    const start = Math.max(0, seg.startIndex);
    const end = Math.min(grid.length - 1, seg.endIndex);
    for (let idx = start; idx <= end; idx++) {
      segmentByIndex.set(idx, seg);
    }
  }

  // Daftar titik asli terurut untuk pencarian cepat jendela lokal MAD
  const originalPoints: Array<{ ts: number; val: number }> = [];
  for (let i = 0; i < grid.length; i++) {
    const pt = grid[i];
    if (pt.isOriginal && typeof pt.rawVal === "number" && Number.isFinite(pt.rawVal)) {
      originalPoints.push({ ts: pt.timestamp, val: pt.rawVal });
    }
  }

  const medianVoltSample =
    varKey === "volt" && originalPoints.length > 0
      ? computeMedian(originalPoints.map((p) => p.val).sort((a, b) => a - b))
      : null;
  const resolvedBounds = resolveVariableBounds(varKey, {
    elevationM,
    medianVolt: medianVoltSample,
  });
  const baseRangeRule = config.grossRange[varKey];
  const rangeRule: GrossRangeRule | undefined = baseRangeRule
    ? {
        ...baseRangeRule,
        min: resolvedBounds.physicalMin,
        max: resolvedBounds.physicalMax,
      }
    : undefined;
  const tropicalMin = resolvedBounds.tropicalMin;
  const tropicalMax = resolvedBounds.tropicalMax;
  const stepRule = config.maxStepPerMinute[varKey];
  const localCfg = config.localDeviation;
  const crossCfg = config.crossParameter;

  const collectLocalOriginals = (centerTs: number, radiusMin: number, seg?: QcGapSegmentInput): number[] => {
    const radiusMs = radiusMin * MINUTE_MS;
    const minTs = seg ? seg.startTs - radiusMs : centerTs - radiusMs;
    const maxTs = seg ? seg.endTs + radiusMs : centerTs + radiusMs;
    const vals: number[] = [];
    for (let k = 0; k < originalPoints.length; k++) {
      const op = originalPoints[k];
      if (op.ts >= minTs && op.ts <= maxTs) {
        vals.push(op.val);
      } else if (op.ts > maxTs) {
        break;
      }
    }
    return vals;
  };

  for (let i = 0; i < grid.length; i++) {
    const pt = grid[i];
    if (!pt.isImputed) continue;

    totalImputed++;
    const reasons: string[] = [];
    const val = pt.imputedVal;

    if (typeof val !== "number" || !Number.isFinite(val)) {
      reasons.push("Nilai hasil imputasi tidak valid (NaN/kosong)");
    } else {
      // 1. Uji Batas Fisis & Kewajaran Klimatologis Tropis Sadar-Elevasi
      if (rangeRule) {
        if (rangeRule.min !== undefined && val < rangeRule.min) {
          reasons.push(
            `Melampaui batas fisis ${rangeRule.label} < ${rangeRule.min}${rangeRule.unit} (nilai: ${val.toFixed(1)}${rangeRule.unit})`
          );
        } else if (rangeRule.max !== undefined && val > rangeRule.max) {
          reasons.push(
            `Melampaui batas fisis ${rangeRule.label} > ${rangeRule.max}${rangeRule.unit} (nilai: ${val.toFixed(1)}${rangeRule.unit})`
          );
        } else if (val < tropicalMin || val > tropicalMax) {
          reasons.push(
            `Di luar rentang kewajaran iklim tropis [${tropicalMin}..${tropicalMax}${rangeRule.unit}] (nilai: ${val.toFixed(1)}${rangeRule.unit})`
          );
        }
      }

      // 2. Uji Laju Perubahan (Step Check) terhadap titik valid tepat sebelum & sesudahnya
      if (stepRule) {
        if (i > 0) {
          const prevPt = grid[i - 1];
          const prevVal = getPointValue(prevPt);
          if (prevVal !== null) {
            const dtMin = Math.max(1, (pt.timestamp - prevPt.timestamp) / MINUTE_MS);
            const delta = val - prevVal;
            const rate = Math.abs(delta) / dtMin;
            if (rate > stepRule.maxDeltaPerMinute) {
              reasons.push(
                `Lonjakan ${formatSignedDelta(delta, stepRule.unit)}/menit dari menit sebelumnya (batas ≤ ${stepRule.maxDeltaPerMinute}${stepRule.unit}/m)`
              );
            }
          }
        }
        if (i + 1 < grid.length) {
          const nextPt = grid[i + 1];
          const nextVal = getPointValue(nextPt);
          if (nextVal !== null) {
            const dtMin = Math.max(1, (nextPt.timestamp - pt.timestamp) / MINUTE_MS);
            const delta = nextVal - val;
            const rate = Math.abs(delta) / dtMin;
            if (rate > stepRule.maxDeltaPerMinute) {
              reasons.push(
                `Lonjakan ${formatSignedDelta(-delta, stepRule.unit)}/menit terhadap menit berikutnya (batas ≤ ${stepRule.maxDeltaPerMinute}${stepRule.unit}/m)`
              );
            }
          }
        }
      }

      // 3. Uji Deviasi Lokal & Overshoot (Robust Z-Score / MAD + Short-Gap Anchor Overshoot)
      const seg = segmentByIndex.get(i);
      let localVals = collectLocalOriginals(pt.timestamp, localCfg.windowMinutes, seg);
      if (localVals.length < localCfg.minSamples) {
        localVals = collectLocalOriginals(pt.timestamp, localCfg.expandedWindowMinutes, seg);
      }

      if (localVals.length >= localCfg.minSamples) {
        const { median, mad } = computeMedianAndMad(localVals);
        if (Number.isFinite(mad) && mad > 0) {
          const robustSigma = localCfg.madScaleFactor * mad;
          const robustZ = Math.abs(val - median) / robustSigma;
          if (robustZ > localCfg.madZThreshold) {
            reasons.push(
              `Deviasi lokal ekstrem terhadap tren sekitar (Robust Z = ${robustZ.toFixed(1)}, median ${median.toFixed(1)})`
            );
          }
        }
      }

      if (
        seg &&
        seg.durationMinutes <= localCfg.shortGapMaxMinutes &&
        typeof seg.valBefore === "number" &&
        Number.isFinite(seg.valBefore) &&
        typeof seg.valAfter === "number" &&
        Number.isFinite(seg.valAfter)
      ) {
        const anchorMin = Math.min(seg.valBefore, seg.valAfter);
        const anchorMax = Math.max(seg.valBefore, seg.valAfter);
        const span = anchorMax - anchorMin;
        const minMargin = localCfg.shortGapMinMargin[varKey] ?? 0.5;
        const margin = Math.max(span * localCfg.shortGapOvershootRatio, minMargin);
        if (val < anchorMin - margin || val > anchorMax + margin) {
          reasons.push(
            `Indikasi overshoot terhadap tren lokal (di luar rentang pengapit ${anchorMin.toFixed(1)}–${anchorMax.toFixed(1)})`
          );
        }
      }

      // 4. Uji Konsistensi Antar-Parameter (Cross-Parameter Check)
      const ptRecord = pt as unknown as Record<string, unknown>;
      const rawMinuteRec = rawByMinute.get(snapMinute(pt.timestamp)) as unknown as Record<string, unknown> | undefined;

      const tempVal =
        varKey === "temperature"
          ? val
          : readOptionalFinite(ptRecord, "temperature") ?? readOptionalFinite(rawMinuteRec, "temperature");
      const dewVal =
        varKey === "dew" || varKey === "dewpoint"
          ? val
          : readOptionalFinite(ptRecord, "dew") ?? readOptionalFinite(rawMinuteRec, "dew");

      if (
        (varKey === "temperature" || varKey === "dew" || varKey === "dewpoint") &&
        tempVal !== null &&
        dewVal !== null &&
        dewVal > tempVal + crossCfg.dewAboveTempTolerance
      ) {
        reasons.push(
          `Inkonsistensi antar-parameter: titik embun (${dewVal.toFixed(1)}°C) melebihi suhu udara (${tempVal.toFixed(1)}°C)`
        );
      }

      const luxVal =
        varKey === "lux"
          ? val
          : readOptionalFinite(ptRecord, "lux") ?? readOptionalFinite(rawMinuteRec, "lux");

      if (varKey === "lux" && luxVal !== null) {
        const { hour, hhmm } = getWibHourMinute(pt.timestamp);
        const isNightWib = hour >= crossCfg.nightStartHourWib || hour < crossCfg.nightEndHourWib;
        if (isNightWib && luxVal > crossCfg.nightMaxLux) {
          reasons.push(
            `Inkonsistensi jam malam: intensitas cahaya ${luxVal.toFixed(0)} lux pada ${hhmm} WIB`
          );
        }
      }
    }

    const qcStatus: ImputationQcStatus = reasons.length > 0 ? "suspect" : "valid";
    if (qcStatus === "suspect") {
      suspectCount++;
    } else {
      validCount++;
    }
    byTimestamp.set(snapMinute(pt.timestamp), { qcStatus, qcReasons: reasons });
  }

  return {
    byTimestamp,
    summary: {
      totalImputed,
      validCount,
      suspectCount,
    },
  };
}
