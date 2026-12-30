import React from "react";
import {
  Wrench,
  SlidersHorizontal,
  Activity,
  ShieldAlert,
  Sparkles,
  Sun,
  Sliders,
  History,
  Database,
  RefreshCw,
  Flame,
  Shield,
} from "lucide-react";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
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
import { Device } from "@/lib/FetchingDevice";
import {
  WeatherVarMeta,
  CorrectionMethod,
  InterpolationSubMethod,
  NumericInputField,
} from "./types";

export interface MethodConfigPanelProps {
  previewVar: WeatherVarMeta;
  activeVariables: WeatherVarMeta[];
  selectedVarKeySet: Set<string>;
  correctionMethod: CorrectionMethod;
  setCorrectionMethod: (method: CorrectionMethod) => void;
  offsetValue: number;
  setOffsetValue: (val: number) => void;
  driftStart: number;
  setDriftStart: (val: number) => void;
  driftEnd: number;
  setDriftEnd: (val: number) => void;
  clampMin: number;
  setClampMin: (val: number) => void;
  clampMax: number;
  setClampMax: (val: number) => void;
  scaleFactor: number;
  setScaleFactor: (val: number) => void;
  onlyAnomalies: boolean;
  setOnlyAnomalies: (val: boolean) => void;
  enableSolarAnomalyCheck: boolean;
  setEnableSolarAnomalyCheck: (val: boolean) => void;
  totalAnomaliesCount: number;
  interpolationSubMethod: InterpolationSubMethod;
  setInterpolationSubMethod: (sub: InterpolationSubMethod) => void;
  solarRefSource: "self_history" | "station_aws" | "model_ecmwf";
  setSolarRefSource: (source: "self_history" | "station_aws" | "model_ecmwf") => void;
  historyLookbackDays: 1 | 3 | 7;
  handleChangeHistoryLookback: (days: 1 | 3 | 7) => void;
  selfHistoryRecords: any[];
  loadingSelfHistory: boolean;
  fetchSelfHistoryData: (id?: string) => void;
  selfHistorySelectedProfile: any;
  solarRefStationId: string;
  setSolarRefStationId: (id: string) => void;
  refStationRecords: any[];
  loadingRefStation: boolean;
  fetchRefStationData: (id?: string) => void;
  devices: Device[];
  sensorId: string;
  referenceModelType: "ecmwf_ifs" | "era5" | "reanalysis_firestore";
  setReferenceModelType: (type: "ecmwf_ifs" | "era5" | "reanalysis_firestore") => void;
  referenceModelName: string;
  referenceGuidePoints: any[];
  loadingReference: boolean;
  fetchReferenceGuide: (
    dev?: any,
    s?: string,
    e?: string,
    m?: "ecmwf_ifs" | "era5" | "reanalysis_firestore"
  ) => void;
  solarThreshold: number;
  setSolarThreshold: (val: number) => void;
  syncRhRecovery: boolean;
  setSyncRhRecovery: (val: boolean) => void;
  syncDewRecovery?: boolean;
  setSyncDewRecovery?: (val: boolean) => void;
  syncPressureRecovery?: boolean;
  setSyncPressureRecovery?: (val: boolean) => void;
  handleApplySolarOverheatingPreset: () => void;
  activeNodeAdapter: any;
  baselineNightOffset: number;
}

