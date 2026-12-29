import { useState, useMemo, useCallback, useEffect } from "react";
import { format } from "date-fns";
import { auth } from "@/lib/ConfigFirebase";
import {
  SensorDate,
  BatchSensorFieldUpdate,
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
  CorrectedRecord,
  AnomalyFlag,
  LoadedDataContext,
  formatWibShortDateTime,
  readFiniteField,
} from "@/components/koreksi-data/types";
import {
  interpolateTimeLinear,
  interpolateCubicHermite,
  interpolateHermiteWithSlopes,
  computePchipSlopes,
  computeAkimaSlopes,
  interpolateModelGuided,
  recalculateRHMagnus,
  interpolateSolarCosineHermite,
} from "@/lib/meteorologicalInterpolation";
import { getWibTimeComponents } from "@/lib/meteorologicalImputationEngine";
import { useToast } from "@/hooks/use-toast";

export interface UseCorrectionEngineParams {
  rawRecords: SensorDate[];
  selectedVar: WeatherVarMeta;
  effectiveAnomalyIndexSet: Set<number>;
  anomalies: AnomalyFlag[];
  getUnifiedRefValAtTimestamp: (ts: number, varKey: string) => number | null;
  baselineNightOffset: number;
  getBaselineNightOffset?: (varKey: string) => number;
  solarRefSource: "self_history" | "station_aws" | "model_ecmwf";
  historyLookbackDays: 1 | 3 | 7;
  activeRefLabel: string;
  refSeries: (number | null)[];
  showReferenceGuide: boolean;
  sensorId: string;
  loadedContext: LoadedDataContext | null;
  isFilterDirty: boolean;
  isDarkMode: boolean;
  user?: { displayName?: string | null; email?: string | null };
  onCorrectionSuccess?: (auditResult?: LogCorrectionResult | null) => Promise<void>;
}

