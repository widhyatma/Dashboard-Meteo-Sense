// components/indeks-monsun/MonsoonIndicesCharts.tsx
"use client";

import React, { useMemo, useState } from "react";
import ReactECharts from "echarts-for-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import {
  Wind,
  Activity,
  ShieldAlert,
  Sparkles,
  Globe,
  Snowflake,
  ArrowRight,
  AlertTriangle,
  CheckCircle2,
} from "lucide-react";
import type { IndonesiaMonsoonSummary } from "./MonsoonIndicesSummaryCards";

export interface MonsoonChartDailyPoint {
  date: string;
  ausmi: number;
  wnpmi: number;
  scsmi: number;
  csi: number;
  cens: number;
  wyi: number;
  sasmi: number;
  easmi: number;
  imi: number;
  eawmi: number;
  wci: number;
}

interface MonsoonIndicesChartsProps {
  timeSeries: MonsoonChartDailyPoint[];
  indonesiaSummary?: IndonesiaMonsoonSummary;
  isDarkMode?: boolean;
  dataSource?: string;
  pastDays?: number;
  forecastDays?: number;
}

// Helper to compute rounded integer min bound that auto-adapts dynamically to visible series upon legend toggles
function calculateDynamicMin(extent: { min: number; max: number }, thresholdCheck?: number) {
  if (
    extent.min == null ||
    !Number.isFinite(extent.min) ||
    extent.min === Infinity ||
    extent.min === -Infinity
  ) {
    return undefined;
  }
  const floorMin = Math.floor(extent.min);
  const ceilMax = Math.ceil(extent.max);
  if (thresholdCheck != null && floorMin <= -3) {
    return Math.min(floorMin, thresholdCheck);
  }
  if (floorMin === ceilMax) return floorMin - 1;
  return floorMin;
}

function calculateDynamicMax(extent: { min: number; max: number }) {
  if (
    extent.max == null ||
    !Number.isFinite(extent.max) ||
    extent.max === Infinity ||
    extent.max === -Infinity
  ) {
    return undefined;
  }
  const floorMin = Math.floor(extent.min);
  const ceilMax = Math.ceil(extent.max);
  if (floorMin === ceilMax) return ceilMax + 1;
  return ceilMax;
}

const formatSigned = (v: number) => (v > 0 ? `+${v.toFixed(2)}` : v.toFixed(2));

