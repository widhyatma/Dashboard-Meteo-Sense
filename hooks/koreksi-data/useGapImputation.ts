import { useState, useMemo, useCallback, useEffect } from "react";
import {
  SensorDate,
  batchWriteGapImputedNodes,
  type ServerBatchAuditInput,
  type LogCorrectionResult,
} from "@/lib/FetchingSensorData";
import {
  computeStatsSummary,
  pickRepresentativeSampleDiffs,
  type AuditSampleDiff,
} from "@/lib/correctionAuditHelpers";
import {
  WeatherVarMeta,
  LoadedDataContext,
  formatWibShortDateTime,
  formatWibYmd,
  getTodayWibDateStr,
} from "@/components/koreksi-data/types";
import { isRainProtectedVar } from "@/components/koreksi-data/nodeVariables";
import {
  evaluateImputationGridQc,
  ImputationQcResult,
} from "@/components/koreksi-data/imputationQc";
import {
  runUniversalGapImputation,
  buildCompleteGapNodePayloads,
  resolveEffectiveImputationEndTs,
  ImputationSummary,
  ImputedGridPoint,
  getWibTimeComponents,
} from "@/lib/meteorologicalImputationEngine";
import { calculateDewPointMagnus } from "@/lib/meteorologicalInterpolation";
import type { ReferenceGuidePoint } from "@/app/api/weather/reference-guide/route";
import { useToast } from "@/hooks/use-toast";

export interface VariableImputationSummary {
  meta: WeatherVarMeta;
  isIncluded: boolean;
  missingCount: number;
  segmentsCount: number;
  suspectCount: number;
  completenessPercent: number;
  isRainProtected: boolean;
  isAutoDewDerived: boolean;
}

export interface UseGapImputationParams {
  rawRecords: SensorDate[];
  activeVariables: WeatherVarMeta[];
  selectedVariables: WeatherVarMeta[];
  selectedVarKeySet: Set<string>;
  previewVar: WeatherVarMeta;
  sensorId: string;
  stationResetVersion: number;
  loadedContext: LoadedDataContext | null;
  refStationRecords: SensorDate[];
  referenceGuidePoints: ReferenceGuidePoint[];
  selfHistoryRecords: SensorDate[];
  solarRefStationId: string;
  targetElevationM?: number;
  companionElevationM?: number;
  modelElevationM?: number | null;
  isDarkMode: boolean;
  user?: { displayName?: string | null; email?: string | null };
  onImputationSuccess?: (auditResult?: LogCorrectionResult | null) => Promise<void>;
}

const EMPTY_IMPUTATION_RESULT: { grid: ImputedGridPoint[]; summary: ImputationSummary } = {
  grid: [],
  summary: {
    totalExpectedMinutes: 0,
    originalAvailableCount: 0,
    originalMissingCount: 0,
    microGapsCount: 0,
    microGapsMinutes: 0,
    macroGapsCount: 0,
    macroGapsMinutes: 0,
    filledMicroCount: 0,
    filledMacroCount: 0,
    completenessPercent: 100,
    segments: [],
  },
};

