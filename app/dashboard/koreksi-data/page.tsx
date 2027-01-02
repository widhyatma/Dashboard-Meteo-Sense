"use client";

import React, { useState, useMemo, useCallback, useEffect } from "react";
import { useTheme } from "next-themes";
import {
  Wrench,
  History,
  Sparkles,
  AlertTriangle,
  RefreshCw,
  Info,
  ShieldCheck,
  CloudRain,
} from "lucide-react";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { ToastAction } from "@/components/ui/toast";
import { PageHeaderBanner } from "@/components/ui/PageHeaderBanner";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import {
  epochSecondsToWibParts,
  type SensorCorrectionAuditLog,
} from "@/lib/correctionAuditFirestore";

// Custom Hooks
import { useCorrectionData } from "@/hooks/koreksi-data/useCorrectionData";
import { useAnomalyQC } from "@/hooks/koreksi-data/useAnomalyQC";
import { useCorrectionEngine } from "@/hooks/koreksi-data/useCorrectionEngine";
import { useGapImputation } from "@/hooks/koreksi-data/useGapImputation";

// Modular Sub-Components
import { CorrectionToolbar } from "@/components/koreksi-data/CorrectionToolbar";
import { AnomalyAlertBanner } from "@/components/koreksi-data/AnomalyAlertBanner";
import { MethodConfigPanel } from "@/components/koreksi-data/MethodConfigPanel";
import { CorrectionChartPanel } from "@/components/koreksi-data/CorrectionChartPanel";
import { CorrectionPreviewTable } from "@/components/koreksi-data/CorrectionPreviewTable";
import { GapImputationPanel } from "@/components/koreksi-data/GapImputationPanel";
import { CorrectionAuditTab } from "@/components/koreksi-data/CorrectionAuditTab";
import { QcInspectionView } from "@/components/koreksi-data/QcInspectionView";
import { RainfallReviewPanel } from "@/components/koreksi-data/RainfallReviewPanel";
import { CorrectionConfirmModal } from "@/components/koreksi-data/CorrectionConfirmModal";
import { ImputationConfirmModal } from "@/components/koreksi-data/ImputationConfirmModal";

