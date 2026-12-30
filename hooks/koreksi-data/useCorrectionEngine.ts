import { useState, useMemo, useCallback, useEffect } from "react";
import {
  SensorDate,
  BatchSensorFieldUpdate,
  BatchRecordQualityFlag,
  FullAuditDiffEntry,
  batchUpdateSensorFields,
  type ServerBatchAuditInput,
  type LogCorrectionResult,
} from "@/lib/FetchingSensorData";
import {
  computeStatsSummary,
  pickRepresentativeSampleDiffs,
  type AuditSampleDiff,
  type CorrectionActionCategory,
} from "@/lib/correctionAuditHelpers";
import {
  WeatherVarMeta,
  CorrectionMethod,
  InterpolationSubMethod,
  SolarRefSource,
  CorrectedRecord,
  AnomalyFlag,
  LoadedDataContext,
  formatWibShortDateTime,
  readFiniteField,
} from "@/components/koreksi-data/types";
import { isRainProtectedVar } from "@/components/koreksi-data/nodeVariables";
import {
  interpolateTimeLinear,
  interpolateCubicHermite,
  interpolateHermiteWithSlopes,
  computePchipSlopes,
  computeAkimaSlopes,
  interpolateModelGuided,
  recalculateRHMagnus,
  calculateDewPointMagnus,
  interpolateSolarCosineHermite,
} from "@/lib/meteorologicalInterpolation";
import { useToast } from "@/hooks/use-toast";

export interface VariableCorrectionStats {
  count: number;
  modifiedCount: number;
  modifiedPercent: string;
  rawMin: string;
  rawMax: string;
  rawMean: string;
  corrMean: string;
  rawStd: string;
  corrStd: string;
  corrMin: string;
  corrMax: string;
  rawDiurnalRange: string;
  corrDiurnalRange: string;
  rhModifiedCount: number;
  meanRhRecovery: string;
  dewModifiedCount: number;
  pressureModifiedCount: number;
  autoDewDerivedCount: number;
}

export interface VariableCorrectionSummary {
  meta: WeatherVarMeta;
  isIncluded: boolean;
  anomalyCount: number;
  modifiedCount: number;
  isRainProtected: boolean;
  isAutoDewDerived: boolean;
}

export interface UseCorrectionEngineParams {
  rawRecords: SensorDate[];
  activeVariables: WeatherVarMeta[];
  selectedVariables: WeatherVarMeta[];
  selectedVarKeySet: Set<string>;
  previewVar: WeatherVarMeta;
  effectiveAnomalySetByVar: Record<string, Set<number>>;
  anomaliesByVar: Record<string, AnomalyFlag[]>;
  getUnifiedRefValAtTimestamp: (ts: number, varKey: string) => number | null;
  baselineNightOffset: number;
  getBaselineNightOffset?: (varKey: string) => number;
  solarRefSource: SolarRefSource;
  historyLookbackDays: 1 | 3 | 7;
  activeRefLabel: string;
  refSeriesByVar: Record<string, (number | null)[]>;
  showReferenceGuide: boolean;
  sensorId: string;
  stationResetVersion: number;
  loadedContext: LoadedDataContext | null;
  isFilterDirty: boolean;
  isDarkMode: boolean;
  user?: { displayName?: string | null; email?: string | null };
  onCorrectionSuccess?: (auditResult?: LogCorrectionResult | null) => Promise<void>;
}

