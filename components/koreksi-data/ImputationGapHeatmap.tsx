"use client";

import React, { useState, useMemo, useEffect, useCallback } from "react";
import dynamic from "next/dynamic";
import {
  Grid,
  ChevronLeft,
  ChevronRight,
  AlertTriangle,
  CheckCircle2,
  Layers,
  Thermometer,
  Calendar,
  Crosshair,
} from "lucide-react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SensorDate } from "@/lib/FetchingSensorData";
import { ImputedGridPoint } from "@/lib/meteorologicalImputationEngine";
import {
  WeatherVarMeta,
  LoadedDataContext,
  formatWibYmd,
  formatWibMediumDisplayDate,
  getTodayWibDateStr,
  parseWibEpochMs,
  shiftWibDateStr,
  readFiniteField,
} from "./types";
import { ImputationQcEvaluation } from "./imputationQc";

const ReactECharts = dynamic(() => import("echarts-for-react"), {
  ssr: false,
  loading: () => <Skeleton className="h-[480px] w-full rounded-xl" />,
});

export type HeatmapDisplayMode = "status_qc" | "value_continuity";
export type HeatmapScopeMode = "selected" | "all";

/**
 * Kode status kategori untuk Mode 1 (piecewise visualMap):
 * 0 = Data Asli Valid
 * 1 = Parsial / Tidak Lengkap
 * 2 = Data Hilang (Missing Gap)
 * 3 = Imputasi Wajar (Lolos QC)
 * 4 = Imputasi Mencurigakan / Outlier (Suspect QC)
 * 5 = Waktu Belum Terjadi (Future)
 */
const STATUS_CODE = {
  ORIGINAL: 0,
  PARTIAL: 1,
  MISSING: 2,
  IMPUTED_VALID: 3,
  IMPUTED_SUSPECT: 4,
  FUTURE: 5,
} as const;

type StatusCode = (typeof STATUS_CODE)[keyof typeof STATUS_CODE];

const STATUS_LABELS: Record<StatusCode, string> = {
  [STATUS_CODE.ORIGINAL]: "Data Asli Valid",
  [STATUS_CODE.PARTIAL]: "Parsial / Tidak Lengkap",
  [STATUS_CODE.MISSING]: "Data Hilang (Missing)",
  [STATUS_CODE.IMPUTED_VALID]: "Imputasi Wajar (Lolos QC)",
  [STATUS_CODE.IMPUTED_SUSPECT]: "Imputasi Suspect (Outlier)",
  [STATUS_CODE.FUTURE]: "Belum Terjadi (Future)",
};

const CORE_MULTI_VAR_KEYS = ["temperature", "humidity", "pressure", "dew"] as const;
const HOURS_24 = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));
const MINUTES_60 = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, "0"));
const MINUTE_MS = 60 * 1000;

function snapMinute(tsMs: number): number {
  return Math.round(tsMs / MINUTE_MS) * MINUTE_MS;
}

function getContinuousPalette(varKey: string): string[] {
  if (varKey === "humidity") {
    return ["#eff6ff", "#bfdbfe", "#60a5fa", "#3b82f6", "#2563eb", "#1d4ed8", "#172554"];
  }
  if (varKey === "pressure") {
    return [
      "#440154", "#482878", "#3e4989", "#31688e", "#26828e",
      "#1f9e89", "#35b779", "#6ece58", "#b5de2b", "#fde725",
    ];
  }
  if (varKey === "rainfall" || varKey === "rainrate") {
    return ["#ecfeff", "#a5f3fc", "#38bdf8", "#0284c7", "#1d4ed8", "#312e81"];
  }
  if (varKey === "lux") {
    return ["#1e293b", "#334155", "#64748b", "#facc15", "#f59e0b", "#ea580c"];
  }
  return [
    "#313695", "#4575b4", "#74add1", "#abd9e9", "#e0f3f8",
    "#ffffbf", "#fee090", "#fdae61", "#f46d43", "#d73027", "#a50026",
  ];
}

