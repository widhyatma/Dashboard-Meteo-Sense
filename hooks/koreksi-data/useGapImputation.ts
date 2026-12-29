import { useState, useMemo, useCallback, useEffect } from "react";
import { format } from "date-fns";
import { auth } from "@/lib/ConfigFirebase";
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
import type { ReferenceGuidePoint } from "@/app/api/weather/reference-guide/route";
import { useToast } from "@/hooks/use-toast";

export interface UseGapImputationParams {
  rawRecords: SensorDate[];
  selectedVar: WeatherVarMeta;
  sensorId: string;
  loadedContext: LoadedDataContext | null;
  refStationRecords: SensorDate[];
  referenceGuidePoints: ReferenceGuidePoint[];
  selfHistoryRecords: SensorDate[];
  solarRefStationId: string;
  isDarkMode: boolean;
  user?: { displayName?: string | null; email?: string | null };
  onImputationSuccess?: (auditResult?: LogCorrectionResult | null) => Promise<void>;
}

export function useGapImputation({
  rawRecords,
  selectedVar,
  sensorId,
  loadedContext,
  refStationRecords,
  referenceGuidePoints,
  selfHistoryRecords,
  solarRefStationId,
  isDarkMode,
  user,
  onImputationSuccess,
}: UseGapImputationParams) {
  const { toast } = useToast();

  const [operationMode, setOperationMode] = useState<"point_correction" | "gap_imputation">("point_correction");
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

  useEffect(() => {
    setChartFocusWindow(null);
  }, [loadedContext?.startMs, loadedContext?.endMs, sensorId, selectedVar.key]);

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

  // Resolve effective end boundary: if target range includes today or future, clamp to last real observation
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

  // Compute Universal Gap Imputation Result
  const imputationResult = useMemo<{ grid: ImputedGridPoint[]; summary: ImputationSummary }>(() => {
    if (!loadedContext || !sensorId) {
      return {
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
    }

    const startTs = loadedContext.startMs;
    const endTs = endBoundary.effectiveEndTs;

    return runUniversalGapImputation(
      rawRecords,
      startTs,
      endTs,
      selectedVar.key,
      {
        microGapLimitMinutes: gapMicroLimitMinutes,
        enableSpatialTransfer: gapImputeMethod === "auto_hybrid" || gapImputeMethod === "companion_ridge",
        enableModelGuided: gapImputeMethod === "auto_hybrid" || gapImputeMethod === "model_guided",
        enableSelfHistory: gapImputeMethod === "auto_hybrid" || gapImputeMethod === "self_history",
        preferSelfHistory: gapImputeMethod === "self_history",
        enableBoundaryBridging: enableGapBridging,
        enablePhysicsPostProcessing: enableGapPhysics,
      },
      refStationRecords,
      referenceGuidePoints,
      selfHistoryRecords
    );
  }, [
    rawRecords,
    loadedContext,
    endBoundary.effectiveEndTs,
    sensorId,
    selectedVar.key,
    gapMicroLimitMinutes,
    gapImputeMethod,
    enableGapBridging,
    enableGapPhysics,
    refStationRecords,
    referenceGuidePoints,
    selfHistoryRecords,
  ]);

  // Automated 4-Check Imputation QC Evaluation
  const imputationQc = useMemo<ImputationQcResult>(() => {
    return evaluateImputationGridQc(
      imputationResult.grid,
      imputationResult.summary.segments,
      selectedVar.key,
      rawRecords
    );
  }, [imputationResult.grid, imputationResult.summary.segments, selectedVar.key, rawRecords]);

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

  // Reset zoomed focus window whenever the loaded dataset or selected variable changes
  useEffect(() => {
    setChartFocusWindow(null);
  }, [loadedContext?.sensorId, loadedContext?.startMs, loadedContext?.endMs, selectedVar.key]);

  // ECharts Option for Gap Imputation Preview
  const gapChartOptions = useMemo(() => {
    if (imputationResult.grid.length === 0) return {};

    const isMultiDay = imputationResult.grid.length > 1500;
    const timeLabels = imputationResult.grid.map((r: ImputedGridPoint) =>
      isMultiDay ? formatWibShortDateTime(r.timestamp) : r.timeFormatted.slice(0, 5)
    );
    const rawData = imputationResult.grid.map((r: ImputedGridPoint) => (r.isOriginal ? r.rawVal : null));
    const imputedData = imputationResult.grid.map((r: ImputedGridPoint) => r.imputedVal);
    const imputedValidData = imputationResult.grid.map((r: ImputedGridPoint) => {
      if (!r.isImputed) return null;
      const qc = imputationQc.byTimestamp.get(Math.round(r.timestamp / 60000) * 60000);
      return qc?.qcStatus === "suspect" ? null : r.imputedVal;
    });
    const imputedSuspectData = imputationResult.grid.map((r: ImputedGridPoint) => {
      if (!r.isImputed) return null;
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
    if (selectedVar.key === "humidity") {
      yMin = Math.max(0, yMin);
      yMax = Math.min(100, yMax);
    } else if (["rainfall", "rainrate", "windSpeed", "lux", "volt"].includes(selectedVar.key)) {
      yMin = Math.max(0, yMin);
    }

    const gapMarkAreas: any[] = imputationResult.summary.segments.map((gap) => [
      {
        name: `Celah ${gap.durationMinutes} mnt (${gap.type === "micro" ? "Mikro" : "Makro"})`,
        xAxis: isMultiDay ? formatWibShortDateTime(gap.startTs) : getWibTimeComponents(gap.startTs).timeFormatted.slice(0, 5),
        itemStyle: {
          color:
            gap.type === "micro"
              ? "rgba(16, 185, 129, 0.12)"
              : "rgba(59, 130, 246, 0.14)",
        },
      },
      {
        xAxis: isMultiDay ? formatWibShortDateTime(gap.endTs) : getWibTimeComponents(gap.endTs).timeFormatted.slice(0, 5),
      },
    ]);

    const zoomProps = chartFocusWindow
      ? { startValue: chartFocusWindow.startIdx, endValue: chartFocusWindow.endIdx }
      : {};

    return {
      tooltip: {
        trigger: "axis",
        confine: true,
        axisPointer: { type: "cross", crossStyle: { color: isDarkMode ? "#64748B" : "#94A3B8" } },
        backgroundColor: isDarkMode ? "rgba(15, 23, 42, 0.95)" : "rgba(255, 255, 255, 0.97)",
        borderColor: isDarkMode ? "#334155" : "#E2E8F0",
        textStyle: { color: isDarkMode ? "#F8FAFC" : "#0F172A", fontSize: 12 },
        formatter: (params: any) => {
          if (!Array.isArray(params) || params.length === 0) return "";
          const p = params[0];
          const idx = p.dataIndex;
          const pt = imputationResult.grid[idx];
          if (!pt) return "";

          let html = `<div style="padding:2px; font-family:Inter,sans-serif; max-width:300px; white-space:normal;"><div style="font-weight:700; font-size:12px; margin-bottom:4px;">${formatWibShortDateTime(pt.timestamp)} WIB</div>`;
          if (pt.isOriginal) {
            const rawDisplay =
              pt.rawVal !== null && Number.isFinite(pt.rawVal)
                ? `${pt.rawVal.toFixed(selectedVar.decimals)} ${selectedVar.unit}`
                : "-";
            html += `<div style="font-size:11px; display:flex; justify-content:space-between; gap:14px;"><span style="color:#0EA5E9">Observasi Asli:</span> <strong>${rawDisplay}</strong></div>`;
          } else {
            const qc = imputationQc.byTimestamp.get(Math.round(pt.timestamp / 60000) * 60000);
            const isSuspect = qc?.qcStatus === "suspect";
            const statusColor = isSuspect ? "#d946ef" : "#3b82f6";
            const statusLabel = isSuspect ? "Imputasi Suspect (Outlier)" : "Imputasi Wajar (Lolos QC)";
            const impDisplay = Number.isFinite(pt.imputedVal)
              ? `${pt.imputedVal.toFixed(selectedVar.decimals)} ${selectedVar.unit}`
              : "-";

            html += `<div style="font-size:11px; display:flex; justify-content:space-between; gap:14px;"><span style="color:${statusColor}; font-weight:600;">${statusLabel}:</span> <strong>${impDisplay}</strong></div>`;
            html += `<div style="font-size:10px; color:#94a3b8; margin-top:2px; display:flex; justify-content:space-between; gap:14px;"><span>Metode Rekonstruksi:</span> <span style="font-family:monospace;">${pt.imputationPhase || "Hibrida"}</span></div>`;

            if (isSuspect && qc && qc.qcReasons.length > 0) {
              html += `<div style="margin-top:6px; padding-top:5px; border-top:1px solid ${isDarkMode ? "#334155" : "#e2e8f0"};">`;
              html += `<div style="font-size:10px; font-weight:700; color:#d946ef; margin-bottom:2px;">Alasan Suspect QC:</div>`;
              html += `<ul style="margin:0; padding-left:14px; font-size:10px; color:${isDarkMode ? "#f5d0fe" : "#86198f"}; line-height:1.35;">`;
              html += qc.qcReasons.map((r) => `<li>${r}</li>`).join("");
              html += `</ul></div>`;
            }
          }
          html += `</div>`;
          return html;
        },
      },
      legend: {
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
      grid: { left: 45, right: 20, top: 42, bottom: 52, containLabel: true },
      dataZoom: [
        {
          type: "inside",
          xAxisIndex: 0,
          ...zoomProps,
        },
        {
          type: "slider",
          xAxisIndex: 0,
          height: 18,
          bottom: 6,
          borderColor: isDarkMode ? "#334155" : "#cbd5e1",
          fillerColor: isDarkMode ? "rgba(99, 102, 241, 0.25)" : "rgba(99, 102, 241, 0.16)",
          textStyle: { color: isDarkMode ? "#94a3b8" : "#64748b", fontSize: 10 },
          ...zoomProps,
        },
      ],
      xAxis: {
        type: "category",
        boundaryGap: false,
        data: timeLabels,
        axisLine: { lineStyle: { color: isDarkMode ? "#334155" : "#CBD5E1" } },
        axisLabel: { color: isDarkMode ? "#94A3B8" : "#64748B", fontSize: 10 },
      },
      yAxis: {
        type: "value",
        name: `${selectedVar.label} (${selectedVar.unit})`,
        nameTextStyle: { color: isDarkMode ? "#94A3B8" : "#64748B", fontSize: 11, align: "left" },
        min: yMin,
        max: yMax,
        axisLine: { lineStyle: { color: isDarkMode ? "#334155" : "#CBD5E1" } },
        splitLine: { lineStyle: { color: isDarkMode ? "#1E293B" : "#F1F5F9" } },
        axisLabel: { color: isDarkMode ? "#94A3B8" : "#64748B", fontSize: 10 },
      },
      series: [
        {
          name: "Observasi Asli (Ada)",
          type: "scatter",
          data: rawData,
          symbolSize: 4,
          itemStyle: { color: "#0EA5E9" },
        },
        {
          name: "Kurva Hasil Imputasi",
          type: "line",
          data: imputedData,
          showSymbol: false,
          lineStyle: { color: "#10B981", width: 2 },
          areaStyle: { color: "rgba(16, 185, 129, 0.08)" },
          markArea: { silent: true, data: gapMarkAreas },
        },
        {
          name: "Imputasi Wajar (Lolos QC)",
          type: "scatter",
          data: imputedValidData,
          symbol: "circle",
          symbolSize: 5,
          itemStyle: { color: "#3B82F6" },
          z: 5,
        },
        {
          name: "Imputasi Suspect (Outlier)",
          type: "scatter",
          data: imputedSuspectData,
          symbol: "triangle",
          symbolSize: 10,
          itemStyle: {
            color: "#D946EF",
            borderColor: isDarkMode ? "#0F172A" : "#FFFFFF",
            borderWidth: 1.5,
          },
          z: 10,
        },
      ],
    };
  }, [imputationResult, imputationQc, selectedVar, isDarkMode, chartFocusWindow]);

  // Apply Imputation to RTDB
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

    const imputedPoints = imputationResult.grid.filter((pt) => pt.isImputed);
    if (imputedPoints.length === 0) {
      toast({
        title: "Tidak Ada Celah Data",
        description: "Seluruh menit observasi telah terisi secara penuh (100%).",
      });
      setShowImputationConfirmModal(false);
      return;
    }

    try {
      setIsApplyingImputation(true);

      const effectiveEndMs = endBoundary.effectiveEndTs || loadedContext.endMs;
      const nodePayloads = buildCompleteGapNodePayloads(
        imputationResult.grid,
        rawRecords,
        loadedContext.startMs,
        effectiveEndMs,
        selectedVar.key,
        {
          microGapLimitMinutes: gapMicroLimitMinutes,
          enableSpatialTransfer: gapImputeMethod === "auto_hybrid" || gapImputeMethod === "companion_ridge",
          enableModelGuided: gapImputeMethod === "auto_hybrid" || gapImputeMethod === "model_guided",
          enableSelfHistory: gapImputeMethod === "auto_hybrid" || gapImputeMethod === "self_history",
          preferSelfHistory: gapImputeMethod === "self_history",
          enableBoundaryBridging: enableGapBridging,
          enablePhysicsPostProcessing: enableGapPhysics,
        },
        refStationRecords,
        referenceGuidePoints,
        selfHistoryRecords
      );

      // Hitung variabel riil yang benar-benar terisi pada nodePayloads
      const fieldCounts: Record<string, number> = {};
      for (const node of nodePayloads) {
        for (const [key, val] of Object.entries(node.fields)) {
          if (key === "status" || key === "timestamp") continue;
          if (val === undefined || val === null) continue;
          if (typeof val === "number" && !Number.isFinite(val)) continue;
          fieldCounts[key] = (fieldCounts[key] || 0) + 1;
        }
      }
      const affectedFields = Object.keys(fieldCounts).length > 0 ? Object.keys(fieldCounts) : [selectedVar.key];

      const pairsByField: Record<string, Array<{ raw: number | null; corrected: number | null }>> = {
        [selectedVar.key]: imputationResult.grid.map((pt) => ({
          raw: pt.isImputed ? null : pt.rawVal ?? null,
          corrected: Number.isFinite(pt.imputedVal) ? pt.imputedVal : null,
        })),
      };
      const statsSummary = computeStatsSummary(pairsByField, {
        [selectedVar.key]: selectedVar.decimals,
      });

      const sampleCandidates: AuditSampleDiff[] = imputedPoints.map((pt) => {
        const qc = imputationQc.byTimestamp.get(pt.timestamp);
        const qcNote =
          qc && qc.qcStatus === "suspect" && qc.qcReasons.length > 0
            ? `QC Suspect: ${qc.qcReasons[0]}`
            : `Imputasi (${pt.imputationPhase})`;
        return {
          timestamp: pt.timestamp,
          field: selectedVar.key,
          rawVal: null,
          correctedVal: Number.isFinite(pt.imputedVal)
            ? Number(pt.imputedVal.toFixed(selectedVar.decimals))
            : null,
          diff: null,
          reason: qcNote,
        };
      });
      const sampleDiffs = pickRepresentativeSampleDiffs(sampleCandidates, 25);

      const startEpoch = Math.floor(loadedContext.startMs / 1000);
      const endEpoch = Math.floor(effectiveEndMs / 1000);
      const effectiveEndDateFormatted = endBoundary.wasClampedToLastData
        ? `${formatWibYmd(effectiveEndMs)} ${getWibTimeComponents(effectiveEndMs).timeFormatted.slice(0, 5)} WIB`
        : `${loadedContext.endDateStr} ${loadedContext.endTimeStr} WIB`;

      const nowMs = Date.now();
      const auditPayload: ServerBatchAuditInput = {
        timestamp: nowMs,
        actionCategory: "gap_imputation",
        field: selectedVar.key,
        affectedFields,
        fieldCounts,
        method: `GAP_IMPUTATION_${gapImputeMethod.toUpperCase()}`,
        pointCount: nodePayloads.length,
        totalCheckedCount: imputationResult.grid.length,
        statsSummary,
        sampleDiffs,
        range: {
          start: startEpoch,
          end: endEpoch,
          startDateFormatted: `${loadedContext.startDateStr} ${loadedContext.startTimeStr} WIB`,
          endDateFormatted: effectiveEndDateFormatted,
        },
        parameters: {
          microGapLimit: gapMicroLimitMinutes,
          gapMethod: gapImputeMethod,
          boundaryBridging: enableGapBridging,
          physicsPostProcess: enableGapPhysics,
          totalGapsFilled: nodePayloads.length,
          multiVarCompleted: affectedFields.length > 1,
          companionStation:
            solarRefStationId && solarRefStationId !== sensorId ? solarRefStationId : undefined,
        },
        notes:
          imputationAuditNotes.trim() ||
          `Imputasi celah data ${nodePayloads.length} menit (${affectedFields.length} variabel)`,
      };

      // Server menulis RTDB + mencatat log audit Firestore + menginvalidasi cache secara terkoordinasi
      const writeResult = await batchWriteGapImputedNodes(sensorId, nodePayloads, 900, {
        auditLog: auditPayload,
      });
      const writtenNodes = writeResult.updatedCount;
      const auditResult: LogCorrectionResult | null = writeResult.auditResult;

      if (writeResult.auditError) {
        console.error("Imputasi RTDB tersimpan, tetapi gagal menulis audit Firestore di server:", writeResult.auditError);
        toast({
          title: "Peringatan: Log Audit Gagal Disimpan",
          description: `Imputasi ${writtenNodes} node berhasil tersimpan di RTDB, tetapi gagal mencatat riwayat audit ke Firestore: ${writeResult.auditError}.`,
          variant: "warning",
        });
      }

      if (auditResult && !onImputationSuccess) {
        toast({
          title: `Imputasi Celah Tersimpan (${auditResult.auditCode})`,
          description: `Berhasil menuliskan ${writtenNodes} node waktu lengkap (${affectedFields.length} variabel) ke Firebase RTDB.`,
        });
      }

      setShowImputationConfirmModal(false);
      setImputationAuditNotes("");

      if (onImputationSuccess) {
        await onImputationSuccess(auditResult);
      } else if (!auditResult) {
        toast({
          title: "Imputasi RTDB Tersimpan Tanpa Log Audit",
          description: `${writtenNodes} node waktu lengkap (${affectedFields.length} variabel) tersimpan di RTDB.`,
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
    imputationResult,
    imputationQc,
    chartFocusWindow,
    focusChartAroundTimestamp,
    resetChartFocus,
    effectiveEndMs: endBoundary.effectiveEndTs,
    isClampedToLastData: endBoundary.wasClampedToLastData,
    lastObservationTs: endBoundary.lastObservationTs,
    gapChartOptions,
    handleApplyImputation,
  };
}
