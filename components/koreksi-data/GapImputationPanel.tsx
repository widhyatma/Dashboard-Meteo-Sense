"use client";

import React, { useState } from "react";
import dynamic from "next/dynamic";
import {
  Sparkles,
  History,
  Database,
  Sun,
  Activity,
  RefreshCw,
  Check,
  AlertTriangle,
  RotateCcw,
} from "lucide-react";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { Device } from "@/lib/FetchingDevice";
import { SensorDate } from "@/lib/FetchingSensorData";
import {
  ImputedGridPoint,
  ImputationSummary,
  getWibTimeComponents,
} from "@/lib/meteorologicalImputationEngine";
import {
  WeatherVarMeta,
  LoadedDataContext,
  NumericInputField,
  formatWibShortDateTime,
} from "./types";
import { ImputationQcResult } from "./imputationQc";
import { ImputationGapHeatmap } from "./ImputationGapHeatmap";
import { MultiVarSummaryStrip, MultiVarSummaryItem } from "./MultiVarSummaryStrip";
import { getVariableShortLabel } from "./nodeVariables";
import type { VariableImputationSummary } from "@/hooks/koreksi-data/useGapImputation";

const ReactECharts = dynamic(() => import("echarts-for-react"), {
  ssr: false,
  loading: () => <Skeleton className="h-[340px] w-full rounded-xl" />,
});

export interface GapImputationPanelProps {
  imputationResult: { summary: ImputationSummary; grid: ImputedGridPoint[] };
  variableSummaries: VariableImputationSummary[];
  miniGapChartOptionsByVar: Record<string, any>;
  totalUniqueMissingMinutes: number;
  selectedVarsCount: number;
  onSelectPreviewVar: (varKey: string) => void;
  gapImputeMethod:
    | "auto_hybrid"
    | "self_history"
    | "companion_ridge"
    | "model_guided"
    | "pchip_spline";
  setGapImputeMethod: (
    method:
      | "auto_hybrid"
      | "self_history"
      | "companion_ridge"
      | "model_guided"
      | "pchip_spline"
  ) => void;
  historyLookbackDays: 1 | 3 | 7;
  handleChangeHistoryLookback: (days: 1 | 3 | 7) => Promise<void> | void;
  loadingSelfHistory: boolean;
  selfHistoryRecords: SensorDate[];
  solarRefStationId: string;
  setSolarRefStationId: (val: string) => void;
  devices: Device[];
  sensorId: string;
  fetchRefStationData: (stationId: string) => Promise<void>;
  loadingRefStation: boolean;
  refStationRecords: SensorDate[];
  gapMicroLimitMinutes: number;
  setGapMicroLimitMinutes: (val: number) => void;
  enableGapBridging: boolean;
  setEnableGapBridging: (val: boolean) => void;
  enableGapPhysics: boolean;
  setEnableGapPhysics: (val: boolean) => void;
  gapChartOptions: any;
  isApplyingImputation: boolean;
  isFilterDirty: boolean;
  setShowImputationConfirmModal: (show: boolean) => void;
  previewVar: WeatherVarMeta;
  effectiveEndMs?: number;
  isClampedToLastData?: boolean;
  rawRecords: SensorDate[];
  loadedContext: LoadedDataContext | null;
  isDarkMode: boolean;
  imputationQc: ImputationQcResult;
  chartFocusWindow?: { startIdx: number; endIdx: number; centerTs: number } | null;
  onFocusTimestamp?: (tsMs: number) => void;
  onResetChartFocus?: () => void;
}