export default function KoreksiDataPage() {
  const { resolvedTheme } = useTheme();
  const isDarkMode = resolvedTheme === "dark";
  const { toast } = useToast();
  const { user, profile, isAuthorized } = useAuth();
  const isAdmin = isAuthorized(["Admin"]);
  const currentReviewerName =
    profile?.displayName || user?.displayName || user?.email || "Admin Operator";

  // Top-Level Tab & Operation Mode State
  const [activeTab, setActiveTab] = useState<
    "workspace" | "rainfall_review" | "qc_inspection" | "audit"
  >("workspace");
  const [operationMode, setOperationMode] = useState<"point_correction" | "gap_imputation">(
    "point_correction"
  );
  const [highlightedAuditId, setHighlightedAuditId] = useState<string | null>(null);

  // Dukungan deep-link opsional (?mode=gap_imputation & ?tab=rainfall_review)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const mode = params.get("mode");
    if (mode === "gap_imputation") {
      setOperationMode("gap_imputation");
    }
    const tab = params.get("tab");
    if (
      tab === "workspace" ||
      tab === "rainfall_review" ||
      tab === "qc_inspection" ||
      tab === "audit"
    ) {
      setActiveTab(tab);
    }
  }, []);

  // 1. Multi-Variable Data Retrieval & Station Selection Hook
  const data = useCorrectionData();

  // 2. Multi-Variable Anomaly QC Hook
  const [tempMethod, setTempMethod] = useState<any>("interpolate");
  const [tempSubMethod, setTempSubMethod] = useState<any>("solar_cosine_hermite");
  const [tempSolarThreshold, setTempSolarThreshold] = useState<number>(0.7);
  const [tempEnableSolarAnomalyCheck, setTempEnableSolarAnomalyCheck] = useState<boolean>(false);

  const anomalyQC = useAnomalyQC({
    rawRecords: data.rawRecords,
    activeVariables: data.activeVariables,
    selectedVarKeySet: data.selectedVarKeySet,
    previewVar: data.previewVar,
    enableSolarAnomalyCheck: tempEnableSolarAnomalyCheck,
    correctionMethod: tempMethod,
    interpolationSubMethod: tempSubMethod,
    solarThreshold: tempSolarThreshold,
    getUnifiedRefValAtTimestamp: data.getUnifiedRefValAtTimestamp,
    baselineNightOffset: data.baselineNightOffset,
    solarRefSource: data.solarRefSource,
    nodeAdapterByVar: data.nodeAdapterByVar,
  });

  // 3. Multi-Variable Correction Engine Hook
  const engine = useCorrectionEngine({
    rawRecords: data.rawRecords,
    activeVariables: data.activeVariables,
    selectedVariables: data.selectedVariables,
    selectedVarKeySet: data.selectedVarKeySet,
    previewVar: data.previewVar,
    effectiveAnomalySetByVar: anomalyQC.effectiveAnomalySetByVar,
    anomaliesByVar: anomalyQC.anomaliesByVar,
    getUnifiedRefValAtTimestamp: data.getUnifiedRefValAtTimestamp,
    baselineNightOffset: data.baselineNightOffset,
    getBaselineNightOffset: data.getBaselineNightOffset,
    solarRefSource: data.solarRefSource,
    historyLookbackDays: data.historyLookbackDays,
    activeRefLabel: data.activeRefLabel,
    refSeriesByVar: data.refSeriesByVar,
    showReferenceGuide: data.showReferenceGuide,
    sensorId: data.sensorId,
    stationResetVersion: data.stationResetVersion,
    loadedContext: data.loadedContext,
    isFilterDirty: data.isFilterDirty,
    isDarkMode,
    user: user || undefined,
    onCorrectionSuccess: async (auditResult) => {
      await data.handleFetchData();
      await data.loadAuditTrail("all", 100);
      if (auditResult) {
        setHighlightedAuditId(auditResult.id);
        toast({
          title: `Koreksi Tersimpan (${auditResult.auditCode})`,
          description: `Perubahan pada ${data.selectedVariables.length} variabel aktif telah dicatat ke riwayat audit.`,
          variant: "success",
          action: (
            <ToastAction
              altText="Lihat Riwayat Audit"
              onClick={() => {
                setHighlightedAuditId(auditResult.id);
                setActiveTab("audit");
              }}
            >
              Lihat Riwayat Audit
            </ToastAction>
          ),
        });
      }
    },
  });

  // Sync engine QC config back to anomalyQC hook
  useEffect(() => {
    if (tempMethod !== engine.correctionMethod) setTempMethod(engine.correctionMethod);
    if (tempSubMethod !== engine.interpolationSubMethod) {
      setTempSubMethod(engine.interpolationSubMethod);
    }
    if (tempSolarThreshold !== engine.solarThreshold) setTempSolarThreshold(engine.solarThreshold);
    if (tempEnableSolarAnomalyCheck !== engine.enableSolarAnomalyCheck) {
      setTempEnableSolarAnomalyCheck(engine.enableSolarAnomalyCheck);
    }
  }, [
    engine.correctionMethod,
    engine.interpolationSubMethod,
    engine.solarThreshold,
    engine.enableSolarAnomalyCheck,
    tempMethod,
    tempSubMethod,
    tempSolarThreshold,
    tempEnableSolarAnomalyCheck,
  ]);

  // 4. Multi-Variable Universal Gap Imputation Hook
  const imputation = useGapImputation({
    rawRecords: data.rawRecords,
    activeVariables: data.activeVariables,
    selectedVariables: data.selectedVariables,
    selectedVarKeySet: data.selectedVarKeySet,
    previewVar: data.previewVar,
    sensorId: data.sensorId,
    stationResetVersion: data.stationResetVersion,
    loadedContext: data.loadedContext,
    refStationRecords: data.refStationRecords,
    referenceGuidePoints: data.referenceGuidePoints,
    selfHistoryRecords: data.selfHistoryRecords,
    solarRefStationId: data.solarRefStationId,
    isDarkMode,
    user: user || undefined,
    onImputationSuccess: async (auditResult) => {
      await data.handleFetchData();
      await data.loadAuditTrail("all", 100);
      if (auditResult) {
        setHighlightedAuditId(auditResult.id);
        toast({
          title: `Imputasi Tersimpan (${auditResult.auditCode})`,
          description: `Celah data untuk ${data.selectedVariables.length} variabel aktif telah dicatat ke riwayat audit.`,
          variant: "success",
          action: (
            <ToastAction
              altText="Lihat Riwayat Audit"
              onClick={() => {
                setHighlightedAuditId(auditResult.id);
                setActiveTab("audit");
              }}
            >
              Lihat Riwayat Audit
            </ToastAction>
          ),
        });
      }
    },
  });

  // Badge counts shown on toolbar active-variable chips
  const toolbarBadgeCounts = useMemo<Record<string, number>>(() => {
    const out: Record<string, number> = {};
    if (operationMode === "gap_imputation") {
      for (const s of imputation.variableSummaries) {
        out[s.meta.key] = s.missingCount;
      }
    } else {
      for (const v of data.activeVariables) {
        out[v.key] = anomalyQC.anomalyCountsByVar[v.key]?.total || 0;
      }
    }
    return out;
  }, [operationMode, imputation.variableSummaries, data.activeVariables, anomalyQC.anomalyCountsByVar]);

  const anomalyCountByVar = useMemo<Record<string, number>>(() => {
    const out: Record<string, number> = {};
    for (const v of data.activeVariables) {
      out[v.key] = anomalyQC.anomalyCountsByVar[v.key]?.total || 0;
    }
    return out;
  }, [data.activeVariables, anomalyQC.anomalyCountsByVar]);

  const activeVarKeys = useMemo(
    () => data.activeVariables.map((v) => v.key),
    [data.activeVariables]
  );

  // Handler for "Cek Ulang Rentang Data" from Audit Trail
  const handleRecheckAuditRange = useCallback(
    async (log: SensorCorrectionAuditLog) => {
      const targetSensor = log.sensorId;
      const startParts = epochSecondsToWibParts(log.range.start);
      const endParts = epochSecondsToWibParts(log.range.end);

      data.suppressNextAutoFetch();
      data.resetStationWorkspaceState();
      data.setSensorId(targetSensor);
      const matched = data.devices.find((d) => (d.authToken || d.id) === targetSensor);
      if (matched) {
        data.setSelectedStationName(`${matched.name} (${matched.location})`);
      }
      if (log.field) {
        data.setPreviewVarKey(log.field);
      }
      data.setStartDateStr(startParts.dateStr);
      data.setStartTimeStr(startParts.timeStr);
      data.setEndDateStr(endParts.dateStr);
      data.setEndTimeStr(endParts.timeStr);
      setOperationMode(
        log.actionCategory === "gap_imputation" ? "gap_imputation" : "point_correction"
      );
      setActiveTab("workspace");

      await data.fetchDataForRange(
        startParts.dateStr,
        startParts.timeStr,
        endParts.dateStr,
        endParts.timeStr,
        targetSensor
      );
      toast({
        title: "Rentang Audit Dimuat",
        description: `Memuat ulang ${targetSensor} (${startParts.dateStr} ${startParts.timeStr} – ${endParts.dateStr} ${endParts.timeStr} WIB).`,
      });
    },
    [data, toast]
  );

  // Handler for Solar Overheating Quick Action Preset (adapts to variables actually present on node)
  const handleApplySolarOverheatingPreset = useCallback(() => {
    const activeSet = new Set(activeVarKeys);
    if (!activeSet.has("temperature")) {
      toast({
        title: "Sensor Suhu Tidak Tersedia",
        description: "Preset radiasi surya hanya berlaku pada node dengan sensor suhu udara.",
      });
      return;
    }

    data.setPreviewVarKey("temperature");
    engine.setCorrectionMethod("interpolate");
    engine.setInterpolationSubMethod("solar_cosine_hermite");
    engine.setOnlyAnomalies(true);
    engine.setEnableSolarAnomalyCheck(true);
    data.setShowReferenceGuide(true);
    data.setSolarRefSource("station_aws");
    engine.setSyncDewRecovery(activeSet.has("dew"));
    engine.setSyncRhRecovery(activeSet.has("humidity"));
    engine.setSyncPressureRecovery(activeSet.has("pressure"));
    engine.setSolarThreshold(0.7);

    let refId = data.solarRefStationId;
    if (!refId || refId === data.sensorId) {
      if (data.sensorId === "id-05") {
        const has03 = data.devices.some((d) => (d.authToken || d.id) === "id-03");
        if (has03) refId = "id-03";
      } else if (data.sensorId === "id-03") {
        const has05 = data.devices.some((d) => (d.authToken || d.id) === "id-05");
        if (has05) refId = "id-05";
      }
    }

    if (refId && refId !== data.solarRefStationId) {
      data.setSolarRefStationId(refId);
      data.fetchRefStationData(refId);
    }

    toast({
      title: "Preset Radiasi Surya Aktif",
      description:
        "Kosinus-Hermite, acuan AWS tetangga, serta pemulihan variabel termodinamika aktif pada node dipasang.",
    });
  }, [activeVarKeys, data, engine, toast]);

  const hasTemperatureSelected =
    anomalyQC.hasTemperatureVar && data.selectedVarKeySet.has("temperature");

  return (
    <div className="space-y-4 pb-10">
      {/* 1. Unified Page Header Banner (Standard across /dashboard/*) */}
      <PageHeaderBanner
        gradient="indigo"
        icon={Wrench}
        title="Koreksi & Rekonstruksi Data Sensor"
        subtitle="Pembersihan anomali multi-variabel, koreksi radiasi surya, dan imputasi celah kontinu 1440 menit/hari."
        className="mb-0"
        actions={
          data.activeCalibrationVars.length > 0 ? (
            <Badge
              variant="outline"
              className="text-[11px] border-sky-400/40 bg-sky-500/15 text-sky-200 gap-1"
              title="Kalibrasi tampilan aktif; penyuntingan tetap menarget nilai RAW database."
            >
              <Info className="h-3 w-3" />
              Mode RAW ({data.activeCalibrationVars.length} Kalibrasi Aktif)
            </Badge>
          ) : undefined
        }
      />

      {/* 2. Compact Multi-Variable Operational Toolbar */}
      <CorrectionToolbar
        devices={data.devices}
        sensorId={data.sensorId}
        onSelectStation={data.handleStationChange}
        activeVariables={data.activeVariables}
        excludedVarKeys={data.excludedVarKeys}
        onToggleVariable={data.toggleVariableIncluded}
        onSelectAllVariables={data.selectAllVariables}
        badgeCountByVar={toolbarBadgeCounts}
        operationMode={operationMode}
        startDateStr={data.startDateStr}
        setStartDateStr={data.setStartDateStr}
        startTimeStr={data.startTimeStr}
        setStartTimeStr={data.setStartTimeStr}
        endDateStr={data.endDateStr}
        setEndDateStr={data.setEndDateStr}
        endTimeStr={data.endTimeStr}
        setEndTimeStr={data.setEndTimeStr}
        activePreset={data.activePreset}
        loading={data.loading}
        handleFetchData={data.handleFetchData}
        handlePrevDay={data.handlePrevDay}
        handleNextDay={data.handleNextDay}
        isNextDayDisabled={data.isNextDayDisabled}
        handleApplyPreset={data.handleApplyPreset}
      />

      {/* Stale Filter Warning Banner */}
      {data.isFilterDirty && data.loadedContext && (
        <Alert className="border-amber-500/60 bg-amber-500/10 text-amber-900 dark:text-amber-200 py-2.5">
          <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          <AlertTitle className="text-xs font-bold flex flex-wrap items-center justify-between gap-2">
            <span>
              Filter berubah — menampilkan {data.loadedContext.sensorId} (
              {data.loadedContext.startDateStr} {data.loadedContext.startTimeStr}–
              {data.loadedContext.endDateStr} {data.loadedContext.endTimeStr} WIB)
            </span>
            <Button
              type="button"
              size="sm"
              onClick={data.handleFetchData}
              disabled={data.loading}
              className="h-7 text-xs bg-amber-600 hover:bg-amber-700 text-white"
            >
              <RefreshCw className={`h-3 w-3 mr-1 ${data.loading ? "animate-spin" : ""}`} />
              Muat Data Terbaru
            </Button>
          </AlertTitle>
          <AlertDescription className="sr-only">
            Muat ulang data sebelum menulis perubahan ke database.
          </AlertDescription>
        </Alert>
      )}

      {/* 3. Streamlined Single-Row Tab Bar + Operation Mode Segmented Switcher */}
      <Tabs
        value={activeTab}
        onValueChange={(v) =>
          setActiveTab(v as "workspace" | "rainfall_review" | "qc_inspection" | "audit")
        }
        className="w-full"
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1.5 shadow-2xs">
          <div className="overflow-x-auto">
            <TabsList className="inline-flex h-auto w-max gap-1 rounded-lg bg-slate-100 dark:bg-slate-800/85 p-0.5">
              <TabsTrigger
                value="workspace"
                className="text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-slate-600 dark:text-slate-300 data-[state=active]:bg-white dark:data-[state=active]:bg-slate-900 data-[state=active]:text-indigo-600 dark:data-[state=active]:text-indigo-400 data-[state=active]:shadow-2xs transition-all"
              >
                <Wrench className="h-3.5 w-3.5" /> Area Koreksi
              </TabsTrigger>
              <TabsTrigger
                value="rainfall_review"
                className="text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-slate-600 dark:text-slate-300 data-[state=active]:bg-white dark:data-[state=active]:bg-slate-900 data-[state=active]:text-sky-600 dark:data-[state=active]:text-sky-400 data-[state=active]:shadow-2xs transition-all"
              >
                <CloudRain className="h-3.5 w-3.5" /> Tinjauan Curah Hujan
              </TabsTrigger>
              <TabsTrigger
                value="qc_inspection"
                className="text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-slate-600 dark:text-slate-300 data-[state=active]:bg-white dark:data-[state=active]:bg-slate-900 data-[state=active]:text-teal-600 dark:data-[state=active]:text-teal-400 data-[state=active]:shadow-2xs transition-all"
              >
                <ShieldCheck className="h-3.5 w-3.5" /> Inspeksi QC ({data.activeVariables.length} Var)
              </TabsTrigger>
              <TabsTrigger
                value="audit"
                className="text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-slate-600 dark:text-slate-300 data-[state=active]:bg-white dark:data-[state=active]:bg-slate-900 data-[state=active]:text-slate-900 dark:data-[state=active]:text-white data-[state=active]:shadow-2xs transition-all"
              >
                <History className="h-3.5 w-3.5" /> Riwayat Audit ({data.auditLogs.length})
              </TabsTrigger>
            </TabsList>
          </div>

          {activeTab === "workspace" && (
            <div className="flex flex-wrap items-center justify-between lg:justify-end gap-2">
              <div
                role="group"
                aria-label="Mode operasi koreksi"
                className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5 border border-slate-200 dark:border-slate-700 gap-0.5"
              >
                <button
                  type="button"
                  aria-pressed={operationMode === "point_correction"}
                  onClick={() => setOperationMode("point_correction")}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-all flex items-center gap-1.5 cursor-pointer ${
                    operationMode === "point_correction"
                      ? "bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-2xs"
                      : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                  }`}
                >
                  <Wrench className="h-3.5 w-3.5" /> Koreksi Nilai &amp; Anomali
                </button>
                <button
                  type="button"
                  aria-pressed={operationMode === "gap_imputation"}
                  onClick={() => setOperationMode("gap_imputation")}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-all flex items-center gap-1.5 cursor-pointer ${
                    operationMode === "gap_imputation"
                      ? "bg-white dark:bg-slate-900 text-purple-600 dark:text-purple-400 shadow-2xs"
                      : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5 text-purple-500" /> Imputasi Celah (1440/Hari)
                </button>
              </div>

              {operationMode === "gap_imputation" ? (
                <Badge
                  variant="outline"
                  className="text-[11px] font-mono border-purple-400/60 text-purple-700 dark:text-purple-300 bg-purple-50 dark:bg-purple-950/40"
                >
                  {imputation.totalUniqueMissingMinutes} Menit Celah ·{" "}
                  {data.selectedVariables.length} Var
                </Badge>
              ) : (
                <Badge
                  variant="outline"
                  className="text-[11px] font-mono border-indigo-400/60 text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/40"
                >
                  {data.rawRecords.length} Titik Observasi · {data.selectedVariables.length} Var
                </Badge>
              )}
            </div>
          )}
        </div>

        {/* ================= TAB 1: WORKSPACE KOREKSI ================= */}
        <TabsContent value="workspace" className="space-y-4 mt-3.5">
          {operationMode === "point_correction" ? (
            <div className="space-y-4">
              <AnomalyAlertBanner
                totalAnomaliesCount={anomalyQC.totalSelectedAnomalies}
                selectedVariables={data.selectedVariables}
                anomalyCountByVar={anomalyCountByVar}
                hasTemperatureSelected={hasTemperatureSelected}
                onSelectPreviewVar={data.setPreviewVarKey}
                setCorrectionMethod={engine.setCorrectionMethod}
                setOnlyAnomalies={engine.setOnlyAnomalies}
                setInterpolationSubMethod={engine.setInterpolationSubMethod}
                handleApplySolarOverheatingPreset={handleApplySolarOverheatingPreset}
              />

              <MethodConfigPanel
                previewVar={data.previewVar}
                activeVariables={data.activeVariables}
                selectedVarKeySet={data.selectedVarKeySet}
                correctionMethod={engine.correctionMethod}
                setCorrectionMethod={engine.setCorrectionMethod}
                offsetValue={engine.offsetValue}
                setOffsetValue={engine.setOffsetValue}
                driftStart={engine.driftStart}
                setDriftStart={engine.setDriftStart}
                driftEnd={engine.driftEnd}
                setDriftEnd={engine.setDriftEnd}
                clampMin={engine.clampMin}
                setClampMin={engine.setClampMin}
                clampMax={engine.clampMax}
                setClampMax={engine.setClampMax}
                scaleFactor={engine.scaleFactor}
                setScaleFactor={engine.setScaleFactor}
                onlyAnomalies={engine.onlyAnomalies}
                setOnlyAnomalies={engine.setOnlyAnomalies}
                enableSolarAnomalyCheck={engine.enableSolarAnomalyCheck}
                setEnableSolarAnomalyCheck={engine.setEnableSolarAnomalyCheck}
                totalAnomaliesCount={anomalyQC.totalSelectedAnomalies}
                interpolationSubMethod={engine.interpolationSubMethod}
                setInterpolationSubMethod={engine.setInterpolationSubMethod}
                solarRefSource={data.solarRefSource}
                setSolarRefSource={data.setSolarRefSource}
                historyLookbackDays={data.historyLookbackDays}
                handleChangeHistoryLookback={data.handleChangeHistoryLookback}
                selfHistoryRecords={data.selfHistoryRecords}
                loadingSelfHistory={data.loadingSelfHistory}
                fetchSelfHistoryData={data.fetchSelfHistoryData}
                selfHistorySelectedProfile={data.selfHistorySelectedProfile}
                solarRefStationId={data.solarRefStationId}
                setSolarRefStationId={data.setSolarRefStationId}
                refStationRecords={data.refStationRecords}
                loadingRefStation={data.loadingRefStation}
                fetchRefStationData={data.fetchRefStationData}
                devices={data.devices}
                sensorId={data.sensorId}
                referenceModelType={data.referenceModelType}
                setReferenceModelType={data.setReferenceModelType}
                referenceModelName={data.referenceModelName}
                referenceGuidePoints={data.referenceGuidePoints}
                loadingReference={data.loadingReference}
                fetchReferenceGuide={data.fetchReferenceGuide}
                solarThreshold={engine.solarThreshold}
                setSolarThreshold={engine.setSolarThreshold}
                syncRhRecovery={engine.syncRhRecovery}
                setSyncRhRecovery={engine.setSyncRhRecovery}
                syncDewRecovery={engine.syncDewRecovery}
                setSyncDewRecovery={engine.setSyncDewRecovery}
                syncPressureRecovery={engine.syncPressureRecovery}
                setSyncPressureRecovery={engine.setSyncPressureRecovery}
                handleApplySolarOverheatingPreset={handleApplySolarOverheatingPreset}
                activeNodeAdapter={data.activeNodeAdapter}
                baselineNightOffset={data.baselineNightOffset}
              />

              <CorrectionChartPanel
                chartOptions={engine.chartOptions}
                miniChartOptionsByVar={engine.miniChartOptionsByVar}
                excessChartOptions={engine.excessChartOptions}
                qcFlagReport={engine.qcFlagReport}
                baselineNightOffset={data.baselineNightOffset}
                solarThreshold={engine.solarThreshold}
                sensorId={data.sensorId}
                rawRecords={data.rawRecords}
                previewVar={data.previewVar}
                onSelectPreviewVar={data.setPreviewVarKey}
                variableSummaries={engine.variableSummaries}
                showReferenceGuide={data.showReferenceGuide}
                setShowReferenceGuide={data.setShowReferenceGuide}
                activeRefLabel={data.activeRefLabel}
                solarRefSource={data.solarRefSource}
                referenceModelType={data.referenceModelType}
                setReferenceModelType={data.setReferenceModelType}
                fetchReferenceGuide={data.fetchReferenceGuide}
                loadedContext={data.loadedContext}
                startDateStr={data.startDateStr}
                endDateStr={data.endDateStr}
                stats={engine.stats}
                syncRhRecovery={engine.syncRhRecovery}
                setShowConfirmModal={engine.setShowConfirmModal}
                totalModifiedPoints={engine.totalModifiedPoints}
                modifiedVarCount={engine.modifiedVarCount}
                isApplying={engine.isApplying}
                isFilterDirty={data.isFilterDirty}
              />

              <CorrectionPreviewTable
                correctedResults={engine.correctedResults}
                selectedVar={data.previewVar}
                syncRhRecovery={engine.syncRhRecovery}
                syncDewRecovery={engine.syncDewRecovery}
                syncPressureRecovery={engine.syncPressureRecovery}
              />
            </div>
          ) : (
            <GapImputationPanel
              imputationResult={imputation.imputationResult}
              variableSummaries={imputation.variableSummaries}
              miniGapChartOptionsByVar={imputation.miniGapChartOptionsByVar}
              totalUniqueMissingMinutes={imputation.totalUniqueMissingMinutes}
              selectedVarsCount={data.selectedVariables.length}
              onSelectPreviewVar={data.setPreviewVarKey}
              gapImputeMethod={imputation.gapImputeMethod}
              setGapImputeMethod={imputation.setGapImputeMethod}
              historyLookbackDays={data.historyLookbackDays}
              handleChangeHistoryLookback={data.handleChangeHistoryLookback}
              loadingSelfHistory={data.loadingSelfHistory}
              selfHistoryRecords={data.selfHistoryRecords}
              solarRefStationId={data.solarRefStationId}
              setSolarRefStationId={data.setSolarRefStationId}
              devices={data.devices}
              sensorId={data.sensorId}
              fetchRefStationData={data.fetchRefStationData}
              loadingRefStation={data.loadingRefStation}
              refStationRecords={data.refStationRecords}
              gapMicroLimitMinutes={imputation.gapMicroLimitMinutes}
              setGapMicroLimitMinutes={imputation.setGapMicroLimitMinutes}
              enableGapBridging={imputation.enableGapBridging}
              setEnableGapBridging={imputation.setEnableGapBridging}
              enableGapPhysics={imputation.enableGapPhysics}
              setEnableGapPhysics={imputation.setEnableGapPhysics}
              gapChartOptions={imputation.gapChartOptions}
              isApplyingImputation={imputation.isApplyingImputation}
              isFilterDirty={data.isFilterDirty}
              setShowImputationConfirmModal={imputation.setShowImputationConfirmModal}
              previewVar={data.previewVar}
              effectiveEndMs={imputation.effectiveEndMs}
              isClampedToLastData={imputation.isClampedToLastData}
              rawRecords={data.rawRecords}
              loadedContext={data.loadedContext}
              isDarkMode={isDarkMode}
              imputationQc={imputation.imputationQc}
              chartFocusWindow={imputation.chartFocusWindow}
              onFocusTimestamp={imputation.focusChartAroundTimestamp}
              onResetChartFocus={imputation.resetChartFocus}
            />
          )}
        </TabsContent>

        {/* ================= TAB 2: TINJAUAN CURAH HUJAN ================= */}
        <TabsContent value="rainfall_review" className="space-y-4 mt-3.5">
          <RainfallReviewPanel
            rawRecords={data.rawRecords}
            refStationRecords={data.refStationRecords}
            referenceGuidePoints={data.referenceGuidePoints}
            referenceModelName={data.referenceModelName}
            referenceModelType={data.referenceModelType}
            setReferenceModelType={data.setReferenceModelType}
            fetchReferenceGuide={data.fetchReferenceGuide}
            loadingReference={data.loadingReference}
            solarRefStationId={data.solarRefStationId}
            setSolarRefStationId={data.setSolarRefStationId}
            fetchRefStationData={data.fetchRefStationData}
            loadingRefStation={data.loadingRefStation}
            devices={data.devices}
            sensorId={data.sensorId}
            selectedStationName={data.selectedStationName}
            loadedContext={data.loadedContext}
            startDateStr={data.startDateStr}
            endDateStr={data.endDateStr}
            isFilterDirty={data.isFilterDirty}
            isDarkMode={isDarkMode}
            isAdmin={isAdmin}
            onCorrectionSuccess={async (auditResult) => {
              await data.handleFetchData();
              await data.loadAuditTrail("all", 100);
              if (auditResult) {
                setHighlightedAuditId(auditResult.id);
              }
            }}
          />
        </TabsContent>

        {/* ================= TAB 3: INSPEKSI QC DINAMIS ================= */}
        <TabsContent value="qc_inspection" className="space-y-4 mt-3.5">
          <QcInspectionView
            mode="client_worker"
            defaultStationId={data.sensorId || "id-05"}
            defaultRefStationId={data.solarRefStationId || "id-03"}
            activeVarKeys={activeVarKeys}
            stationOptions={data.devices
              .filter((d) => d.authToken || d.id)
              .map((d) => ({
                id: (d.authToken || d.id) as string,
                label: `${d.name} (${d.location})`,
                lat: d.coordinates?.lat,
                lng: d.coordinates?.lng,
              }))}
            initialRawRecords={data.rawRecords.map((r) => ({
              timestampMs: r.timestamp,
              temperature: r.temperature ?? null,
              dew: r.dew ?? null,
              humidity: r.humidity ?? null,
              pressure: r.pressure ?? null,
              rainfall: r.rainfall ?? null,
              rainrate: r.rainrate ?? null,
              windSpeed: r.windSpeed ?? null,
              solarRadiation: r.lux != null ? Number((r.lux / 126.7).toFixed(2)) : null,
            }))}
            initialNeighborRecords={data.refStationRecords.map((r) => ({
              timestampMs: r.timestamp,
              temperature: r.temperature ?? null,
              dew: r.dew ?? null,
              humidity: r.humidity ?? null,
              pressure: r.pressure ?? null,
            }))}
            initialNeighborLabel={`AWS Tetangga (${data.solarRefStationId || "id-03"})`}
            initialEra5Records={data.referenceGuidePoints.map((pt) => ({
              timestampMs: pt.timestamp,
              temperature: pt.temperature ?? null,
              dew: pt.dew ?? null,
              humidity: pt.humidity ?? null,
              pressure: pt.pressure ?? null,
            }))}
            initialEra5Label={data.referenceModelName}
          />
        </TabsContent>

        {/* ================= TAB 3: AUDIT TRAIL HISTORI ================= */}
        <TabsContent value="audit" className="space-y-4 mt-3.5">
          <CorrectionAuditTab
            selectedStationName={data.selectedStationName}
            sensorId={data.sensorId}
            devices={data.devices}
            isAdmin={isAdmin}
            currentReviewerName={currentReviewerName}
            loadAuditTrail={data.loadAuditTrail}
            loadingAudit={data.loadingAudit}
            auditLogs={data.auditLogs}
            highlightedAuditId={highlightedAuditId}
            onRecheckRange={handleRecheckAuditRange}
          />
        </TabsContent>
      </Tabs>

      {/* Multi-Variable Point Correction Confirmation Modal */}
      <CorrectionConfirmModal
        showConfirmModal={engine.showConfirmModal}
        setShowConfirmModal={engine.setShowConfirmModal}
        selectedStationName={data.selectedStationName}
        selectedVariables={data.selectedVariables}
        fieldUpdateCounts={engine.fieldUpdateCounts}
        correctionMethod={engine.correctionMethod}
        interpolationSubMethod={engine.interpolationSubMethod}
        totalModifiedPoints={engine.totalModifiedPoints}
        autoDewCount={engine.autoDewCount}
        loadedContext={data.loadedContext}
        startDateStr={data.startDateStr}
        startTimeStr={data.startTimeStr}
        endDateStr={data.endDateStr}
        endTimeStr={data.endTimeStr}
        auditNotes={engine.auditNotes}
        setAuditNotes={engine.setAuditNotes}
        handleApplyBatchCorrection={engine.handleApplyBatchCorrection}
        isApplying={engine.isApplying}
      />

      {/* Multi-Variable Gap Imputation Confirmation Modal */}
      <ImputationConfirmModal
        showImputationConfirmModal={imputation.showImputationConfirmModal}
        setShowImputationConfirmModal={imputation.setShowImputationConfirmModal}
        selectedStationName={data.selectedStationName}
        selectedVariables={data.selectedVariables}
        gapImputeMethod={imputation.gapImputeMethod}
        missingCount={imputation.totalUniqueMissingMinutes}
        segmentsCount={imputation.imputationResult.summary.segments.length}
        loadedContext={data.loadedContext}
        startDateStr={data.startDateStr}
        startTimeStr={data.startTimeStr}
        endDateStr={data.endDateStr}
        endTimeStr={data.endTimeStr}
        effectiveEndMs={imputation.effectiveEndMs}
        isClampedToLastData={imputation.isClampedToLastData}
        auditNotes={imputation.imputationAuditNotes}
        setAuditNotes={imputation.setImputationAuditNotes}
        handleApplyGapImputation={imputation.handleApplyImputation}
        isApplyingImputation={imputation.isApplyingImputation}
      />
    </div>
  );
}