function buildSingleVarCorrectionResults(params: {
  rawRecords: SensorDate[];
  varMeta: WeatherVarMeta;
  isIncluded: boolean;
  effectiveAnomalySet: Set<number>;
  anomalyByIdx: Map<number, AnomalyFlag>;
  correctionMethod: CorrectionMethod;
  offsetValue: number;
  driftStart: number;
  driftEnd: number;
  clampMin: number;
  clampMax: number;
  scaleFactor: number;
  onlyAnomalies: boolean;
  interpolationSubMethod: InterpolationSubMethod;
  getUnifiedRefValAtTimestamp: (ts: number, varKey: string) => number | null;
  baselineNightOffset: number;
  getBaselineNightOffset?: (varKey: string) => number;
  syncRhRecovery: boolean;
  syncDewRecovery: boolean;
  syncPressureRecovery: boolean;
  pressureDriftThreshold: number;
  activeVarKeySet: Set<string>;
}): CorrectedRecord[] {
  const {
    rawRecords,
    varMeta,
    isIncluded,
    effectiveAnomalySet,
    anomalyByIdx,
    correctionMethod,
    offsetValue,
    driftStart,
    driftEnd,
    clampMin,
    clampMax,
    scaleFactor,
    onlyAnomalies,
    interpolationSubMethod,
    getUnifiedRefValAtTimestamp,
    baselineNightOffset,
    getBaselineNightOffset,
    syncRhRecovery,
    syncDewRecovery,
    syncPressureRecovery,
    pressureDriftThreshold,
    activeVarKeySet,
  } = params;

  if (rawRecords.length === 0) return [];
  const varKey = varMeta.key;
  const n = rawRecords.length;
  const t0 = rawRecords[0].timestamp;
  const t1 = rawRecords[n - 1].timestamp;
  const span = Math.max(1, t1 - t0);
  const rainProtected = isRainProtectedVar(varKey);

  // Jika variabel sedang dikecualikan dari eksekusi, tampilkan data asli apa adanya (read-only preview)
  if (!isIncluded) {
    return rawRecords.map((rec, idx) => {
      const rawValOpt = readFiniteField(rec, varKey);
      return {
        record: rec,
        timestamp: rec.timestamp,
        rawVal: rawValOpt,
        correctedVal: rawValOpt,
        diff: 0,
        isModified: false,
        anomalyFlag: anomalyByIdx.get(idx),
      };
    });
  }

  const validAnchors: Array<{ idx: number; timestamp: number; value: number }> = [];
  if (!rainProtected) {
    for (let i = 0; i < n; i++) {
      const val = readFiniteField(rawRecords[i], varKey);
      if (val !== null && !effectiveAnomalySet.has(i)) {
        validAnchors.push({ idx: i, timestamp: rawRecords[i].timestamp, value: val });
      }
    }
  }

  const firstValidVal = validAnchors.length > 0 ? validAnchors[0].value : 0;
  const pchipSlopes = !rainProtected ? computePchipSlopes(validAnchors) : [];
  const akimaSlopes = !rainProtected ? computeAkimaSlopes(validAnchors) : [];

  const findSurroundingAnchors = (targetIdx: number): { leftPos: number; rightPos: number } => {
    if (validAnchors.length === 0) return { leftPos: -1, rightPos: -1 };
    let lo = 0;
    let hi = validAnchors.length - 1;
    let leftPos = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (validAnchors[mid].idx < targetIdx) {
        leftPos = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    lo = 0;
    hi = validAnchors.length - 1;
    let rightPos = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (validAnchors[mid].idx > targetIdx) {
        rightPos = mid;
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }
    return { leftPos, rightPos };
  };

  return rawRecords.map((rec, idx) => {
    const rawValOpt = readFiniteField(rec, varKey);
    const rawVal = rawValOpt ?? NaN;
    const isAnomaly = effectiveAnomalySet.has(idx);
    const anomalyFlag = anomalyByIdx.get(idx);

    // Proteksi Fisika Curah Hujan:
    // Jangan pernah menginterpolasi linear/spline atau menggeser curah hujan secara global (mencegah hujan palsu).
    // Hanya jepit nilai yang melanggar batas fisik atmosfer [0, physicalMax] (1000 mm/hari, sehingga hujan lebat tropis tidak terpotong).
    if (rainProtected) {
      if (!Number.isFinite(rawVal)) {
        return {
          record: rec,
          timestamp: rec.timestamp,
          rawVal: null,
          correctedVal: null,
          diff: 0,
          isModified: false,
          anomalyFlag,
        };
      }
      const clampedRain = Math.min(varMeta.physicalMax, Math.max(0, rawVal));
      const roundedRain = Number(clampedRain.toFixed(varMeta.decimals));
      const diffRain = Number((roundedRain - rawVal).toFixed(varMeta.decimals));
      return {
        record: rec,
        timestamp: rec.timestamp,
        rawVal,
        correctedVal: roundedRain,
        diff: diffRain,
        isModified: Math.abs(diffRain) > 0.0001,
        anomalyFlag,
      };
    }

    if (onlyAnomalies && !isAnomaly) {
      const rawRh = readFiniteField(rec, "humidity") ?? undefined;
      const rawDew = readFiniteField(rec, "dew") ?? undefined;
      const rawPressure = readFiniteField(rec, "pressure") ?? undefined;
      const safeVal = Number.isFinite(rawVal) ? rawVal : null;
      return {
        record: rec,
        timestamp: rec.timestamp,
        rawVal: safeVal,
        correctedVal: safeVal,
        diff: 0,
        isModified: false,
        anomalyFlag,
        recoveredRhVal: rawRh,
        rawRhVal: rawRh,
        diffRh: 0,
        isRhModified: false,
        recoveredDewVal: rawDew,
        rawDewVal: rawDew,
        diffDew: 0,
        isDewModified: false,
        recoveredPressureVal: rawPressure,
        rawPressureVal: rawPressure,
        diffPressure: 0,
        isPressureModified: false,
      };
    }

    // Preserve long-gap missing values as null (do not fabricate data across > 15 min gaps)
    if (!Number.isFinite(rawVal)) {
      const pair = findSurroundingAnchors(idx);
      const spanMs =
        pair.leftPos !== -1 && pair.rightPos !== -1
          ? validAnchors[pair.rightPos].timestamp - validAnchors[pair.leftPos].timestamp
          : Infinity;
      if (spanMs > 15 * 60_000) {
        return {
          record: rec,
          timestamp: rec.timestamp,
          rawVal: null,
          correctedVal: null,
          diff: 0,
          isModified: false,
          anomalyFlag,
        };
      }
    }

    let targetVal = Number.isFinite(rawVal) ? rawVal : firstValidVal;

    switch (correctionMethod) {
      case "offset": {
        targetVal = targetVal + offsetValue;
        break;
      }
      case "drift": {
        const alpha = Math.min(1, Math.max(0, (rec.timestamp - t0) / span));
        const currentDrift = driftStart + alpha * (driftEnd - driftStart);
        targetVal = targetVal + currentDrift;
        break;
      }
      case "clamp": {
        targetVal = Math.min(clampMax, Math.max(clampMin, targetVal));
        break;
      }
      case "scale": {
        targetVal = targetVal * scaleFactor;
        break;
      }
      case "interpolate": {
        if (validAnchors.length === 0) break;

        let leftPos = 0;
        let rightPos = validAnchors.length - 1;

        if (onlyAnomalies) {
          const pair = findSurroundingAnchors(idx);
          leftPos = pair.leftPos;
          rightPos = pair.rightPos;
        }

        if (leftPos === -1 || rightPos === -1) {
          const edgePos = leftPos !== -1 ? leftPos : rightPos;
          const edgeAnchor = validAnchors[edgePos];
          if (
            interpolationSubMethod === "solar_cosine_hermite" ||
            interpolationSubMethod === "model_guided"
          ) {
            const refT = getUnifiedRefValAtTimestamp(rec.timestamp, varKey);
            const refEdge = getUnifiedRefValAtTimestamp(edgeAnchor.timestamp, varKey);
            targetVal =
              refT !== null &&
              refEdge !== null &&
              Number.isFinite(refT) &&
              Number.isFinite(refEdge)
                ? refT + (edgeAnchor.value - refEdge)
                : edgeAnchor.value;
          } else {
            targetVal = edgeAnchor.value;
          }
          break;
        }

        const anchorA = validAnchors[leftPos];
        const anchorB = validAnchors[rightPos];
        const slopeA = pchipSlopes[leftPos];
        const slopeB = pchipSlopes[rightPos];
        const anchorSpanMs = anchorB.timestamp - anchorA.timestamp;
        const maxPureSplineSpanMs = 120 * 60_000;

        if (interpolationSubMethod === "solar_cosine_hermite") {
          const refT = getUnifiedRefValAtTimestamp(rec.timestamp, varKey);
          const refA = getUnifiedRefValAtTimestamp(anchorA.timestamp, varKey);
          const refB = getUnifiedRefValAtTimestamp(anchorB.timestamp, varKey);

          if (refT !== null && refA !== null && refB !== null) {
            const varNightOffset =
              varKey === "temperature"
                ? baselineNightOffset
                : getBaselineNightOffset
                  ? getBaselineNightOffset(varKey)
                  : 0;
            targetVal = interpolateSolarCosineHermite(
              rec.timestamp,
              anchorA.timestamp,
              anchorB.timestamp,
              anchorA.value,
              anchorB.value,
              refT,
              refA,
              refB,
              varNightOffset
            );
          } else if (anchorSpanMs <= maxPureSplineSpanMs) {
            targetVal = interpolateCubicHermite(
              rec.timestamp,
              anchorA.timestamp,
              anchorA.value,
              anchorB.timestamp,
              anchorB.value,
              slopeA,
              slopeB
            );
          } else if (Number.isFinite(rawVal)) {
            targetVal = Math.min(varMeta.physicalMax, Math.max(varMeta.physicalMin, rawVal));
          }
        } else if (interpolationSubMethod === "model_guided") {
          const refT = getUnifiedRefValAtTimestamp(rec.timestamp, varKey);
          if (refT !== null || anchorSpanMs <= maxPureSplineSpanMs) {
            targetVal = interpolateModelGuided(
              rec.timestamp,
              anchorA.timestamp,
              anchorA.value,
              anchorB.timestamp,
              anchorB.value,
              (ts) => getUnifiedRefValAtTimestamp(ts, varKey),
              slopeA,
              slopeB
            );
          } else if (Number.isFinite(rawVal)) {
            targetVal = Math.min(varMeta.physicalMax, Math.max(varMeta.physicalMin, rawVal));
          }
        } else if (onlyAnomalies && anchorSpanMs > maxPureSplineSpanMs) {
          // Batas durasi maksimal kurva murni tanpa acuan (<= 120 menit) agar siklus diurnal tidak diratakan
          if (Number.isFinite(rawVal)) {
            targetVal = Math.min(varMeta.physicalMax, Math.max(varMeta.physicalMin, rawVal));
          }
        } else if (interpolationSubMethod === "cubic_pchip") {
          targetVal = interpolateCubicHermite(
            rec.timestamp,
            anchorA.timestamp,
            anchorA.value,
            anchorB.timestamp,
            anchorB.value,
            slopeA,
            slopeB
          );
        } else if (interpolationSubMethod === "akima") {
          targetVal = interpolateHermiteWithSlopes(
            rec.timestamp,
            anchorA.timestamp,
            anchorA.value,
            anchorB.timestamp,
            anchorB.value,
            akimaSlopes[leftPos],
            akimaSlopes[rightPos]
          );
        } else {
          targetVal = interpolateTimeLinear(
            rec.timestamp,
            anchorA.timestamp,
            anchorA.value,
            anchorB.timestamp,
            anchorB.value
          );
        }
        break;
      }
    }

    // Invarian Fisika Meteorologi (AGENTS.md Rule 3: RH 0..100%, non-negatif untuk lux/angin/volt)
    if (varKey === "humidity") {
      targetVal = Math.min(100, Math.max(0, targetVal));
    }
    if (varKey === "lux" || varKey === "windSpeed" || varKey === "volt") {
      targetVal = Math.max(0, targetVal);
    }

    const roundedVal = Number(targetVal.toFixed(varMeta.decimals));
    const diff = Number.isFinite(rawVal) ? roundedVal - rawVal : roundedVal;
    const isModified = Math.abs(diff) > 0.0001;

    // Coupled Solar Recovery khusus ketika varKey === "temperature"
    const reconstructSecondarySolarVar = (
      secKey: "dew" | "pressure",
      decimals: number,
      maxClamp?: number
    ): { raw?: number; recovered?: number; diff: number; modified: boolean } => {
      const rawSec = readFiniteField(rec, secKey);
      const out: { raw?: number; recovered?: number; diff: number; modified: boolean } = {
        raw: rawSec ?? undefined,
        diff: 0,
        modified: false,
      };
      if (validAnchors.length === 0) return out;

      const pair = onlyAnomalies
        ? findSurroundingAnchors(idx)
        : { leftPos: 0, rightPos: validAnchors.length - 1 };
      const aLeft = pair.leftPos !== -1 ? validAnchors[pair.leftPos] : null;
      const aRight = pair.rightPos !== -1 ? validAnchors[pair.rightPos] : null;
      if (!aLeft || !aRight) return out;

      const valA = readFiniteField(rawRecords[aLeft.idx], secKey);
      const valB = readFiniteField(rawRecords[aRight.idx], secKey);
      const refT = getUnifiedRefValAtTimestamp(rec.timestamp, secKey);
      const refA = getUnifiedRefValAtTimestamp(aLeft.timestamp, secKey);
      const refB = getUnifiedRefValAtTimestamp(aRight.timestamp, secKey);
      if (valA === null || valB === null || refT === null || refA === null || refB === null) {
        return out;
      }

      const secOffset = getBaselineNightOffset ? getBaselineNightOffset(secKey) : 0;
      let recSec = interpolateSolarCosineHermite(
        rec.timestamp,
        aLeft.timestamp,
        aRight.timestamp,
        valA,
        valB,
        refT,
        refA,
        refB,
        secOffset
      );
      if (maxClamp !== undefined) {
        recSec = Math.min(maxClamp, recSec);
      }
      const roundedSec = Number(recSec.toFixed(decimals));
      out.recovered = roundedSec;
      if (rawSec !== null) {
        out.diff = Number((roundedSec - rawSec).toFixed(decimals));
        out.modified = Math.abs(out.diff) > 0.01;
      } else {
        out.modified = true;
      }
      return out;
    };

    let recoveredDewVal: number | undefined = undefined;
    let rawDewVal: number | undefined = readFiniteField(rec, "dew") ?? undefined;
    let diffDew = 0;
    let isDewModified = false;

    if (varKey === "temperature" && syncDewRecovery && activeVarKeySet.has("dew")) {
      const dewRes = reconstructSecondarySolarVar("dew", 2, roundedVal);
      rawDewVal = dewRes.raw;
      recoveredDewVal = dewRes.recovered;
      diffDew = dewRes.diff;
      isDewModified = dewRes.modified;
    }

    let recoveredRhVal: number | undefined = undefined;
    let rawRhVal: number | undefined = undefined;
    let diffRh = 0;
    let isRhModified = false;

    const isCoolingOverheatedTemp =
      varKey === "temperature" &&
      isModified &&
      Number.isFinite(rawVal) &&
      roundedVal < rawVal - 0.05 &&
      (syncRhRecovery || anomalyFlag?.type === "solar_overheating");

    if (varKey === "temperature" && (syncRhRecovery || isCoolingOverheatedTemp) && activeVarKeySet.has("humidity")) {
      const rawRh = readFiniteField(rec, "humidity");
      if (rawRh !== null) rawRhVal = rawRh;

      // Kausalitas termodinamika: tekanan uap air / titik embun pra-pendinginan bersifat konservatif,
      // sehingga penurunan suhu sensor yang kepanasan memulihkan RH ke atas (bukan mengeringkan titik embun).
      let effectiveDew: number | null =
        recoveredDewVal ?? rawDewVal ?? readFiniteField(rec, "dew");
      if (
        (effectiveDew === null || effectiveDew === undefined) &&
        Number.isFinite(rawVal) &&
        rawRh !== null &&
        rawRh >= 1 &&
        rawRh <= 100
      ) {
        const invTd = calculateDewPointMagnus(rawVal, rawRh);
        if (Number.isFinite(invTd)) effectiveDew = invTd;
      }

      if (effectiveDew !== null && effectiveDew !== undefined) {
        const minRhFloor = rawRh !== null && rawRh < 10 ? 0.0 : 10.0;
        const calcRh = recalculateRHMagnus(
          roundedVal,
          Math.min(effectiveDew, roundedVal),
          minRhFloor,
          100.0
        );
        if (Number.isFinite(calcRh)) {
          recoveredRhVal = Number(Math.min(100, Math.max(0, calcRh)).toFixed(1));
          if (rawRh !== null) {
            diffRh = Number((recoveredRhVal - rawRh).toFixed(1));
            isRhModified = Math.abs(diffRh) > 0.1;
          }
        }
      }
    }

    let recoveredPressureVal: number | undefined = undefined;
    let rawPressureVal: number | undefined = readFiniteField(rec, "pressure") ?? undefined;
    let diffPressure = 0;
    let isPressureModified = false;

    if (
      varKey === "temperature" &&
      syncPressureRecovery &&
      activeVarKeySet.has("pressure") &&
      rawPressureVal != null
    ) {
      const refP = getUnifiedRefValAtTimestamp(rec.timestamp, "pressure");
      const offP = getBaselineNightOffset ? getBaselineNightOffset("pressure") : 0;
      const pDev =
        refP !== null && Number.isFinite(refP)
          ? Math.abs(rawPressureVal - (refP + offP))
          : 0;
      if (pDev >= pressureDriftThreshold) {
        const pRes = reconstructSecondarySolarVar("pressure", 2);
        rawPressureVal = pRes.raw;
        recoveredPressureVal = pRes.recovered;
        diffPressure = pRes.diff;
        isPressureModified = pRes.modified;
      }
    }

    return {
      record: rec,
      timestamp: rec.timestamp,
      rawVal: Number.isFinite(rawVal) ? rawVal : null,
      correctedVal: roundedVal,
      diff: Number(diff.toFixed(varMeta.decimals)),
      isModified,
      anomalyFlag,
      recoveredRhVal,
      rawRhVal,
      diffRh,
      isRhModified,
      recoveredDewVal,
      rawDewVal,
      diffDew,
      isDewModified,
      recoveredPressureVal,
      rawPressureVal,
      diffPressure,
      isPressureModified,
    };
  });
}

function buildStatsForVar(
  results: CorrectedRecord[],
  varMeta: WeatherVarMeta,
  autoDewDerivedCount: number
): VariableCorrectionStats | null {
  if (results.length === 0) return null;
  const rawVals = results
    .map((r) => r.rawVal)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  const corrVals = results
    .map((r) => r.correctedVal)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));

  const count = rawVals.length || 1;
  const modifiedItems = results.filter((r) => r.isModified);
  const modifiedCount = modifiedItems.length;

  const rawMean = rawVals.reduce((a, b) => a + b, 0) / count;
  const corrMean = corrVals.reduce((a, b) => a + b, 0) / (corrVals.length || 1);

  const rawStd = Math.sqrt(
    rawVals.map((x) => Math.pow(x - rawMean, 2)).reduce((a, b) => a + b, 0) / count
  );
  const corrStd = Math.sqrt(
    corrVals.map((x) => Math.pow(x - corrMean, 2)).reduce((a, b) => a + b, 0) /
      (corrVals.length || 1)
  );

  const rhModifiedItems = modifiedItems.filter(
    (m) => m.isRhModified && m.recoveredRhVal != null && m.rawRhVal != null
  );
  const meanRhRecovery =
    rhModifiedItems.length > 0
      ? rhModifiedItems.reduce((acc, m) => acc + (m.diffRh || 0), 0) / rhModifiedItems.length
      : 0;

  const dewModifiedItems = modifiedItems.filter(
    (m) => m.isDewModified && m.recoveredDewVal != null
  );
  const pressureModifiedItems = modifiedItems.filter(
    (m) => m.isPressureModified && m.recoveredPressureVal != null
  );

  return {
    count,
    modifiedCount,
    modifiedPercent: ((modifiedCount / count) * 100).toFixed(1),
    rawMin: rawVals.length > 0 ? Math.min(...rawVals).toFixed(varMeta.decimals) : "0",
    rawMax: rawVals.length > 0 ? Math.max(...rawVals).toFixed(varMeta.decimals) : "0",
    rawMean: rawMean.toFixed(varMeta.decimals),
    corrMean: corrMean.toFixed(varMeta.decimals),
    rawStd: rawStd.toFixed(varMeta.decimals),
    corrStd: corrStd.toFixed(varMeta.decimals),
    corrMin: corrVals.length > 0 ? Math.min(...corrVals).toFixed(varMeta.decimals) : "0",
    corrMax: corrVals.length > 0 ? Math.max(...corrVals).toFixed(varMeta.decimals) : "0",
    rawDiurnalRange:
      rawVals.length > 0
        ? (Math.max(...rawVals) - Math.min(...rawVals)).toFixed(varMeta.decimals)
        : "0",
    corrDiurnalRange:
      corrVals.length > 0
        ? (Math.max(...corrVals) - Math.min(...corrVals)).toFixed(varMeta.decimals)
        : "0",
    rhModifiedCount: rhModifiedItems.length,
    meanRhRecovery: meanRhRecovery.toFixed(1),
    dewModifiedCount: dewModifiedItems.length,
    pressureModifiedCount: pressureModifiedItems.length,
    autoDewDerivedCount,
  };
}