export function GapImputationPanel({
  imputationResult,
  variableSummaries,
  miniGapChartOptionsByVar,
  totalUniqueMissingMinutes,
  selectedVarsCount,
  onSelectPreviewVar,
  gapImputeMethod,
  setGapImputeMethod,
  historyLookbackDays,
  handleChangeHistoryLookback,
  loadingSelfHistory,
  selfHistoryRecords,
  solarRefStationId,
  setSolarRefStationId,
  devices,
  sensorId,
  fetchRefStationData,
  loadingRefStation,
  refStationRecords,
  gapMicroLimitMinutes,
  setGapMicroLimitMinutes,
  enableGapBridging,
  setEnableGapBridging,
  enableGapPhysics,
  setEnableGapPhysics,
  gapChartOptions,
  isApplyingImputation,
  isFilterDirty,
  setShowImputationConfirmModal,
  previewVar,
  effectiveEndMs,
  isClampedToLastData,
  rawRecords,
  loadedContext,
  isDarkMode,
  imputationQc,
  chartFocusWindow,
  onFocusTimestamp,
  onResetChartFocus,
}: GapImputationPanelProps) {
  const [viewMode, setViewMode] = useState<"focus" | "grid">("focus");

  const summaryItems: MultiVarSummaryItem[] = variableSummaries.map((s) => ({
    meta: s.meta,
    isIncluded: s.isIncluded,
    primaryBadgeCount: s.missingCount,
    primaryBadgeLabel: "celah",
    secondaryCount: s.suspectCount,
    secondaryLabel: "suspect",
    isRainProtected: s.isRainProtected,
    isAutoDewDerived: s.isAutoDewDerived,
  }));

  return (
    <div className="space-y-4">
      {/* 1. Compact KPI Summary Grid */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Card className="rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xs bg-white dark:bg-slate-900">
          <CardContent className="p-3.5">
            <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block">
              Grid Waktu Target
            </span>
            <div className="text-lg font-bold font-mono text-slate-900 dark:text-slate-100 mt-0.5">
              {imputationResult.summary.totalExpectedMinutes.toLocaleString("id-ID")} Menit
            </div>
            <span className="text-[10px] text-slate-400 block">
              {isClampedToLastData && effectiveEndMs
                ? `s/d ${getWibTimeComponents(effectiveEndMs).timeFormatted.slice(0, 5)} WIB`
                : "Kontinu 1-Menit (1440/hari)"}
            </span>
          </CardContent>
        </Card>

        <Card className="rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xs bg-white dark:bg-slate-900">
          <CardContent className="p-3.5">
            <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block">
              Observasi Riil
            </span>
            <div className="text-lg font-bold font-mono text-emerald-600 dark:text-emerald-400 mt-0.5">
              {imputationResult.summary.originalAvailableCount.toLocaleString("id-ID")} Menit
            </div>
            <span className="text-[10px] text-emerald-600/80 block">
              {(
                (imputationResult.summary.originalAvailableCount /
                  Math.max(1, imputationResult.summary.totalExpectedMinutes)) *
                100
              ).toFixed(1)}
              % Terisi Aktual
            </span>
          </CardContent>
        </Card>

        <Card className="rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xs bg-white dark:bg-slate-900">
          <CardContent className="p-3.5">
            <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block">
              Celah Kosong (Gaps)
            </span>
            <div className="text-lg font-bold font-mono text-purple-600 dark:text-purple-400 mt-0.5">
              {totalUniqueMissingMinutes.toLocaleString("id-ID")} Menit
            </div>
            <span className="text-[10px] text-slate-400 block">
              {imputationResult.summary.microGapsCount} Mikro (≤{gapMicroLimitMinutes}m) •{" "}
              {imputationResult.summary.macroGapsCount} Makro (&gt;{gapMicroLimitMinutes}m)
            </span>
          </CardContent>
        </Card>

        <Card className="rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xs bg-white dark:bg-slate-900">
          <CardContent className="p-3.5">
            <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block">
              Kelengkapan Target
            </span>
            <div className="text-lg font-bold font-mono text-indigo-600 dark:text-indigo-400 mt-0.5">
              {imputationResult.summary.completenessPercent}%
            </div>
            <span className="text-[10px] text-indigo-600/80 block">
              {selectedVarsCount} Variabel Aktif Terpilih
            </span>
          </CardContent>
        </Card>
      </div>

      {/* 2. Method Configuration Panel for Imputation */}
      <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs">
        <CardHeader className="py-3 px-4 border-b border-slate-200 dark:border-slate-800">
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-purple-500" />
            Algoritma Imputasi Celah
          </CardTitle>
        </CardHeader>

        <CardContent className="p-4 space-y-3.5">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
            {[
              {
                id: "auto_hybrid",
                title: "2-Fase Hibrida",
                desc: "Mikro PCHIP + adaptasi node",
                icon: Sparkles,
              },
              {
                id: "self_history",
                title: "Pola Node (H-1..N)",
                desc: "Profil diurnal stasiun ini",
                icon: History,
              },
              {
                id: "companion_ridge",
                title: "AWS Tetangga (Ridge)",
                desc: "Adaptasi kurva stasiun sebelah",
                icon: Database,
              },
              {
                id: "model_guided",
                title: "Model Global / Reanalisis",
                desc: "Penuntun atmosfer global",
                icon: Sun,
              },
              {
                id: "pchip_spline",
                title: "Kubik PCHIP",
                desc: "Kurva monoton internal",
                icon: Activity,
              },
            ].map((m) => {
              const IconComp = m.icon;
              const isActive = gapImputeMethod === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => setGapImputeMethod(m.id as any)}
                  className={`p-2.5 rounded-lg border text-left transition-all cursor-pointer ${
                    isActive
                      ? "border-purple-500 bg-purple-50 dark:bg-purple-950/30 ring-1 ring-purple-500"
                      : "border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800/40"
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-semibold text-xs text-purple-700 dark:text-purple-300 mb-0.5">
                    <IconComp className="h-3.5 w-3.5 text-purple-500" />
                    {m.title}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                    {m.desc}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50/80 dark:bg-slate-900/40 border border-slate-200/80 dark:border-slate-800/80 grid grid-cols-1 md:grid-cols-4 gap-3.5 text-xs">
            <div className="space-y-1.5">
              <Label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                Histori Pola Node (H-1..N):
              </Label>
              <div className="flex items-center gap-1.5">
                {([1, 3, 7] as const).map((d) => (
                  <Button
                    key={d}
                    type="button"
                    size="sm"
                    variant={historyLookbackDays === d ? "default" : "outline"}
                    onClick={() => handleChangeHistoryLookback(d)}
                    className={`h-8 text-xs flex-1 font-mono ${
                      historyLookbackDays === d
                        ? "bg-purple-600 hover:bg-purple-700 text-white"
                        : ""
                    }`}
                  >
                    {d}H
                  </Button>
                ))}
              </div>
              <span className="text-[10px] text-slate-500 block">
                {loadingSelfHistory
                  ? "Memuat histori node..."
                  : selfHistoryRecords.length > 0
                    ? `✓ ${selfHistoryRecords.length} titik historis siap`
                    : "Histori node kosong"}
              </span>
            </div>

            <div className="space-y-1.5">
              <Label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                Stasiun Pendamping:
              </Label>
              <div className="flex items-center gap-2">
                <Select
                  value={solarRefStationId}
                  onValueChange={(val) => {
                    setSolarRefStationId(val);
                    fetchRefStationData(val);
                  }}
                >
                  <SelectTrigger className="h-8 text-xs flex-1">
                    <SelectValue placeholder="Pilih Stasiun" />
                  </SelectTrigger>
                  <SelectContent>
                    {devices
                      .filter((d) => (d.authToken || d.id) !== sensorId)
                      .map((device) => {
                        const devVal = (device.authToken || device.id) as string;
                        return (
                          <SelectItem key={device.id} value={devVal}>
                            {device.name} ({devVal})
                          </SelectItem>
                        );
                      })}
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => fetchRefStationData(solarRefStationId)}
                  disabled={loadingRefStation}
                  className="h-8 text-xs px-2.5"
                >
                  <RefreshCw className={`h-3 w-3 ${loadingRefStation ? "animate-spin" : ""}`} />
                </Button>
              </div>
              <span className="text-[10px] text-slate-500 block">
                {refStationRecords.length > 0
                  ? `✓ ${refStationRecords.length} titik siap`
                  : "Opsional untuk Ridge spasial"}
              </span>
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between items-center">
                <Label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  Batas Celah Mikro: {gapMicroLimitMinutes}m
                </Label>
                <span className="text-[10px] text-slate-400 font-mono">
                  ≤{gapMicroLimitMinutes}m PCHIP
                </span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={5}
                  max={60}
                  step={5}
                  value={Math.min(60, Math.max(5, gapMicroLimitMinutes))}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) setGapMicroLimitMinutes(v);
                  }}
                  className="flex-1 accent-purple-600 cursor-pointer"
                />
                <NumericInputField
                  min={5}
                  max={120}
                  step={5}
                  value={gapMicroLimitMinutes}
                  onCommit={(v) => setGapMicroLimitMinutes(Math.round(v))}
                  className="w-16 h-7 text-xs font-mono text-right px-2"
                />
              </div>
            </div>

            <div className="space-y-2 flex flex-col justify-center">
              <div className="flex items-center space-x-2">
                <Switch
                  id="enableBridgingSwitch"
                  checked={enableGapBridging}
                  onCheckedChange={setEnableGapBridging}
                />
                <Label
                  htmlFor="enableBridgingSwitch"
                  className="cursor-pointer text-[11px] font-semibold text-slate-700 dark:text-slate-300"
                >
                  Boundary Bridging
                </Label>
              </div>
              <div className="flex items-center space-x-2">
                <Switch
                  id="enablePhysicsSwitch"
                  checked={enableGapPhysics}
                  onCheckedChange={setEnableGapPhysics}
                />
                <Label
                  htmlFor="enablePhysicsSwitch"
                  className="cursor-pointer text-[11px] font-semibold text-slate-700 dark:text-slate-300"
                >
                  Filter Fisika Atmosfer
                </Label>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* 2B. Multi-Variable Imputation Summary & Instant Switcher */}
      <MultiVarSummaryStrip
        mode="imputation"
        items={summaryItems}
        previewVarKey={previewVar.key}
        onSelectPreviewVar={onSelectPreviewVar}
        viewMode={viewMode}
        onChangeViewMode={setViewMode}
      />

      {/* 3. ECharts Gap Imputation Visualizer */}
      <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs overflow-hidden">
        <CardHeader className="py-3 px-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5">
          <div>
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <Activity className="h-4 w-4 text-purple-500" />
              {viewMode === "grid"
                ? `Pratinjau Grid 1-Menit (${variableSummaries.length} Variabel Aktif)`
                : `Pratinjau Grid 1-Menit · ${previewVar.label} (${previewVar.unit})`}
            </CardTitle>
            <CardDescription className="text-xs">
              Biru Muda: Observasi | Biru: Imputasi Wajar | Segitiga Magenta: Suspect QC
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {chartFocusWindow && onResetChartFocus && viewMode === "focus" && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onResetChartFocus}
                className="h-7 text-xs gap-1 border-sky-400 text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/40"
              >
                <RotateCcw className="h-3 w-3" />
                Reset Zoom ({formatWibShortDateTime(chartFocusWindow.centerTs)} ±30m)
              </Button>
            )}
            {imputationQc.summary.suspectCount > 0 && viewMode === "focus" && (
              <Badge
                variant="outline"
                className="border-fuchsia-500/60 text-fuchsia-700 dark:text-fuchsia-300 bg-fuchsia-50 dark:bg-fuchsia-950/40 text-xs flex items-center gap-1"
              >
                <AlertTriangle className="h-3 w-3" />
                {imputationQc.summary.suspectCount} Suspect QC
              </Badge>
            )}
            <Badge
              variant="outline"
              className="border-purple-500/40 text-purple-600 dark:text-purple-400 text-xs"
            >
              {imputationResult.grid.length} Menit Kontinu
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="p-4">
          {imputationResult.grid.length === 0 ? (
            <div className="h-[320px] flex flex-col items-center justify-center text-slate-400 space-y-2">
              <Database className="h-9 w-9 text-slate-300 dark:text-slate-700" />
              <p className="text-sm">
                Pilih stasiun dan rentang waktu lalu klik &quot;Muat Data&quot;
              </p>
            </div>
          ) : viewMode === "grid" ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {variableSummaries.map((s) => (
                <div
                  key={s.meta.key}
                  className={`rounded-xl border p-2.5 ${
                    s.isIncluded
                      ? "border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/30"
                      : "border-dashed border-slate-200 dark:border-slate-800 opacity-60"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5 px-1">
                    <button
                      type="button"
                      onClick={() => {
                        onSelectPreviewVar(s.meta.key);
                        setViewMode("focus");
                      }}
                      className="text-xs font-semibold text-slate-800 dark:text-slate-100 hover:text-purple-600 dark:hover:text-purple-400 cursor-pointer"
                    >
                      {getVariableShortLabel(s.meta.key)} ({s.meta.unit})
                    </button>
                    <Badge
                      variant="outline"
                      className="text-[10px] font-mono py-0 h-4 border-purple-400/50 text-purple-700 dark:text-purple-300"
                    >
                      {s.missingCount} celah
                    </Badge>
                  </div>
                  <ReactECharts
                    option={miniGapChartOptionsByVar[s.meta.key] || {}}
                    notMerge={true}
                    style={{ height: "190px", width: "100%" }}
                    opts={{ renderer: "canvas" }}
                  />
                </div>
              ))}
            </div>
          ) : (
            <ReactECharts
              option={gapChartOptions}
              notMerge={true}
              style={{ height: "350px", width: "100%" }}
              opts={{ renderer: "canvas" }}
            />
          )}
        </CardContent>

        <CardFooter className="py-3 px-4 border-t bg-slate-50/70 dark:bg-slate-900/40 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-4 text-slate-600 dark:text-slate-400">
            <div>
              <span>Total Celah Diisi: </span>
              <strong className="text-purple-600 dark:text-purple-400 font-mono">
                {totalUniqueMissingMinutes} Menit
              </strong>
            </div>
            <div>
              <span>Fase 1 (Mikro): </span>
              <strong className="font-mono text-amber-600">
                {imputationResult.summary.filledMicroCount} m
              </strong>
            </div>
            <div>
              <span>Fase 2 (Makro): </span>
              <strong className="font-mono text-purple-600">
                {imputationResult.summary.filledMacroCount} m
              </strong>
            </div>
          </div>

          <Button
            onClick={() => setShowImputationConfirmModal(true)}
            disabled={
              totalUniqueMissingMinutes === 0 ||
              selectedVarsCount === 0 ||
              isApplyingImputation ||
              isFilterDirty
            }
            className="bg-purple-600 hover:bg-purple-700 text-white font-semibold text-xs shadow-sm h-9 px-4 ml-auto"
          >
            <Check className="h-4 w-4 mr-1.5" />
            Tuliskan Imputasi ({totalUniqueMissingMinutes} Menit · {selectedVarsCount} Var)
          </Button>
        </CardFooter>
      </Card>

      {/* 3B. Companion Daily Completeness & Imputation QC Heatmap */}
      {imputationResult.grid.length > 0 && viewMode === "focus" && (
        <ImputationGapHeatmap
          grid={imputationResult.grid}
          rawRecords={rawRecords}
          qcByTimestamp={imputationQc.byTimestamp}
          selectedVar={previewVar}
          loadedContext={loadedContext}
          isDarkMode={isDarkMode}
          onFocusTimestamp={onFocusTimestamp}
        />
      )}

      {/* 4. Table of Gap Segments */}
      <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs overflow-hidden">
        <CardHeader className="py-3 px-4 border-b border-slate-200 dark:border-slate-800">
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <History className="h-4 w-4 text-slate-500" />
            Segmen Celah · {previewVar.label} ({imputationResult.summary.segments.length} Segmen)
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <ScrollArea className="h-56">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-xs text-left border-collapse">
                <thead className="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 sticky top-0 z-10">
                  <tr>
                    <th className="p-2.5 pl-4 font-semibold">Segmen</th>
                    <th className="p-2.5 font-semibold">Waktu Mulai (WIB)</th>
                    <th className="p-2.5 font-semibold">Waktu Selesai (WIB)</th>
                    <th className="p-2.5 font-semibold">Durasi</th>
                    <th className="p-2.5 font-semibold">Kategori</th>
                    <th className="p-2.5 font-semibold">Nilai Batas (Start → End)</th>
                    <th className="p-2.5 pr-4 font-semibold">Metode</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {imputationResult.summary.segments.map((seg, idx) => (
                    <tr
                      key={seg.id || idx}
                      className="hover:bg-slate-50 dark:hover:bg-slate-900/40"
                    >
                      <td className="p-2.5 pl-4 font-mono text-slate-500">#{idx + 1}</td>
                      <td className="p-2.5 font-mono">
                        {getWibTimeComponents(seg.startTs).dateFormatted}
                      </td>
                      <td className="p-2.5 font-mono">
                        {getWibTimeComponents(seg.endTs).dateFormatted}
                      </td>
                      <td className="p-2.5 font-mono font-bold text-slate-700 dark:text-slate-200">
                        {seg.durationMinutes} Menit
                      </td>
                      <td className="p-2.5">
                        {seg.type === "micro" ? (
                          <Badge
                            variant="outline"
                            className="border-amber-400 text-amber-600 dark:text-amber-400 text-[10px] py-0 px-1.5"
                          >
                            Mikro (≤{gapMicroLimitMinutes}m)
                          </Badge>
                        ) : (
                          <Badge
                            variant="outline"
                            className="border-purple-400 text-purple-600 dark:text-purple-400 text-[10px] py-0 px-1.5"
                          >
                            Makro (&gt;{gapMicroLimitMinutes}m)
                          </Badge>
                        )}
                      </td>
                      <td className="p-2.5 font-mono text-slate-500">
                        {seg.valBefore !== null
                          ? `${seg.valBefore} ${previewVar.unit}`
                          : "Awal Rentang"}{" "}
                        ➔{" "}
                        {seg.valAfter !== null
                          ? `${seg.valAfter} ${previewVar.unit}`
                          : "Akhir Rentang"}
                      </td>
                      <td className="p-2.5 pr-4">
                        <span className="font-semibold text-purple-600 dark:text-purple-400">
                          {seg.type === "micro"
                            ? "Fase 1 (Spline)"
                            : `Fase 2 (${gapImputeMethod.toUpperCase()})`}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {imputationResult.summary.segments.length === 0 && (
                    <tr>
                      <td colSpan={7} className="p-6 text-center text-slate-400">
                        Tidak ada celah data terdeteksi pada rentang waktu ini.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </ScrollArea>
        </CardContent>
      </Card>
    </div>
  );
}