function buildGapChartOptionForVar(params: {
  imputationResult: { grid: ImputedGridPoint[]; summary: ImputationSummary };
  imputationQc: ImputationQcResult;
  varMeta: WeatherVarMeta;
  isDarkMode: boolean;
  chartFocusWindow: { startIdx: number; endIdx: number; centerTs: number } | null;
  compact?: boolean;
}) {
  const {
    imputationResult,
    imputationQc,
    varMeta,
    isDarkMode,
    chartFocusWindow,
    compact = false,
  } = params;
  if (imputationResult.grid.length === 0) return {};

  const isMultiDay = imputationResult.grid.length > 1500;
  const timeLabels = imputationResult.grid.map((r: ImputedGridPoint) =>
    isMultiDay ? formatWibShortDateTime(r.timestamp) : r.timeFormatted.slice(0, 5)
  );
  const rawData = imputationResult.grid.map((r: ImputedGridPoint) =>
    r.isOriginal ? r.rawVal : null
  );
  const imputedData = imputationResult.grid.map((r: ImputedGridPoint) =>
    Number.isFinite(r.imputedVal) ? r.imputedVal : null
  );
  const imputedValidData = imputationResult.grid.map((r: ImputedGridPoint) => {
    if (!r.isImputed || !Number.isFinite(r.imputedVal)) return null;
    const qc = imputationQc.byTimestamp.get(Math.round(r.timestamp / 60000) * 60000);
    return qc?.qcStatus === "suspect" ? null : r.imputedVal;
  });
  const imputedSuspectData = imputationResult.grid.map((r: ImputedGridPoint) => {
    if (!r.isImputed || !Number.isFinite(r.imputedVal)) return null;
    const qc = imputationQc.byTimestamp.get(Math.round(r.timestamp / 60000) * 60000);
    return qc?.qcStatus === "suspect" ? r.imputedVal : null;
  });

  const allVals = imputationResult.grid
    .map((r: ImputedGridPoint) => r.imputedVal)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  const vMin = allVals.length > 0 ? Math.min(...allVals) : 20;
  const vMax = allVals.length > 0 ? Math.max(...allVals) : 35;
  const padding = Math.max(0.5, (vMax - vMin) * 0.1);
  let yMin = Number((vMin - padding).toFixed(1));
  let yMax = Number((vMax + padding).toFixed(1));
  if (varMeta.key === "humidity") {
    yMin = Math.max(0, yMin);
    yMax = Math.min(100, yMax);
  } else if (["rainfall", "rainrate", "windSpeed", "lux", "volt"].includes(varMeta.key)) {
    yMin = Math.max(0, yMin);
  }

  const gapMarkAreas: any[] = imputationResult.summary.segments.map((gap) => [
    {
      name: compact
        ? undefined
        : `Celah ${gap.durationMinutes} mnt (${gap.type === "micro" ? "Mikro" : "Makro"})`,
      xAxis: isMultiDay
        ? formatWibShortDateTime(gap.startTs)
        : getWibTimeComponents(gap.startTs).timeFormatted.slice(0, 5),
      itemStyle: {
        color:
          gap.type === "micro"
            ? "rgba(16, 185, 129, 0.12)"
            : "rgba(59, 130, 246, 0.14)",
      },
    },
    {
      xAxis: isMultiDay
        ? formatWibShortDateTime(gap.endTs)
        : getWibTimeComponents(gap.endTs).timeFormatted.slice(0, 5),
    },
  ]);

  const zoomProps =
    !compact && chartFocusWindow
      ? { startValue: chartFocusWindow.startIdx, endValue: chartFocusWindow.endIdx }
      : {};

  return {
    tooltip: {
      trigger: "axis",
      confine: true,
      axisPointer: { type: "cross", crossStyle: { color: isDarkMode ? "#64748B" : "#94A3B8" } },
      backgroundColor: isDarkMode ? "rgba(15, 23, 42, 0.95)" : "rgba(255, 255, 255, 0.97)",
      borderColor: isDarkMode ? "#334155" : "#E2E8F0",
      textStyle: { color: isDarkMode ? "#F8FAFC" : "#0F172A", fontSize: compact ? 11 : 12 },
      formatter: (paramsArr: any) => {
        if (!Array.isArray(paramsArr) || paramsArr.length === 0) return "";
        const idx = paramsArr[0].dataIndex;
        const pt = imputationResult.grid[idx];
        if (!pt) return "";

        let html = `<div style="padding:2px; font-family:Inter,sans-serif; max-width:280px; white-space:normal;"><div style="font-weight:700; font-size:11px; margin-bottom:4px;">${formatWibShortDateTime(pt.timestamp)} WIB</div>`;
        if (pt.isOriginal) {
          const rawDisplay =
            pt.rawVal !== null && Number.isFinite(pt.rawVal)
              ? `${pt.rawVal.toFixed(varMeta.decimals)} ${varMeta.unit}`
              : "-";
          html += `<div style="font-size:11px; display:flex; justify-content:space-between; gap:12px;"><span style="color:#0EA5E9">Observasi Asli:</span> <strong>${rawDisplay}</strong></div>`;
        } else if (pt.imputationPhase === "unfilled_long_gap") {
          html += `<div style="font-size:11px; color:#f59e0b; font-weight:600;">Celah panjang (&gt;120 mnt) dilewati karena tanpa acuan fisik</div>`;
        } else {
          const qc = imputationQc.byTimestamp.get(Math.round(pt.timestamp / 60000) * 60000);
          const isSuspect = qc?.qcStatus === "suspect";
          const statusColor = isSuspect ? "#d946ef" : "#3b82f6";
          const statusLabel = isSuspect ? "Imputasi Suspect" : "Imputasi Wajar";
          const impDisplay = Number.isFinite(pt.imputedVal)
            ? `${pt.imputedVal.toFixed(varMeta.decimals)} ${varMeta.unit}`
            : "-";

          html += `<div style="font-size:11px; display:flex; justify-content:space-between; gap:12px;"><span style="color:${statusColor}; font-weight:600;">${statusLabel}:</span> <strong>${impDisplay}</strong></div>`;
          html += `<div style="font-size:10px; color:#94a3b8; margin-top:2px; display:flex; justify-content:space-between; gap:12px;"><span>Fase:</span> <span style="font-family:monospace;">${pt.imputationPhase || "Hibrida"}</span></div>`;
          if (isSuspect && qc && qc.qcReasons.length > 0 && !compact) {
            html += `<div style="margin-top:5px; padding-top:4px; border-top:1px solid ${isDarkMode ? "#334155" : "#e2e8f0"};"><div style="font-size:10px; font-weight:700; color:#d946ef; margin-bottom:2px;">Alasan Suspect QC:</div><ul style="margin:0; padding-left:14px; font-size:10px; color:${isDarkMode ? "#f5d0fe" : "#86198f"}; line-height:1.35;">${qc.qcReasons.map((r) => `<li>${r}</li>`).join("")}</ul></div>`;
          }
        }
        html += `</div>`;
        return html;
      },
    },
    legend: compact
      ? { show: false }
      : {
          type: "scroll",
          data: [
            "Observasi Asli (Ada)",
            "Kurva Hasil Imputasi",
            "Imputasi Wajar (Lolos QC)",
            "Imputasi Suspect (Outlier)",
          ],
          textStyle: { color: isDarkMode ? "#94A3B8" : "#475569", fontSize: 11 },
          top: 0,
          right: 10,
        },
    grid: compact
      ? { left: 36, right: 12, top: 16, bottom: 22, containLabel: true }
      : { left: 45, right: 20, top: 40, bottom: 52, containLabel: true },
    ...(compact
      ? {}
      : {
          dataZoom: [
            { type: "inside", xAxisIndex: 0, ...zoomProps },
            {
              type: "slider",
              xAxisIndex: 0,
              height: 18,
              bottom: 6,
              borderColor: isDarkMode ? "#334155" : "#cbd5e1",
              fillerColor: isDarkMode
                ? "rgba(99, 102, 241, 0.25)"
                : "rgba(99, 102, 241, 0.16)",
              textStyle: { color: isDarkMode ? "#94a3b8" : "#64748b", fontSize: 10 },
              ...zoomProps,
            },
          ],
        }),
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
    series: [
      {
        name: "Observasi Asli (Ada)",
        type: "scatter",
        data: rawData,
        symbolSize: compact ? 2.5 : 4,
        itemStyle: { color: "#0EA5E9" },
      },
      {
        name: "Kurva Hasil Imputasi",
        type: "line",
        data: imputedData,
        showSymbol: false,
        lineStyle: { color: "#10B981", width: compact ? 1.6 : 2 },
        areaStyle: { color: "rgba(16, 185, 129, 0.08)" },
        markArea: { silent: true, data: gapMarkAreas },
      },
      {
        name: "Imputasi Wajar (Lolos QC)",
        type: "scatter",
        data: imputedValidData,
        symbol: "circle",
        symbolSize: compact ? 3 : 5,
        itemStyle: { color: "#3B82F6" },
        z: 5,
      },
      {
        name: "Imputasi Suspect (Outlier)",
        type: "scatter",
        data: imputedSuspectData,
        symbol: "triangle",
        symbolSize: compact ? 6 : 10,
        itemStyle: {
          color: "#D946EF",
          borderColor: isDarkMode ? "#0F172A" : "#FFFFFF",
          borderWidth: 1.5,
        },
        z: 10,
      },
    ],
  };
}