function buildEChartsOptionForVar(params: {
  correctedResults: CorrectedRecord[];
  varMeta: WeatherVarMeta;
  anomalies: AnomalyFlag[];
  showReferenceGuide: boolean;
  refSeries: (number | null)[];
  activeRefLabel: string;
  isDarkMode: boolean;
  compact?: boolean;
}) {
  const {
    correctedResults,
    varMeta,
    anomalies,
    showReferenceGuide,
    refSeries,
    activeRefLabel,
    isDarkMode,
    compact = false,
  } = params;
  if (correctedResults.length === 0) return {};

  const timeLabels = correctedResults.map((r) => formatWibShortDateTime(r.timestamp));
  const rawSeries = correctedResults.map((r) => r.rawVal);
  const corrSeries = correctedResults.map((r) => r.correctedVal);

  const validRefVals =
    showReferenceGuide && refSeries.length > 0
      ? refSeries.filter((v): v is number => typeof v === "number" && Number.isFinite(v))
      : [];

  const allVals = [...rawSeries, ...corrSeries, ...validRefVals].filter(
    (v): v is number => typeof v === "number" && Number.isFinite(v)
  );

  let yMin: number | undefined = undefined;
  let yMax: number | undefined = undefined;

  if (allVals.length > 0) {
    const minVal = Math.min(...allVals);
    const maxVal = Math.max(...allVals);
    const spanVal = Math.max(0.5, maxVal - minVal);
    const pad = spanVal * 0.08;

    if (varMeta.key === "rainfall" || varMeta.key === "rainrate") {
      yMin = 0;
      yMax = maxVal > 0 ? Number((maxVal * 1.1).toFixed(2)) : 10;
    } else if (varMeta.key === "humidity") {
      yMin = Number(Math.max(0, minVal - pad).toFixed(1));
      yMax = Number(Math.min(100, maxVal + pad).toFixed(1));
    } else {
      yMin = Number((minVal - pad).toFixed(2));
      yMax = Number((maxVal + pad).toFixed(2));
    }

    if (yMin === yMax) {
      yMin = Number((yMin - 1).toFixed(2));
      yMax = Number((yMax + 1).toFixed(2));
    }
  }

  // Group consecutive anomalies into clusters (AGENTS.md Rule 9)
  const clusters: Array<{
    type: string;
    items: AnomalyFlag[];
    peakItem: AnomalyFlag;
    startIndex: number;
    endIndex: number;
  }> = [];

  const sortedAnomalies = [...anomalies]
    .filter((a) => Number.isFinite(a.value))
    .sort((a, b) => a.index - b.index);

  for (const anom of sortedAnomalies) {
    const lastCluster = clusters[clusters.length - 1];
    if (
      lastCluster &&
      lastCluster.type === anom.type &&
      anom.index - lastCluster.endIndex <= 3
    ) {
      lastCluster.items.push(anom);
      lastCluster.endIndex = anom.index;
      const isHigher =
        anom.type === "solar_overheating" || anom.type === "spike_jump"
          ? anom.value > lastCluster.peakItem.value
          : Math.abs(anom.value) > Math.abs(lastCluster.peakItem.value);
      if (isHigher) {
        lastCluster.peakItem = anom;
      }
    } else {
      clusters.push({
        type: anom.type,
        items: [anom],
        peakItem: anom,
        startIndex: anom.index,
        endIndex: anom.index,
      });
    }
  }

  const markPointData = compact
    ? []
    : clusters.map((c) => {
        const count = c.items.length;
        const countSuffix = count > 1 ? ` (${count}p)` : "";
        const labelText =
          c.type === "physical_boundary"
            ? `Fisik${countSuffix}`
            : c.type === "solar_overheating"
              ? `Surya${countSuffix}`
              : c.type === "flatline"
                ? `Flat${countSuffix}`
                : `Spike${countSuffix}`;

        return {
          name: c.peakItem.reason,
          coord: [c.peakItem.index, c.peakItem.value],
          value: labelText,
          symbolSize: 30,
          itemStyle: {
            color: c.type === "solar_overheating" ? "#F59E0B" : "#EF4444",
          },
          label: {
            fontSize: 9,
            fontWeight: 600,
          },
        };
      });

  const markAreaData = clusters
    .filter((c) => c.items.length >= 2)
    .map((c) => [
      {
        xAxis: c.startIndex,
        itemStyle: {
          color:
            c.type === "solar_overheating"
              ? "rgba(245, 158, 11, 0.12)"
              : "rgba(239, 68, 68, 0.10)",
        },
      },
      {
        xAxis: c.endIndex,
      },
    ]);

  const seriesList: any[] = [
    {
      name: "Mentah",
      type: "line",
      data: rawSeries,
      showSymbol: !compact && correctedResults.length < 50,
      lineStyle: { color: "#EF4444", width: compact ? 1.5 : 2 },
      itemStyle: { color: "#EF4444" },
      ...(markPointData.length > 0 ? { markPoint: { data: markPointData } } : {}),
      ...(markAreaData.length > 0 ? { markArea: { silent: true, data: markAreaData } } : {}),
    },
    {
      name: "Terkoreksi",
      type: "line",
      data: corrSeries,
      showSymbol: !compact && correctedResults.length < 50,
      lineStyle: { color: "#10B981", width: compact ? 1.8 : 2.5 },
      itemStyle: { color: "#10B981" },
      areaStyle: { color: "rgba(16, 185, 129, 0.08)" },
    },
  ];

  if (showReferenceGuide && refSeries.length > 0) {
    seriesList.push({
      name: `Acuan (${activeRefLabel})`,
      type: "line",
      data: refSeries,
      showSymbol: false,
      lineStyle: { color: "#06B6D4", type: "dashed", width: compact ? 1.2 : 1.8 },
      itemStyle: { color: "#06B6D4" },
    });
  }

  return {
    tooltip: {
      trigger: "axis",
      confine: true,
      axisPointer: {
        type: "cross",
        crossStyle: { color: isDarkMode ? "#64748B" : "#94A3B8" },
      },
      backgroundColor: isDarkMode ? "rgba(15, 23, 42, 0.95)" : "rgba(255, 255, 255, 0.97)",
      borderColor: isDarkMode ? "#334155" : "#E2E8F0",
      textStyle: { color: isDarkMode ? "#F8FAFC" : "#0F172A", fontSize: compact ? 11 : 12 },
      formatter: (paramsArr: any) => {
        if (!Array.isArray(paramsArr) || paramsArr.length === 0) return "";
        const idx = paramsArr[0].dataIndex;
        const r = correctedResults[idx];
        if (!r) return "";

        let html = `<div style="padding:2px;font-family:inherit;"><div style="font-weight:700;font-size:11px;margin-bottom:4px;">${formatWibShortDateTime(r.timestamp)} WIB</div>`;
        const rawDisplay = r.rawVal !== null ? `${r.rawVal} ${varMeta.unit}` : "-";
        const corrDisplay = r.correctedVal !== null ? `${r.correctedVal} ${varMeta.unit}` : "-";
        const diffDisplay =
          r.diff !== null ? `${r.diff >= 0 ? "+" : ""}${r.diff} ${varMeta.unit}` : "-";

        html += `<div style="font-size:11px;display:flex;justify-content:space-between;gap:12px;"><span style="color:#EF4444">Mentah:</span> <strong>${rawDisplay}</strong></div>`;
        html += `<div style="font-size:11px;display:flex;justify-content:space-between;gap:12px;"><span style="color:#10B981">Terkoreksi:</span> <strong>${corrDisplay}</strong></div>`;
        if (r.isModified) {
          html += `<div style="font-size:11px;display:flex;justify-content:space-between;gap:12px;color:${isDarkMode ? "#34D399" : "#059669"};font-weight:700;"><span>Selisih (Δ):</span> <span>${diffDisplay}</span></div>`;
        }
        if (showReferenceGuide && refSeries[idx] !== null && refSeries[idx] !== undefined) {
          html += `<div style="font-size:11px;display:flex;justify-content:space-between;gap:12px;color:${isDarkMode ? "#22D3EE" : "#0891B2"};margin-top:3px;"><span>${activeRefLabel}:</span> <span>${refSeries[idx]} ${varMeta.unit}</span></div>`;
        }
        html += `</div>`;
        return html;
      },
    },
    legend: compact
      ? { show: false }
      : {
          type: "scroll",
          data: seriesList.map((s) => s.name),
          textStyle: { color: isDarkMode ? "#94A3B8" : "#475569", fontSize: 11 },
          top: 0,
          left: 10,
          right: 10,
        },
    grid: compact
      ? { left: 36, right: 12, top: 16, bottom: 22, containLabel: true }
      : { left: 45, right: 20, top: 40, bottom: 28, containLabel: true },
    xAxis: {
      type: "category",
      boundaryGap: false,
      data: timeLabels,
      axisLine: { lineStyle: { color: isDarkMode ? "#334155" : "#CBD5E1" } },
      axisLabel: { color: isDarkMode ? "#94A3B8" : "#64748B", fontSize: compact ? 9 : 10 },
    },
    yAxis: {
      type: "value",
      name: compact ? undefined : `${varMeta.label} (${varMeta.unit})`,
      nameTextStyle: { color: isDarkMode ? "#94A3B8" : "#64748B", fontSize: 11, align: "left" },
      min: yMin,
      max: yMax,
      axisLine: { lineStyle: { color: isDarkMode ? "#334155" : "#CBD5E1" } },
      splitLine: { lineStyle: { color: isDarkMode ? "#1E293B" : "#F1F5F9" } },
      axisLabel: { color: isDarkMode ? "#94A3B8" : "#64748B", fontSize: compact ? 9 : 10 },
    },
    series: seriesList,
  };
}