function listDatesInRange(startDateStr: string, endDateStr: string): string[] {
  if (!startDateStr || !endDateStr) return [];
  const dates: string[] = [];
  let cursor = startDateStr;
  let guard = 0;
  while (cursor <= endDateStr && guard < 62) {
    dates.push(cursor);
    cursor = shiftWibDateStr(cursor, 1);
    guard++;
  }
  return dates;
}

interface CellMeta {
  timestamp: number;
  hourStr: string;
  minuteStr: string;
  status: StatusCode;
  value: number | null;
  qcStatus?: "valid" | "suspect";
  qcReasons: string[];
  imputationPhase?: string;
  missingFields?: string[];
}

export interface ImputationGapHeatmapProps {
  grid: ImputedGridPoint[];
  rawRecords: SensorDate[];
  qcByTimestamp: Map<number, ImputationQcEvaluation>;
  selectedVar: WeatherVarMeta;
  loadedContext: LoadedDataContext | null;
  isDarkMode: boolean;
  onFocusTimestamp?: (timestampMs: number) => void;
}

export function ImputationGapHeatmap({
  grid,
  rawRecords,
  qcByTimestamp,
  selectedVar,
  loadedContext,
  isDarkMode,
  onFocusTimestamp,
}: ImputationGapHeatmapProps) {
  const [displayMode, setDisplayMode] = useState<HeatmapDisplayMode>("status_qc");
  const [scopeMode, setScopeMode] = useState<HeatmapScopeMode>("selected");

  // Daftar tanggal WIB dalam rentang aktif
  const availableDates = useMemo(() => {
    if (loadedContext?.startDateStr && loadedContext?.endDateStr) {
      return listDatesInRange(loadedContext.startDateStr, loadedContext.endDateStr);
    }
    const set = new Set<string>();
    for (let i = 0; i < grid.length; i++) {
      set.add(formatWibYmd(grid[i].timestamp));
    }
    return Array.from(set).sort();
  }, [loadedContext, grid]);

  // Default ke hari pertama yang memiliki gap/imputasi, atau hari pertama rentang
  const defaultDate = useMemo(() => {
    if (availableDates.length === 0) return getTodayWibDateStr();
    for (let i = 0; i < grid.length; i++) {
      if (grid[i].isImputed) {
        const ymd = formatWibYmd(grid[i].timestamp);
        if (availableDates.includes(ymd)) return ymd;
      }
    }
    return availableDates[0];
  }, [availableDates, grid]);

  const [selectedDate, setSelectedDate] = useState<string>(defaultDate);

  useEffect(() => {
    if (!availableDates.includes(selectedDate)) {
      setSelectedDate(defaultDate);
    }
  }, [availableDates, selectedDate, defaultDate]);

  const handleModeChange = useCallback((mode: HeatmapDisplayMode) => {
    setDisplayMode(mode);
    if (mode === "value_continuity") {
      setScopeMode("selected");
    }
  }, []);

  // Bangun peta cepat grid & rawRecords per menit
  const { gridByMinute, rawByMinute } = useMemo(() => {
    const gMap = new Map<number, ImputedGridPoint>();
    for (let i = 0; i < grid.length; i++) {
      gMap.set(snapMinute(grid[i].timestamp), grid[i]);
    }
    const rMap = new Map<number, SensorDate>();
    for (let i = 0; i < rawRecords.length; i++) {
      const r = rawRecords[i];
      if (Number.isFinite(r.timestamp)) {
        rMap.set(snapMinute(r.timestamp), r);
      }
    }
    return { gridByMinute: gMap, rawByMinute: rMap };
  }, [grid, rawRecords]);

  // Evaluasi matriks 24x60 untuk tanggal aktif
  const dailyModel = useMemo(() => {
    const dayStartMs = parseWibEpochMs(selectedDate, "00:00", "00");
    const todayWib = getTodayWibDateStr();
    const nowMinuteMs = Math.floor(Date.now() / MINUTE_MS) * MINUTE_MS;

    const cells: CellMeta[][] = [];
    let observedMinutes = 0;
    let partialMinutes = 0;
    let missingOriginalMinutes = 0;
    let unFilledMissingMinutes = 0;
    let validImputedCount = 0;
    let suspectImputedCount = 0;
    let elapsedMinutes = 0;
    let longestGapMinutes = 0;
    let currentGapStreak = 0;

    const validNumericValues: number[] = [];

    for (let h = 0; h < 24; h++) {
      const row: CellMeta[] = [];
      for (let m = 0; m < 60; m++) {
        const ts = dayStartMs + (h * 60 + m) * MINUTE_MS;
        const isFuture =
          selectedDate > todayWib || (selectedDate === todayWib && ts > nowMinuteMs);

        const gPt = gridByMinute.get(ts);
        const rRec = rawByMinute.get(ts);
        const qcEval = qcByTimestamp.get(ts);

        let status: StatusCode;
        let value: number | null = null;
        let qcStatus: "valid" | "suspect" | undefined;
        let qcReasons: string[] = [];
        let imputationPhase: string | undefined;
        let missingFields: string[] | undefined;

        if (isFuture) {
          status = STATUS_CODE.FUTURE;
          currentGapStreak = 0;
        } else {
          elapsedMinutes++;
          const activeRawVal = readFiniteField(rRec as Record<string, unknown> | undefined, selectedVar.key);

          // Cek kelengkapan lintas sensor inti untuk status Parsial
          const missingCore: string[] = [];
          if (rRec) {
            for (const k of CORE_MULTI_VAR_KEYS) {
              if (readFiniteField(rRec as unknown as Record<string, unknown>, k) === null) {
                missingCore.push(k);
              }
            }
          }

          if (gPt?.isImputed) {
            value = Number.isFinite(gPt.imputedVal) ? gPt.imputedVal : null;
            qcStatus = qcEval?.qcStatus ?? "valid";
            qcReasons = qcEval?.qcReasons ?? [];
            imputationPhase = gPt.imputationPhase;
            status =
              qcStatus === "suspect" ? STATUS_CODE.IMPUTED_SUSPECT : STATUS_CODE.IMPUTED_VALID;
            if (qcStatus === "suspect") suspectImputedCount++;
            else validImputedCount++;
            missingOriginalMinutes++;
            currentGapStreak++;
          } else if (gPt?.isOriginal || activeRawVal !== null) {
            value = gPt?.isOriginal && gPt.rawVal !== null ? gPt.rawVal : activeRawVal;
            if (scopeMode === "all" && missingCore.length > 0) {
              status = STATUS_CODE.PARTIAL;
              missingFields = missingCore;
              partialMinutes++;
            } else {
              status = STATUS_CODE.ORIGINAL;
            }
            observedMinutes++;
            currentGapStreak = 0;
          } else if (rRec) {
            // Timestamp ada di RTDB, namun parameter terpilih null
            status = STATUS_CODE.PARTIAL;
            missingFields = [selectedVar.key];
            partialMinutes++;
            missingOriginalMinutes++;
            currentGapStreak++;
          } else {
            status = STATUS_CODE.MISSING;
            missingOriginalMinutes++;
            unFilledMissingMinutes++;
            currentGapStreak++;
          }

          if (currentGapStreak > longestGapMinutes) {
            longestGapMinutes = currentGapStreak;
          }

          if (
            value !== null &&
            Number.isFinite(value) &&
            status !== STATUS_CODE.MISSING
          ) {
            validNumericValues.push(value);
          }
        }

        row.push({
          timestamp: ts,
          hourStr: HOURS_24[h],
          minuteStr: MINUTES_60[m],
          status,
          value,
          qcStatus,
          qcReasons,
          imputationPhase,
          missingFields,
        });
      }
      cells.push(row);
    }

    const completenessPct =
      elapsedMinutes > 0
        ? Math.min(100, (observedMinutes / elapsedMinutes) * 100)
        : 100;

    const rawMin = validNumericValues.length > 0 ? Math.min(...validNumericValues) : 0;
    const rawMax = validNumericValues.length > 0 ? Math.max(...validNumericValues) : 100;
    const zmin = Math.floor(rawMin * 10) / 10;
    const zmaxCandidate = Math.ceil(rawMax * 10) / 10;
    const zmax = zmaxCandidate > zmin ? zmaxCandidate : zmin + 1;

    return {
      cells,
      elapsedMinutes,
      observedMinutes,
      partialMinutes,
      missingOriginalMinutes,
      unFilledMissingMinutes,
      validImputedCount,
      suspectImputedCount,
      longestGapMinutes,
      completenessPct,
      zmin,
      zmax,
      hasNumericValues: validNumericValues.length > 0,
    };
  }, [selectedDate, gridByMinute, rawByMinute, qcByTimestamp, selectedVar.key, scopeMode]);

  // Opsi ECharts untuk Mode 1 (Status & QC) dan Mode 2 (Kontinuitas Nilai)
  const chartOption = useMemo(() => {
    const textColor = isDarkMode ? "#cbd5e1" : "#475569";
    const axisLineColor = isDarkMode ? "#334155" : "#cbd5e1";
    const splitLineColor = isDarkMode ? "rgba(51, 65, 85, 0.35)" : "rgba(203, 213, 225, 0.45)";
    const cellBorder = isDarkMode ? "#0f172a" : "#ffffff";

    const tooltipFormatter = (p: any) => {
      if (!p || !p.data) return "";
      const rawArr = Array.isArray(p.data) ? p.data : p.data.value;
      if (!Array.isArray(rawArr)) return "";
      const mIdx = Number(rawArr[0]);
      const hIdx = Number(rawArr[1]);
      const meta = dailyModel.cells[hIdx]?.[mIdx];
      if (!meta) return "";

      const statusBadgeColors: Record<StatusCode, string> = {
        [STATUS_CODE.ORIGINAL]: "#10b981",
        [STATUS_CODE.PARTIAL]: "#f59e0b",
        [STATUS_CODE.MISSING]: "#f43f5e",
        [STATUS_CODE.IMPUTED_VALID]: "#3b82f6",
        [STATUS_CODE.IMPUTED_SUSPECT]: "#d946ef",
        [STATUS_CODE.FUTURE]: "#94a3b8",
      };

      const dotColor = statusBadgeColors[meta.status];
      const statusText = STATUS_LABELS[meta.status];
      const valDisplay =
        meta.value !== null && Number.isFinite(meta.value)
          ? `<strong>${meta.value.toFixed(selectedVar.decimals)} ${selectedVar.unit}</strong>`
          : `<span style="color:#94a3b8">Tidak Ada Nilai</span>`;

      let html = `
        <div style="font-family:Inter,sans-serif; min-width:190px; max-width:300px; white-space:normal;">
          <div style="font-weight:700; font-size:12px; margin-bottom:4px;">
            ${formatWibMediumDisplayDate(selectedDate)} • ${meta.hourStr}:${meta.minuteStr} WIB
          </div>
          <div style="display:flex; align-items:center; gap:6px; font-size:11px; margin-bottom:4px;">
            <span style="display:inline-block; width:8px; height:8px; border-radius:2px; background:${dotColor}; flex-shrink:0;"></span>
            <span>${statusText}</span>
          </div>
          <div style="font-size:11px; display:flex; justify-content:space-between; gap:12px;">
            <span style="color:${isDarkMode ? "#94a3b8" : "#64748b"}">${selectedVar.label}:</span>
            <span>${valDisplay}</span>
          </div>
      `;

      if (meta.imputationPhase && meta.imputationPhase !== "original") {
        html += `
          <div style="font-size:10px; color:${isDarkMode ? "#94a3b8" : "#64748b"}; margin-top:2px; display:flex; justify-content:space-between; gap:12px;">
            <span>Metode:</span>
            <span style="font-family:monospace;">${meta.imputationPhase}</span>
          </div>
        `;
      }

      if (meta.missingFields && meta.missingFields.length > 0) {
        html += `
          <div style="font-size:10px; color:#f59e0b; margin-top:4px;">
            Sensor kosong: ${meta.missingFields.join(", ")}
          </div>
        `;
      }

      if (meta.qcStatus === "suspect" && meta.qcReasons.length > 0) {
        html += `
          <div style="margin-top:6px; padding-top:5px; border-top:1px solid ${isDarkMode ? "#334155" : "#e2e8f0"};">
            <div style="font-size:10px; font-weight:700; color:#d946ef; margin-bottom:2px;">Alasan Suspect QC:</div>
            <ul style="margin:0; padding-left:14px; font-size:10px; color:${isDarkMode ? "#f5d0fe" : "#86198f"}; line-height:1.35;">
              ${meta.qcReasons.map((r) => `<li>${r}</li>`).join("")}
            </ul>
          </div>
        `;
      }

      if (
        onFocusTimestamp &&
        (meta.status === STATUS_CODE.MISSING ||
          meta.status === STATUS_CODE.IMPUTED_VALID ||
          meta.status === STATUS_CODE.IMPUTED_SUSPECT ||
          meta.status === STATUS_CODE.PARTIAL)
      ) {
        html += `<div style="font-size:10px; color:${isDarkMode ? "#38bdf8" : "#0284c7"}; margin-top:5px;">Klik sel untuk zoom grafik ±30 menit</div>`;
      }

      html += `</div>`;
      return html;
    };

    const commonXAxis = {
      type: "category",
      data: MINUTES_60,
      axisLine: { lineStyle: { color: axisLineColor } },
      axisTick: { alignWithLabel: true },
      axisLabel: {
        color: textColor,
        fontSize: 10,
        interval: 4,
        formatter: (val: string) => `${val}'`,
      },
      splitLine: {
        show: true,
        interval: 4,
        lineStyle: { color: splitLineColor, width: 0.5 },
      },
      name: "Menit",
      nameLocation: "middle",
      nameGap: 28,
      nameTextStyle: { color: textColor, fontSize: 11, fontWeight: 600 },
    };

    const commonYAxis = {
      type: "category",
      inverse: true,
      data: HOURS_24.map((h) => `${h}:00`),
      axisLine: { lineStyle: { color: axisLineColor } },
      axisTick: { alignWithLabel: true },
      axisLabel: {
        color: textColor,
        fontSize: 10,
        interval: 0,
      },
      splitLine: {
        show: true,
        lineStyle: { color: splitLineColor, width: 0.5 },
      },
      name: "Jam (WIB)",
      nameLocation: "middle",
      nameGap: 48,
      nameTextStyle: { color: textColor, fontSize: 11, fontWeight: 600 },
    };

    const commonTooltip = {
      position: "top",
      confine: true,
      backgroundColor: isDarkMode ? "rgba(15, 23, 42, 0.95)" : "rgba(255, 255, 255, 0.97)",
      borderColor: isDarkMode ? "#334155" : "#e2e8f0",
      borderWidth: 1,
      textStyle: {
        color: isDarkMode ? "#f8fafc" : "#0f172a",
        fontSize: 11,
      },
      formatter: tooltipFormatter,
    };

    if (displayMode === "status_qc") {
      const statusPoints: Array<[number, number, number]> = [];
      for (let h = 0; h < 24; h++) {
        for (let m = 0; m < 60; m++) {
          statusPoints.push([m, h, dailyModel.cells[h][m].status]);
        }
      }

      return {
        backgroundColor: "transparent",
        animation: false,
        grid: {
          show: true,
          backgroundColor: isDarkMode ? "rgba(2, 6, 23, 0.45)" : "#f8fafc",
          borderColor: axisLineColor,
          borderWidth: 1,
          top: 20,
          right: 20,
          bottom: 92,
          left: 72,
          containLabel: false,
        },
        tooltip: commonTooltip,
        xAxis: commonXAxis,
        yAxis: commonYAxis,
        visualMap: {
          type: "piecewise",
          orient: "horizontal",
          left: "center",
          bottom: 4,
          itemWidth: 12,
          itemHeight: 12,
          itemGap: 12,
          textStyle: { color: textColor, fontSize: 10 },
          pieces: [
            { value: STATUS_CODE.ORIGINAL, label: "Data Asli", color: "#10b981" },
            { value: STATUS_CODE.PARTIAL, label: "Parsial", color: "#f59e0b" },
            { value: STATUS_CODE.MISSING, label: "Data Hilang", color: "#f43f5e" },
            { value: STATUS_CODE.IMPUTED_VALID, label: "Imputasi Wajar", color: "#3b82f6" },
            { value: STATUS_CODE.IMPUTED_SUSPECT, label: "Imputasi Suspect", color: "#d946ef" },
            {
              value: STATUS_CODE.FUTURE,
              label: "Belum Terjadi",
              color: isDarkMode ? "rgba(71, 85, 105, 0.32)" : "rgba(203, 213, 225, 0.45)",
            },
          ],
        },
        series: [
          {
            name: "Status & QC Kelengkapan",
            type: "heatmap",
            data: statusPoints,
            itemStyle: {
              borderColor: cellBorder,
              borderWidth: 0.5,
            },
            emphasis: {
              itemStyle: {
                shadowBlur: 6,
                shadowColor: "rgba(0, 0, 0, 0.45)",
                borderColor: isDarkMode ? "#ffffff" : "#0f172a",
                borderWidth: 1.5,
              },
            },
          },
        ],
      };
    }

    // Mode 2: Kontinuitas Nilai + Penanda Imputasi (continuous visualMap)
    const valuePoints: Array<any> = [];
    for (let h = 0; h < 24; h++) {
      for (let m = 0; m < 60; m++) {
        const meta = dailyModel.cells[h][m];
        if (
          meta.value === null ||
          meta.status === STATUS_CODE.MISSING ||
          meta.status === STATUS_CODE.FUTURE
        ) {
          valuePoints.push([m, h, null]);
          continue;
        }

        if (meta.status === STATUS_CODE.IMPUTED_SUSPECT) {
          valuePoints.push({
            value: [m, h, meta.value],
            itemStyle: {
              borderColor: "#d946ef",
              borderWidth: 2.1,
              decal: {
                symbol: "rect",
                dashArrayX: [1, 0],
                dashArrayY: [2, 2],
                rotation: -Math.PI / 4,
                color: "rgba(217, 70, 239, 0.55)",
              },
            },
          });
        } else if (meta.status === STATUS_CODE.IMPUTED_VALID) {
          valuePoints.push({
            value: [m, h, meta.value],
            itemStyle: {
              borderColor: isDarkMode ? "#e0f2fe" : "#1d4ed8",
              borderWidth: 1.3,
              decal: {
                symbol: "rect",
                dashArrayX: [1, 0],
                dashArrayY: [2, 3],
                rotation: Math.PI / 4,
                color: isDarkMode ? "rgba(255, 255, 255, 0.3)" : "rgba(29, 78, 216, 0.28)",
              },
            },
          });
        } else {
          valuePoints.push([m, h, meta.value]);
        }
      }
    }

    return {
      backgroundColor: "transparent",
      animation: false,
      grid: {
        show: true,
        backgroundColor: isDarkMode ? "rgba(2, 6, 23, 0.55)" : "#f1f5f9",
        borderColor: axisLineColor,
        borderWidth: 1,
        top: 20,
        right: 112,
        bottom: 52,
        left: 72,
        containLabel: false,
      },
      tooltip: commonTooltip,
      xAxis: commonXAxis,
      yAxis: commonYAxis,
      visualMap: {
        type: "continuous",
        min: dailyModel.zmin,
        max: dailyModel.zmax,
        calculable: true,
        orient: "vertical",
        right: 12,
        top: "middle",
        itemWidth: 16,
        itemHeight: 180,
        inRange: {
          color: getContinuousPalette(selectedVar.key),
        },
        textStyle: { color: textColor, fontSize: 10 },
        formatter: (val: number) =>
          `${val.toFixed(dailyModel.zmax - dailyModel.zmin < 5 ? 1 : 0)}${selectedVar.unit}`,
      },
      series: [
        {
          name: `Kontinuitas ${selectedVar.label}`,
          type: "heatmap",
          data: valuePoints,
          itemStyle: {
            borderColor: cellBorder,
            borderWidth: 0.5,
          },
          emphasis: {
            itemStyle: {
              shadowBlur: 8,
              shadowColor: "rgba(0, 0, 0, 0.5)",
              borderColor: isDarkMode ? "#ffffff" : "#0f172a",
              borderWidth: 1.8,
            },
          },
        },
      ],
    };
  }, [dailyModel, displayMode, isDarkMode, selectedVar, selectedDate, onFocusTimestamp]);

  const handleChartClick = useCallback(
    (params: any) => {
      if (!onFocusTimestamp || !params?.data) return;
      const rawArr = Array.isArray(params.data) ? params.data : params.data.value;
      if (!Array.isArray(rawArr)) return;
      const mIdx = Number(rawArr[0]);
      const hIdx = Number(rawArr[1]);
      const meta = dailyModel.cells[hIdx]?.[mIdx];
      if (!meta || meta.status === STATUS_CODE.FUTURE) return;
      if (
        meta.status === STATUS_CODE.MISSING ||
        meta.status === STATUS_CODE.IMPUTED_VALID ||
        meta.status === STATUS_CODE.IMPUTED_SUSPECT ||
        meta.status === STATUS_CODE.PARTIAL
      ) {
        onFocusTimestamp(meta.timestamp);
      }
    },
    [dailyModel, onFocusTimestamp]
  );

  const chartEvents = useMemo(
    () => ({
      click: handleChartClick,
    }),
    [handleChartClick]
  );

  const dateIndex = availableDates.indexOf(selectedDate);
  const canPrevDate = dateIndex > 0;
  const canNextDate = dateIndex >= 0 && dateIndex < availableDates.length - 1;

  return (
    <Card className="rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs bg-white dark:bg-slate-900 overflow-hidden">
      <CardHeader className="py-4 px-5 border-b border-slate-200 dark:border-slate-800 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base font-semibold flex items-center gap-2">
              <Grid className="h-4 w-4 text-indigo-500" />
              Heatmap Kelengkapan &amp; QC Imputasi Harian
            </CardTitle>
            <CardDescription className="text-xs mt-0.5">
              Matriks 24 Jam × 60 Menit ({formatWibMediumDisplayDate(selectedDate)}, WIB) —{" "}
              {displayMode === "status_qc"
                ? "Status kelengkapan data & deteksi outlier QC"
                : `Gradasi nilai ${selectedVar.label} (${selectedVar.unit}) dengan penanda sel imputasi`}
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Pemilih Tanggal Multi-Hari */}
            {availableDates.length > 1 && (
              <div className="flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-0.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  disabled={!canPrevDate}
                  onClick={() => canPrevDate && setSelectedDate(availableDates[dateIndex - 1])}
                  title="Tanggal Sebelumnya"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </Button>
                <Select value={selectedDate} onValueChange={setSelectedDate}>
                  <SelectTrigger className="h-7 w-[132px] border-0 bg-transparent text-xs font-mono px-1.5 shadow-none focus:ring-0">
                    <Calendar className="h-3 w-3 mr-1 text-slate-400 shrink-0" />
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {availableDates.map((d) => (
                      <SelectItem key={d} value={d} className="text-xs font-mono">
                        {formatWibMediumDisplayDate(d)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  disabled={!canNextDate}
                  onClick={() => canNextDate && setSelectedDate(availableDates[dateIndex + 1])}
                  title="Tanggal Berikutnya"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            )}

            {/* Scope Parameter untuk Mode 1 */}
            {displayMode === "status_qc" && (
              <div className="inline-flex rounded-lg border border-slate-300/80 dark:border-slate-700 bg-slate-200/70 dark:bg-slate-800 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setScopeMode("selected")}
                  className={`px-2.5 py-1 rounded-md font-medium transition-all max-w-[160px] truncate ${
                    scopeMode === "selected"
                      ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xs"
                      : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  {selectedVar.label}
                </button>
                <button
                  type="button"
                  onClick={() => setScopeMode("all")}
                  className={`px-2.5 py-1 rounded-md font-medium transition-all ${
                    scopeMode === "all"
                      ? "bg-white dark:bg-slate-900 text-amber-600 dark:text-amber-400 shadow-2xs"
                      : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                  }`}
                  title="Tandai timestamp yang kehilangan salah satu sensor inti (Suhu/RH/Tekanan/Dew) sebagai Parsial"
                >
                  Semua Parameter
                </button>
              </div>
            )}

            {/* Toggle 2 Mode Tampilan */}
            <div className="inline-flex rounded-lg border border-slate-300/80 dark:border-slate-700 bg-slate-200/70 dark:bg-slate-800 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => handleModeChange("status_qc")}
                className={`px-2.5 py-1 rounded-md font-semibold flex items-center gap-1.5 transition-all ${
                  displayMode === "status_qc"
                    ? "bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-2xs"
                    : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                }`}
              >
                <Layers className="h-3.5 w-3.5" />
                Status &amp; QC
              </button>
              <button
                type="button"
                onClick={() => handleModeChange("value_continuity")}
                className={`px-2.5 py-1 rounded-md font-semibold flex items-center gap-1.5 transition-all ${
                  displayMode === "value_continuity"
                    ? "bg-white dark:bg-slate-900 text-purple-600 dark:text-purple-400 shadow-2xs"
                    : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                }`}
              >
                <Thermometer className="h-3.5 w-3.5" />
                Kontinuitas Nilai
              </button>
            </div>
          </div>
        </div>

        {/* Ringkasan Metrik Harian */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Badge
            variant="outline"
            className="font-mono bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800"
          >
            Kelengkapan: {dailyModel.completenessPct.toFixed(1)}%
          </Badge>
          <Badge
            variant="outline"
            className="font-mono bg-rose-50/70 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800"
          >
            Hilang: {dailyModel.missingOriginalMinutes} mnt
          </Badge>
          <Badge
            variant="outline"
            className="font-mono bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700"
          >
            Gap Terpanjang: {dailyModel.longestGapMinutes} mnt
          </Badge>
          <Badge
            variant="outline"
            className="font-mono bg-blue-50/70 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800 flex items-center gap-1"
          >
            <CheckCircle2 className="h-3 w-3" />
            Imputasi Wajar: {dailyModel.validImputedCount}
          </Badge>
          {dailyModel.suspectImputedCount > 0 ? (
            <Badge
              variant="outline"
              className="font-mono bg-fuchsia-100/80 dark:bg-fuchsia-950/50 text-fuchsia-700 dark:text-fuchsia-300 border-fuchsia-400 dark:border-fuchsia-700 flex items-center gap-1 font-semibold"
            >
              <AlertTriangle className="h-3 w-3" />
              Suspect / Outlier QC: {dailyModel.suspectImputedCount}
            </Badge>
          ) : (
            <Badge
              variant="outline"
              className="font-mono bg-slate-50 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700"
            >
              Suspect QC: 0
            </Badge>
          )}
          {onFocusTimestamp && (
            <span className="text-[11px] text-slate-500 dark:text-slate-400 inline-flex items-center gap-1 ml-auto">
              <Crosshair className="h-3 w-3 text-sky-500" />
              Klik sel celah / suspect untuk zoom grafik ±30m
            </span>
          )}
        </div>
      </CardHeader>

      <CardContent className="p-3 overflow-x-auto">
        {displayMode === "value_continuity" && !dailyModel.hasNumericValues ? (
          <div className="h-[320px] flex flex-col items-center justify-center text-slate-400 text-sm border border-dashed rounded-lg">
            Tidak ada nilai {selectedVar.label} yang valid pada tanggal {formatWibMediumDisplayDate(selectedDate)}.
          </div>
        ) : (
          <div className="min-w-[760px]">
            <ReactECharts
              option={chartOption}
              onEvents={chartEvents}
              notMerge={true}
              lazyUpdate={true}
              style={{ width: "100%", height: displayMode === "status_qc" ? "515px" : "480px" }}
              opts={{ renderer: "canvas" }}
            />
          </div>
        )}

        {displayMode === "value_continuity" && (
          <div className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-4 text-[11px] text-slate-500 dark:text-slate-400 px-2">
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block w-3 h-3 rounded-[2px] border border-blue-600 dark:border-sky-200 bg-blue-500/20" />
              Arsiran &amp; border biru/terang: Imputasi Wajar
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block w-3 h-3 rounded-[2px] border-2 border-fuchsia-500 bg-fuchsia-500/25" />
              Border tebal magenta: Imputasi Suspect (Outlier QC)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block w-3 h-3 rounded-[2px] bg-slate-200 dark:bg-slate-800 border border-slate-300 dark:border-slate-700" />
              Sel kosong netral: Data Hilang / Belum Terjadi
            </span>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
