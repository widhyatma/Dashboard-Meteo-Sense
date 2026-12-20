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

// Domain Types
import {
  WEATHER_VARIABLES,
  WeatherVarMeta,
} from "@/components/koreksi-data/types";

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

  // Top-Level Tab State
  const [activeTab, setActiveTab] = useState<"workspace" | "qc_inspection" | "audit">("workspace");
  const [operationMode, setOperationMode] = useState<"point_correction" | "gap_imputation">(
    "point_correction"
  );
  const [highlightedAuditId, setHighlightedAuditId] = useState<string | null>(null);

  // 1. Data Retrieval & Station Selection Hook
  const data = useCorrectionData();

  // Selected Variable Metadata
  const selectedVar = useMemo<WeatherVarMeta>(() => {
    return (
      WEATHER_VARIABLES.find((v) => v.key === data.selectedVarKey) ||
      WEATHER_VARIABLES[0]
    );
  }, [data.selectedVarKey]);

  // 2. Anomaly QC Hook
  // Temporary state holders for QC configuration needed before correction engine hook is initialized
  const [tempMethod, setTempMethod] = useState<any>("interpolate");
  const [tempSubMethod, setTempSubMethod] = useState<any>("solar_cosine_hermite");
  const [tempSolarThreshold, setTempSolarThreshold] = useState<number>(0.7);
  const [tempEnableSolarAnomalyCheck, setTempEnableSolarAnomalyCheck] = useState<boolean>(false);

  const anomalyQC = useAnomalyQC({
    rawRecords: data.rawRecords,
    selectedVar,
    enableSolarAnomalyCheck: tempEnableSolarAnomalyCheck,
    correctionMethod: tempMethod,
    interpolationSubMethod: tempSubMethod,
    solarThreshold: tempSolarThreshold,
    getUnifiedRefValAtTimestamp: data.getUnifiedRefValAtTimestamp,
    baselineNightOffset: data.baselineNightOffset,
    solarRefSource: data.solarRefSource,
    activeNodeAdapter: data.activeNodeAdapter,
  });

  // 3. Correction Engine Hook (Method parameterization, live preview, batch update mutations)
  const engine = useCorrectionEngine({
    rawRecords: data.rawRecords,
    selectedVar,
    effectiveAnomalyIndexSet: anomalyQC.effectiveAnomalyIndexSet,
    anomalies: anomalyQC.anomalies,
    getUnifiedRefValAtTimestamp: data.getUnifiedRefValAtTimestamp,
    baselineNightOffset: data.baselineNightOffset,
    getBaselineNightOffset: data.getBaselineNightOffset,
    solarRefSource: data.solarRefSource,
    historyLookbackDays: data.historyLookbackDays,
    activeRefLabel: data.activeRefLabel,
    refSeries: data.refSeries,
    showReferenceGuide: data.showReferenceGuide,
    sensorId: data.sensorId,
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
          description: `Perubahan ${selectedVar.label} telah dicatat ke Firestore.`,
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

  // Sync temp states with engine states via useEffect (avoid setState during render)
  useEffect(() => {
    if (tempMethod !== engine.correctionMethod) setTempMethod(engine.correctionMethod);
    if (tempSubMethod !== engine.interpolationSubMethod) setTempSubMethod(engine.interpolationSubMethod);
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

  // 4. Universal Gap Imputation Hook (1440/day continuous grid & synthetic node payloads)
  const imputation = useGapImputation({
    rawRecords: data.rawRecords,
    selectedVar,
    sensorId: data.sensorId,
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
          description: `Celah data ${selectedVar.label} telah dicatat ke Firestore.`,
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

  // Handler for "Cek Ulang Rentang Data" from Audit Trail
  const handleRecheckAuditRange = useCallback(
    async (log: SensorCorrectionAuditLog) => {
      const targetSensor = log.sensorId;
      const startParts = epochSecondsToWibParts(log.range.start);
      const endParts = epochSecondsToWibParts(log.range.end);

      data.suppressNextAutoFetch();
      data.setSensorId(targetSensor);
      const matched = data.devices.find((d) => (d.authToken || d.id) === targetSensor);
      if (matched) {
        data.setSelectedStationName(`${matched.name} (${matched.location})`);
      }
      data.setSelectedVarKey(log.field);
      data.setStartDateStr(startParts.dateStr);
      data.setStartTimeStr(startParts.timeStr);
      data.setEndDateStr(endParts.dateStr);
      data.setEndTimeStr(endParts.timeStr);
      setOperationMode(log.actionCategory === "gap_imputation" ? "gap_imputation" : "point_correction");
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
        description: `Memuat ulang ${targetSensor} (${log.field}) ${startParts.dateStr} ${startParts.timeStr} – ${endParts.dateStr} ${endParts.timeStr} WIB.`,
      });
    },
    [data, toast]
  );

  // Handler for Solar Overheating Quick Action Preset
  const handleApplySolarOverheatingPreset = useCallback(() => {
    data.setSelectedVarKey("temperature");
    engine.setCorrectionMethod("interpolate");
    engine.setInterpolationSubMethod("solar_cosine_hermite");
    engine.setOnlyAnomalies(true);
    engine.setEnableSolarAnomalyCheck(true);
    data.setShowReferenceGuide(true);
    data.setSolarRefSource("station_aws");
    engine.setSyncDewRecovery(true);
    engine.setSyncRhRecovery(true);
    engine.setSyncPressureRecovery(true);
    engine.setSolarThreshold(0.7);

    // Auto-select companion reference station if available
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
      title: "Preset Radiasi Surya 4-Variabel Dipasang",
      description:
        "Metode Solar-Cosine Hermite, acuan AWS tetangga, serta pemulihan simultan Suhu, Titik Embun, RH (Magnus), dan Tekanan diaktifkan.",
    });
  }, [data, engine, toast]);

  return (
    <div className="space-y-6 pb-12">
      {/* 1. Header Banner */}
      <PageHeaderBanner
        title="Koreksi & Rekonstruksi Data Sensor"
        subtitle="Pembersihan anomali, eliminasi radiasi surya berlebih, interpolasi cerdas, dan imputasi celah data kontinu 1440 menit/hari."
        icon={Wrench}
        gradient="indigo"
      />

      {/* 2. Compact Operational Toolbar */}
      <CorrectionToolbar
        devices={data.devices}
        sensorId={data.sensorId}
        setSensorId={data.setSensorId}
        setSelectedStationName={data.setSelectedStationName}
        solarRefStationId={data.solarRefStationId}
        setSolarRefStationId={data.setSolarRefStationId}
        setRefStationRecords={data.setRefStationRecords}
        selectedVarKey={data.selectedVarKey}
        setSelectedVarKey={data.setSelectedVarKey}
        startDateStr={data.startDateStr}
        setStartDateStr={data.setStartDateStr}
        startTimeStr={data.startTimeStr}
        setStartTimeStr={data.setStartTimeStr}
        endDateStr={data.endDateStr}
        setEndDateStr={data.setEndDateStr}
        endTimeStr={data.endTimeStr}
        setEndTimeStr={data.setEndTimeStr}
        loading={data.loading}
        handleFetchData={data.handleFetchData}
        handlePrevDay={data.handlePrevDay}
        handleNextDay={data.handleNextDay}
        handleToday={data.handleToday}
        isNextDayDisabled={data.isNextDayDisabled}
        handleApplyPreset={data.handleApplyPreset}
      />

      {/* Stale Filter Warning Banner */}
      {data.isFilterDirty && data.loadedContext && (
        <Alert className="border-amber-500/60 bg-amber-500/10 text-amber-900 dark:text-amber-200">
          <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          <AlertTitle className="text-xs font-bold flex flex-wrap items-center justify-between gap-2">
            <span>Filter Stasiun / Rentang Waktu Belum Dimuat Ulang</span>
            <Button
              type="button"
              size="sm"
              onClick={data.handleFetchData}
              disabled={data.loading}
              className="h-7 text-xs bg-amber-600 hover:bg-amber-700 text-white"
            >
              <RefreshCw className={`h-3 w-3 mr-1 ${data.loading ? "animate-spin" : ""}`} />
              Muat Data Target Terbaru
            </Button>
          </AlertTitle>
          <AlertDescription className="text-xs mt-1">
            Menampilkan data <strong className="font-mono">{data.loadedContext.sensorId}</strong> (
            <strong className="font-mono">
              {data.loadedContext.startDateStr} {data.loadedContext.startTimeStr} –{" "}
              {data.loadedContext.endDateStr} {data.loadedContext.endTimeStr} WIB
            </strong>
            ). Muat ulang sebelum menulis ke database.
          </AlertDescription>
        </Alert>
      )}

      {/* Display Calibration Notice */}
      {data.activeCalibrationVars.length > 0 && (
        <Alert className="border-sky-500/40 bg-sky-500/10 text-sky-900 dark:text-sky-200">
          <Info className="h-4 w-4 text-sky-600 dark:text-sky-400" />
          <AlertTitle className="text-xs font-bold">
            Kalibrasi Tampilan Aktif ({data.activeCalibrationVars.join(", ")})
          </AlertTitle>
          <AlertDescription className="text-xs mt-0.5">
            Menampilkan &amp; menyunting nilai <strong>RAW database</strong> langsung.
          </AlertDescription>
        </Alert>
      )}

      {/* Main Tabs Navigation (Workspace vs 4-Var QC Inspection vs Audit Trail) */}
      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as "workspace" | "qc_inspection" | "audit")}
        className="w-full"
      >
        <div className="overflow-x-auto pb-1">
          <TabsList className="inline-flex sm:inline-grid sm:grid-cols-3 h-auto w-max min-w-full sm:min-w-0 sm:w-auto gap-1 rounded-xl border border-slate-300/80 dark:border-slate-700/80 bg-slate-200/75 dark:bg-slate-800/85 p-1 shadow-xs">
            <TabsTrigger
              value="workspace"
              className="text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-3.5 py-2 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white data-[state=active]:bg-white dark:data-[state=active]:bg-slate-900 data-[state=active]:text-indigo-600 dark:data-[state=active]:text-indigo-400 data-[state=active]:shadow-sm transition-all"
            >
              <Wrench className="h-3.5 w-3.5" /> Area Koreksi
            </TabsTrigger>
            <TabsTrigger
              value="qc_inspection"
              className="text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-3.5 py-2 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white data-[state=active]:bg-white dark:data-[state=active]:bg-slate-900 data-[state=active]:text-teal-600 dark:data-[state=active]:text-teal-400 data-[state=active]:shadow-sm transition-all"
            >
              <ShieldCheck className="h-3.5 w-3.5" /> Inspeksi QC 4-Var
            </TabsTrigger>
            <TabsTrigger
              value="audit"
              className="text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-3.5 py-2 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white data-[state=active]:bg-white dark:data-[state=active]:bg-slate-900 data-[state=active]:text-slate-900 dark:data-[state=active]:text-white data-[state=active]:shadow-sm transition-all"
            >
              <History className="h-3.5 w-3.5" /> Riwayat Audit ({data.auditLogs.length})
            </TabsTrigger>
          </TabsList>
        </div>

        {/* ================= TAB 1: WORKSPACE KOREKSI ================= */}
        <TabsContent value="workspace" className="space-y-6 mt-4">
          {/* Operation Mode Toggle Bar */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 p-3 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Mode Operasi:
              </span>
              <div className="flex flex-wrap rounded-lg bg-slate-200/70 dark:bg-slate-800 p-1 border border-slate-300 dark:border-slate-700 gap-1">
                <button
                  type="button"
                  onClick={() => setOperationMode("point_correction")}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-all flex items-center gap-1.5 ${
                    operationMode === "point_correction"
                      ? "bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs"
                      : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                  }`}
                >
                  <Wrench className="h-3.5 w-3.5" /> Koreksi Nilai &amp; Anomali
                </button>
                <button
                  type="button"
                  onClick={() => setOperationMode("gap_imputation")}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-all flex items-center gap-1.5 ${
                    operationMode === "gap_imputation"
                      ? "bg-white dark:bg-slate-900 text-purple-600 dark:text-purple-400 shadow-xs"
                      : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5 text-purple-500" /> Imputasi Celah Data (1440/Hari)
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {operationMode === "gap_imputation" ? (
                <Badge
                  variant="outline"
                  className="text-xs border-purple-400 text-purple-600 dark:text-purple-300 bg-purple-50 dark:bg-purple-950/40"
                >
                  {imputation.imputationResult.summary.originalMissingCount} Menit Celah Terdeteksi (
                  {imputation.imputationResult.summary.segments.length} Segmen)
                </Badge>
              ) : (
                <Badge
                  variant="outline"
                  className="text-xs border-indigo-400 text-indigo-600 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/40"
                >
                  {data.rawRecords.length} Titik Observasi Terpilih
                </Badge>
              )}
            </div>
          </div>

          {operationMode === "point_correction" ? (
            <div className="space-y-6">
              {/* Anomaly Detection Banner */}
              <AnomalyAlertBanner
                anomalies={anomalyQC.anomalies}
                selectedVar={selectedVar}
                setCorrectionMethod={engine.setCorrectionMethod}
                setOnlyAnomalies={engine.setOnlyAnomalies}
                setInterpolationSubMethod={engine.setInterpolationSubMethod}
                handleApplySolarOverheatingPreset={handleApplySolarOverheatingPreset}
              />

              {/* Method Configuration Panel */}
              <MethodConfigPanel
                selectedVar={selectedVar}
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
                anomaliesCount={anomalyQC.anomalies.length}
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

              {/* Before vs After Interactive ECharts Visualizer */}
              <CorrectionChartPanel
                chartOptions={engine.chartOptions}
                excessChartOptions={engine.excessChartOptions}
                qcFlagReport={engine.qcFlagReport}
                baselineNightOffset={data.baselineNightOffset}
                solarThreshold={engine.solarThreshold}
                sensorId={data.sensorId}
                rawRecords={data.rawRecords}
                selectedVar={selectedVar}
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
                modifiedItemsCount={engine.modifiedItems.length}
                isApplying={engine.isApplying}
                isFilterDirty={data.isFilterDirty}
              />

              {/* Paginated Comparison Preview Table */}
              <CorrectionPreviewTable
                correctedResults={engine.correctedResults}
                selectedVar={selectedVar}
                syncRhRecovery={engine.syncRhRecovery}
                syncDewRecovery={engine.syncDewRecovery}
                syncPressureRecovery={engine.syncPressureRecovery}
              />
            </div>
          ) : (
            /* Universal Gap Imputation Workspace */
            <GapImputationPanel
              imputationResult={imputation.imputationResult}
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
              selectedVar={selectedVar}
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

        {/* ================= TAB 2: INSPEKSI QC 4-VARIABEL (WEB WORKER) ================= */}
        <TabsContent value="qc_inspection" className="space-y-4 mt-4">
          <QcInspectionView
            mode="client_worker"
            defaultStationId={data.sensorId || "id-05"}
            defaultRefStationId={data.solarRefStationId || "id-03"}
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
        <TabsContent value="audit" className="space-y-4 mt-4">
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

      {/* Point Correction Confirmation Modal */}
      <CorrectionConfirmModal
        showConfirmModal={engine.showConfirmModal}
        setShowConfirmModal={engine.setShowConfirmModal}
        selectedStationName={data.selectedStationName}
        selectedVar={selectedVar}
        correctionMethod={engine.correctionMethod}
        interpolationSubMethod={engine.interpolationSubMethod}
        modifiedCount={engine.modifiedItems.length}
        loadedContext={data.loadedContext}
        startDateStr={data.startDateStr}
        startTimeStr={data.startTimeStr}
        endDateStr={data.endDateStr}
        endTimeStr={data.endTimeStr}
        syncRhRecovery={engine.syncRhRecovery}
        rhModifiedCount={engine.stats?.rhModifiedCount || 0}
        syncDewRecovery={engine.syncDewRecovery}
        dewModifiedCount={engine.stats?.dewModifiedCount || 0}
        syncPressureRecovery={engine.syncPressureRecovery}
        pressureModifiedCount={engine.stats?.pressureModifiedCount || 0}
        auditNotes={engine.auditNotes}
        setAuditNotes={engine.setAuditNotes}
        handleApplyBatchCorrection={engine.handleApplyBatchCorrection}
        isApplying={engine.isApplying}
      />

      {/* Gap Imputation Confirmation Modal */}
      <ImputationConfirmModal
        showImputationConfirmModal={imputation.showImputationConfirmModal}
        setShowImputationConfirmModal={imputation.setShowImputationConfirmModal}
        selectedStationName={data.selectedStationName}
        selectedVar={selectedVar}
        gapImputeMethod={imputation.gapImputeMethod}
        missingCount={imputation.imputationResult.summary.originalMissingCount}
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