export function useCorrectionEngine({
  rawRecords,
  activeVariables,
  selectedVariables,
  selectedVarKeySet,
  previewVar,
  effectiveAnomalySetByVar,
  anomaliesByVar,
  getUnifiedRefValAtTimestamp,
  baselineNightOffset,
  getBaselineNightOffset,
  solarRefSource,
  historyLookbackDays,
  activeRefLabel,
  refSeriesByVar,
  showReferenceGuide,
  sensorId,
  stationResetVersion,
  loadedContext,
  isFilterDirty,
  isDarkMode,
  onCorrectionSuccess,
}: UseCorrectionEngineParams) {
  const { toast } = useToast();

  // Correction Method Configuration
  const [correctionMethod, setCorrectionMethod] = useState<CorrectionMethod>("interpolate");
  const [offsetValue, setOffsetValue] = useState<number>(0);
  const [driftStart, setDriftStart] = useState<number>(0);
  const [driftEnd, setDriftEnd] = useState<number>(0);
  const [clampMin, setClampMin] = useState<number>(previewVar.physicalMin);
  const [clampMax, setClampMax] = useState<number>(previewVar.physicalMax);
  const [scaleFactor, setScaleFactor] = useState<number>(1.0);

  const [onlyAnomalies, setOnlyAnomalies] = useState<boolean>(true);
  const [enableSolarAnomalyCheck, setEnableSolarAnomalyCheck] = useState<boolean>(false);
  const [interpolationSubMethod, setInterpolationSubMethod] =
    useState<InterpolationSubMethod>("solar_cosine_hermite");
  const [solarThreshold, setSolarThreshold] = useState<number>(0.7);
  const [pressureDriftThreshold, setPressureDriftThreshold] = useState<number>(0.6);
  const [syncRhRecovery, setSyncRhRecovery] = useState<boolean>(true);
  const [syncDewRecovery, setSyncDewRecovery] = useState<boolean>(false);
  const [syncPressureRecovery, setSyncPressureRecovery] = useState<boolean>(false);

  // Modal & Applying State
  const [isApplying, setIsApplying] = useState<boolean>(false);
  const [showConfirmModal, setShowConfirmModal] = useState<boolean>(false);
  const [auditNotes, setAuditNotes] = useState<string>("");

  // Sync preview clamp inputs whenever preview variable changes
  useEffect(() => {
    setClampMin(previewVar.physicalMin);
    setClampMax(previewVar.physicalMax);
  }, [previewVar.key, previewVar.physicalMin, previewVar.physicalMax]);

  // Reset all correction drafts & modals cleanly whenever station changes
  useEffect(() => {
    setOffsetValue(0);
    setDriftStart(0);
    setDriftEnd(0);
    setScaleFactor(1.0);
    setEnableSolarAnomalyCheck(false);
    setSyncDewRecovery(false);
    setSyncRhRecovery(true);
    setSyncPressureRecovery(false);
    setShowConfirmModal(false);
    setAuditNotes("");
  }, [stationResetVersion]);

  const activeVarKeySet = useMemo(
    () => new Set(activeVariables.map((v) => v.key)),
    [activeVariables]
  );

  // Multi-variable calculation across ALL active variables simultaneously
  const {
    correctedResultsByVar,
    statsByVar,
    autoDewCount,
    allBatchUpdates,
    allRecordFlags,
    allFullDiffs,
    fieldUpdateCounts,
  } = useMemo(() => {
    const byVar: Record<string, CorrectedRecord[]> = {};
    if (rawRecords.length === 0 || activeVariables.length === 0) {
      return {
        correctedResultsByVar: byVar,
        statsByVar: {} as Record<string, VariableCorrectionStats | null>,
        autoDewCount: 0,
        allBatchUpdates: [] as BatchSensorFieldUpdate[],
        allRecordFlags: [] as BatchRecordQualityFlag[],
        allFullDiffs: [] as FullAuditDiffEntry[],
        fieldUpdateCounts: {} as Record<string, number>,
      };
    }

    // Pass 1: Hitung tiap variabel aktif secara terpisah dengan batas fisik masing-masing
    for (const varMeta of activeVariables) {
      const anomList = anomaliesByVar[varMeta.key] || [];
      const anomalyByIdx = new Map<number, AnomalyFlag>();
      for (const a of anomList) anomalyByIdx.set(a.index, a);

      const useCustomClamp = varMeta.key === previewVar.key;
      byVar[varMeta.key] = buildSingleVarCorrectionResults({
        rawRecords,
        varMeta,
        isIncluded: selectedVarKeySet.has(varMeta.key),
        effectiveAnomalySet: effectiveAnomalySetByVar[varMeta.key] || new Set<number>(),
        anomalyByIdx,
        correctionMethod,
        offsetValue,
        driftStart,
        driftEnd,
        clampMin: useCustomClamp ? clampMin : varMeta.physicalMin,
        clampMax: useCustomClamp ? clampMax : varMeta.physicalMax,
        scaleFactor,
        onlyAnomalies,
        interpolationSubMethod,
        getUnifiedRefValAtTimestamp,
        baselineNightOffset,
        getBaselineNightOffset,
        syncRhRecovery,
        syncDewRecovery,
        syncPressureRecovery,
        pressureDriftThreshold,
        activeVarKeySet,
      });
    }

    // Pass 2: Integrasikan pemulihan simultan Solar Recovery (dari temperature) ke variabel pasangannya
    const tempResults = byVar["temperature"];
    const tempSelected = selectedVarKeySet.has("temperature");
    const solarDewAppliedIdx = new Set<number>();
    const solarRhProtectedIdx = new Set<number>();
    const forcedDewClampIdx = new Set<number>();

    if (tempResults && tempSelected) {
      for (let i = 0; i < tempResults.length; i++) {
        const tItem = tempResults[i];
        if (!tItem.isModified) continue;

        const isSolarOverheatingPoint =
          tItem.anomalyFlag?.type === "solar_overheating" ||
          (tItem.rawVal !== null &&
            tItem.correctedVal !== null &&
            tItem.correctedVal < tItem.rawVal - 0.05 &&
            (enableSolarAnomalyCheck ||
              (correctionMethod === "interpolate" &&
                interpolationSubMethod === "solar_cosine_hermite")));

        if (isSolarOverheatingPoint) {
          solarRhProtectedIdx.add(i);
        }

        if (
          syncDewRecovery &&
          tItem.isDewModified &&
          tItem.recoveredDewVal != null &&
          byVar["dew"] &&
          selectedVarKeySet.has("dew")
        ) {
          const dRow = byVar["dew"][i];
          const rawD = dRow.rawVal;
          const nextD = Number(tItem.recoveredDewVal.toFixed(2));
          const diffD = rawD !== null ? Number((nextD - rawD).toFixed(2)) : nextD;
          byVar["dew"][i] = {
            ...dRow,
            correctedVal: nextD,
            diff: diffD,
            isModified: Math.abs(diffD) > 0.0001,
          };
          solarDewAppliedIdx.add(i);
        }

        if (
          (syncRhRecovery || isSolarOverheatingPoint) &&
          tItem.isRhModified &&
          tItem.recoveredRhVal != null &&
          byVar["humidity"] &&
          selectedVarKeySet.has("humidity")
        ) {
          const hRow = byVar["humidity"][i];
          const rawH = hRow.rawVal;
          const nextH = Number(tItem.recoveredRhVal.toFixed(1));
          const diffH = rawH !== null ? Number((nextH - rawH).toFixed(1)) : nextH;
          byVar["humidity"][i] = {
            ...hRow,
            correctedVal: nextH,
            diff: diffH,
            isModified: Math.abs(diffH) > 0.0001,
          };
        }

        if (
          syncPressureRecovery &&
          tItem.isPressureModified &&
          tItem.recoveredPressureVal != null &&
          byVar["pressure"] &&
          selectedVarKeySet.has("pressure")
        ) {
          const pRow = byVar["pressure"][i];
          const rawP = pRow.rawVal;
          const nextP = Number(tItem.recoveredPressureVal.toFixed(2));
          const diffP = rawP !== null ? Number((nextP - rawP).toFixed(2)) : nextP;
          byVar["pressure"][i] = {
            ...pRow,
            correctedVal: nextP,
            diff: diffP,
            isModified: Math.abs(diffP) > 0.0001,
          };
        }

        // Hukum mutlak Td <= T: sekalipun chip `dew` sedang tidak dipilih oleh operator,
        // apabila T diturunkan hingga di bawah nilai `dew` eksisting di RTDB, jepit `dew` ke `T`
        // agar tidak meninggalkan rekaman supersaturasi non-fisis (Td > T) di database.
        if (byVar["dew"] && tItem.correctedVal !== null) {
          const dRow = byVar["dew"][i];
          const curDew = dRow.correctedVal ?? dRow.rawVal;
          if (curDew !== null && curDew > tItem.correctedVal + 0.005) {
            const clampedTd = Number(tItem.correctedVal.toFixed(2));
            const rawD = dRow.rawVal;
            const diffD = rawD !== null ? Number((clampedTd - rawD).toFixed(2)) : clampedTd;
            byVar["dew"][i] = {
              ...dRow,
              correctedVal: clampedTd,
              diff: diffD,
              isModified: Math.abs(diffD) > 0.0001,
            };
            forcedDewClampIdx.add(i);
          }
        }
      }
    }

    // Pass 3: Konsistensi otomatis Titik Embun (`dew`) via August-Roche-Magnus
    // Jangan pernah menarik turun `dew` dari RH mentah yang tertekan panas pada titik overheating surya
    // (karena pada overheating surya, Td bersifat konservatif dan RH yang seharusnya naik).
    let derivedDewCount = 0;
    if (byVar["dew"] && selectedVarKeySet.has("dew")) {
      const tArr = byVar["temperature"];
      const hArr = byVar["humidity"];
      for (let i = 0; i < rawRecords.length; i++) {
        if (solarDewAppliedIdx.has(i)) continue;
        const tChanged = Boolean(tArr?.[i]?.isModified);
        const hChanged = Boolean(hArr?.[i]?.isModified);
        if (!tChanged && !hChanged) continue;

        // Jika titik ini adalah pendinginan overheating surya dan RH belum dipulihkan (mis. chip RH dimatikan),
        // pertahankan Td konservatif (cukup jaga batas atas Td <= T) tanpa mengeringkan Td secara semu.
        if (solarRhProtectedIdx.has(i) && !hChanged) {
          continue;
        }

        const tEff = tArr?.[i]?.correctedVal ?? readFiniteField(rawRecords[i], "temperature");
        const hEff = hArr?.[i]?.correctedVal ?? readFiniteField(rawRecords[i], "humidity");
        if (tEff === null || hEff === null) continue;

        const calcTd = calculateDewPointMagnus(tEff, hEff);
        if (!Number.isFinite(calcTd)) continue;

        const dRow = byVar["dew"][i];
        const nextTd = Number(Math.min(tEff, calcTd).toFixed(2));
        const rawD = dRow.rawVal;
        const diffD = rawD !== null ? Number((nextTd - rawD).toFixed(2)) : nextTd;
        if (Math.abs(diffD) > 0.005) {
          byVar["dew"][i] = {
            ...dRow,
            correctedVal: nextTd,
            diff: diffD,
            isModified: true,
          };
          derivedDewCount++;
        }
      }
    }

    // Hitung statistik per variabel & kumpulkan seluruh batch updates + quality flags + full raw backups
    const statsMap: Record<string, VariableCorrectionStats | null> = {};
    const updates: BatchSensorFieldUpdate[] = [];
    const fullDiffs: FullAuditDiffEntry[] = [];
    const countsByField: Record<string, number> = {};
    const dedupe = new Set<string>();
    const flagMapByTs = new Map<number, BatchRecordQualityFlag>();

    const defaultQcFlag: 1 | 2 | 3 =
      correctionMethod === "interpolate" &&
      (interpolationSubMethod === "solar_cosine_hermite" ||
        interpolationSubMethod === "model_guided")
        ? solarRefSource === "station_aws"
          ? 1
          : solarRefSource === "model_global"
            ? 2
            : 3
        : 3;
    const statusTag =
      enableSolarAnomalyCheck ||
      (correctionMethod === "interpolate" && interpolationSubMethod === "solar_cosine_hermite")
        ? "corrected_solar_qc"
        : onlyAnomalies
          ? `corrected_anomaly_${correctionMethod}`
          : `corrected_${correctionMethod}`;

    for (const varMeta of activeVariables) {
      const arr = byVar[varMeta.key] || [];
      statsMap[varMeta.key] = buildStatsForVar(
        arr,
        varMeta,
        varMeta.key === "dew" ? derivedDewCount : 0
      );

      const varIsSelected = selectedVarKeySet.has(varMeta.key);

      for (let i = 0; i < arr.length; i++) {
        if (!varIsSelected && !(varMeta.key === "dew" && forcedDewClampIdx.has(i))) {
          continue;
        }
        const item = arr[i];
        if (!item.isModified || item.correctedVal === null) continue;
        const tsSec = Math.floor(item.timestamp / 1000);
        const key = `${tsSec}:${varMeta.key}`;
        if (dedupe.has(key)) continue;
        dedupe.add(key);
        updates.push({
          timestampInSeconds: tsSec,
          field: varMeta.key,
          newValue: item.correctedVal,
        });
        fullDiffs.push({
          ts: item.timestamp,
          f: varMeta.key,
          raw: item.rawVal,
          clean: item.correctedVal,
        });
        countsByField[varMeta.key] = (countsByField[varMeta.key] || 0) + 1;
        if (!flagMapByTs.has(tsSec)) {
          flagMapByTs.set(tsSec, {
            timestampInSeconds: tsSec,
            status: statusTag,
            qc_flag: defaultQcFlag,
          });
        }
      }
    }

    return {
      correctedResultsByVar: byVar,
      statsByVar: statsMap,
      autoDewCount: derivedDewCount,
      allBatchUpdates: updates,
      allRecordFlags: Array.from(flagMapByTs.values()),
      allFullDiffs: fullDiffs,
      fieldUpdateCounts: countsByField,
    };
  }, [
    rawRecords,
    activeVariables,
    selectedVarKeySet,
    previewVar.key,
    effectiveAnomalySetByVar,
    anomaliesByVar,
    correctionMethod,
    offsetValue,
    driftStart,
    driftEnd,
    clampMin,
    clampMax,
    scaleFactor,
    onlyAnomalies,
    enableSolarAnomalyCheck,
    interpolationSubMethod,
    getUnifiedRefValAtTimestamp,
    baselineNightOffset,
    getBaselineNightOffset,
    solarRefSource,
    syncRhRecovery,
    syncDewRecovery,
    syncPressureRecovery,
    pressureDriftThreshold,
    activeVarKeySet,
  ]);

  // Variable summaries for UI cards / badges
  const variableSummaries = useMemo<VariableCorrectionSummary[]>(() => {
    return activeVariables.map((meta) => ({
      meta,
      isIncluded: selectedVarKeySet.has(meta.key),
      anomalyCount: (anomaliesByVar[meta.key] || []).length,
      modifiedCount: fieldUpdateCounts[meta.key] || 0,
      isRainProtected: isRainProtectedVar(meta.key),
      isAutoDewDerived: meta.key === "dew" && autoDewCount > 0,
    }));
  }, [activeVariables, selectedVarKeySet, anomaliesByVar, fieldUpdateCounts, autoDewCount]);

  // Focused preview variable accessors (0 recomputation when switching previewVar!)
  const correctedResults = useMemo(
    () => correctedResultsByVar[previewVar.key] || [],
    [correctedResultsByVar, previewVar.key]
  );

  const modifiedItems = useMemo(
    () => correctedResults.filter((r) => r.isModified),
    [correctedResults]
  );

  const stats = useMemo(
    () => statsByVar[previewVar.key] || null,
    [statsByVar, previewVar.key]
  );

  const totalModifiedPoints = allBatchUpdates.length;
  const modifiedVarCount = useMemo(
    () => Object.values(fieldUpdateCounts).filter((c) => c > 0).length,
    [fieldUpdateCounts]
  );

  // Main interactive ECharts option for focused previewVar
  const chartOptions = useMemo(() => {
    return buildEChartsOptionForVar({
      correctedResults,
      varMeta: previewVar,
      anomalies: anomaliesByVar[previewVar.key] || [],
      showReferenceGuide,
      refSeries: refSeriesByVar[previewVar.key] || [],
      activeRefLabel,
      isDarkMode,
      compact: false,
    });
  }, [
    correctedResults,
    previewVar,
    anomaliesByVar,
    showReferenceGuide,
    refSeriesByVar,
    activeRefLabel,
    isDarkMode,
  ]);

  // Compact ECharts options per active variable for Grid view (no recalculation)
  const miniChartOptionsByVar = useMemo<Record<string, any>>(() => {
    const out: Record<string, any> = {};
    for (const v of activeVariables) {
      out[v.key] = buildEChartsOptionForVar({
        correctedResults: correctedResultsByVar[v.key] || [],
        varMeta: v,
        anomalies: anomaliesByVar[v.key] || [],
        showReferenceGuide,
        refSeries: refSeriesByVar[v.key] || [],
        activeRefLabel,
        isDarkMode,
        compact: true,
      });
    }
    return out;
  }, [
    activeVariables,
    correctedResultsByVar,
    anomaliesByVar,
    showReferenceGuide,
    refSeriesByVar,
    activeRefLabel,
    isDarkMode,
  ]);

  // Residual & Transition Diagnostic Plot: Excess_ΔT(t) (only when temperature is active on node)
  const excessChartOptions = useMemo(() => {
    if (!activeVarKeySet.has("temperature") || rawRecords.length === 0) return null;
    const labels: string[] = [];
    const excessSeries: (number | null)[] = [];
    let hasFinite = false;

    for (let i = 0; i < rawRecords.length; i++) {
      const r = rawRecords[i];
      labels.push(formatWibShortDateTime(r.timestamp));
      const tVal = readFiniteField(r, "temperature");
      const refT = getUnifiedRefValAtTimestamp(r.timestamp, "temperature");
      if (tVal !== null && refT !== null && Number.isFinite(refT)) {
        const ex = Number((tVal - refT - baselineNightOffset).toFixed(3));
        excessSeries.push(ex);
        hasFinite = true;
      } else {
        excessSeries.push(null);
      }
    }
    if (!hasFinite) return null;

    const thetaHigh = Number.isFinite(solarThreshold) ? solarThreshold : 0.7;
    const thetaLow = Math.max(0.25, Math.min(thetaHigh * 0.6, thetaHigh * 0.45));
    const finiteExcess = excessSeries.filter(
      (v): v is number => v !== null && Number.isFinite(v)
    );
    const yMinRaw = Math.min(...finiteExcess, 0, -0.3);
    const yMaxRaw = Math.max(...finiteExcess, thetaHigh + 0.3);
    const yPad = Math.max(0.15, (yMaxRaw - yMinRaw) * 0.08);

    return {
      backgroundColor: "transparent",
      tooltip: {
        trigger: "axis",
        confine: true,
        backgroundColor: isDarkMode ? "rgba(15, 23, 42, 0.95)" : "rgba(255, 255, 255, 0.97)",
        borderColor: isDarkMode ? "#334155" : "#E2E8F0",
        textStyle: { color: isDarkMode ? "#F8FAFC" : "#0F172A", fontSize: 11 },
      },
      grid: { left: 52, right: 20, top: 32, bottom: 32 },
      xAxis: {
        type: "category",
        data: labels,
        axisLabel: { color: isDarkMode ? "#94A3B8" : "#64748B", fontSize: 10 },
        axisLine: { lineStyle: { color: isDarkMode ? "#334155" : "#CBD5E1" } },
      },
      yAxis: {
        type: "value",
        name: "Excess ΔT (°C)",
        min: Number((yMinRaw - yPad).toFixed(2)),
        max: Number((yMaxRaw + yPad).toFixed(2)),
        nameTextStyle: { color: isDarkMode ? "#94A3B8" : "#64748B", fontSize: 10 },
        axisLabel: { color: isDarkMode ? "#94A3B8" : "#64748B", fontSize: 10 },
        splitLine: { lineStyle: { color: isDarkMode ? "#1E293B" : "#F1F5F9" } },
      },
      series: [
        {
          name: "Excess_ΔT(t)",
          type: "line",
          data: excessSeries,
          showSymbol: false,
          lineStyle: { width: 2, color: "#D97706" },
          itemStyle: { color: "#D97706" },
          areaStyle: { color: "rgba(217, 119, 6, 0.14)" },
          markLine: {
            silent: true,
            symbol: "none",
            label: {
              position: "insideEndTop",
              formatter: "{b}: {c}°C",
              fontSize: 10,
              color: isDarkMode ? "#E2E8F0" : "#334155",
            },
            data: [
              {
                yAxis: thetaHigh,
                name: "θ_high",
                lineStyle: { color: "#EF4444", type: "dashed" },
              },
              {
                yAxis: Number(thetaLow.toFixed(2)),
                name: "θ_low",
                lineStyle: { color: "#F59E0B", type: "dashed" },
              },
              {
                yAxis: 0,
                name: "Baseline Mlm",
                lineStyle: { color: "#10B981", type: "solid" },
              },
            ],
          },
        },
      ],
    };
  }, [
    activeVarKeySet,
    rawRecords,
    getUnifiedRefValAtTimestamp,
    baselineNightOffset,
    solarThreshold,
    isDarkMode,
  ]);

  // Standardized qc_flag (0..3) & export rows for focused preview variable
  const qcFlagReport = useMemo(() => {
    const anomList = anomaliesByVar[previewVar.key] || [];
    const anomByIdx = new Map<number, AnomalyFlag[]>();
    for (const a of anomList) {
      const arr = anomByIdx.get(a.index) || [];
      arr.push(a);
      anomByIdx.set(a.index, arr);
    }
    const refArr = refSeriesByVar[previewVar.key] || [];
    const counts = { 0: 0, 1: 0, 2: 0, 3: 0 };
    const rows = correctedResults.map((r, idx) => {
      const idxAnoms = anomByIdx.get(idx) || [];
      const refVal = refArr[idx] ?? null;
      let qf: 0 | 1 | 2 | 3 = 0;
      const reasons = idxAnoms.map((a) => `${a.type}: ${a.reason}`);
      if (!r.isModified) {
        if (
          idxAnoms.some(
            (a) =>
              a.type === "physical_boundary" ||
              a.type === "flatline" ||
              a.type === "spike_jump"
          )
        ) {
          qf = 3;
        } else {
          qf = 0;
        }
      } else if (solarRefSource === "station_aws") {
        qf = 1;
      } else if (solarRefSource === "model_global") {
        qf = 2;
      } else {
        qf = 3;
      }
      counts[qf]++;
      return {
        timestamp: r.timestamp,
        timeWib: formatWibShortDateTime(r.timestamp),
        raw: r.rawVal,
        clean: r.correctedVal,
        reference: refVal,
        qc_flag: qf,
        qc_reasons:
          reasons.length > 0 ? reasons.join(" | ") : r.isModified ? "CORRECTED" : "GOOD",
      };
    });
    const total = Math.max(1, rows.length);
    return {
      rows,
      counts,
      pct: {
        0: ((counts[0] / total) * 100).toFixed(1),
        1: ((counts[1] / total) * 100).toFixed(1),
        2: ((counts[2] / total) * 100).toFixed(1),
        3: ((counts[3] / total) * 100).toFixed(1),
      },
    };
  }, [correctedResults, anomaliesByVar, previewVar.key, refSeriesByVar, solarRefSource]);

  // Apply Multi-Variable Batch Corrections via Server Route (POST /api/sensors/batch-correct)
  const handleApplyBatchCorrection = async () => {
    if (!loadedContext || isFilterDirty) {
      toast({
        title: "Periode Belum Dimuat",
        description: 'Filter stasiun atau tanggal berubah. Klik "Muat Data" terlebih dahulu.',
        variant: "destructive",
      });
      setShowConfirmModal(false);
      return;
    }

    if (allBatchUpdates.length === 0) {
      toast({
        title: "Tidak Ada Perubahan",
        description:
          "Nilai koreksi identik dengan data asli di seluruh variabel terpilih. Tidak ada titik yang perlu diperbarui.",
      });
      setShowConfirmModal(false);
      return;
    }

    try {
      setIsApplying(true);

      const affectedFields = Object.keys(fieldUpdateCounts).filter(
        (k) => fieldUpdateCounts[k] > 0
      );
      const primaryField = affectedFields.includes(previewVar.key)
        ? previewVar.key
        : affectedFields[0] || previewVar.key;

      const pairsByField: Record<
        string,
        Array<{ raw: number | null; corrected: number | null }>
      > = {};
      const decimalsByField: Record<string, number> = {};
      const sampleCandidates: AuditSampleDiff[] = [];

      for (const varMeta of activeVariables) {
        const arr = correctedResultsByVar[varMeta.key] || [];
        decimalsByField[varMeta.key] = varMeta.decimals;
        const modArr = arr.filter(
          (r) =>
            r.isModified &&
            r.correctedVal !== null &&
            (selectedVarKeySet.has(varMeta.key) || varMeta.key === "dew")
        );
        if (modArr.length === 0) continue;

        pairsByField[varMeta.key] = modArr.map((item) => ({
          raw: item.rawVal,
          corrected: item.correctedVal,
        }));

        for (const item of modArr) {
          sampleCandidates.push({
            timestamp: item.timestamp,
            field: varMeta.key,
            rawVal: item.rawVal,
            correctedVal: item.correctedVal,
            diff: item.diff,
            reason:
              item.anomalyFlag?.reason ||
              (varMeta.key === "dew" && autoDewCount > 0
                ? "Rekalkulasi otomatis Titik Embun (August-Roche-Magnus)"
                : correctionMethod === "interpolate"
                  ? `Interpolasi (${interpolationSubMethod})`
                  : `Koreksi ${correctionMethod}`),
          });
        }
      }

      const actionCategory: CorrectionActionCategory =
        activeVarKeySet.has("temperature") &&
        selectedVarKeySet.has("temperature") &&
        ((correctionMethod === "interpolate" &&
          interpolationSubMethod === "solar_cosine_hermite") ||
          enableSolarAnomalyCheck)
          ? "solar_qc"
          : onlyAnomalies
            ? "anomaly_fix"
            : "batch_correction";

      const statsSummary = computeStatsSummary(pairsByField, decimalsByField);
      const sampleDiffs = pickRepresentativeSampleDiffs(sampleCandidates, 25);

      const auditPayload: ServerBatchAuditInput = {
        timestamp: Date.now(),
        actionCategory,
        field: primaryField,
        affectedFields,
        fieldCounts: fieldUpdateCounts,
        method: correctionMethod,
        parameters: {
          multiVariableBatch: true,
          selectedVariables: selectedVariables.map((v) => v.key),
          offsetValue: correctionMethod === "offset" ? offsetValue : undefined,
          driftStart: correctionMethod === "drift" ? driftStart : undefined,
          driftEnd: correctionMethod === "drift" ? driftEnd : undefined,
          clampMin: correctionMethod === "clamp" ? clampMin : undefined,
          clampMax: correctionMethod === "clamp" ? clampMax : undefined,
          scaleFactor: correctionMethod === "scale" ? scaleFactor : undefined,
          onlyAnomalies: onlyAnomalies ? true : undefined,
          interpolationSubMethod:
            correctionMethod === "interpolate" ? interpolationSubMethod : undefined,
          referenceModel:
            correctionMethod === "interpolate" ? activeRefLabel : undefined,
          solarRefSource:
            correctionMethod === "interpolate" &&
            (interpolationSubMethod === "solar_cosine_hermite" ||
              interpolationSubMethod === "model_guided")
              ? solarRefSource
              : undefined,
          historyLookbackDays:
            correctionMethod === "interpolate" &&
            (interpolationSubMethod === "solar_cosine_hermite" ||
              interpolationSubMethod === "model_guided")
              ? historyLookbackDays
              : undefined,
          solarThreshold:
            activeVarKeySet.has("temperature") &&
            (interpolationSubMethod === "solar_cosine_hermite" || enableSolarAnomalyCheck)
              ? solarThreshold
              : undefined,
          pressureDriftThreshold:
            syncPressureRecovery && activeVarKeySet.has("pressure")
              ? pressureDriftThreshold
              : undefined,
          syncDewRecovery: syncDewRecovery && activeVarKeySet.has("dew") ? true : undefined,
          syncRhRecovery: syncRhRecovery && activeVarKeySet.has("humidity") ? true : undefined,
          syncPressureRecovery:
            syncPressureRecovery && activeVarKeySet.has("pressure") ? true : undefined,
          autoDewDerivedCount: autoDewCount > 0 ? autoDewCount : undefined,
        },
        pointCount: allBatchUpdates.length,
        totalCheckedCount: rawRecords.length * selectedVariables.length,
        statsSummary,
        sampleDiffs,
        fullDiffs: allFullDiffs.slice(0, 15000),
        range: {
          start: Math.floor(loadedContext.startMs / 1000),
          end: Math.floor(loadedContext.endMs / 1000),
          startDateFormatted: `${loadedContext.startDateStr} ${loadedContext.startTimeStr} WIB`,
          endDateFormatted: `${loadedContext.endDateStr} ${loadedContext.endTimeStr} WIB`,
        },
        notes: auditNotes.trim() || undefined,
      };

      const writeResult = await batchUpdateSensorFields(sensorId, allBatchUpdates, 250, {
        auditLog: auditPayload,
        recordFlags: allRecordFlags,
      });
      const updatedCount = writeResult.updatedCount;
      const auditResult: LogCorrectionResult | null = writeResult.auditResult;

      if (writeResult.auditError) {
        console.error(
          "Data RTDB tersimpan, tetapi gagal menulis audit Firestore di server:",
          writeResult.auditError
        );
        toast({
          title: "Peringatan: Log Audit Gagal Disimpan",
          description: `Data sensor berhasil diperbarui di RTDB (${updatedCount} titik), tetapi gagal mencatat riwayat audit: ${writeResult.auditError}.`,
          variant: "warning",
        });
      }

      setShowConfirmModal(false);
      setAuditNotes("");

      if (onCorrectionSuccess) {
        await onCorrectionSuccess(auditResult);
      } else {
        toast({
          title: auditResult
            ? `Koreksi Berhasil (${auditResult.auditCode})`
            : "Data RTDB Diperbarui",
          description: `${updatedCount} titik pada ${affectedFields.length} variabel (${affectedFields.join(", ")}) berhasil diperbarui.`,
        });
      }
    } catch (err: any) {
      console.error("Gagal menerapkan batch koreksi:", err);
      toast({
        title: "Gagal Menerapkan Koreksi",
        description: err.message || "Terjadi kesalahan saat menulis ke database.",
        variant: "destructive",
      });
    } finally {
      setIsApplying(false);
    }
  };

  return {
    correctionMethod,
    setCorrectionMethod,
    offsetValue,
    setOffsetValue,
    driftStart,
    setDriftStart,
    driftEnd,
    setDriftEnd,
    clampMin,
    setClampMin,
    clampMax,
    setClampMax,
    scaleFactor,
    setScaleFactor,
    onlyAnomalies,
    setOnlyAnomalies,
    enableSolarAnomalyCheck,
    setEnableSolarAnomalyCheck,
    interpolationSubMethod,
    setInterpolationSubMethod,
    solarThreshold,
    setSolarThreshold,
    pressureDriftThreshold,
    setPressureDriftThreshold,
    syncRhRecovery,
    setSyncRhRecovery,
    syncDewRecovery,
    setSyncDewRecovery,
    syncPressureRecovery,
    setSyncPressureRecovery,
    correctedResultsByVar,
    statsByVar,
    variableSummaries,
    fieldUpdateCounts,
    allBatchUpdates,
    totalModifiedPoints,
    modifiedVarCount,
    autoDewCount,
    correctedResults,
    modifiedItems,
    chartOptions,
    miniChartOptionsByVar,
    excessChartOptions,
    qcFlagReport,
    stats,
    isApplying,
    showConfirmModal,
    setShowConfirmModal,
    auditNotes,
    setAuditNotes,
    handleApplyBatchCorrection,
  };
}