export const MonsoonIndicesCharts: React.FC<MonsoonIndicesChartsProps> = ({
  timeSeries = [],
  indonesiaSummary,
  isDarkMode = false,
  dataSource,
  pastDays = 30,
  forecastDays = 15,
}) => {
  const [activeTab, setActiveTab] = useState("dipole");

  // Memoize extracted series arrays so ECharts option memos don't recompute on every render
  const seriesData = useMemo(
    () => ({
      dates: timeSeries.map((t) => t.date),
      ausmi: timeSeries.map((t) => t.ausmi),
      wnpmi: timeSeries.map((t) => t.wnpmi),
      imi: timeSeries.map((t) => t.imi ?? 0),
      scsmi: timeSeries.map((t) => t.scsmi),
      csi: timeSeries.map((t) => t.csi),
      cens: timeSeries.map((t) => t.cens ?? 0),
      wyi: timeSeries.map((t) => t.wyi ?? 0),
      sasmi: timeSeries.map((t) => t.sasmi ?? 0),
      easmi: timeSeries.map((t) => t.easmi ?? 0),
      eawmi: timeSeries.map((t) => t.eawmi ?? 0),
      wci: timeSeries.map((t) => t.wci ?? 0),
    }),
    [timeSeries]
  );

  // Fallback ringkasan jika prop indonesiaSummary belum diteruskan dari parent
  const resolvedSummary = useMemo<IndonesiaMonsoonSummary>(() => {
    if (indonesiaSummary) return indonesiaSummary;
    const latest = timeSeries[timeSeries.length - 1];
    const ausmi = latest?.ausmi ?? 0;
    const csi = latest?.csi ?? 0;
    const cens = latest?.cens ?? 0;
    const eawmi = latest?.eawmi ?? 0;
    const isCsiActive = csi <= -8.0;
    const isCensActive = cens <= -5.0;

    return {
      monsoonRegime:
        ausmi > 2.0 ? "Muson Barat (Baratan)" : ausmi < -2.0 ? "Muson Timur (Timuran)" : "Transisi / Netral",
      surgeStatus: isCensActive
        ? "Seruakan Lintas Ekuator Aktif"
        : isCsiActive
          ? "Seruakan Dingin SCS Aktif"
          : csi <= -5.0 || cens <= -3.0
            ? "Waspada Seruakan"
            : "Normal",
      isSurgeActive: isCsiActive || isCensActive,
      isCensActive,
      indonesiaImpact: isCensActive
        ? "Aliran utara 925 hPa menembus ekuator menuju Laut Jawa (CENS aktif)."
        : isCsiActive
          ? "Seruakan dingin menguat di Laut Cina Selatan (CSI aktif)."
          : "Sirkulasi regional berjalan normal tanpa seruakan dingin signifikan.",
      ausmi,
      csi,
      cens,
      eawmi,
    };
  }, [indonesiaSummary, timeSeries]);

  const axisTooltipFormatter = (params: any) => {
    if (!Array.isArray(params) || params.length === 0) return "";
    let html = `<div class="text-xs font-sans"><div class="font-bold mb-1 border-b pb-1 text-slate-500">${params[0].axisValue}</div>`;
    params.forEach((item: any) => {
      const raw = typeof item.value === "object" && item.value !== null ? item.value.value : item.value;
      const val = raw != null ? `${Number(raw).toFixed(2)} m/s` : "—";
      html += `<div class="flex items-center justify-between gap-4 py-0.5">
        <span>${item.marker} ${item.seriesName}:</span>
        <strong class="font-mono">${val}</strong>
      </div>`;
    });
    html += "</div>";
    return html;
  };

  // 1. Dipole Chart Option (AUSMI vs WNPMI & IMI)
  const dipoleChartOption = useMemo(() => {
    return {
      backgroundColor: "transparent",
      animation: true,
      animationDuration: 750,
      animationDurationUpdate: 750,
      animationEasing: "cubicOut",
      animationEasingUpdate: "cubicInOut",
      tooltip: {
        trigger: "axis",
        backgroundColor: isDarkMode ? "#0f172a" : "#ffffff",
        borderColor: isDarkMode ? "#334155" : "#e2e8f0",
        textStyle: { color: isDarkMode ? "#f8fafc" : "#0f172a", fontSize: 12 },
        formatter: axisTooltipFormatter,
      },
      legend: {
        top: 0,
        textStyle: { color: isDarkMode ? "#cbd5e1" : "#475569", fontSize: 11 },
        data: [
          "AUSMI (Belahan Selatan / Hujan)",
          "WNPMI (Pasifik Barat Laut)",
          "IMI (Monsun India / Laut Arab)",
        ],
        selectedMode: true,
      },
      grid: { top: 42, left: 52, right: 20, bottom: 35, containLabel: false },
      xAxis: {
        type: "category",
        data: seriesData.dates,
        axisLine: { lineStyle: { color: isDarkMode ? "#334155" : "#cbd5e1" } },
        axisLabel: {
          color: isDarkMode ? "#94a3b8" : "#64748b",
          fontSize: 10,
          formatter: (val: string) => val.substring(5),
        },
      },
      yAxis: {
        type: "value",
        scale: true,
        min: (val: { min: number; max: number }) => calculateDynamicMin(val),
        max: (val: { min: number; max: number }) => calculateDynamicMax(val),
        name: "Indeks (m/s)",
        nameTextStyle: { color: isDarkMode ? "#94a3b8" : "#64748b", fontSize: 11 },
        splitLine: { lineStyle: { color: isDarkMode ? "#1e293b" : "#f1f5f9" } },
        axisLabel: {
          color: isDarkMode ? "#94a3b8" : "#64748b",
          fontSize: 10,
          formatter: (v: number) => (v > 0 ? `+${v.toFixed(1)}` : `${v.toFixed(1)}`),
        },
      },
      series: [
        {
          name: "AUSMI (Belahan Selatan / Hujan)",
          type: "line",
          data: seriesData.ausmi,
          smooth: true,
          symbol: "circle",
          symbolSize: 5,
          itemStyle: { color: "#06b6d4" },
          lineStyle: { color: "#06b6d4", width: 2.5 },
          areaStyle: {
            color: isDarkMode ? "rgba(6, 182, 212, 0.15)" : "rgba(6, 182, 212, 0.10)",
          },
        },
        {
          name: "WNPMI (Pasifik Barat Laut)",
          type: "line",
          data: seriesData.wnpmi,
          smooth: true,
          symbol: "circle",
          symbolSize: 5,
          itemStyle: { color: "#f59e0b" },
          lineStyle: { color: "#f59e0b", width: 2.5 },
          areaStyle: {
            color: isDarkMode ? "rgba(245, 158, 11, 0.12)" : "rgba(245, 158, 11, 0.08)",
          },
        },
        {
          name: "IMI (Monsun India / Laut Arab)",
          type: "line",
          data: seriesData.imi,
          smooth: true,
          symbol: "circle",
          symbolSize: 4,
          itemStyle: { color: "#84cc16" },
          lineStyle: { color: "#84cc16", width: 2, type: "dashed" },
        },
      ],
    };
  }, [seriesData, isDarkMode]);

  // 2. SCSMI, Cold Surge (CSI), & Cross-Equatorial Northerly Surge (CENS)
  const surgeChartOption = useMemo(() => {
    return {
      backgroundColor: "transparent",
      animation: true,
      animationDuration: 750,
      animationDurationUpdate: 750,
      animationEasing: "cubicOut",
      animationEasingUpdate: "cubicInOut",
      tooltip: {
        trigger: "axis",
        backgroundColor: isDarkMode ? "#0f172a" : "#ffffff",
        borderColor: isDarkMode ? "#334155" : "#e2e8f0",
        textStyle: { color: isDarkMode ? "#f8fafc" : "#0f172a", fontSize: 12 },
        formatter: axisTooltipFormatter,
      },
      legend: {
        top: 0,
        textStyle: { color: isDarkMode ? "#cbd5e1" : "#475569", fontSize: 11 },
        data: [
          "SCSMI (U850 LCS)",
          "CSI (V925 Seruakan SCS)",
          "CENS (V925 Lintas Ekuator)",
        ],
        selectedMode: true,
      },
      grid: { top: 42, left: 52, right: 20, bottom: 35, containLabel: false },
      xAxis: {
        type: "category",
        data: seriesData.dates,
        axisLine: { lineStyle: { color: isDarkMode ? "#334155" : "#cbd5e1" } },
        axisLabel: {
          color: isDarkMode ? "#94a3b8" : "#64748b",
          fontSize: 10,
          formatter: (val: string) => val.substring(5),
        },
      },
      yAxis: {
        type: "value",
        scale: true,
        min: (val: { min: number; max: number }) => calculateDynamicMin(val, -8),
        max: (val: { min: number; max: number }) => calculateDynamicMax(val),
        name: "Kecepatan (m/s)",
        nameTextStyle: { color: isDarkMode ? "#94a3b8" : "#64748b", fontSize: 11 },
        splitLine: { lineStyle: { color: isDarkMode ? "#1e293b" : "#f1f5f9" } },
        axisLabel: {
          color: isDarkMode ? "#94a3b8" : "#64748b",
          fontSize: 10,
          formatter: (v: number) => (v > 0 ? `+${v.toFixed(1)}` : `${v.toFixed(1)}`),
        },
      },
      series: [
        {
          name: "SCSMI (U850 LCS)",
          type: "line",
          data: seriesData.scsmi,
          smooth: true,
          itemStyle: { color: "#14b8a6" },
          lineStyle: { color: "#14b8a6", width: 2.2 },
        },
        {
          name: "CSI (V925 Seruakan SCS)",
          type: "bar",
          barGap: "10%",
          data: seriesData.csi.map((v) => ({
            value: v,
            itemStyle: {
              color: v <= -8.0 ? "#ef4444" : v <= -5.0 ? "#f97316" : "#64748b",
              borderRadius: v >= 0 ? [3, 3, 0, 0] : [0, 0, 3, 3],
            },
          })),
          markLine: {
            symbol: "none",
            data: [
              {
                yAxis: -8.0,
                lineStyle: { color: "#ef4444", type: "dashed", width: 1.5 },
                label: {
                  formatter: "CSI Aktif (-8 m/s)",
                  position: "insideEndBottom",
                  color: "#ef4444",
                  fontSize: 10,
                },
              },
              {
                yAxis: -5.0,
                lineStyle: { color: "#f97316", type: "dotted", width: 1.5 },
                label: {
                  formatter: "CENS Aktif (-5 m/s)",
                  position: "insideStartBottom",
                  color: "#f97316",
                  fontSize: 10,
                },
              },
            ],
          },
        },
        {
          name: "CENS (V925 Lintas Ekuator)",
          type: "line",
          data: seriesData.cens,
          smooth: true,
          symbol: "circle",
          symbolSize: 5,
          itemStyle: { color: "#f97316" },
          lineStyle: { color: "#f97316", width: 2.5 },
        },
      ],
    };
  }, [seriesData, isDarkMode]);

  // 3. Broadscale Asian Summer Monsoons (WYI, SASMI, EASMI)
  const broadscaleChartOption = useMemo(() => {
    return {
      backgroundColor: "transparent",
      animation: true,
      animationDuration: 750,
      animationDurationUpdate: 750,
      animationEasing: "cubicOut",
      animationEasingUpdate: "cubicInOut",
      tooltip: {
        trigger: "axis",
        backgroundColor: isDarkMode ? "#0f172a" : "#ffffff",
        borderColor: isDarkMode ? "#334155" : "#e2e8f0",
        textStyle: { color: isDarkMode ? "#f8fafc" : "#0f172a", fontSize: 12 },
        formatter: axisTooltipFormatter,
      },
      legend: {
        top: 0,
        textStyle: { color: isDarkMode ? "#cbd5e1" : "#475569", fontSize: 11 },
        data: [
          "WYI (Webster–Yang U850−U200)",
          "SASMI (Asia Selatan V850−V200)",
          "EASMI (Asia Timur Shear U850)",
        ],
        selectedMode: true,
      },
      grid: { top: 42, left: 52, right: 20, bottom: 35, containLabel: false },
      xAxis: {
        type: "category",
        data: seriesData.dates,
        axisLine: { lineStyle: { color: isDarkMode ? "#334155" : "#cbd5e1" } },
        axisLabel: {
          color: isDarkMode ? "#94a3b8" : "#64748b",
          fontSize: 10,
          formatter: (val: string) => val.substring(5),
        },
      },
      yAxis: {
        type: "value",
        scale: true,
        min: (val: { min: number; max: number }) => calculateDynamicMin(val),
        max: (val: { min: number; max: number }) => calculateDynamicMax(val),
        name: "Kecepatan (m/s)",
        nameTextStyle: { color: isDarkMode ? "#94a3b8" : "#64748b", fontSize: 11 },
        splitLine: { lineStyle: { color: isDarkMode ? "#1e293b" : "#f1f5f9" } },
        axisLabel: {
          color: isDarkMode ? "#94a3b8" : "#64748b",
          fontSize: 10,
          formatter: (v: number) => (v > 0 ? `+${v.toFixed(1)}` : `${v.toFixed(1)}`),
        },
      },
      series: [
        {
          name: "WYI (Webster–Yang U850−U200)",
          type: "line",
          data: seriesData.wyi,
          smooth: true,
          itemStyle: { color: "#6366f1" },
          lineStyle: { color: "#6366f1", width: 2.2 },
        },
        {
          name: "SASMI (Asia Selatan V850−V200)",
          type: "line",
          data: seriesData.sasmi,
          smooth: true,
          itemStyle: { color: "#10b981" },
          lineStyle: { color: "#10b981", width: 2.2 },
        },
        {
          name: "EASMI (Asia Timur Shear U850)",
          type: "line",
          data: seriesData.easmi,
          smooth: true,
          itemStyle: { color: "#a855f7" },
          lineStyle: { color: "#a855f7", width: 2.2 },
        },
      ],
    };
  }, [seriesData, isDarkMode]);

  // 4. East Asian Winter Monsoon (EAWMI) & Walker Circulation Proxy (WCI)
  const winterWalkerChartOption = useMemo(() => {
    return {
      backgroundColor: "transparent",
      animation: true,
      animationDuration: 750,
      animationDurationUpdate: 750,
      animationEasing: "cubicOut",
      animationEasingUpdate: "cubicInOut",
      tooltip: {
        trigger: "axis",
        backgroundColor: isDarkMode ? "#0f172a" : "#ffffff",
        borderColor: isDarkMode ? "#334155" : "#e2e8f0",
        textStyle: { color: isDarkMode ? "#f8fafc" : "#0f172a", fontSize: 12 },
        formatter: axisTooltipFormatter,
      },
      legend: {
        top: 0,
        textStyle: { color: isDarkMode ? "#cbd5e1" : "#475569", fontSize: 11 },
        data: [
          "EAWMI (Jet U300 Monsun Dingin Asia Timur)",
          "WCI (Proksi Shear Walker U200−U850)",
        ],
        selectedMode: true,
      },
      grid: { top: 42, left: 52, right: 20, bottom: 35, containLabel: false },
      xAxis: {
        type: "category",
        data: seriesData.dates,
        axisLine: { lineStyle: { color: isDarkMode ? "#334155" : "#cbd5e1" } },
        axisLabel: {
          color: isDarkMode ? "#94a3b8" : "#64748b",
          fontSize: 10,
          formatter: (val: string) => val.substring(5),
        },
      },
      yAxis: {
        type: "value",
        scale: true,
        min: (val: { min: number; max: number }) => calculateDynamicMin(val),
        max: (val: { min: number; max: number }) => calculateDynamicMax(val),
        name: "Shear (m/s)",
        nameTextStyle: { color: isDarkMode ? "#94a3b8" : "#64748b", fontSize: 11 },
        splitLine: { lineStyle: { color: isDarkMode ? "#1e293b" : "#f1f5f9" } },
        axisLabel: {
          color: isDarkMode ? "#94a3b8" : "#64748b",
          fontSize: 10,
          formatter: (v: number) => (v > 0 ? `+${v.toFixed(1)}` : `${v.toFixed(1)}`),
        },
      },
      series: [
        {
          name: "EAWMI (Jet U300 Monsun Dingin Asia Timur)",
          type: "line",
          data: seriesData.eawmi,
          smooth: true,
          symbol: "circle",
          symbolSize: 5,
          itemStyle: { color: "#0ea5e9" },
          lineStyle: { color: "#0ea5e9", width: 2.5 },
          areaStyle: {
            color: isDarkMode ? "rgba(14, 165, 233, 0.15)" : "rgba(14, 165, 233, 0.10)",
          },
        },
        {
          name: "WCI (Proksi Shear Walker U200−U850)",
          type: "line",
          data: seriesData.wci,
          smooth: true,
          symbol: "circle",
          symbolSize: 5,
          itemStyle: { color: "#2563eb" },
          lineStyle: { color: "#2563eb", width: 2.5 },
          areaStyle: {
            color: isDarkMode ? "rgba(37, 99, 235, 0.15)" : "rgba(37, 99, 235, 0.10)",
          },
          markLine: {
            symbol: "none",
            data: [
              {
                yAxis: 0,
                lineStyle: { color: isDarkMode ? "#64748b" : "#94a3b8", type: "dashed", width: 1 },
                label: { show: false },
              },
            ],
          },
        },
      ],
    };
  }, [seriesData, isDarkMode]);

  return (
    <Card className="border-none shadow-sm dark:bg-slate-900 bg-white rounded-2xl">
      <CardHeader className="pb-3 border-b dark:border-slate-800">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <CardTitle className="text-lg font-extrabold tracking-tight text-slate-900 dark:text-slate-100 flex items-center gap-2.5">
              <Activity className="h-5 w-5 text-teal-500" /> Analisis Indeks Monsun &amp; Sirkulasi Regional
            </CardTitle>
            <CardDescription className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed font-normal">
              Deret waktu {pastDays} hari analisis &amp; {forecastDays} hari prakiraan berbasis rata-rata spasial multi-titik. Klik legenda untuk menyembunyikan/menampilkan seri dengan sumbu Y otomatis.
              {dataSource ? (
                <span className="block mt-1 text-[11px] font-mono text-slate-400 dark:text-slate-500">
                  Sumber Data: {dataSource}
                </span>
              ) : null}
            </CardDescription>
          </div>
        </div>
      </CardHeader>

      <CardContent className="pt-5">
        <Tabs defaultValue="dipole" value={activeTab} onValueChange={setActiveTab} className="w-full">
          <TabsList className="grid w-full grid-cols-2 sm:grid-cols-4 h-auto p-1.5 bg-slate-100/90 dark:bg-slate-800/80 rounded-xl mb-6 gap-1">
            <TabsTrigger value="dipole" className="py-2 px-3 font-semibold text-xs sm:text-sm flex items-center gap-1.5 rounded-lg">
              <Wind className="h-4 w-4 text-cyan-500 shrink-0" /> AUSMI, WNPMI &amp; IMI
            </TabsTrigger>
            <TabsTrigger value="surge" className="py-2 px-3 font-semibold text-xs sm:text-sm flex items-center gap-1.5 rounded-lg">
              <ShieldAlert className="h-4 w-4 text-rose-500 shrink-0" /> SCSMI, CSI &amp; CENS
            </TabsTrigger>
            <TabsTrigger value="broadscale" className="py-2 px-3 font-semibold text-xs sm:text-sm flex items-center gap-1.5 rounded-lg">
              <Globe className="h-4 w-4 text-indigo-500 shrink-0" /> WYI, SASMI &amp; EASMI
            </TabsTrigger>
            <TabsTrigger value="winter-walker" className="py-2 px-3 font-semibold text-xs sm:text-sm flex items-center gap-1.5 rounded-lg">
              <Snowflake className="h-4 w-4 text-sky-500 shrink-0" /> EAWMI &amp; Walker (WCI)
            </TabsTrigger>
          </TabsList>

          {/* Tab 1: Dipole AUSMI vs WNPMI & IMI */}
          <TabsContent value="dipole" className="mt-0 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs">
              <span className="font-semibold text-slate-800 dark:text-slate-200">
                Perbandingan Monsun Australia–Indonesia (AUSMI) vs Pasifik Barat Laut (WNPMI) &amp; India (IMI):
              </span>
              <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
                Rentang: {pastDays} Hari Terakhir &amp; {forecastDays} Hari Prakiraan
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-cyan-500 shrink-0" />
              <span>Klik legenda di atas grafik untuk membandingkan pasangan indeks secara fokus — skala sumbu Y menyesuaikan otomatis.</span>
            </p>
            <div className="h-[340px] w-full">
              <ReactECharts option={dipoleChartOption} notMerge={false} lazyUpdate={false} style={{ height: "100%", width: "100%" }} />
            </div>
          </TabsContent>

          {/* Tab 2: Cold Surge & Cross-Equatorial Surge Tracker */}
          <TabsContent value="surge" className="mt-0 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-800 dark:text-slate-200">
                Pemantau Laut Cina Selatan (SCSMI), Seruakan Dingin (CSI), &amp; Lintas Ekuator (CENS):
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="outline" className="text-[11px] font-mono font-semibold text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-800 bg-rose-50/50 dark:bg-rose-950/30 py-0.5 px-2">
                  CSI ≤ -8.0 m/s
                </Badge>
                <Badge variant="outline" className="text-[11px] font-mono font-semibold text-orange-700 dark:text-orange-300 border-orange-300 dark:border-orange-800 bg-orange-50/50 dark:bg-orange-950/30 py-0.5 px-2">
                  CENS ≤ -5.0 m/s
                </Badge>
              </div>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-rose-500 shrink-0" />
              <span>CSI mendeteksi seruakan di Laut Cina Selatan, sedangkan CENS memastikan penetrasi aliran utara melewati ekuator menuju Laut Jawa.</span>
            </p>
            <div className="h-[340px] w-full">
              <ReactECharts option={surgeChartOption} notMerge={false} lazyUpdate={false} style={{ height: "100%", width: "100%" }} />
            </div>
          </TabsContent>

          {/* Tab 3: Broadscale Asian Summer Circulation */}
          <TabsContent value="broadscale" className="mt-0 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs">
              <span className="font-semibold text-slate-800 dark:text-slate-200">
                Sirkulasi Skala Luas Asia: Webster–Yang (WYI), South Asian (SASMI), &amp; East Asian (EASMI):
              </span>
              <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
                Rentang: {pastDays} Hari Terakhir &amp; {forecastDays} Hari Prakiraan
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-indigo-500 shrink-0" />
              <span>Klik legenda di atas grafik untuk menyembunyikan/menampilkan indeks makro Asia.</span>
            </p>
            <div className="h-[340px] w-full">
              <ReactECharts option={broadscaleChartOption} notMerge={false} lazyUpdate={false} style={{ height: "100%", width: "100%" }} />
            </div>
          </TabsContent>

          {/* Tab 4: Winter Monsoon (EAWMI), Walker (WCI), & Alur Seruakan Indonesia */}
          <TabsContent value="winter-walker" className="mt-0 space-y-6">
            <div className="space-y-2">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs">
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  Monsun Musim Dingin Asia Timur (EAWMI U300) &amp; Proksi Sirkulasi Walker Pasifik (WCI):
                </span>
                <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
                  Rentang: {pastDays} Hari Terakhir &amp; {forecastDays} Hari Prakiraan
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-sky-500 shrink-0" />
                <span>EAWMI memantau dorongan jet subtropis hulu seruakan dingin (Nov–Mar), sementara WCI memantau kekuatan angin pasat Sirkulasi Walker sepanjang tahun.</span>
              </p>
              <div className="h-[310px] w-full">
                <ReactECharts option={winterWalkerChartOption} notMerge={false} lazyUpdate={false} style={{ height: "100%", width: "100%" }} />
              </div>
            </div>

            {/* Panel Alur Hulu–Hilir Seruakan Dingin & Monsun Indonesia */}
            <div className="pt-4 border-t dark:border-slate-800 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                  {resolvedSummary.isSurgeActive ? (
                    <AlertTriangle className="h-4 w-4 text-rose-500" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4 text-teal-500" />
                  )}
                  Rantai Sirkulasi Hulu → Hilir Monsun Indonesia ({resolvedSummary.monsoonRegime})
                </span>
                <Badge
                  variant="outline"
                  className={`text-[11px] font-mono font-semibold self-start sm:self-auto py-0.5 px-2 ${
                    resolvedSummary.isSurgeActive
                      ? "text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-800 bg-rose-50/50 dark:bg-rose-950/30"
                      : "text-teal-700 dark:text-teal-300 border-teal-300 dark:border-teal-800 bg-teal-50/50 dark:bg-teal-950/30"
                  }`}
                >
                  {resolvedSummary.surgeStatus}
                </Badge>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-stretch">
                {[
                  {
                    step: "1. Hulu Jet 300 hPa",
                    code: "EAWMI",
                    val: `${formatSigned(resolvedSummary.eawmi)} m/s`,
                    note: resolvedSummary.eawmi > 25 ? "Dorongan dingin kuat" : resolvedSummary.eawmi > 10 ? "Jet aktif" : "Jet lemah",
                  },
                  {
                    step: "2. Laut Cina Selatan",
                    code: "CSI (V925)",
                    val: `${formatSigned(resolvedSummary.csi)} m/s`,
                    note: resolvedSummary.csi <= -8 ? "Seruakan SCS aktif" : resolvedSummary.csi <= -5 ? "Waspada seruakan" : "Aliran tenang",
                  },
                  {
                    step: "3. Lintas Ekuator",
                    code: "CENS (V925)",
                    val: `${formatSigned(resolvedSummary.cens)} m/s`,
                    note: resolvedSummary.cens <= -5 ? "Menembus Laut Jawa" : resolvedSummary.cens <= -3 ? "Mulai menguat" : "Belum menembus",
                  },
                  {
                    step: "4. Jawa–Nusa Tenggara",
                    code: "AUSMI (U850)",
                    val: `${formatSigned(resolvedSummary.ausmi)} m/s`,
                    note: resolvedSummary.ausmi > 2 ? "Baratan mantap" : resolvedSummary.ausmi < -2 ? "Dominan timuran" : "Fase transisi",
                  },
                ].map((stage, idx) => (
                  <div
                    key={stage.code}
                    className="relative p-3.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex flex-col justify-between gap-1"
                  >
                    <div className="flex items-center justify-between text-[10px] font-mono font-semibold text-slate-500 dark:text-slate-400">
                      <span>{stage.step}</span>
                      {idx < 3 && <ArrowRight className="h-3 w-3 text-slate-400 hidden md:block" />}
                    </div>
                    <div className="text-sm font-extrabold text-slate-900 dark:text-slate-100">
                      {stage.code}
                    </div>
                    <div className="text-base font-extrabold font-mono tabular-nums text-sky-700 dark:text-sky-400">
                      {stage.val}
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-300">{stage.note}</div>
                  </div>
                ))}
              </div>

              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed bg-slate-50 dark:bg-slate-800/40 p-3.5 rounded-xl border border-slate-200/70 dark:border-slate-800">
                {resolvedSummary.indonesiaImpact}
              </p>
            </div>
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
};