export function useCorrectionEngine({
  rawRecords,
  selectedVar,
  effectiveAnomalyIndexSet,
  anomalies,
  getUnifiedRefValAtTimestamp,
  baselineNightOffset,
  getBaselineNightOffset,
  solarRefSource,
  historyLookbackDays,
  activeRefLabel,
  refSeries,
  showReferenceGuide,
  sensorId,
  loadedContext,
  isFilterDirty,
  isDarkMode,
  user,
  onCorrectionSuccess,
}: UseCorrectionEngineParams) {
  const { toast } = useToast();

  // Correction Method Configuration
  const [correctionMethod, setCorrectionMethod] = useState<CorrectionMethod>("interpolate");
  const [offsetValue, setOffsetValue] = useState<number>(0);
  const [driftStart, setDriftStart] = useState<number>(0);
  const [driftEnd, setDriftEnd] = useState<number>(0);
  const [clampMin, setClampMin] = useState<number>(selectedVar.wmoMin);
  const [clampMax, setClampMax] = useState<number>(selectedVar.wmoMax);
  const [scaleFactor, setScaleFactor] = useState<number>(1.0);

  // Sync clamp boundaries whenever user switches target weather variable
  useEffect(() => {
    setClampMin(selectedVar.wmoMin);
    setClampMax(selectedVar.wmoMax);
  }, [selectedVar.key, selectedVar.wmoMin, selectedVar.wmoMax]);
  const [onlyAnomalies, setOnlyAnomalies] = useState<boolean>(true);
  const [enableSolarAnomalyCheck, setEnableSolarAnomalyCheck] = useState<boolean>(false);
  const [interpolationSubMethod, setInterpolationSubMethod] = useState<InterpolationSubMethod>("solar_cosine_hermite");
  const [solarThreshold, setSolarThreshold] = useState<number>(0.7);
  const [pressureDriftThreshold, setPressureDriftThreshold] = useState<number>(0.6);
  const [syncRhRecovery, setSyncRhRecovery] = useState<boolean>(false);
  const [syncDewRecovery, setSyncDewRecovery] = useState<boolean>(false);
  const [syncPressureRecovery, setSyncPressureRecovery] = useState<boolean>(false);

  // Modal & Applying State
  const [isApplying, setIsApplying] = useState<boolean>(false);
  const [showConfirmModal, setShowConfirmModal] = useState<boolean>(false);
  const [auditNotes, setAuditNotes] = useState<string>("");

  // Invalidate cache (authenticated Admin request)
  const invalidateServerSensorCache = useCallback(async (sid: string) => {
    try {
      await auth.authStateReady();
      const idToken = await auth.currentUser?.getIdToken();
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (idToken) {
        headers.Authorization = `Bearer ${idToken}`;
      }
      await fetch("/api/sensors", {
        method: "POST",
        headers,
        body: JSON.stringify({ action: "invalidate", sensorId: sid }),
      });
    } catch {
      // Non-critical
    }
  }, []);

  // Scientific Batch Correction Calculation (Real-Time Preview)
  const correctedResults = useMemo<CorrectedRecord[]>(() => {
    if (rawRecords.length === 0) return [];
    const varKey = selectedVar.key;
    const n = rawRecords.length;
    const t0 = rawRecords[0].timestamp;
    const t1 = rawRecords[n - 1].timestamp;
    const span = Math.max(1, t1 - t0);

    const validAnchors: Array<{ idx: number; timestamp: number; value: number }> = [];
    for (let i = 0; i < n; i++) {
      const val = readFiniteField(rawRecords[i], varKey);
      if (val !== null && !effectiveAnomalyIndexSet.has(i)) {
        validAnchors.push({ idx: i, timestamp: rawRecords[i].timestamp, value: val });
      }
    }

    const firstValidVal = validAnchors.length > 0 ? validAnchors[0].value : 0;
    const pchipSlopes = computePchipSlopes(validAnchors);
    const akimaSlopes = computeAkimaSlopes(validAnchors);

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
      const isAnomaly = effectiveAnomalyIndexSet.has(idx);
      const wibTime = getWibTimeComponents(rec.timestamp);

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
          if (validAnchors.length === 0) {
            break;
          }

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
            if (interpolationSubMethod === "solar_cosine_hermite" || interpolationSubMethod === "model_guided") {
              const refT = getUnifiedRefValAtTimestamp(rec.timestamp, varKey);
              const refEdge = getUnifiedRefValAtTimestamp(edgeAnchor.timestamp, varKey);
              targetVal =
                refT !== null && refEdge !== null && Number.isFinite(refT) && Number.isFinite(refEdge)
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
            } else {
              targetVal = interpolateCubicHermite(
                rec.timestamp,
                anchorA.timestamp,
                anchorA.value,
                anchorB.timestamp,
                anchorB.value,
                slopeA,
                slopeB
              );
            }
          } else if (interpolationSubMethod === "model_guided") {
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

      // Meteorological Invariant Clamping (AGENTS.md Rule 3: strictly 0% to 100% for RH)
      if (selectedVar.key === "humidity") {
        targetVal = Math.min(100, Math.max(0, targetVal));
      }
      if (
        selectedVar.key === "rainfall" ||
        selectedVar.key === "rainrate" ||
        selectedVar.key === "lux" ||
        selectedVar.key === "windSpeed" ||
        selectedVar.key === "volt"
      ) {
        targetVal = Math.max(0, targetVal);
      }

      const roundedVal = Number(targetVal.toFixed(selectedVar.decimals));
      const diff = Number.isFinite(rawVal) ? roundedVal - rawVal : roundedVal;
      const isModified = Math.abs(diff) > 0.0001;

      // Helper for simultaneous secondary variable reconstruction (Dew & Pressure) on Solar Cosine-Hermite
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

      // 1. Simultaneous Dew Point Reconstruction (must run before Magnus RH so RH uses clean Dew)
      let recoveredDewVal: number | undefined = undefined;
      let rawDewVal: number | undefined = readFiniteField(rec, "dew") ?? undefined;
      let diffDew = 0;
      let isDewModified = false;

      if (selectedVar.key === "temperature" && syncDewRecovery) {
        const dewRes = reconstructSecondarySolarVar("dew", 2, roundedVal);
        rawDewVal = dewRes.raw;
        recoveredDewVal = dewRes.recovered;
        diffDew = dewRes.diff;
        isDewModified = dewRes.modified;
      }

      // 2. Thermodynamic Relative Humidity (RH) Recovery via Magnus-Tetens (using clean Dew when available)
      let recoveredRhVal: number | undefined = undefined;
      let rawRhVal: number | undefined = undefined;
      let diffRh: number = 0;
      let isRhModified: boolean = false;

      if (selectedVar.key === "temperature" && syncRhRecovery) {
        const rawRh = readFiniteField(rec, "humidity");
        const effectiveDew = recoveredDewVal ?? rawDewVal ?? readFiniteField(rec, "dew");
        if (rawRh !== null) rawRhVal = rawRh;

        if (effectiveDew !== null && effectiveDew !== undefined) {
          const calcRh = recalculateRHMagnus(roundedVal, Math.min(effectiveDew, roundedVal), 10.0, 100.0);
          if (Number.isFinite(calcRh)) {
            recoveredRhVal = Number(Math.min(100, Math.max(10, calcRh)).toFixed(1));
            if (rawRh !== null) {
              diffRh = Number((recoveredRhVal - rawRh).toFixed(1));
              isRhModified = Math.abs(diffRh) > 0.1;
            }
          }
        }
      }

      // 3. Gated Barometric Pressure Reconstruction (hanya jika deviasi terhadap acuan melampaui thermal drift gate)
      let recoveredPressureVal: number | undefined = undefined;
      let rawPressureVal: number | undefined = readFiniteField(rec, "pressure") ?? undefined;
      let diffPressure = 0;
      let isPressureModified = false;

      if (selectedVar.key === "temperature" && syncPressureRecovery && rawPressureVal != null) {
        const refP = getUnifiedRefValAtTimestamp(rec.timestamp, "pressure");
        const offP = getBaselineNightOffset ? getBaselineNightOffset("pressure") : 0;
        const pDev = refP !== null && Number.isFinite(refP) ? Math.abs(rawPressureVal - (refP + offP)) : 0;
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
        diff: Number(diff.toFixed(selectedVar.decimals)),
        isModified,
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
  }, [
    rawRecords,
    selectedVar,
    correctionMethod,
    offsetValue,
    driftStart,
    driftEnd,
    clampMin,
    clampMax,
    scaleFactor,
    onlyAnomalies,
    effectiveAnomalyIndexSet,
    interpolationSubMethod,
    getUnifiedRefValAtTimestamp,
    baselineNightOffset,
    getBaselineNightOffset,
    syncRhRecovery,
    syncDewRecovery,
    syncPressureRecovery,
    pressureDriftThreshold,
  ]);

  const modifiedItems = useMemo(() => {
    return correctedResults.filter((r) => r.isModified);
  }, [correctedResults]);

  // ECharts Configuration with Anti-Clutter Pin Clustering (AGENTS.md Rule 9)
  const chartOptions = useMemo(() => {
    if (correctedResults.length === 0) return {};

    const timeLabels = correctedResults.map((r) => formatWibShortDateTime(r.timestamp));
    const rawSeries = correctedResults.map((r) => r.rawVal);
    const corrSeries = correctedResults.map((r) => r.correctedVal);

    const validRefVals = (showReferenceGuide && refSeries.length > 0)
      ? refSeries.filter((v): v is number => typeof v === "number" && Number.isFinite(v))
      : [];

    const allVals = [
      ...rawSeries,
      ...corrSeries,
      ...validRefVals,
    ].filter((v): v is number => typeof v === "number" && Number.isFinite(v));

    let yMin: number | undefined = undefined;
    let yMax: number | undefined = undefined;

    if (allVals.length > 0) {
      const minVal = Math.min(...allVals);
      const maxVal = Math.max(...allVals);
      const spanVal = Math.max(0.5, maxVal - minVal);
      const pad = spanVal * 0.08;

      if (selectedVar.key === "rainfall" || selectedVar.key === "rainrate") {
        yMin = 0;
        yMax = maxVal > 0 ? Number((maxVal * 1.1).toFixed(2)) : 10;
      } else if (selectedVar.key === "humidity") {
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

    // 1. Group consecutive anomalies into clusters to prevent visual pin overlap (AGENTS.md Rule 9)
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

    // 2. Exactly one crisp markPoint per cluster positioned at peak (symbolSize: 32)
    const markPointData = clusters.map((c) => {
      const count = c.items.length;
      const countSuffix = count > 1 ? ` (${count}p)` : "";
      const labelText =
        c.type === "wmo_boundary"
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
        symbolSize: 32,
        itemStyle: {
          color: c.type === "solar_overheating" ? "#F59E0B" : "#EF4444",
        },
        label: {
          fontSize: 10,
          fontWeight: 600,
        },
      };
    });

    // 3. MarkArea softly highlights duration of multi-point anomaly clusters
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
        name: "Observasi Mentah (Sebelum)",
        type: "line",
        data: rawSeries,
        showSymbol: correctedResults.length < 50,
        lineStyle: {
          color: "#EF4444",
          width: 2,
        },
        itemStyle: {
          color: "#EF4444",
        },
        markPoint: {
          data: markPointData,
        },
        markArea: {
          silent: true,
          data: markAreaData,
        },
      },
      {
        name: "Hasil Koreksi (Sesudah)",
        type: "line",
        data: corrSeries,
        showSymbol: correctedResults.length < 50,
        lineStyle: {
          color: "#10B981",
          width: 2.5,
        },
        itemStyle: {
          color: "#10B981",
        },
        areaStyle: {
          color: "rgba(16, 185, 129, 0.08)",
        },
      },
    ];

    if (showReferenceGuide && refSeries.length > 0) {
      seriesList.push({
        name: `Acuan Baseline (${activeRefLabel})`,
        type: "line",
        data: refSeries,
        showSymbol: false,
        lineStyle: {
          color: "#06B6D4",
          type: "dashed",
          width: 1.8,
        },
        itemStyle: {
          color: "#06B6D4",
        },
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
        textStyle: { color: isDarkMode ? "#F8FAFC" : "#0F172A", fontSize: 12 },
        formatter: (params: any) => {
          if (!Array.isArray(params) || params.length === 0) return "";
          const p0 = params[0];
          const idx = p0.dataIndex;
          const r = correctedResults[idx];
          if (!r) return "";

          let html = `<div style="padding:2px;font-family:inherit;"><div style="font-weight:700;font-size:12px;margin-bottom:6px;">${formatWibShortDateTime(r.timestamp)} WIB</div>`;
          const rawDisplay = r.rawVal !== null ? `${r.rawVal} ${selectedVar.unit}` : "-";
          const corrDisplay = r.correctedVal !== null ? `${r.correctedVal} ${selectedVar.unit}` : "-";
          const diffDisplay =
            r.diff !== null
              ? `${r.diff >= 0 ? "+" : ""}${r.diff} ${selectedVar.unit}`
              : "-";

          html += `<div style="font-size:11px;display:flex;justify-content:space-between;gap:14px;"><span style="color:#EF4444">Mentah:</span> <strong>${rawDisplay}</strong></div>`;
          html += `<div style="font-size:11px;display:flex;justify-content:space-between;gap:14px;"><span style="color:#10B981">Terkoreksi:</span> <strong>${corrDisplay}</strong></div>`;
          if (r.isModified) {
            html += `<div style="font-size:11px;display:flex;justify-content:space-between;gap:14px;color:${isDarkMode ? "#34D399" : "#059669"};font-weight:700;"><span>Selisih (Δ):</span> <span>${diffDisplay}</span></div>`;
          }

          if (r.recoveredDewVal != null && r.isDewModified) {
            html += `<div style="margin-top:4px;padding-top:4px;border-top:1px solid ${isDarkMode ? "#334155" : "#E2E8F0"};font-size:11px;display:flex;justify-content:space-between;gap:14px;color:${isDarkMode ? "#A5B4FC" : "#4F46E5"};font-weight:600;"><span>Titik Embun:</span> <span>${r.rawDewVal ?? "-"} → <strong>${r.recoveredDewVal}°C</strong></span></div>`;
          }

          if (r.recoveredRhVal != null && r.isRhModified) {
            html += `<div style="margin-top:4px;padding-top:4px;border-top:1px solid ${isDarkMode ? "#334155" : "#E2E8F0"};font-size:11px;display:flex;justify-content:space-between;gap:14px;color:${isDarkMode ? "#38BDF8" : "#0284C7"};font-weight:600;"><span>Pemulihan RH:</span> <span>${r.rawRhVal ?? "-"}% → <strong>${r.recoveredRhVal}%</strong> (${r.diffRh != null && r.diffRh >= 0 ? "+" : ""}${r.diffRh ?? 0}%)</span></div>`;
          }

          if (r.recoveredPressureVal != null && r.isPressureModified) {
            html += `<div style="margin-top:4px;padding-top:4px;border-top:1px solid ${isDarkMode ? "#334155" : "#E2E8F0"};font-size:11px;display:flex;justify-content:space-between;gap:14px;color:${isDarkMode ? "#FBBF24" : "#D97706"};font-weight:600;"><span>Tekanan:</span> <span>${r.rawPressureVal ?? "-"} → <strong>${r.recoveredPressureVal} hPa</strong></span></div>`;
          }

          if (showReferenceGuide && refSeries[idx] !== null) {
            html += `<div style="font-size:11px;display:flex;justify-content:space-between;gap:14px;color:${isDarkMode ? "#22D3EE" : "#0891B2"};margin-top:4px;"><span>${activeRefLabel}:</span> <span>${refSeries[idx]} ${selectedVar.unit}</span></div>`;
          }

          html += `</div>`;
          return html;
        },
      },
      legend: {
        type: "scroll",
        data: seriesList.map((s) => s.name),
        textStyle: { color: isDarkMode ? "#94A3B8" : "#475569", fontSize: 11 },
        top: 0,
        left: 10,
        right: 10,
      },
      grid: {
        left: 45,
        right: 20,
        top: 44,
        bottom: 30,
        containLabel: true,
      },
      xAxis: {
        type: "category",
        boundaryGap: false,
        data: timeLabels,
        axisLine: { lineStyle: { color: isDarkMode ? "#334155" : "#CBD5E1" } },
        axisLabel: {
          color: isDarkMode ? "#94A3B8" : "#64748B",
          fontSize: 10,
        },
      },
      yAxis: {
        type: "value",
        name: `${selectedVar.label} (${selectedVar.unit})`,
        nameTextStyle: {
          color: isDarkMode ? "#94A3B8" : "#64748B",
          fontSize: 11,
          align: "left",
        },
        min: yMin,
        max: yMax,
        axisLine: { lineStyle: { color: isDarkMode ? "#334155" : "#CBD5E1" } },
        splitLine: { lineStyle: { color: isDarkMode ? "#1E293B" : "#F1F5F9" } },
        axisLabel: { color: isDarkMode ? "#94A3B8" : "#64748B", fontSize: 10 },
      },
      series: seriesList,
    };
  }, [
    correctedResults,
    showReferenceGuide,
    refSeries,
    selectedVar,
    anomalies,
    activeRefLabel,
    isDarkMode,
  ]);

  // Apply Batch Corrections
  const handleApplyBatchCorrection = async () => {
    if (!loadedContext || isFilterDirty) {
      toast({
        title: "Periode Belum Dimuat",
        description: "Filter stasiun atau tanggal berubah. Klik \"Ambil Data Target\" terlebih dahulu.",
        variant: "destructive",
      });
      setShowConfirmModal(false);
      return;
    }

    if (modifiedItems.length === 0) {
      toast({
        title: "Tidak Ada Perubahan",
        description: "Nilai koreksi identik dengan data asli. Tidak ada titik yang perlu diperbarui.",
      });
      setShowConfirmModal(false);
      return;
    }

    try {
      setIsApplying(true);
      const updates: BatchSensorFieldUpdate[] = [];
      let primaryUpdateCount = 0;
      let rhUpdateCount = 0;
      let dewUpdateCount = 0;
      let pressureUpdateCount = 0;

      const pairsByField: Record<string, Array<{ raw: number | null; corrected: number | null }>> = {
        [selectedVar.key]: [],
      };
      const sampleCandidates: AuditSampleDiff[] = [];

      for (const item of modifiedItems) {
        if (item.correctedVal === null) continue;
        updates.push({
          timestampInSeconds: Math.floor(item.timestamp / 1000),
          field: selectedVar.key,
          newValue: item.correctedVal,
        });
        primaryUpdateCount++;
        pairsByField[selectedVar.key].push({
          raw: item.rawVal,
          corrected: item.correctedVal,
        });
        sampleCandidates.push({
          timestamp: item.timestamp,
          field: selectedVar.key,
          rawVal: item.rawVal,
          correctedVal: item.correctedVal,
          diff: item.diff,
          reason:
            item.anomalyFlag?.reason ||
            (correctionMethod === "interpolate"
              ? `Interpolasi (${interpolationSubMethod})`
              : `Koreksi ${correctionMethod}`),
        });

        if (
          syncDewRecovery &&
          selectedVar.key === "temperature" &&
          item.recoveredDewVal != null &&
          Number.isFinite(item.recoveredDewVal) &&
          item.isDewModified
        ) {
          updates.push({
            timestampInSeconds: Math.floor(item.timestamp / 1000),
            field: "dew",
            newValue: item.recoveredDewVal,
          });
          dewUpdateCount++;
          if (!pairsByField.dew) pairsByField.dew = [];
          pairsByField.dew.push({
            raw: item.rawDewVal ?? null,
            corrected: item.recoveredDewVal,
          });
          sampleCandidates.push({
            timestamp: item.timestamp,
            field: "dew",
            rawVal: item.rawDewVal ?? null,
            correctedVal: item.recoveredDewVal,
            diff: item.diffDew ?? null,
            reason: "Pemulihan simultan Titik Embun (Td ≤ T)",
          });
        }

        if (
          syncRhRecovery &&
          selectedVar.key === "temperature" &&
          item.recoveredRhVal != null &&
          Number.isFinite(item.recoveredRhVal) &&
          item.isRhModified
        ) {
          updates.push({
            timestampInSeconds: Math.floor(item.timestamp / 1000),
            field: "humidity",
            newValue: item.recoveredRhVal,
          });
          rhUpdateCount++;
          if (!pairsByField.humidity) pairsByField.humidity = [];
          pairsByField.humidity.push({
            raw: item.rawRhVal ?? null,
            corrected: item.recoveredRhVal,
          });
          sampleCandidates.push({
            timestamp: item.timestamp,
            field: "humidity",
            rawVal: item.rawRhVal ?? null,
            correctedVal: item.recoveredRhVal,
            diff: item.diffRh ?? null,
            reason: "Pemulihan RH (August-Roche-Magnus)",
          });
        }

        if (
          syncPressureRecovery &&
          selectedVar.key === "temperature" &&
          item.recoveredPressureVal != null &&
          Number.isFinite(item.recoveredPressureVal) &&
          item.isPressureModified
        ) {
          updates.push({
            timestampInSeconds: Math.floor(item.timestamp / 1000),
            field: "pressure",
            newValue: item.recoveredPressureVal,
          });
          pressureUpdateCount++;
          if (!pairsByField.pressure) pairsByField.pressure = [];
          pairsByField.pressure.push({
            raw: item.rawPressureVal ?? null,
            corrected: item.recoveredPressureVal,
          });
          sampleCandidates.push({
            timestamp: item.timestamp,
            field: "pressure",
            rawVal: item.rawPressureVal ?? null,
            correctedVal: item.recoveredPressureVal,
            diff: item.diffPressure ?? null,
            reason: `Pemulihan drift tekanan (≥ ${pressureDriftThreshold} hPa)`,
          });
        }
      }

      const affectedFields: string[] = [selectedVar.key];
      const fieldCounts: Record<string, number> = {
        [selectedVar.key]: primaryUpdateCount,
      };
      if (dewUpdateCount > 0) {
        affectedFields.push("dew");
        fieldCounts.dew = dewUpdateCount;
      }
      if (rhUpdateCount > 0) {
        affectedFields.push("humidity");
        fieldCounts.humidity = rhUpdateCount;
      }
      if (pressureUpdateCount > 0) {
        affectedFields.push("pressure");
        fieldCounts.pressure = pressureUpdateCount;
      }

      const actionCategory: CorrectionActionCategory =
        selectedVar.key === "temperature" &&
        ((correctionMethod === "interpolate" &&
          interpolationSubMethod === "solar_cosine_hermite") ||
          enableSolarAnomalyCheck)
          ? "solar_qc"
          : onlyAnomalies
            ? "anomaly_fix"
            : "batch_correction";

      const statsSummary = computeStatsSummary(pairsByField, {
        [selectedVar.key]: selectedVar.decimals,
        dew: 2,
        humidity: 1,
        pressure: 2,
      });
      const sampleDiffs = pickRepresentativeSampleDiffs(sampleCandidates, 25);

      const nowMs = Date.now();
      const auditPayload: ServerBatchAuditInput = {
        timestamp: nowMs,
        actionCategory,
        field: selectedVar.key,
        affectedFields,
        fieldCounts,
        method: correctionMethod,
        parameters: {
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
            (interpolationSubMethod === "solar_cosine_hermite" || interpolationSubMethod === "model_guided")
              ? solarRefSource
              : undefined,
          historyLookbackDays:
            correctionMethod === "interpolate" &&
            (interpolationSubMethod === "solar_cosine_hermite" || interpolationSubMethod === "model_guided")
              ? historyLookbackDays
              : undefined,
          solarThreshold:
            correctionMethod === "interpolate" &&
            (interpolationSubMethod === "solar_cosine_hermite" || enableSolarAnomalyCheck)
              ? solarThreshold
              : undefined,
          pressureDriftThreshold:
            syncPressureRecovery && selectedVar.key === "temperature"
              ? pressureDriftThreshold
              : undefined,
          syncDewRecovery:
            syncDewRecovery && selectedVar.key === "temperature" ? true : undefined,
          dewRecoveredCount: dewUpdateCount > 0 ? dewUpdateCount : undefined,
          syncRhRecovery:
            syncRhRecovery && selectedVar.key === "temperature" ? true : undefined,
          rhRecoveredCount: rhUpdateCount > 0 ? rhUpdateCount : undefined,
          syncPressureRecovery:
            syncPressureRecovery && selectedVar.key === "temperature" ? true : undefined,
          pressureRecoveredCount: pressureUpdateCount > 0 ? pressureUpdateCount : undefined,
        },
        pointCount: updates.length,
        totalCheckedCount: correctedResults.length,
        statsSummary,
        sampleDiffs,
        range: {
          start: Math.floor(loadedContext.startMs / 1000),
          end: Math.floor(loadedContext.endMs / 1000),
          startDateFormatted: `${loadedContext.startDateStr} ${loadedContext.startTimeStr} WIB`,
          endDateFormatted: `${loadedContext.endDateStr} ${loadedContext.endTimeStr} WIB`,
        },
        notes: auditNotes.trim() || undefined,
      };

      // Server menulis RTDB + mencatat log audit Firestore + menginvalidasi cache secara terkoordinasi
      const writeResult = await batchUpdateSensorFields(sensorId, updates, 250, {
        auditLog: auditPayload,
      });
      const updatedCount = writeResult.updatedCount;
      const auditResult: LogCorrectionResult | null = writeResult.auditResult;

      if (writeResult.auditError) {
        console.error("Data RTDB tersimpan, tetapi gagal menulis audit Firestore di server:", writeResult.auditError);
        toast({
          title: "Peringatan: Log Audit Gagal Disimpan",
          description: `Data sensor berhasil diperbarui di RTDB (${updatedCount} titik), tetapi gagal mencatat riwayat audit ke Firestore: ${writeResult.auditError}.`,
          variant: "warning",
        });
      }

      const secondarySummary: string[] = [];
      if (dewUpdateCount > 0) secondarySummary.push(`${dewUpdateCount} Titik Embun`);
      if (rhUpdateCount > 0) secondarySummary.push(`${rhUpdateCount} RH (Magnus)`);
      if (pressureUpdateCount > 0) secondarySummary.push(`${pressureUpdateCount} Tekanan Udara`);

      if (auditResult && !onCorrectionSuccess) {
        toast({
          title: `Koreksi Berhasil (${auditResult.auditCode})`,
          description:
            secondarySummary.length > 0
              ? `${modifiedItems.length} titik ${selectedVar.label} diperbarui sekaligus memulihkan ${secondarySummary.join(", ")}.`
              : `${updatedCount} titik data untuk ${selectedVar.label} berhasil diperbarui.`,
        });
      }

      setShowConfirmModal(false);
      setAuditNotes("");

      if (onCorrectionSuccess) {
        await onCorrectionSuccess(auditResult);
      } else if (!auditResult) {
        toast({
          title: "Data RTDB Diperbarui Tanpa Log Audit",
          description:
            secondarySummary.length > 0
              ? `${modifiedItems.length} titik ${selectedVar.label} + ${secondarySummary.join(", ")} tersimpan di RTDB.`
              : `${updatedCount} titik data ${selectedVar.label} tersimpan di RTDB.`,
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

  const stats = useMemo(() => {
    if (correctedResults.length === 0) return null;
    const rawVals = correctedResults
      .map((r) => r.rawVal)
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    const corrVals = correctedResults
      .map((r) => r.correctedVal)
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v));

    const count = rawVals.length || 1;
    const modifiedCount = modifiedItems.length;

    const rawMean = rawVals.reduce((a, b) => a + b, 0) / count;
    const corrMean = corrVals.reduce((a, b) => a + b, 0) / (corrVals.length || 1);

    const rawStd = Math.sqrt(
      rawVals.map((x) => Math.pow(x - rawMean, 2)).reduce((a, b) => a + b, 0) / count
    );
    const corrStd = Math.sqrt(
      corrVals.map((x) => Math.pow(x - corrMean, 2)).reduce((a, b) => a + b, 0) / (corrVals.length || 1)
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
      rawMin: rawVals.length > 0 ? Math.min(...rawVals).toFixed(selectedVar.decimals) : "0",
      rawMax: rawVals.length > 0 ? Math.max(...rawVals).toFixed(selectedVar.decimals) : "0",
      rawMean: rawMean.toFixed(selectedVar.decimals),
      corrMean: corrMean.toFixed(selectedVar.decimals),
      rawStd: rawStd.toFixed(selectedVar.decimals),
      corrStd: corrStd.toFixed(selectedVar.decimals),
      corrMin: corrVals.length > 0 ? Math.min(...corrVals).toFixed(selectedVar.decimals) : "0",
      corrMax: corrVals.length > 0 ? Math.max(...corrVals).toFixed(selectedVar.decimals) : "0",
      rawDiurnalRange: rawVals.length > 0 ? (Math.max(...rawVals) - Math.min(...rawVals)).toFixed(selectedVar.decimals) : "0",
      corrDiurnalRange: corrVals.length > 0 ? (Math.max(...corrVals) - Math.min(...corrVals)).toFixed(selectedVar.decimals) : "0",
      rhModifiedCount: rhModifiedItems.length,
      meanRhRecovery: meanRhRecovery.toFixed(1),
      dewModifiedCount: dewModifiedItems.length,
      pressureModifiedCount: pressureModifiedItems.length,
    };
  }, [correctedResults, modifiedItems, selectedVar]);

  // Residual & Transition Diagnostic Plot: Excess_ΔT(t) = (T_target - T_ref) - baseline_night_offset
  const excessChartOptions = useMemo(() => {
    if (correctedResults.length === 0) return null;
    const labels: string[] = [];
    const excessSeries: (number | null)[] = [];
    let hasFinite = false;

    for (let i = 0; i < correctedResults.length; i++) {
      const r = correctedResults[i];
      labels.push(formatWibShortDateTime(r.timestamp));
      const tVal = readFiniteField(r.record, "temperature");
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
    const finiteExcess = excessSeries.filter((v): v is number => v !== null && Number.isFinite(v));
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
              { yAxis: thetaHigh, name: "θ_high", lineStyle: { color: "#EF4444", type: "dashed" } },
              { yAxis: Number(thetaLow.toFixed(2)), name: "θ_low", lineStyle: { color: "#F59E0B", type: "dashed" } },
              { yAxis: 0, name: "Baseline Mlm", lineStyle: { color: "#10B981", type: "solid" } },
            ],
          },
        },
      ],
    };
  }, [correctedResults, getUnifiedRefValAtTimestamp, baselineNightOffset, solarThreshold, isDarkMode]);

  // Standardized qc_flag (0..3) & export rows
  const qcFlagReport = useMemo(() => {
    const anomByIdx = new Map<number, AnomalyFlag[]>();
    for (const a of anomalies) {
      const arr = anomByIdx.get(a.index) || [];
      arr.push(a);
      anomByIdx.set(a.index, arr);
    }
    const counts = { 0: 0, 1: 0, 2: 0, 3: 0 };
    const rows = correctedResults.map((r, idx) => {
      const idxAnoms = anomByIdx.get(idx) || [];
      const refVal = refSeries[idx] ?? null;
      let qf: 0 | 1 | 2 | 3 = 0;
      const reasons = idxAnoms.map((a) => `${a.type}: ${a.reason}`);
      if (!r.isModified) {
        if (idxAnoms.some((a) => a.type === "wmo_boundary" || a.type === "flatline" || a.type === "spike_jump")) {
          qf = 3;
        } else {
          qf = 0;
        }
      } else if (solarRefSource === "station_aws") {
        qf = 1;
      } else if (solarRefSource === "model_ecmwf") {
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
        qc_reasons: reasons.length > 0 ? reasons.join(" | ") : r.isModified ? "CORRECTED" : "GOOD",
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
  }, [correctedResults, anomalies, refSeries, solarRefSource]);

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
    correctedResults,
    modifiedItems,
    chartOptions,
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