export function MethodConfigPanel({
  previewVar,
  activeVariables,
  selectedVarKeySet,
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
  totalAnomaliesCount,
  interpolationSubMethod,
  setInterpolationSubMethod,
  solarRefSource,
  setSolarRefSource,
  historyLookbackDays,
  handleChangeHistoryLookback,
  selfHistoryRecords,
  loadingSelfHistory,
  fetchSelfHistoryData,
  selfHistorySelectedProfile,
  solarRefStationId,
  setSolarRefStationId,
  refStationRecords,
  loadingRefStation,
  fetchRefStationData,
  devices,
  sensorId,
  referenceModelType,
  setReferenceModelType,
  referenceModelName,
  referenceGuidePoints,
  loadingReference,
  fetchReferenceGuide,
  solarThreshold,
  setSolarThreshold,
  syncRhRecovery,
  setSyncRhRecovery,
  syncDewRecovery = false,
  setSyncDewRecovery,
  syncPressureRecovery = false,
  setSyncPressureRecovery,
  handleApplySolarOverheatingPreset,
  activeNodeAdapter,
  baselineNightOffset,
}: MethodConfigPanelProps) {
  const activeKeySet = new Set(activeVariables.map((v) => v.key));
  const hasTempSelected = activeKeySet.has("temperature") && selectedVarKeySet.has("temperature");
  const hasDewSelected = activeKeySet.has("dew") && selectedVarKeySet.has("dew");
  const hasRhSelected = activeKeySet.has("humidity") && selectedVarKeySet.has("humidity");
  const hasPressureSelected = activeKeySet.has("pressure") && selectedVarKeySet.has("pressure");
  const hasRainSelected =
    (activeKeySet.has("rainfall") && selectedVarKeySet.has("rainfall")) ||
    (activeKeySet.has("rainrate") && selectedVarKeySet.has("rainrate"));

  return (
    <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs">
      {/* Global Action Header — NO variable-specific solar toggle here */}
      <CardHeader className="py-3 px-4 border-b border-slate-200 dark:border-slate-800">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <Wrench className="h-4 w-4 text-indigo-500" />
            Metode Rekonstruksi &amp; Koreksi
          </CardTitle>

          <div className="flex flex-wrap items-center gap-2">
            {hasRainSelected && (
              <Badge
                variant="outline"
                className="text-[11px] border-sky-300 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 gap-1"
              >
                <Shield className="h-3 w-3" /> Curah Hujan: Proteksi Fisika
              </Badge>
            )}
            {hasDewSelected && (hasTempSelected || hasRhSelected) && (
              <Badge
                variant="outline"
                className="text-[11px] border-indigo-300 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300"
              >
                Auto Titik Embun
              </Badge>
            )}
            <div className="flex items-center space-x-2 bg-slate-100 dark:bg-slate-800/80 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700">
              <Switch
                id="onlyAnomaliesSwitch"
                checked={onlyAnomalies}
                onCheckedChange={setOnlyAnomalies}
              />
              <Label htmlFor="onlyAnomaliesSwitch" className="text-xs font-medium cursor-pointer">
                Hanya Titik Anomali ({totalAnomaliesCount})
              </Label>
            </div>
          </div>
        </div>
      </CardHeader>

      <CardContent className="p-4 space-y-3.5">
        {/* Global Method Selector Grid */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5">
          {[
            {
              id: "interpolate",
              title: "Interpolasi & Pola Node",
              desc: "Pola Node / AWS / Model",
              icon: Sparkles,
            },
            {
              id: "clamp",
              title: "Batas Fisik (Clamp)",
              desc: "Penjepitan batas fisik",
              icon: ShieldAlert,
            },
            {
              id: "offset",
              title: "Offset Tetap (Δ)",
              desc: "Penyesuaian seragam",
              icon: SlidersHorizontal,
            },
            {
              id: "drift",
              title: "Pergeseran Linier",
              desc: "Koreksi drift waktu",
              icon: Activity,
            },
            {
              id: "scale",
              title: "Faktor Skala (k)",
              desc: "Pengali rasio sensor",
              icon: Activity,
            },
          ].map((m) => {
            const IconComp = m.icon;
            const isActive = correctionMethod === m.id;
            return (
              <button
                key={m.id}
                type="button"
                aria-pressed={isActive}
                onClick={() => {
                  const next = m.id as CorrectionMethod;
                  if (next !== correctionMethod) {
                    if (next === "interpolate" || next === "clamp") {
                      setOnlyAnomalies(true);
                    } else if (correctionMethod === "interpolate" || correctionMethod === "clamp") {
                      setOnlyAnomalies(false);
                    }
                  }
                  setCorrectionMethod(next);
                }}
                className={`text-left p-2.5 rounded-lg border transition-all cursor-pointer ${
                  isActive
                    ? "bg-indigo-50 dark:bg-indigo-950/40 border-indigo-500 ring-1 ring-indigo-500"
                    : "hover:bg-slate-50 dark:hover:bg-slate-800/50 border-slate-200 dark:border-slate-800"
                }`}
              >
                <div className="flex items-center gap-1.5 mb-0.5">
                  <IconComp
                    className={`h-3.5 w-3.5 ${isActive ? "text-indigo-600 dark:text-indigo-400" : "text-slate-400"}`}
                  />
                  <span
                    className={`text-xs font-semibold ${isActive ? "text-indigo-900 dark:text-indigo-200" : "text-slate-700 dark:text-slate-300"}`}
                  >
                    {m.title}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">
                  {m.desc}
                </p>
              </button>
            );
          })}
        </div>

        {/* Sub-panel Parameter Input Based on Method */}
        <div className="p-3.5 rounded-xl bg-slate-50/80 dark:bg-slate-900/40 border border-slate-200/80 dark:border-slate-800/80">
          {correctionMethod === "offset" && (
            <div className="space-y-2.5">
              <Label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Offset (Δ): {offsetValue > 0 ? `+${offsetValue}` : offsetValue} {previewVar.unit}
              </Label>
              <div className="flex items-center gap-3">
                <NumericInputField
                  step={previewVar.step}
                  value={offsetValue}
                  onCommit={setOffsetValue}
                  className="w-28 h-8 text-xs"
                />
                <input
                  type="range"
                  min={-10 * previewVar.step * 10}
                  max={10 * previewVar.step * 10}
                  step={previewVar.step}
                  value={offsetValue}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) setOffsetValue(v);
                  }}
                  className="flex-1 accent-indigo-600 cursor-pointer"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-xs h-8"
                  onClick={() => setOffsetValue(0)}
                >
                  Reset 0
                </Button>
              </div>
            </div>
          )}

          {correctionMethod === "drift" && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-[11px] text-slate-500">
                  Offset Awal (δ₀): {driftStart > 0 ? `+${driftStart}` : driftStart} {previewVar.unit}
                </Label>
                <NumericInputField
                  step={previewVar.step}
                  value={driftStart}
                  onCommit={setDriftStart}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[11px] text-slate-500">
                  Offset Akhir (δ₁): {driftEnd > 0 ? `+${driftEnd}` : driftEnd} {previewVar.unit}
                </Label>
                <NumericInputField
                  step={previewVar.step}
                  value={driftEnd}
                  onCommit={setDriftEnd}
                  className="h-8 text-xs"
                />
              </div>
            </div>
          )}

          {correctionMethod === "clamp" && (
            <div className="space-y-2">
              <div className="text-[11px] text-slate-500">
                Batas penjepitan kustom untuk <strong>{previewVar.label}</strong> (variabel aktif lain memakai batas fisik masing-masing):
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-[11px] text-slate-500">Batas Bawah (Min)</Label>
                  <NumericInputField
                    step={previewVar.step}
                    value={clampMin}
                    onCommit={setClampMin}
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px] text-slate-500">Batas Atas (Max)</Label>
                  <NumericInputField
                    step={previewVar.step}
                    value={clampMax}
                    onCommit={setClampMax}
                    className="h-8 text-xs"
                  />
                </div>
              </div>
            </div>
          )}

          {correctionMethod === "scale" && (
            <div className="space-y-2.5">
              <Label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Faktor Pengali (k): {scaleFactor.toFixed(3)}x
              </Label>
              <div className="flex items-center gap-3">
                <NumericInputField
                  step={0.01}
                  min={0.1}
                  max={5.0}
                  value={scaleFactor}
                  onCommit={setScaleFactor}
                  className="w-28 h-8 text-xs"
                />
                <input
                  type="range"
                  min={0.5}
                  max={1.5}
                  step={0.005}
                  value={scaleFactor}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) setScaleFactor(v);
                  }}
                  className="flex-1 accent-indigo-600 cursor-pointer"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-xs h-8"
                  onClick={() => setScaleFactor(1.0)}
                >
                  Reset 1.0
                </Button>
              </div>
            </div>
          )}

          {correctionMethod === "interpolate" && (
            <div className="space-y-3">
              {/* 5 Sub-methods */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                {[
                  {
                    id: "solar_cosine_hermite",
                    title: "Kosinus-Hermite",
                    desc: "Kurva S + Acuan",
                    icon: Sun,
                    activeClass: "border-amber-500 bg-amber-50 dark:bg-amber-950/30 ring-1 ring-amber-500",
                    textClass: "text-amber-700 dark:text-amber-300",
                    iconClass: "text-amber-500",
                  },
                  {
                    id: "model_guided",
                    title: "Terpandu Acuan",
                    desc: "Pola Node / AWS / Model",
                    icon: Sparkles,
                    activeClass: "border-cyan-500 bg-cyan-500/10 dark:bg-cyan-950/30 ring-1 ring-cyan-500",
                    textClass: "text-cyan-700 dark:text-cyan-300",
                    iconClass: "text-cyan-500",
                  },
                  {
                    id: "cubic_pchip",
                    title: "Kubik PCHIP",
                    desc: "Bebas osilasi palsu",
                    icon: Sliders,
                    activeClass: "border-indigo-500 bg-indigo-50 dark:bg-indigo-950/30 ring-1 ring-indigo-500",
                    textClass: "text-indigo-700 dark:text-indigo-300",
                    iconClass: "text-indigo-500",
                  },
                  {
                    id: "akima",
                    title: "Akima Sub-Spline",
                    desc: "Stabil di perubahan tajam",
                    icon: Activity,
                    activeClass: "border-emerald-500 bg-emerald-50 dark:bg-emerald-950/30 ring-1 ring-emerald-500",
                    textClass: "text-emerald-700 dark:text-emerald-300",
                    iconClass: "text-emerald-500",
                  },
                  {
                    id: "time_linear",
                    title: "Linier Berbobot",
                    desc: "Berbasis delta waktu",
                    icon: SlidersHorizontal,
                    activeClass: "border-purple-500 bg-purple-50 dark:bg-purple-950/30 ring-1 ring-purple-500",
                    textClass: "text-purple-700 dark:text-purple-300",
                    iconClass: "text-purple-500",
                  },
                ].map((sub) => {
                  const IconComp = sub.icon;
                  const isActive = interpolationSubMethod === sub.id;
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => {
                        setInterpolationSubMethod(sub.id as InterpolationSubMethod);
                        if (sub.id === "solar_cosine_hermite") {
                          if (solarRefSource === "self_history" && selfHistoryRecords.length === 0) {
                            fetchSelfHistoryData(sensorId);
                          } else if (solarRefSource === "station_aws" && refStationRecords.length === 0) {
                            fetchRefStationData(solarRefStationId);
                          } else if (solarRefSource === "model_ecmwf" && referenceGuidePoints.length === 0) {
                            fetchReferenceGuide();
                          }
                        }
                      }}
                      className={`p-2.5 rounded-lg border text-left transition-all cursor-pointer ${
                        isActive
                          ? sub.activeClass
                          : "border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800/40"
                      }`}
                    >
                      <div className={`flex items-center gap-1.5 font-semibold text-xs ${sub.textClass} mb-0.5`}>
                        <IconComp className={`h-3.5 w-3.5 ${sub.iconClass}`} />
                        {sub.title}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                        {sub.desc}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Unified Reference Source Configuration */}
              {(interpolationSubMethod === "model_guided" ||
                interpolationSubMethod === "solar_cosine_hermite") && (
                <div className="p-3 rounded-lg bg-white/80 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant={solarRefSource === "self_history" ? "default" : "outline"}
                        className={`h-7 text-xs ${solarRefSource === "self_history" ? "bg-indigo-600 hover:bg-indigo-700 text-white" : ""}`}
                        onClick={() => {
                          setSolarRefSource("self_history");
                          if (selfHistoryRecords.length === 0) fetchSelfHistoryData(sensorId);
                        }}
                      >
                        <History className="h-3 w-3 mr-1" /> Pola Node
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={solarRefSource === "station_aws" ? "default" : "outline"}
                        className={`h-7 text-xs ${solarRefSource === "station_aws" ? "bg-amber-600 hover:bg-amber-700 text-white" : ""}`}
                        onClick={() => {
                          setSolarRefSource("station_aws");
                          if (refStationRecords.length === 0) fetchRefStationData(solarRefStationId);
                        }}
                      >
                        <Database className="h-3 w-3 mr-1" /> AWS Tetangga
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={solarRefSource === "model_ecmwf" ? "default" : "outline"}
                        className={`h-7 text-xs ${solarRefSource === "model_ecmwf" ? "bg-cyan-600 hover:bg-cyan-700 text-white" : ""}`}
                        onClick={() => {
                          setSolarRefSource("model_ecmwf");
                          if (referenceGuidePoints.length === 0) fetchReferenceGuide();
                        }}
                      >
                        <Sparkles className="h-3 w-3 mr-1" /> Model Global
                      </Button>

                      <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700">
                        <span className="text-[10px] text-slate-500">Histori:</span>
                        {([1, 3, 7] as const).map((d) => (
                          <button
                            key={d}
                            type="button"
                            onClick={() => handleChangeHistoryLookback(d)}
                            className={`px-1.5 py-0.5 rounded text-[11px] font-mono transition-colors cursor-pointer ${
                              historyLookbackDays === d
                                ? "bg-indigo-600 text-white font-semibold"
                                : "text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-700"
                            }`}
                          >
                            {d}H
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {activeNodeAdapter && solarRefSource !== "self_history" && (
                        <Badge
                          variant="outline"
                          className="border-indigo-300 text-indigo-700 dark:text-indigo-300 font-mono text-[10px] py-0"
                        >
                          {activeNodeAdapter.mode === "spatial_ridge"
                            ? `Ridge k=${activeNodeAdapter.slope.toFixed(2)}`
                            : `Bias ${activeNodeAdapter.bias >= 0 ? "+" : ""}${activeNodeAdapter.bias.toFixed(2)}`}
                        </Badge>
                      )}
                      {hasTempSelected && baselineNightOffset !== 0 && (
                        <Badge
                          variant="outline"
                          className="border-amber-300 text-amber-700 dark:text-amber-300 font-mono text-[10px] py-0"
                        >
                          Δ Malam: {baselineNightOffset > 0 ? `+${baselineNightOffset.toFixed(2)}` : baselineNightOffset.toFixed(2)}°C
                        </Badge>
                      )}
                    </div>
                  </div>

                  {/* Secondary source selector row */}
                  {solarRefSource === "self_history" ? (
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400">
                      <span>
                        {loadingSelfHistory
                          ? `Memuat histori ${historyLookbackDays} hari...`
                          : selfHistorySelectedProfile
                            ? `✓ ${selfHistorySelectedProfile.sourceRecordCount} titik historis (${historyLookbackDays} hari)`
                            : "Riwayat pola node kosong (fallback acuan lain)"}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => fetchSelfHistoryData(sensorId)}
                        disabled={loadingSelfHistory}
                        className="h-7 text-xs px-2"
                      >
                        <RefreshCw className={`h-3 w-3 ${loadingSelfHistory ? "animate-spin" : ""}`} />
                      </Button>
                    </div>
                  ) : solarRefSource === "station_aws" ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <Select
                        value={solarRefStationId}
                        onValueChange={(val) => {
                          setSolarRefStationId(val);
                          fetchRefStationData(val);
                        }}
                      >
                        <SelectTrigger className="h-8 text-xs flex-1 min-w-[200px]">
                          <SelectValue placeholder="Pilih Stasiun Acuan" />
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
                      <span className="text-[11px] text-slate-500">
                        {loadingRefStation
                          ? "Memuat..."
                          : refStationRecords.length > 0
                            ? `✓ ${refStationRecords.length} titik`
                            : "Belum termuat"}
                      </span>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <Select
                        value={referenceModelType}
                        onValueChange={(val: "ecmwf_ifs" | "era5" | "reanalysis_firestore") => {
                          setReferenceModelType(val);
                          fetchReferenceGuide(undefined, undefined, undefined, val);
                        }}
                      >
                        <SelectTrigger className="h-8 text-xs flex-1 min-w-[200px]">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="reanalysis_firestore">
                            Reanalisis Firestore (30m)
                          </SelectItem>
                          <SelectItem value="ecmwf_ifs">Model Global IFS (9 km)</SelectItem>
                          <SelectItem value="era5">Reanalisis Global ERA5 (31 km)</SelectItem>
                        </SelectContent>
                      </Select>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => fetchReferenceGuide()}
                        disabled={loadingReference}
                        className="h-8 text-xs px-2.5"
                      >
                        <RefreshCw className={`h-3 w-3 ${loadingReference ? "animate-spin" : ""}`} />
                      </Button>
                      <span className="text-[11px] text-slate-500">
                        {loadingReference
                          ? "Memuat..."
                          : referenceGuidePoints.length > 0
                            ? `✓ ${referenceGuidePoints.length} titik (${referenceModelName})`
                            : "Belum termuat"}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Variable-Specific Section: ONLY shown when node has active & selected Air Temperature */}
        {hasTempSelected && (
          <div className="p-3 rounded-xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200/80 dark:border-amber-900/50 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Flame className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                <span className="text-xs font-semibold text-amber-950 dark:text-amber-200">
                  Konfigurasi Khusus Suhu Udara
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center space-x-2 bg-white/80 dark:bg-slate-900/70 px-2.5 py-1 rounded-lg border border-amber-300/70 dark:border-amber-800/60">
                  <Switch
                    id="enableSolarAnomalySwitch"
                    checked={enableSolarAnomalyCheck}
                    onCheckedChange={setEnableSolarAnomalyCheck}
                  />
                  <Label
                    htmlFor="enableSolarAnomalySwitch"
                    className="text-xs font-medium cursor-pointer text-amber-900 dark:text-amber-200"
                  >
                    Deteksi Overheating Surya
                  </Label>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleApplySolarOverheatingPreset}
                  className="border-amber-500/50 bg-amber-500/10 hover:bg-amber-500/20 text-amber-800 dark:text-amber-300 text-xs font-semibold gap-1 h-7 px-2.5"
                >
                  <Sun className="h-3.5 w-3.5 text-amber-500" />
                  Preset Radiasi Surya
                </Button>
              </div>
            </div>

            {(enableSolarAnomalyCheck ||
              (correctionMethod === "interpolate" &&
                interpolationSubMethod === "solar_cosine_hermite")) && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-center pt-1 border-t border-amber-200/60 dark:border-amber-800/40">
                <div className="lg:col-span-5 space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <Label className="font-semibold text-slate-700 dark:text-slate-300">
                      Ambang ΔT Surya: +{solarThreshold.toFixed(1)} °C
                    </Label>
                    <span className="text-[10px] text-slate-400 font-mono">07:00–18:00 WIB</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <NumericInputField
                      step={0.1}
                      min={0.5}
                      max={10.0}
                      value={solarThreshold}
                      onCommit={setSolarThreshold}
                      className="w-20 h-7 text-xs font-mono"
                    />
                    <input
                      type="range"
                      min={0.5}
                      max={10.0}
                      step={0.1}
                      value={Math.min(10.0, Math.max(0.5, solarThreshold))}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v)) setSolarThreshold(v);
                      }}
                      className="flex-1 accent-amber-600 cursor-pointer"
                    />
                  </div>
                </div>

                {(hasDewSelected || hasRhSelected || hasPressureSelected) && (
                  <div className="lg:col-span-7 flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      Pemulihan Simultan:
                    </span>
                    {hasDewSelected && setSyncDewRecovery && (
                      <label className="inline-flex items-center space-x-1.5 px-2 py-1 rounded-md bg-white/80 dark:bg-slate-900/60 border border-amber-200/70 dark:border-amber-800/50 cursor-pointer">
                        <Switch
                          id="syncDewRecoverySwitch"
                          checked={syncDewRecovery}
                          onCheckedChange={setSyncDewRecovery}
                        />
                        <span className="text-[11px] font-medium text-slate-700 dark:text-slate-200">
                          Titik Embun
                        </span>
                      </label>
                    )}
                    {hasRhSelected && (
                      <label className="inline-flex items-center space-x-1.5 px-2 py-1 rounded-md bg-white/80 dark:bg-slate-900/60 border border-amber-200/70 dark:border-amber-800/50 cursor-pointer">
                        <Switch
                          id="syncRhRecoverySwitch"
                          checked={syncRhRecovery}
                          onCheckedChange={setSyncRhRecovery}
                        />
                        <span className="text-[11px] font-medium text-slate-700 dark:text-slate-200">
                          RH (Magnus)
                        </span>
                      </label>
                    )}
                    {hasPressureSelected && setSyncPressureRecovery && (
                      <label className="inline-flex items-center space-x-1.5 px-2 py-1 rounded-md bg-white/80 dark:bg-slate-900/60 border border-amber-200/70 dark:border-amber-800/50 cursor-pointer">
                        <Switch
                          id="syncPressureRecoverySwitch"
                          checked={syncPressureRecovery}
                          onCheckedChange={setSyncPressureRecovery}
                        />
                        <span className="text-[11px] font-medium text-slate-700 dark:text-slate-200">
                          Tekanan
                        </span>
                      </label>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