export function useGapImputation({
  rawRecords,
  activeVariables,
  selectedVariables,
  selectedVarKeySet,
  previewVar,
  sensorId,
  stationResetVersion,
  loadedContext,
  refStationRecords,
  referenceGuidePoints,
  selfHistoryRecords,
  solarRefStationId,
  targetElevationM,
  companionElevationM,
  modelElevationM,
  isDarkMode,
  onImputationSuccess,
}: UseGapImputationParams) {
  const { toast } = useToast();

  const [operationMode, setOperationMode] = useState<"point_correction" | "gap_imputation">(
    "point_correction"
  );
  const [gapMicroLimitMinutes, setGapMicroLimitMinutes] = useState<number>(15);
  const [gapImputeMethod, setGapImputeMethod] = useState<
    "auto_hybrid" | "self_history" | "companion_ridge" | "model_guided" | "pchip_spline"
  >("auto_hybrid");
  const [enableGapBridging, setEnableGapBridging] = useState<boolean>(true);
  const [enableGapPhysics, setEnableGapPhysics] = useState<boolean>(true);
  const [isApplyingImputation, setIsApplyingImputation] = useState<boolean>(false);
  const [showImputationConfirmModal, setShowImputationConfirmModal] = useState<boolean>(false);
  const [imputationAuditNotes, setImputationAuditNotes] = useState<string>("");
  const [chartFocusWindow, setChartFocusWindow] = useState<{
    startIdx: number;
    endIdx: number;
    centerTs: number;
  } | null>(null);

  // Reset cleanly on station change
  useEffect(() => {
    setChartFocusWindow(null);
    setShowImputationConfirmModal(false);
    setImputationAuditNotes("");
  }, [stationResetVersion]);

  useEffect(() => {
    setChartFocusWindow(null);
  }, [loadedContext?.startMs, loadedContext?.endMs, sensorId, previewVar.key]);

  // Resolve effective end boundary (clamp to last real observation if ongoing today)
  const endBoundary = useMemo(() => {
    if (!loadedContext) {
      return {
        effectiveEndTs: 0,
        wasClampedToLastData: false,
        wasClampedToNow: false,
        lastObservationTs: null as number | null,
      };
    }
    const nowMs = Date.now();
    const todayWib = getTodayWibDateStr();
    const isOngoingTodayRange =
      loadedContext.endMs > nowMs ||
      (loadedContext.endDateStr >= todayWib && loadedContext.endTimeStr === "23:59");
    return resolveEffectiveImputationEndTs(
      loadedContext.startMs,
      loadedContext.endMs,
      rawRecords,
      nowMs,
      isOngoingTodayRange
    );
  }, [loadedContext, rawRecords]);

  // Compute Universal Gap Imputation + QC across ALL active variables simultaneously
  const { resultsByVar, qcByVar, autoDewGapDerived } = useMemo(() => {
    const resMap: Record<string, { grid: ImputedGridPoint[]; summary: ImputationSummary }> = {};
    const qcMap: Record<string, ImputationQcResult> = {};

    if (!loadedContext || !sensorId || activeVariables.length === 0) {
      return { resultsByVar: resMap, qcByVar: qcMap, autoDewGapDerived: false };
    }

    const startTs = loadedContext.startMs;
    const endTs = endBoundary.effectiveEndTs;
    const imputeConfig = {
      microGapLimitMinutes: gapMicroLimitMinutes,
      maxPureSplineGapMinutes: 120,
      enableSpatialTransfer:
        gapImputeMethod === "auto_hybrid" || gapImputeMethod === "companion_ridge",
      enableModelGuided:
        gapImputeMethod === "auto_hybrid" || gapImputeMethod === "model_guided",
      enableSelfHistory:
        gapImputeMethod === "auto_hybrid" || gapImputeMethod === "self_history",
      preferSelfHistory: gapImputeMethod === "self_history",
      enableBoundaryBridging: enableGapBridging,
      enablePhysicsPostProcessing: enableGapPhysics,
      targetElevationM,
      companionElevationM,
      modelElevationM: modelElevationM ?? undefined,
    };

    for (const varMeta of activeVariables) {
      resMap[varMeta.key] = runUniversalGapImputation(
        rawRecords,
        startTs,
        endTs,
        varMeta.key,
        imputeConfig,
        refStationRecords,
        referenceGuidePoints,
        selfHistoryRecords
      );
    }

    // Konsistensi termodinamika pratinjau: bila temperature, humidity, dan dew aktif terpilih,
    // pastikan titik celah `dew` selaras August-Roche-Magnus (Td <= T) sebagaimana payload RTDB.
    let dewSynced = false;
    if (
      resMap["dew"] &&
      resMap["temperature"] &&
      resMap["humidity"] &&
      selectedVarKeySet.has("dew") &&
      (selectedVarKeySet.has("temperature") || selectedVarKeySet.has("humidity"))
    ) {
      const dewGrid = resMap["dew"].grid;
      const tGrid = resMap["temperature"].grid;
      const hGrid = resMap["humidity"].grid;
      const updatedDewGrid = dewGrid.map((pt, i) => {
        if (!pt.isImputed) return pt;
        const tVal = tGrid[i]?.isOriginal ? tGrid[i]?.rawVal : tGrid[i]?.imputedVal;
        const hVal = hGrid[i]?.isOriginal ? hGrid[i]?.rawVal : hGrid[i]?.imputedVal;
        if (
          tVal != null &&
          hVal != null &&
          Number.isFinite(tVal) &&
          Number.isFinite(hVal)
        ) {
          const td = calculateDewPointMagnus(tVal, hVal);
          if (Number.isFinite(td)) {
            dewSynced = true;
            return {
              ...pt,
              imputedVal: Number(Math.min(tVal, td).toFixed(2)),
            };
          }
        }
        return pt;
      });
      resMap["dew"] = {
        ...resMap["dew"],
        grid: updatedDewGrid,
      };
    }

    for (const varMeta of activeVariables) {
      const r = resMap[varMeta.key];
      qcMap[varMeta.key] = evaluateImputationGridQc(
        r.grid,
        r.summary.segments,
        varMeta.key,
        rawRecords,
        undefined,
        targetElevationM
      );
    }

    return { resultsByVar: resMap, qcByVar: qcMap, autoDewGapDerived: dewSynced };
  }, [
    rawRecords,
    activeVariables,
    selectedVarKeySet,
    loadedContext,
    endBoundary.effectiveEndTs,
    sensorId,
    gapMicroLimitMinutes,
    gapImputeMethod,
    enableGapBridging,
    enableGapPhysics,
    refStationRecords,
    referenceGuidePoints,
    selfHistoryRecords,
    targetElevationM,
    companionElevationM,
    modelElevationM,
  ]);

  const imputationResult = useMemo(
    () => resultsByVar[previewVar.key] || EMPTY_IMPUTATION_RESULT,
    [resultsByVar, previewVar.key]
  );

  const imputationQc = useMemo<ImputationQcResult>(() => {
    return (
      qcByVar[previewVar.key] ||
      evaluateImputationGridQc([], [], previewVar.key, rawRecords)
    );
  }, [qcByVar, previewVar.key, rawRecords]);

  // Multi-variable imputation summary for UI cards
  const variableSummaries = useMemo<VariableImputationSummary[]>(() => {
    return activeVariables.map((meta) => {
      const r = resultsByVar[meta.key] || EMPTY_IMPUTATION_RESULT;
      const q = qcByVar[meta.key];
      return {
        meta,
        isIncluded: selectedVarKeySet.has(meta.key),
        missingCount: r.summary.originalMissingCount,
        segmentsCount: r.summary.segments.length,
        suspectCount: q?.summary.suspectCount || 0,
        completenessPercent: r.summary.completenessPercent,
        isRainProtected: isRainProtectedVar(meta.key),
        isAutoDewDerived: meta.key === "dew" && autoDewGapDerived,
      };
    });
  }, [activeVariables, resultsByVar, qcByVar, selectedVarKeySet, autoDewGapDerived]);

  // Unique missing minute count across all selected active variables
  const totalUniqueMissingMinutes = useMemo(() => {
    const missingTs = new Set<number>();
    for (const v of selectedVariables) {
      const r = resultsByVar[v.key];
      if (!r) continue;
      for (let i = 0; i < r.grid.length; i++) {
        if (r.grid[i].isImputed) {
          missingTs.add(r.grid[i].timestampInSeconds);
        }
      }
    }
    return missingTs.size;
  }, [selectedVariables, resultsByVar]);

  // Focus Line Chart zoom to ±30 minutes around a clicked heatmap cell
  const focusChartAroundTimestamp = useCallback(
    (targetTsMs: number) => {
      const g = imputationResult.grid;
      if (g.length === 0) return;
      let bestIdx = 0;
      let bestDiff = Infinity;
      for (let i = 0; i < g.length; i++) {
        const diff = Math.abs(g[i].timestamp - targetTsMs);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestIdx = i;
        }
      }
      const startIdx = Math.max(0, bestIdx - 30);
      const endIdx = Math.min(g.length - 1, bestIdx + 30);
      setChartFocusWindow({ startIdx, endIdx, centerTs: g[bestIdx].timestamp });
    },
    [imputationResult.grid]
  );

  const resetChartFocus = useCallback(() => {
    setChartFocusWindow(null);
  }, []);

  // Main interactive ECharts Option for focused preview variable
  const gapChartOptions = useMemo(() => {
    return buildGapChartOptionForVar({
      imputationResult,
      imputationQc,
      varMeta: previewVar,
      isDarkMode,
      chartFocusWindow,
      compact: false,
    });
  }, [imputationResult, imputationQc, previewVar, isDarkMode, chartFocusWindow]);

  // Compact ECharts Options for Grid mode (0 recalculation)
  const miniGapChartOptionsByVar = useMemo<Record<string, any>>(() => {
    const out: Record<string, any> = {};
    for (const v of activeVariables) {
      const r = resultsByVar[v.key] || EMPTY_IMPUTATION_RESULT;
      const q = qcByVar[v.key] || evaluateImputationGridQc([], [], v.key, rawRecords);
      out[v.key] = buildGapChartOptionForVar({
        imputationResult: r,
        imputationQc: q,
        varMeta: v,
        isDarkMode,
        chartFocusWindow: null,
        compact: true,
      });
    }
    return out;
  }, [activeVariables, resultsByVar, qcByVar, rawRecords, isDarkMode]);

  // Apply Multi-Variable Imputation to RTDB via Server Route (POST /api/sensors/batch-correct)
  const handleApplyImputation = async () => {
    if (!loadedContext) {
      toast({
        title: "Data Belum Dimuat",
        description: "Muat data sensor terlebih dahulu sebelum melakukan imputasi.",
        variant: "destructive",
      });
      setShowImputationConfirmModal(false);
      return;
    }

    const selectedKeys = selectedVariables.map((v) => v.key);
    if (selectedKeys.length === 0 || totalUniqueMissingMinutes === 0) {
      toast({
        title: "Tidak Ada Celah Data",
        description: "Seluruh menit observasi pada variabel terpilih telah terisi penuh.",
      });
      setShowImputationConfirmModal(false);
      return;
    }

    try {
      setIsApplyingImputation(true);

      const effectiveEndMs = endBoundary.effectiveEndTs || loadedContext.endMs;
      const precomputedGrids = new Map<string, ImputedGridPoint[]>();
      for (const k of selectedKeys) {
        if (resultsByVar[k]?.grid) {
          precomputedGrids.set(k, resultsByVar[k].grid);
        }
      }

      const primaryKey = selectedKeys.includes(previewVar.key)
        ? previewVar.key
        : selectedKeys[0];
      const primaryGrid = resultsByVar[primaryKey]?.grid || [];

      const nodePayloads = buildCompleteGapNodePayloads(
        primaryGrid,
        rawRecords,
        loadedContext.startMs,
        effectiveEndMs,
        primaryKey,
        {
          microGapLimitMinutes: gapMicroLimitMinutes,
          maxPureSplineGapMinutes: 120,
          enableSpatialTransfer:
            gapImputeMethod === "auto_hybrid" || gapImputeMethod === "companion_ridge",
          enableModelGuided:
            gapImputeMethod === "auto_hybrid" || gapImputeMethod === "model_guided",
          enableSelfHistory:
            gapImputeMethod === "auto_hybrid" || gapImputeMethod === "self_history",
          preferSelfHistory: gapImputeMethod === "self_history",
          enableBoundaryBridging: enableGapBridging,
          enablePhysicsPostProcessing: enableGapPhysics,
          targetElevationM,
          companionElevationM,
          modelElevationM: modelElevationM ?? undefined,
        },
        refStationRecords,
        referenceGuidePoints,
        selfHistoryRecords,
        selectedKeys,
        precomputedGrids
      );

      if (nodePayloads.length === 0) {
        toast({
          title: "Tidak Ada Celah Data",
          description: "Tidak ada node celah baru yang perlu ditulis.",
        });
        setShowImputationConfirmModal(false);
        return;
      }

      const fieldCounts: Record<string, number> = {};
      for (const node of nodePayloads) {
        for (const [key, val] of Object.entries(node.fields)) {
          if (key === "status" || key === "timestamp") continue;
          if (val === undefined || val === null) continue;
          if (typeof val === "number" && !Number.isFinite(val)) continue;
          fieldCounts[key] = (fieldCounts[key] || 0) + 1;
        }
      }
      const affectedFields =
        Object.keys(fieldCounts).length > 0 ? Object.keys(fieldCounts) : selectedKeys;

      const pairsByField: Record<
        string,
        Array<{ raw: number | null; corrected: number | null }>
      > = {};
      const decimalsByField: Record<string, number> = {};
      const sampleCandidates: AuditSampleDiff[] = [];

      for (const varMeta of selectedVariables) {
        const res = resultsByVar[varMeta.key];
        const qc = qcByVar[varMeta.key];
        if (!res) continue;
        decimalsByField[varMeta.key] = varMeta.decimals;
        pairsByField[varMeta.key] = res.grid.map((pt) => ({
          raw: pt.isImputed ? null : pt.rawVal ?? null,
          corrected: Number.isFinite(pt.imputedVal) ? pt.imputedVal : null,
        }));
        const impPts = res.grid.filter((pt) => pt.isImputed);
        for (const pt of impPts) {
          const qcRow = qc?.byTimestamp.get(pt.timestamp);
          const qcNote =
            qcRow && qcRow.qcStatus === "suspect" && qcRow.qcReasons.length > 0
              ? `QC Suspect: ${qcRow.qcReasons[0]}`
              : `Imputasi (${pt.imputationPhase})`;
          sampleCandidates.push({
            timestamp: pt.timestamp,
            field: varMeta.key,
            rawVal: null,
            correctedVal: Number.isFinite(pt.imputedVal)
              ? Number(pt.imputedVal.toFixed(varMeta.decimals))
              : null,
            diff: null,
            reason: qcNote,
          });
        }
      }

      const statsSummary = computeStatsSummary(pairsByField, decimalsByField);
      const sampleDiffs = pickRepresentativeSampleDiffs(sampleCandidates, 25);

      const startEpoch = Math.floor(loadedContext.startMs / 1000);
      const endEpoch = Math.floor(effectiveEndMs / 1000);
      const effectiveEndDateFormatted = endBoundary.wasClampedToLastData
        ? `${formatWibYmd(effectiveEndMs)} ${getWibTimeComponents(effectiveEndMs).timeFormatted.slice(0, 5)} WIB`
        : `${loadedContext.endDateStr} ${loadedContext.endTimeStr} WIB`;

      const auditPayload: ServerBatchAuditInput = {
        timestamp: Date.now(),
        actionCategory: "gap_imputation",
        field: primaryKey,
        affectedFields,
        fieldCounts,
        method: `GAP_IMPUTATION_${gapImputeMethod.toUpperCase()}`,
        pointCount: nodePayloads.length,
        totalCheckedCount: primaryGrid.length * selectedVariables.length,
        statsSummary,
        sampleDiffs,
        range: {
          start: startEpoch,
          end: endEpoch,
          startDateFormatted: `${loadedContext.startDateStr} ${loadedContext.startTimeStr} WIB`,
          endDateFormatted: effectiveEndDateFormatted,
        },
        parameters: {
          multiVariableBatch: true,
          selectedVariables: selectedKeys,
          microGapLimit: gapMicroLimitMinutes,
          gapMethod: gapImputeMethod,
          boundaryBridging: enableGapBridging,
          physicsPostProcess: enableGapPhysics,
          totalGapsFilled: nodePayloads.length,
          multiVarCompleted: affectedFields.length > 1,
          companionStation:
            solarRefStationId && solarRefStationId !== sensorId
              ? solarRefStationId
              : undefined,
        },
        notes:
          imputationAuditNotes.trim() ||
          `Imputasi celah data ${nodePayloads.length} menit (${affectedFields.length} variabel aktif)`,
      };

      const writeResult = await batchWriteGapImputedNodes(sensorId, nodePayloads, 900, {
        auditLog: auditPayload,
      });
      const writtenNodes = writeResult.updatedCount;
      const auditResult: LogCorrectionResult | null = writeResult.auditResult;

      if (writeResult.auditError) {
        console.error(
          "Imputasi RTDB tersimpan, tetapi gagal menulis audit Firestore di server:",
          writeResult.auditError
        );
        toast({
          title: "Peringatan: Log Audit Gagal Disimpan",
          description: `Imputasi ${writtenNodes} node tersimpan di RTDB, tetapi gagal mencatat riwayat audit: ${writeResult.auditError}.`,
          variant: "warning",
        });
      }

      setShowImputationConfirmModal(false);
      setImputationAuditNotes("");

      if (onImputationSuccess) {
        await onImputationSuccess(auditResult);
      } else {
        toast({
          title: auditResult
            ? `Imputasi Celah Tersimpan (${auditResult.auditCode})`
            : "Imputasi RTDB Tersimpan",
          description: `${writtenNodes} menit pada ${affectedFields.length} variabel (${affectedFields.join(", ")}) tersimpan di RTDB.`,
        });
      }
    } catch (err: any) {
      console.error("Gagal menyimpan imputasi celah:", err);
      toast({
        title: "Gagal Menerapkan Imputasi",
        description: err.message || "Terjadi kesalahan saat menulis ke database.",
        variant: "destructive",
      });
    } finally {
      setIsApplyingImputation(false);
    }
  };

  return {
    operationMode,
    setOperationMode,
    gapMicroLimitMinutes,
    setGapMicroLimitMinutes,
    gapImputeMethod,
    setGapImputeMethod,
    enableGapBridging,
    setEnableGapBridging,
    enableGapPhysics,
    setEnableGapPhysics,
    isApplyingImputation,
    showImputationConfirmModal,
    setShowImputationConfirmModal,
    imputationAuditNotes,
    setImputationAuditNotes,
    resultsByVar,
    qcByVar,
    variableSummaries,
    totalUniqueMissingMinutes,
    autoDewGapDerived,
    imputationResult,
    imputationQc,
    chartFocusWindow,
    focusChartAroundTimestamp,
    resetChartFocus,
    effectiveEndMs: endBoundary.effectiveEndTs,
    isClampedToLastData: endBoundary.wasClampedToLastData,
    lastObservationTs: endBoundary.lastObservationTs,
    gapChartOptions,
    miniGapChartOptionsByVar,
    handleApplyImputation,
  };
}
