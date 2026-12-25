"use client";

import { useEffect, useState, useMemo, useCallback } from "react";
import {
  FileImage,
  FileType,
  Printer,
  Download,
  Thermometer,
  Droplets,
  CalendarIcon,
  LayoutDashboard,
  Eye,
  CheckCircle2,
  AlertCircle,
  CloudRain,
  ChevronLeft,
  ChevronRight,
  Sparkles,
  Share2,
} from "lucide-react";
import dynamic from "next/dynamic";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { fetchSensorDataByDateRange } from "@/lib/apiClient";
import type { SensorDate } from "@/lib/FetchingSensorData";
import { useToast } from "@/hooks/use-toast";
import {
  WeatherRecord,
  aggregateDaily,
  aggregateDailyUTC,
  calculatePeriodStats,
  calculateDataQuality,
  exportToCSV,
} from "@/lib/weatherUtils";
import {
  A4_PORTRAIT_HEIGHT,
  A4_PORTRAIT_WIDTH,
  PrintLayout,
  PrintMetaGrid,
  PrintOfficialFooter,
  PrintOfficialHeader,
  PrintPreviewViewport,
  PrintRunningHeader,
  PrintSectionTitle,
  PrintSheetPage,
} from "./PrintLayout";
import { PrintLineChart, PrintRainBarChart } from "./PrintCharts";
import {
  generateCanvasFromDOM,
  generatePageCanvasesFromDOM,
  exportAsPNG,
  exportAsJPEG,
  exportAsPDF,
  printCanvases,
  stitchCanvasesVertically,
} from "@/lib/exportUtils";
import { ERA5CorrectionPanel } from "./ERA5CorrectionPanel";
import {
  CorrectionOffsets,
  applyCorrectionToDailyRecords,
  imputeMonthlyWeatherRecords,
} from "@/lib/reanalysis/era5Correction";
import { ReportPublicationCard } from "./ReportPublicationCard";

const ReactECharts = dynamic(() => import("echarts-for-react"), { ssr: false });

// --- HELPERS ---
const formatDateLabel = (dateStr: string) => {
  try {
    const parts = dateStr.split("-");
    if (parts.length === 3) {
      const dateObj = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
      return dateObj.toLocaleDateString("id-ID", { day: "numeric", month: "short" });
    }
  } catch {}
  return dateStr;
};

const formatDayOnly = (dateStr: string) => {
  const parts = dateStr.split("-");
  return parts.length === 3 ? parts[2] : dateStr;
};

// --- INTERACTIVE WEB CHARTS ---
const TemperatureTrendChart = ({ data }: { data: WeatherRecord[] }) => {
  const dates = data.map((d) => formatDateLabel(d.date));
  const allTemps = data
    .flatMap((d) => [d.temperatureMax, d.temperatureAvg, d.temperatureMin])
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  const tempMin = allTemps.length > 0 ? Math.floor(Math.min(...allTemps)) : undefined;
  const tempMax = allTemps.length > 0 ? Math.ceil(Math.max(...allTemps)) : undefined;

  const option = {
    tooltip: {
      trigger: "axis",
      formatter: (params: any[]) => {
        if (!params?.length) return "";
        const date = params[0].axisValue;
        let html = `<div style="font-weight:600;margin-bottom:4px;font-size:11px">${date}</div>`;
        params.forEach((p: any) => {
          html += `<div style="display:flex;align-items:center;gap:6px;margin:2px 0">`;
          html += `<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${p.color}"></span>`;
          html += `<span>${p.seriesName}: <b>${p.value != null ? Number(p.value).toFixed(2) : "—"}°C</b></span></div>`;
        });
        return html;
      },
    },
    legend: { data: ["Maksimum", "Rata-rata", "Minimum"], top: 0, textStyle: { fontSize: 11 } },
    grid: { left: "3%", right: "3%", bottom: "30px", top: "40px", containLabel: true },
    xAxis: { type: "category", data: dates, splitLine: { show: false }, axisLabel: { fontSize: 10 } },
    yAxis: {
      type: "value",
      name: "°C",
      scale: true,
      min: tempMin,
      max: tempMax,
      splitLine: { lineStyle: { color: "#f3f4f6" } },
      axisLabel: { fontSize: 10 },
    },
    dataZoom: [
      { type: "inside", start: 0, end: 100 },
      { type: "slider", start: 0, end: 100, height: 16, bottom: 4 },
    ],
    series: [
      {
        name: "Maksimum",
        type: "line",
        data: data.map((d) => d.temperatureMax),
        itemStyle: { color: "#ef4444" },
        lineStyle: { color: "#ef4444" },
        showSymbol: false,
        smooth: true,
      },
      {
        name: "Rata-rata",
        type: "line",
        data: data.map((d) => d.temperatureAvg),
        itemStyle: { color: "#f59e0b" },
        lineStyle: { color: "#f59e0b", width: 2.5 },
        showSymbol: false,
        smooth: true,
      },
      {
        name: "Minimum",
        type: "line",
        data: data.map((d) => d.temperatureMin),
        itemStyle: { color: "#3b82f6" },
        lineStyle: { color: "#3b82f6" },
        showSymbol: false,
        smooth: true,
      },
    ],
  };

  return <ReactECharts option={option} style={{ width: "100%", height: "270px" }} notMerge={false} />;
};

const HumidityTrendChart = ({ data }: { data: WeatherRecord[] }) => {
  const dates = data.map((d) => formatDateLabel(d.date));
  const allHums = data
    .flatMap((d) => [d.humidityMax, d.humidityAvg, d.humidityMin])
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  const humMin = allHums.length > 0 ? Math.max(0, Math.floor(Math.min(...allHums))) : 0;
  const humMax = allHums.length > 0 ? Math.min(100, Math.ceil(Math.max(...allHums))) : 100;

  const option = {
    tooltip: {
      trigger: "axis",
      formatter: (params: any[]) => {
        if (!params?.length) return "";
        const date = params[0].axisValue;
        let html = `<div style="font-weight:600;margin-bottom:4px;font-size:11px">${date}</div>`;
        params.forEach((p: any) => {
          html += `<div style="display:flex;align-items:center;gap:6px;margin:2px 0">`;
          html += `<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${p.color}"></span>`;
          html += `<span>${p.seriesName}: <b>${p.value != null ? Number(p.value).toFixed(2) : "—"}%</b></span></div>`;
        });
        return html;
      },
    },
    legend: { data: ["Maks", "Rata-rata", "Min"], top: 0, textStyle: { fontSize: 11 } },
    grid: { left: "3%", right: "3%", bottom: "30px", top: "40px", containLabel: true },
    xAxis: { type: "category", data: dates, splitLine: { show: false }, axisLabel: { fontSize: 10 } },
    yAxis: {
      type: "value",
      name: "%",
      min: humMin,
      max: humMax,
      splitLine: { lineStyle: { color: "#f3f4f6" } },
      axisLabel: { fontSize: 10 },
    },
    dataZoom: [
      { type: "inside", start: 0, end: 100 },
      { type: "slider", start: 0, end: 100, height: 16, bottom: 4 },
    ],
    series: [
      {
        name: "Maks",
        type: "line",
        data: data.map((d) => d.humidityMax),
        itemStyle: { color: "#06b6d4" },
        lineStyle: { color: "#06b6d4" },
        showSymbol: false,
        smooth: true,
      },
      {
        name: "Rata-rata",
        type: "line",
        data: data.map((d) => d.humidityAvg),
        itemStyle: { color: "#0ea5e9" },
        lineStyle: { color: "#0ea5e9", width: 2.5 },
        showSymbol: false,
        smooth: true,
      },
      {
        name: "Min",
        type: "line",
        data: data.map((d) => d.humidityMin),
        itemStyle: { color: "#6366f1" },
        lineStyle: { color: "#6366f1" },
        showSymbol: false,
        smooth: true,
      },
    ],
  };

  return <ReactECharts option={option} style={{ width: "100%", height: "270px" }} notMerge={false} />;
};

const RainfallChart = ({ data }: { data: WeatherRecord[] }) => {
  const dates = data.map((d) => formatDateLabel(d.date));
  const dailyRain = data.map((d) => d.rainfallTot ?? 0);

  const accumulation: number[] = [];
  let cum = 0;
  for (const r of dailyRain) {
    cum += r;
    accumulation.push(Number(cum.toFixed(2)));
  }

  const option = {
    tooltip: {
      trigger: "axis",
      formatter: (params: any[]) => {
        if (!params?.length) return "";
        const date = params[0].axisValue;
        let html = `<div style="font-weight:600;margin-bottom:4px;font-size:11px">${date}</div>`;
        params.forEach((p: any) => {
          html += `<div style="display:flex;align-items:center;gap:6px;margin:2px 0">`;
          html += `<span style="display:inline-block;width:8px;height:8px;border-radius:${
            p.seriesType === "bar" ? "2px" : "50%"
          };background:${p.color}"></span>`;
          html += `<span>${p.seriesName}: <b>${p.value != null ? Number(p.value).toFixed(2) : "0"} mm</b></span></div>`;
        });
        return html;
      },
    },
    legend: { data: ["Hujan Harian", "Akumulasi"], top: 0, textStyle: { fontSize: 11 } },
    grid: { left: "3%", right: "8%", bottom: "30px", top: "40px", containLabel: true },
    xAxis: { type: "category", data: dates, splitLine: { show: false }, axisLabel: { fontSize: 10 } },
    yAxis: [
      { type: "value", name: "Harian (mm)", splitLine: { lineStyle: { color: "#f3f4f6" } }, axisLabel: { fontSize: 10 } },
      { type: "value", name: "Akum. (mm)", position: "right", splitLine: { show: false }, axisLabel: { fontSize: 10 } },
    ],
    dataZoom: [
      { type: "inside", start: 0, end: 100 },
      { type: "slider", start: 0, end: 100, height: 16, bottom: 4 },
    ],
    series: [
      {
        name: "Hujan Harian",
        type: "bar",
        yAxisIndex: 0,
        data: dailyRain,
        itemStyle: { color: "#0ea5e9", borderRadius: [3, 3, 0, 0] },
      },
      {
        name: "Akumulasi",
        type: "line",
        yAxisIndex: 1,
        data: accumulation,
        smooth: true,
        showSymbol: false,
        lineStyle: { color: "#7c3aed", width: 2 },
        itemStyle: { color: "#7c3aed" },
        areaStyle: { color: "rgba(124,58,237,0.08)" },
      },
    ],
  };

  return <ReactECharts option={option} style={{ width: "100%", height: "270px" }} notMerge={false} />;
};

interface LaporanBulananProps {
  sensorId: string;
  sensorName: string;
  displayName: string;
  lat?: number;
  lng?: number;
}

const MONTH_OPTIONS = [
  { value: 1, label: "Januari" },
  { value: 2, label: "Februari" },
  { value: 3, label: "Maret" },
  { value: 4, label: "April" },
  { value: 5, label: "Mei" },
  { value: 6, label: "Juni" },
  { value: 7, label: "Juli" },
  { value: 8, label: "Agustus" },
  { value: 9, label: "September" },
  { value: 10, label: "Oktober" },
  { value: 11, label: "November" },
  { value: 12, label: "Desember" },
];

type BulananViewMode = "web" | "social" | "print";

export default function LaporanBulanan({
  sensorId,
  sensorName,
  displayName,
  lat = -7.67,
  lng = 109.65,
}: LaporanBulananProps) {
  const { toast } = useToast();

  const now = new Date();
  const [selectedMonth, setSelectedMonth] = useState<number>(() => now.getMonth() + 1);
  const [selectedYear, setSelectedYear] = useState<number>(() => now.getFullYear());
  const [observationMode, setObservationMode] = useState<"utc" | "calendar">("utc");
  const [viewMode, setViewMode] = useState<BulananViewMode>("web");

  const [loading, setLoading] = useState(false);
  const [rawSensorData, setRawSensorData] = useState<SensorDate[]>([]);
  const [rawWeatherData, setRawWeatherData] = useState<WeatherRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [offscreenExportKind, setOffscreenExportKind] = useState<"social" | "a4" | null>(null);

  // --- Imputation State ---
  const [enableImputation, setEnableImputation] = useState<boolean>(true);
  const [era5Data, setEra5Data] = useState<any | null>(null);
  const [loadingEra5, setLoadingEra5] = useState<boolean>(false);

  // --- ERA5 Calibration & Correction State ---
  const [offsets, setOffsets] = useState<CorrectionOffsets>({
    tempOffset: 0,
    humOffset: 0,
    pressOffset: 0,
    enabled: false,
  });

  const daysInMonth = useMemo(() => new Date(selectedYear, selectedMonth, 0).getDate(), [selectedYear, selectedMonth]);
  const monthLabel = useMemo(
    () => MONTH_OPTIONS.find((m) => m.value === selectedMonth)?.label || "Bulan",
    [selectedMonth]
  );

  const startDateStr = useMemo(
    () => `${selectedYear}-${String(selectedMonth).padStart(2, "0")}-01`,
    [selectedYear, selectedMonth]
  );
  const endDateStr = useMemo(
    () => `${selectedYear}-${String(selectedMonth).padStart(2, "0")}-${String(daysInMonth).padStart(2, "0")}`,
    [selectedYear, selectedMonth, daysInMonth]
  );

  const yearsList = useMemo(() => {
    const curr = new Date().getFullYear();
    const arr: number[] = [];
    for (let y = curr; y >= 2020; y--) arr.push(y);
    return arr;
  }, []);

  // Merge AWS observed records with ERA5 imputation (without offsetting ERA5 values)
  const { imputedRecords, imputationSummary } = useMemo(() => {
    const res = imputeMonthlyWeatherRecords(rawWeatherData, era5Data, selectedYear, selectedMonth, enableImputation);
    return {
      imputedRecords: res.records,
      imputationSummary: res.summary,
    };
  }, [rawWeatherData, era5Data, selectedYear, selectedMonth, enableImputation]);

  // Apply calibration offsets ONCE and ONLY to non-imputed AWS records
  const weatherData = useMemo(
    () => applyCorrectionToDailyRecords(imputedRecords, offsets),
    [imputedRecords, offsets]
  );

  const stats = useMemo(() => calculatePeriodStats(weatherData, rawSensorData), [weatherData, rawSensorData]);
  const quality = useMemo(() => calculateDataQuality(rawSensorData, daysInMonth), [rawSensorData, daysInMonth]);

  // Bug #3 fix: compute monthly extremes + occurrence dates directly from final calibrated/imputed weatherData
  const monthlyExtremes = useMemo(() => {
    if (weatherData.length === 0) return null;
    const findMax = (pick: (d: WeatherRecord) => number) => {
      let best = weatherData[0];
      let bestVal = pick(best);
      for (const d of weatherData) {
        const v = pick(d);
        if (Number.isFinite(v) && v > bestVal) {
          best = d;
          bestVal = v;
        }
      }
      return { value: bestVal, date: formatDateLabel(best.date) };
    };
    const findMin = (pick: (d: WeatherRecord) => number) => {
      let best = weatherData[0];
      let bestVal = pick(best);
      for (const d of weatherData) {
        const v = pick(d);
        if (Number.isFinite(v) && v < bestVal) {
          best = d;
          bestVal = v;
        }
      }
      return { value: bestVal, date: formatDateLabel(best.date) };
    };

    return {
      maxTemp: findMax((d) => d.temperatureMax),
      minTemp: findMin((d) => d.temperatureMin),
      maxHum: findMax((d) => d.humidityMax),
      minHum: findMin((d) => d.humidityMin),
      maxPres: findMax((d) => d.pressureMax),
      minPres: findMin((d) => d.pressureMin),
      maxRain: findMax((d) => d.rainfallTot || 0),
    };
  }, [weatherData]);

  // Dasarian I–III breakdown for Official A4 Page 1
  const dasarianBreakdown = useMemo(() => {
    const groups = [
      { label: "Dasarian I (1–10)", start: 1, end: 10 },
      { label: "Dasarian II (11–20)", start: 11, end: 20 },
      { label: `Dasarian III (21–${daysInMonth})`, start: 21, end: daysInMonth },
    ];
    return groups.map((g) => {
      const rows = weatherData.filter((r) => {
        const dayNum = Number(r.date.split("-")[2]);
        return dayNum >= g.start && dayNum <= g.end;
      });
      if (rows.length === 0) {
        return {
          label: g.label,
          days: 0,
          tempAvg: null as number | null,
          tempMax: null as number | null,
          tempMin: null as number | null,
          humAvg: null as number | null,
          presAvg: null as number | null,
          rainTot: 0,
          rainDays: 0,
        };
      }
      const avg = (arr: number[]) => arr.reduce((a, b) => a + b, 0) / arr.length;
      const rainTot = rows.reduce((a, b) => a + (b.rainfallTot || 0), 0);
      return {
        label: g.label,
        days: rows.length,
        tempAvg: avg(rows.map((r) => r.temperatureAvg)),
        tempMax: Math.max(...rows.map((r) => r.temperatureMax)),
        tempMin: Math.min(...rows.map((r) => r.temperatureMin)),
        humAvg: avg(rows.map((r) => r.humidityAvg)),
        presAvg: avg(rows.map((r) => r.pressureAvg)),
        rainTot,
        rainDays: rows.filter((r) => (r.rainfallTot || 0) >= 0.5).length,
      };
    });
  }, [weatherData, daysInMonth]);

  const advancedStats = useMemo(() => {
    if (weatherData.length === 0) return null;
    const temps = weatherData.map((d) => d.temperatureAvg).filter((v): v is number => v != null && !isNaN(v));
    const hums = weatherData.map((d) => d.humidityAvg).filter((v): v is number => v != null && !isNaN(v));
    const presses = weatherData.map((d) => d.pressureAvg).filter((v): v is number => v != null && !isNaN(v));
    const rains = weatherData.map((d) => d.rainfallTot || 0);

    const calcStd = (arr: number[]) => {
      if (arr.length <= 1) return 0;
      const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
      const variance = arr.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / (arr.length - 1);
      return Math.sqrt(variance);
    };

    const diurnalRanges = weatherData
      .map((d) => (d.temperatureMax != null && d.temperatureMin != null ? d.temperatureMax - d.temperatureMin : null))
      .filter((v): v is number => v != null);

    const avgDiurnalRange =
      diurnalRanges.length > 0 ? diurnalRanges.reduce((a, b) => a + b, 0) / diurnalRanges.length : 0;
    const maxDiurnalRange = diurnalRanges.length > 0 ? Math.max(...diurnalRanges) : 0;

    return {
      stdTemp: Number(calcStd(temps).toFixed(2)),
      stdHum: Number(calcStd(hums).toFixed(2)),
      stdPress: Number(calcStd(presses).toFixed(2)),
      avgDiurnalRange: Number(avgDiurnalRange.toFixed(1)),
      maxDiurnalRange: Number(maxDiurnalRange.toFixed(1)),
      dryDays: rains.filter((r) => r < 1.0).length,
      lightRainDays: rains.filter((r) => r >= 1.0 && r <= 20.0).length,
      moderateRainDays: rains.filter((r) => r > 20.0 && r <= 50.0).length,
      heavyRainDays: rains.filter((r) => r > 50.0).length,
      maxDailyRain: rains.length > 0 ? Number(Math.max(...rains).toFixed(1)) : 0,
    };
  }, [weatherData]);

  const publicationCaption = useMemo(() => {
    if (weatherData.length === 0) return "";
    const modeTag = observationMode === "utc" ? "UTC" : "WIB";
    const headerTitle = `LAPORAN CUACA BULANAN (${monthLabel.toUpperCase()} ${selectedYear} • ${modeTag})`;

    const rainTot = (stats.totalRain || 0).toFixed(1);
    const rainDays = stats.rainyDays || 0;
    const rainDesc = stats.totalRain === 0 ? "Tidak ada hujan" : `${rainDays} hari hujan`;

    const tempAvg = stats.avgTemp != null ? `${stats.avgTemp.toFixed(1)}°C` : "—";
    const tempMax = monthlyExtremes ? `${monthlyExtremes.maxTemp.value.toFixed(1)}°C` : "—";
    const tempMin = monthlyExtremes ? `${monthlyExtremes.minTemp.value.toFixed(1)}°C` : "—";

    const humAvg = stats.avgHum != null ? `${Math.round(stats.avgHum)}%` : "—";
    const humMin = monthlyExtremes ? `${Math.round(monthlyExtremes.minHum.value)}%` : "—";
    const humMax = monthlyExtremes ? `${Math.round(monthlyExtremes.maxHum.value)}%` : "—";

    const pressMin = monthlyExtremes ? monthlyExtremes.minPres.value.toFixed(1) : "—";
    const pressMax = monthlyExtremes ? monthlyExtremes.maxPres.value.toFixed(1) : "—";

    let provenanceNote = "";
    if (imputationSummary.imputedDays > 0) {
      provenanceNote = `\n(Integritas Data: ${imputationSummary.observedDays} hari AWS + ${imputationSummary.imputedDays} hari terimputasi ERA5-Land)`;
    }

    return `${headerTitle}
Curah Hujan: ${rainTot} mm (${rainDesc})
Suhu Udara Rata-Rata: ${tempAvg} (Min: ${tempMin}, Maks: ${tempMax})
Kelembapan Udara Rata-Rata: ${humAvg} (Min: ${humMin}, Maks: ${humMax})
Tekanan Udara Rata-Rata: ${pressMin} - ${pressMax} hPa${provenanceNote}`;
  }, [weatherData, observationMode, monthLabel, selectedYear, stats, monthlyExtremes, imputationSummary]);

  const waitNextPaint = () =>
    new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 60)));
    });

  // Export Poster Medsos (PNG / JPG) — uses preserved 1-sheet social design
  const handleExportSocial = useCallback(
    async (formatType: "png" | "jpg") => {
      if (weatherData.length === 0) return;
      setIsExporting(true);
      toast({ title: "Memproses Poster Medsos...", description: "Merender gambar ringkasan bulanan." });

      const needOffscreen = viewMode !== "social";
      const targetId = needOffscreen ? "bulanan-social-offscreen" : "bulanan-social-area";

      try {
        if (needOffscreen) {
          setOffscreenExportKind("social");
          await waitNextPaint();
        }

        const canvas = await generateCanvasFromDOM(targetId);
        if (!canvas) throw new Error("Gagal merender poster media sosial.");

        const modeSuffix = observationMode === "utc" ? "UTC" : "WIB";
        const filename = `Poster_Bulanan_${sensorName.replace(/\s+/g, "_")}_${selectedYear}_${String(
          selectedMonth
        ).padStart(2, "0")}_${modeSuffix}`;

        if (formatType === "png") exportAsPNG(canvas, filename);
        else exportAsJPEG(canvas, filename);

        toast({ title: "Berhasil", description: `Poster Medsos berhasil diunduh (${formatType.toUpperCase()}).` });
      } catch (err: any) {
        toast({
          variant: "destructive",
          title: "Ekspor Gagal",
          description: err?.message || "Gagal membuat gambar poster.",
        });
      } finally {
        setOffscreenExportKind(null);
        setIsExporting(false);
      }
    },
    [weatherData.length, viewMode, observationMode, sensorName, selectedYear, selectedMonth, toast]
  );

  // Export Official 2-Page A4 Document (PDF / Print / PNG A4)
  const handleExportA4 = useCallback(
    async (type: "pdf" | "print" | "png") => {
      if (weatherData.length === 0) return;
      setIsExporting(true);
      toast({ title: "Memproses Dokumen A4 (2 Halaman)...", description: "Menyiapkan berkas cetak resmi A4." });

      const needOffscreen = viewMode !== "print";
      const containerId = needOffscreen ? "bulanan-a4-offscreen" : "bulanan-a4-area";

      try {
        if (needOffscreen) {
          setOffscreenExportKind("a4");
          await waitNextPaint();
        }

        const canvases = await generatePageCanvasesFromDOM(containerId);
        if (canvases.length === 0) throw new Error("Gagal merender halaman cetak A4.");

        const modeSuffix = observationMode === "utc" ? "UTC" : "WIB";
        const filename = `Laporan_Bulanan_A4_${sensorName.replace(/\s+/g, "_")}_${selectedYear}_${String(
          selectedMonth
        ).padStart(2, "0")}_${modeSuffix}`;

        if (type === "pdf") {
          exportAsPDF(canvases, filename, "portrait");
          toast({ title: "Berhasil", description: "Dokumen PDF A4 (2 halaman) berhasil diunduh." });
        } else if (type === "print") {
          printCanvases(canvases, "portrait");
          toast({ title: "Siap Cetak", description: "Membuka dialog cetak dokumen A4 (2 halaman)." });
        } else {
          const stitched = stitchCanvasesVertically(canvases);
          if (stitched) exportAsPNG(stitched, filename);
          toast({ title: "Berhasil", description: "Gambar dokumen A4 berhasil diunduh (PNG)." });
        }
      } catch (err: any) {
        toast({
          variant: "destructive",
          title: "Ekspor Gagal",
          description: err?.message || "Gagal mengekspor dokumen A4.",
        });
      } finally {
        setOffscreenExportKind(null);
        setIsExporting(false);
      }
    },
    [weatherData.length, viewMode, observationMode, sensorName, selectedYear, selectedMonth, toast]
  );

  const fetchEra5Data = async (sDate: string, eDate: string) => {
    setLoadingEra5(true);
    try {
      const url = `/api/reanalysis/data?latitude=${lat}&longitude=${lng}&startDate=${sDate}&endDate=${eDate}&model=auto`;
      const res = await fetch(url);
      if (res.ok) {
        const json = await res.json();
        setEra5Data(json);
      }
    } catch (e) {
      console.warn("Gagal menarik data reanalisis ERA5-Land untuk imputasi bulanan:", e);
    } finally {
      setLoadingEra5(false);
    }
  };

  const generateReport = async () => {
    if (!sensorId) {
      toast({ title: "Peringatan", description: "Silakan pilih sensor terlebih dahulu", variant: "destructive" });
      return;
    }

    setLoading(true);
    setError(null);
    try {
      let startMs: number;
      let endMs: number;

      if (observationMode === "utc") {
        startMs = Date.UTC(selectedYear, selectedMonth - 1, 1, 0, 0, 0, 0);
        endMs = Date.UTC(selectedYear, selectedMonth, 0, 23, 59, 59, 999);
      } else {
        startMs = new Date(selectedYear, selectedMonth - 1, 1, 0, 0, 0, 0).getTime();
        endMs = new Date(selectedYear, selectedMonth, 0, 23, 59, 59, 999).getTime();
      }

      const raw = await fetchSensorDataByDateRange(sensorId, startMs, endMs, true, false, "hourly");

      if (!raw || raw.length === 0) {
        setRawSensorData([]);
        setRawWeatherData([]);
      } else {
        setRawSensorData(raw);
        const records = observationMode === "utc" ? aggregateDailyUTC(raw) : aggregateDaily(raw);
        records.sort((a, b) => a.date.localeCompare(b.date));
        setRawWeatherData(records);
      }

      await fetchEra5Data(startDateStr, endDateStr);
    } catch (err: any) {
      console.error(err);
      setError("Gagal menarik data dari server.");
      toast({ title: "Error", description: err.message || "Gagal menarik data dari server", variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadCSV = () => {
    if (weatherData.length === 0) return;
    const modeSuffix = observationMode === "utc" ? "UTC" : "WIB";
    exportToCSV(
      weatherData,
      `Laporan_Bulanan_${sensorName.replace(/\s+/g, "_")}_${selectedYear}_${String(selectedMonth).padStart(
        2,
        "0"
      )}_${modeSuffix}`
    );
  };

  const handlePrevMonth = () => {
    if (selectedMonth === 1) {
      setSelectedMonth(12);
      setSelectedYear((y) => y - 1);
    } else {
      setSelectedMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (selectedMonth === 12) {
      setSelectedMonth(1);
      setSelectedYear((y) => y + 1);
    } else {
      setSelectedMonth((m) => m + 1);
    }
  };

  const handleCurrentMonth = () => {
    const d = new Date();
    setSelectedMonth(d.getMonth() + 1);
    setSelectedYear(d.getFullYear());
  };

  useEffect(() => {
    if (sensorId) {
      generateReport();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sensorId, selectedMonth, selectedYear, observationMode]);

  const dataSourceFooter =
    imputationSummary.imputedDays > 0
      ? `AWS MeteoSense (${sensorName}) & Imputasi ${imputationSummary.sourceModel}`
      : `Stasiun Cuaca Otomatis (AWS) MeteoSense (${sensorName})`;

  const dayLabelsShort = useMemo(() => weatherData.map((d) => formatDayOnly(d.date)), [weatherData]);

  // --- REUSABLE RENDERER: PRESERVED 1-SHEET SOCIAL POSTER (DARK-MODE SAFE, NO DATAZOOM) ---
  const renderSocialPoster = (elementId: string) => (
    <PrintLayout
      id={elementId}
      title="Laporan Cuaca Bulanan"
      sensorName={sensorName}
      generatedBy={displayName}
      periodLabel={`Bulan ${monthLabel} ${selectedYear} (1 – ${daysInMonth} ${monthLabel} ${selectedYear} • ${
        observationMode === "utc" ? "UTC Sinoptik" : "WIB Lokal"
      })`}
      orientation="portrait"
      dataSource={dataSourceFooter}
    >
      <div className="space-y-5 mt-2">
        {/* 3 Ringkasan Kartu: Suhu / Kelembapan / Curah Hujan */}
        <div className="grid grid-cols-3 gap-3.5">
          <div className="p-3.5 bg-orange-50/80 border border-orange-200 rounded-xl">
            <div className="text-[10.5px] font-bold uppercase tracking-wide text-orange-800 flex items-center gap-1.5 mb-1">
              <Thermometer className="w-3.5 h-3.5 text-orange-600" /> Suhu Udara
            </div>
            <div className="text-2xl font-black text-orange-950 font-mono">
              {stats.avgTemp}
              <span className="text-xs font-sans font-normal text-orange-700"> °C rerata</span>
            </div>
            <div className="flex justify-between text-[11px] text-slate-600 mt-1.5 pt-1.5 border-t border-orange-200/70">
              <span>
                Maks: <strong className="text-red-600 font-mono">{monthlyExtremes?.maxTemp.value.toFixed(1) ?? "—"}°C</strong>
              </span>
              <span>
                Min: <strong className="text-blue-600 font-mono">{monthlyExtremes?.minTemp.value.toFixed(1) ?? "—"}°C</strong>
              </span>
            </div>
          </div>

          <div className="p-3.5 bg-sky-50/80 border border-sky-200 rounded-xl">
            <div className="text-[10.5px] font-bold uppercase tracking-wide text-sky-800 flex items-center gap-1.5 mb-1">
              <Droplets className="w-3.5 h-3.5 text-sky-600" /> Kelembapan
            </div>
            <div className="text-2xl font-black text-sky-950 font-mono">
              {stats.avgHum != null ? Math.round(stats.avgHum) : "—"}
              <span className="text-xs font-sans font-normal text-sky-700"> % rerata</span>
            </div>
            <div className="flex justify-between text-[11px] text-slate-600 mt-1.5 pt-1.5 border-t border-sky-200/70">
              <span>
                Maks:{" "}
                <strong className="text-cyan-700 font-mono">
                  {monthlyExtremes ? Math.round(monthlyExtremes.maxHum.value) : "—"}%
                </strong>
              </span>
              <span>
                Min:{" "}
                <strong className="text-indigo-700 font-mono">
                  {monthlyExtremes ? Math.round(monthlyExtremes.minHum.value) : "—"}%
                </strong>
              </span>
            </div>
          </div>

          <div className="p-3.5 bg-violet-50/80 border border-violet-200 rounded-xl">
            <div className="text-[10.5px] font-bold uppercase tracking-wide text-violet-800 flex items-center gap-1.5 mb-1">
              <CloudRain className="w-3.5 h-3.5 text-violet-600" /> Curah Hujan
            </div>
            <div className="text-2xl font-black text-violet-800 font-mono">
              {stats.totalRain.toFixed(1)}
              <span className="text-xs font-sans font-normal text-violet-700"> mm total</span>
            </div>
            <div className="flex justify-between text-[11px] text-slate-600 mt-1.5 pt-1.5 border-t border-violet-200/70">
              <span>
                Hari Hujan: <strong className="text-sky-700 font-mono">{stats.rainyDays}</strong>
              </span>
              <span>
                Maks: <strong className="text-slate-800 font-mono">{advancedStats?.maxDailyRain ?? 0} mm</strong>
              </span>
            </div>
          </div>
        </div>

        {/* Grafik Suhu & Kelembapan (Berdampingan — SVG statis tanpa dataZoom) */}
        <div className="grid grid-cols-2 gap-4">
          <PrintLineChart
            title="Tren Suhu Udara — Maks / Rerata / Min"
            unit="°C"
            labels={dayLabelsShort}
            series={[
              { name: "Maks", color: "#ef4444", values: weatherData.map((d) => d.temperatureMax), strokeWidth: 1.6 },
              { name: "Rerata", color: "#f59e0b", values: weatherData.map((d) => d.temperatureAvg), strokeWidth: 2.2 },
              { name: "Min", color: "#3b82f6", values: weatherData.map((d) => d.temperatureMin), strokeWidth: 1.6 },
            ]}
            width={445}
            height={235}
            accentBg="#fff7ed"
            accentTitle="#9a3412"
          />

          <PrintLineChart
            title="Tren Kelembapan — Maks / Rerata / Min"
            unit="%"
            labels={dayLabelsShort}
            series={[
              { name: "Maks", color: "#06b6d4", values: weatherData.map((d) => d.humidityMax), strokeWidth: 1.6 },
              { name: "Rerata", color: "#0ea5e9", values: weatherData.map((d) => d.humidityAvg), strokeWidth: 2.2 },
              { name: "Min", color: "#6366f1", values: weatherData.map((d) => d.humidityMin), strokeWidth: 1.6 },
            ]}
            width={445}
            height={235}
            yMinOverride={Math.max(0, Math.floor((monthlyExtremes?.minHum.value ?? 20) / 10) * 10 - 5)}
            yMaxOverride={100}
            accentBg="#f0f9ff"
            accentTitle="#075985"
            decimals={0}
          />
        </div>

        {/* Grafik Curah Hujan Harian & Akumulasi Bulanan */}
        <PrintRainBarChart
          title="Curah Hujan Harian & Akumulasi Bulanan"
          labels={dayLabelsShort}
          values={weatherData.map((d) => d.rainfallTot || 0)}
          showCumulative
          width={910}
          height={255}
          accentBg="#f5f3ff"
          accentTitle="#5b21b6"
        />

        {/* Catatan Kaki Provenansi & Integritas Data */}
        {imputationSummary.imputedDays > 0 && (
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-[10.5px] text-slate-600">
            <div className="font-bold text-slate-800 mb-0.5">Catatan Provenansi & Integritas Data:</div>
            <p>
              Sebanyak {imputationSummary.imputedDays} hari data pada periode ini (
              {imputationSummary.imputedDates.slice(0, 10).join(", ")}
              {imputationSummary.imputedDates.length > 10 ? "..." : ""}) merupakan estimasi imputasi reanalisis
              atmosferik ({imputationSummary.sourceModel}) untuk mengisi celah telemetri sensor AWS.
            </p>
          </div>
        )}
      </div>
    </PrintLayout>
  );

  // --- REUSABLE RENDERER: NEW OFFICIAL 2-PAGE A4 PORTRAIT DOCUMENT ---
  const renderOfficialA4Pages = (containerId: string) => (
    <div id={containerId} className="flex flex-col gap-6">
      {/* === HALAMAN 1 DARI 2: IKHTISAR, DASARIAN I–III & 3 GRAFIK === */}
      <PrintSheetPage orientation="portrait">
        <div className="flex flex-col gap-3 flex-1">
          <PrintOfficialHeader
            title="Laporan Ringkasan Cuaca Bulanan"
            subtitle={`Stasiun ${sensorName} • Bulan ${monthLabel} ${selectedYear}`}
            periodLabel={`1 – ${daysInMonth} ${monthLabel} ${selectedYear}`}
            statusLabel={
              offsets.enabled
                ? "Terkalibrasi ERA5"
                : imputationSummary.imputedDays > 0
                ? "AWS + Imputasi"
                : "Observasi AWS"
            }
            generatedBy={displayName}
            compact
          />

          <PrintMetaGrid
            columns={4}
            items={[
              { label: "Stasiun & ID", value: `${sensorName} (${sensorId})` },
              { label: "Koordinat", value: `${lat.toFixed(4)}°, ${lng.toFixed(4)}°`, mono: true },
              {
                label: "Standar Waktu",
                value: observationMode === "utc" ? "UTC Sinoptik (00–24Z)" : "Kalender Lokal (WIB)",
                mono: true,
              },
              {
                label: "Integritas Data",
                value: `${imputationSummary.observedDays} AWS + ${imputationSummary.imputedDays} Imp. (${imputationSummary.completenessFinalPercent}%)`,
                mono: true,
                highlight: true,
              },
            ]}
          />

          {/* 1. Matriks Statistik & Ekstrem Bertanggal */}
          <PrintSectionTitle
            title="1. Matriks Statistik & Ekstrem Meteorologi Bulanan"
            rightText={`${weatherData.length} dari ${daysInMonth} hari terliput`}
            accentColor="#0f172a"
          />

          <div className="border border-slate-200 rounded-lg overflow-hidden bg-white">
            <table className="w-full text-[10.5px] border-collapse">
              <thead className="bg-slate-800 text-white">
                <tr>
                  <th className="px-2.5 py-1.5 text-left font-bold">Parameter Meteorologi</th>
                  <th className="px-2.5 py-1.5 text-right font-bold">Rerata / Total</th>
                  <th className="px-2.5 py-1.5 text-right font-bold">Ekstrem Maksimum</th>
                  <th className="px-2.5 py-1.5 text-right font-bold">Ekstrem Minimum</th>
                  <th className="px-2.5 py-1.5 text-left font-bold">Variabilitas / Catatan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                <tr>
                  <td className="px-2.5 py-1.5 font-bold text-slate-800">Suhu Udara (°C)</td>
                  <td className="px-2.5 py-1.5 text-right font-mono font-bold text-orange-700">
                    {stats.avgTemp.toFixed(1)} °C
                  </td>
                  <td className="px-2.5 py-1.5 text-right font-mono text-red-600 font-semibold">
                    {monthlyExtremes ? `${monthlyExtremes.maxTemp.value.toFixed(1)} °C (${monthlyExtremes.maxTemp.date})` : "—"}
                  </td>
                  <td className="px-2.5 py-1.5 text-right font-mono text-blue-600 font-semibold">
                    {monthlyExtremes ? `${monthlyExtremes.minTemp.value.toFixed(1)} °C (${monthlyExtremes.minTemp.date})` : "—"}
                  </td>
                  <td className="px-2.5 py-1.5 text-slate-600 font-mono text-[10px]">
                    σ = {advancedStats?.stdTemp ?? 0}°C • Diurnal {advancedStats?.avgDiurnalRange ?? 0}°C
                  </td>
                </tr>
                <tr className="bg-slate-50/70">
                  <td className="px-2.5 py-1.5 font-bold text-slate-800">Kelembapan Relatif (%)</td>
                  <td className="px-2.5 py-1.5 text-right font-mono font-bold text-sky-700">
                    {Math.round(stats.avgHum)} %
                  </td>
                  <td className="px-2.5 py-1.5 text-right font-mono text-cyan-700 font-semibold">
                    {monthlyExtremes ? `${Math.round(monthlyExtremes.maxHum.value)} % (${monthlyExtremes.maxHum.date})` : "—"}
                  </td>
                  <td className="px-2.5 py-1.5 text-right font-mono text-indigo-700 font-semibold">
                    {monthlyExtremes ? `${Math.round(monthlyExtremes.minHum.value)} % (${monthlyExtremes.minHum.date})` : "—"}
                  </td>
                  <td className="px-2.5 py-1.5 text-slate-600 font-mono text-[10px]">
                    σ = {advancedStats?.stdHum ?? 0}%
                  </td>
                </tr>
                <tr>
                  <td className="px-2.5 py-1.5 font-bold text-slate-800">Tekanan Barometrik (hPa)</td>
                  <td className="px-2.5 py-1.5 text-right font-mono font-bold text-violet-700">
                    {stats.avgPres.toFixed(1)} hPa
                  </td>
                  <td className="px-2.5 py-1.5 text-right font-mono text-slate-700 font-semibold">
                    {monthlyExtremes ? `${monthlyExtremes.maxPres.value.toFixed(1)} hPa (${monthlyExtremes.maxPres.date})` : "—"}
                  </td>
                  <td className="px-2.5 py-1.5 text-right font-mono text-slate-700 font-semibold">
                    {monthlyExtremes ? `${monthlyExtremes.minPres.value.toFixed(1)} hPa (${monthlyExtremes.minPres.date})` : "—"}
                  </td>
                  <td className="px-2.5 py-1.5 text-slate-600 font-mono text-[10px]">
                    σ = {advancedStats?.stdPress ?? 0} hPa
                  </td>
                </tr>
                <tr className="bg-slate-50/70">
                  <td className="px-2.5 py-1.5 font-bold text-slate-800">Curah Hujan (mm)</td>
                  <td className="px-2.5 py-1.5 text-right font-mono font-bold text-blue-700">
                    {stats.totalRain.toFixed(1)} mm
                  </td>
                  <td className="px-2.5 py-1.5 text-right font-mono text-sky-700 font-semibold">
                    {monthlyExtremes ? `${monthlyExtremes.maxRain.value.toFixed(1)} mm (${monthlyExtremes.maxRain.date})` : "—"}
                  </td>
                  <td className="px-2.5 py-1.5 text-right font-mono text-slate-500">0.0 mm</td>
                  <td className="px-2.5 py-1.5 text-slate-600 font-mono text-[10px]">
                    {stats.rainyDays} hr hujan • {advancedStats?.dryDays ?? 0} hr kering
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* 2. Rekapitulasi Dasarian I–III */}
          <PrintSectionTitle
            title="2. Rekapitulasi Per Dasarian (Dasarian I – III)"
            rightText="Ringkasan periode 10-harian"
            accentColor="#2563eb"
          />

          <div className="border border-slate-200 rounded-lg overflow-hidden bg-white">
            <table className="w-full text-[10.5px] border-collapse">
              <thead className="bg-slate-100 text-slate-700">
                <tr>
                  <th className="px-2.5 py-1.5 text-left font-bold border-b border-r border-slate-200">Periode Dasarian</th>
                  <th className="px-2 py-1.5 text-center font-bold border-b border-r border-slate-200">Hari</th>
                  <th className="px-2 py-1.5 text-center font-bold border-b border-r border-slate-200">Suhu Rerata</th>
                  <th className="px-2 py-1.5 text-center font-bold border-b border-r border-slate-200">Suhu Min–Maks</th>
                  <th className="px-2 py-1.5 text-center font-bold border-b border-r border-slate-200">RH Rerata</th>
                  <th className="px-2 py-1.5 text-center font-bold border-b border-r border-slate-200">Tekanan</th>
                  <th className="px-2 py-1.5 text-right font-bold border-b border-r border-slate-200">Total Hujan</th>
                  <th className="px-2 py-1.5 text-center font-bold border-b border-slate-200">Hari Hujan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 font-mono">
                {dasarianBreakdown.map((das, idx) => (
                  <tr key={das.label} className={idx % 2 === 1 ? "bg-slate-50/70" : "bg-white"}>
                    <td className="px-2.5 py-1.5 font-sans font-bold text-slate-800 border-r border-slate-100">
                      {das.label}
                    </td>
                    <td className="px-2 py-1.5 text-center text-slate-600 border-r border-slate-100">{das.days}</td>
                    <td className="px-2 py-1.5 text-center font-bold text-orange-700 border-r border-slate-100">
                      {das.tempAvg != null ? `${das.tempAvg.toFixed(1)} °C` : "—"}
                    </td>
                    <td className="px-2 py-1.5 text-center text-slate-700 border-r border-slate-100">
                      {das.tempMin != null && das.tempMax != null
                        ? `${das.tempMin.toFixed(1)} – ${das.tempMax.toFixed(1)} °C`
                        : "—"}
                    </td>
                    <td className="px-2 py-1.5 text-center text-sky-700 border-r border-slate-100">
                      {das.humAvg != null ? `${Math.round(das.humAvg)} %` : "—"}
                    </td>
                    <td className="px-2 py-1.5 text-center text-violet-700 border-r border-slate-100">
                      {das.presAvg != null ? `${das.presAvg.toFixed(1)} hPa` : "—"}
                    </td>
                    <td className="px-2 py-1.5 text-right font-bold text-blue-700 border-r border-slate-100">
                      {das.rainTot.toFixed(1)} mm
                    </td>
                    <td className="px-2 py-1.5 text-center text-slate-700">{das.rainDays} hr</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* 3. Grafik Tren Meteorologi Bulanan */}
          <PrintSectionTitle
            title="3. Grafik Tren Meteorologi Bulanan"
            rightText="Visualisasi statis bebas scrollbar"
            accentColor="#0284c7"
          />

          <div className="grid grid-cols-2 gap-3">
            <PrintLineChart
              title="Tren Suhu Udara"
              unit="°C"
              labels={dayLabelsShort}
              series={[
                { name: "Maks", color: "#ef4444", values: weatherData.map((d) => d.temperatureMax), strokeWidth: 1.5 },
                { name: "Rerata", color: "#f59e0b", values: weatherData.map((d) => d.temperatureAvg), strokeWidth: 2.1 },
                { name: "Min", color: "#3b82f6", values: weatherData.map((d) => d.temperatureMin), strokeWidth: 1.5 },
              ]}
              width={450}
              height={195}
              accentBg="#fff7ed"
              accentTitle="#9a3412"
            />
            <PrintLineChart
              title="Tren Kelembapan Relatif"
              unit="%"
              labels={dayLabelsShort}
              series={[
                { name: "Maks", color: "#06b6d4", values: weatherData.map((d) => d.humidityMax), strokeWidth: 1.5 },
                { name: "Rerata", color: "#0ea5e9", values: weatherData.map((d) => d.humidityAvg), strokeWidth: 2.1 },
                { name: "Min", color: "#6366f1", values: weatherData.map((d) => d.humidityMin), strokeWidth: 1.5 },
              ]}
              width={450}
              height={195}
              yMinOverride={Math.max(0, Math.floor((monthlyExtremes?.minHum.value ?? 20) / 10) * 10 - 5)}
              yMaxOverride={100}
              accentBg="#f0f9ff"
              accentTitle="#075985"
              decimals={0}
            />
          </div>

          <PrintRainBarChart
            title="Distribusi Curah Hujan Harian & Kurva Akumulasi Bulanan"
            labels={dayLabelsShort}
            values={weatherData.map((d) => d.rainfallTot || 0)}
            showCumulative
            width={925}
            height={195}
            accentBg="#f5f3ff"
            accentTitle="#5b21b6"
          />
        </div>

        <PrintOfficialFooter dataSource={dataSourceFooter} pageNumber={1} totalPages={2} />
      </PrintSheetPage>

      {/* === HALAMAN 2 DARI 2: TABEL HARIAN 31 HARI PENUH & AUDIT PROVENANSI === */}
      <PrintSheetPage orientation="portrait">
        <div className="flex flex-col gap-3 flex-1">
          <PrintRunningHeader
            title="Laporan Ringkasan Cuaca Bulanan"
            sensorName={sensorName}
            periodLabel={`${monthLabel} ${selectedYear} (${observationMode === "utc" ? "UTC" : "WIB"})`}
            pageNumber={2}
            totalPages={2}
          />

          <PrintSectionTitle
            title={`4. Log Observasi Harian Kalender (${monthLabel} ${selectedYear})`}
            rightText={`${weatherData.length} baris • ${imputationSummary.observedDays} AWS / ${imputationSummary.imputedDays} Imputasi`}
            accentColor="#0f172a"
          />

          <div className="border border-slate-200 rounded-lg overflow-hidden bg-white">
            <table className="w-full text-[9.5px] border-collapse">
              <thead className="bg-slate-800 text-white">
                <tr>
                  <th className="px-2 py-1.5 text-left font-bold border-r border-slate-700" rowSpan={2}>
                    Tanggal
                  </th>
                  <th className="px-1.5 py-1 text-center font-bold border-b border-r border-slate-700" colSpan={3}>
                    Suhu Udara (°C)
                  </th>
                  <th className="px-1.5 py-1 text-center font-bold border-b border-r border-slate-700" colSpan={3}>
                    Kelembapan (%)
                  </th>
                  <th className="px-1.5 py-1 text-center font-bold border-b border-r border-slate-700" colSpan={2}>
                    Tekanan (hPa)
                  </th>
                  <th className="px-2 py-1.5 text-right font-bold border-r border-slate-700" rowSpan={2}>
                    Hujan (mm)
                  </th>
                  <th className="px-2 py-1.5 text-center font-bold" rowSpan={2}>
                    Sumber
                  </th>
                </tr>
                <tr className="bg-slate-700 text-slate-200 text-[9px]">
                  <th className="px-1.5 py-1 text-center border-r border-slate-600">Maks</th>
                  <th className="px-1.5 py-1 text-center border-r border-slate-600">Rerata</th>
                  <th className="px-1.5 py-1 text-center border-r border-slate-600">Min</th>
                  <th className="px-1.5 py-1 text-center border-r border-slate-600">Maks</th>
                  <th className="px-1.5 py-1 text-center border-r border-slate-600">Rerata</th>
                  <th className="px-1.5 py-1 text-center border-r border-slate-600">Min</th>
                  <th className="px-1.5 py-1 text-center border-r border-slate-600">Rerata</th>
                  <th className="px-1.5 py-1 text-center border-r border-slate-600">Min–Maks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono">
                {weatherData.map((d, idx) => (
                  <tr
                    key={d.date}
                    style={{
                      backgroundColor: d.isImputed ? "#fffbeb" : idx % 2 === 1 ? "#f8fafc" : "#ffffff",
                    }}
                  >
                    <td className="px-2 py-[4.5px] font-semibold text-slate-800 border-r border-slate-100 whitespace-nowrap">
                      {d.date}
                    </td>
                    <td className="px-1.5 py-[4.5px] text-center text-red-600 border-r border-slate-100">
                      {d.temperatureMax?.toFixed(1) ?? "—"}
                    </td>
                    <td className="px-1.5 py-[4.5px] text-center font-bold text-slate-900 border-r border-slate-100">
                      {d.temperatureAvg?.toFixed(1) ?? "—"}
                    </td>
                    <td className="px-1.5 py-[4.5px] text-center text-blue-600 border-r border-slate-100">
                      {d.temperatureMin?.toFixed(1) ?? "—"}
                    </td>
                    <td className="px-1.5 py-[4.5px] text-center text-cyan-700 border-r border-slate-100">
                      {d.humidityMax != null ? Math.round(d.humidityMax) : "—"}
                    </td>
                    <td className="px-1.5 py-[4.5px] text-center font-bold text-slate-900 border-r border-slate-100">
                      {d.humidityAvg != null ? Math.round(d.humidityAvg) : "—"}
                    </td>
                    <td className="px-1.5 py-[4.5px] text-center text-indigo-700 border-r border-slate-100">
                      {d.humidityMin != null ? Math.round(d.humidityMin) : "—"}
                    </td>
                    <td className="px-1.5 py-[4.5px] text-center font-semibold text-violet-700 border-r border-slate-100">
                      {d.pressureAvg?.toFixed(1) ?? "—"}
                    </td>
                    <td className="px-1.5 py-[4.5px] text-center text-slate-500 border-r border-slate-100 text-[9px]">
                      {d.pressureMin?.toFixed(1) ?? "—"}–{d.pressureMax?.toFixed(1) ?? "—"}
                    </td>
                    <td
                      className={cn(
                        "px-2 py-[4.5px] text-right border-r border-slate-100",
                        d.rainfallTot > 0 ? "font-bold text-blue-700" : "text-slate-400"
                      )}
                    >
                      {d.rainfallTot?.toFixed(1) ?? "0.0"}
                    </td>
                    <td className="px-2 py-[4.5px] text-center font-sans">
                      {d.isImputed ? (
                        <span className="inline-block px-1.5 py-[0.5px] rounded text-[8.5px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                          ERA5
                        </span>
                      ) : (
                        <span className="inline-block px-1.5 py-[0.5px] rounded text-[8.5px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          AWS
                        </span>
                      )}
                    </td>
                  </tr>
                ))}

                {/* Summary Row: Rerata / Total */}
                <tr className="bg-slate-900 text-white font-bold">
                  <td className="px-2 py-1.5 font-sans uppercase text-[9.5px] border-r border-slate-700">
                    Rerata / Total
                  </td>
                  <td className="px-1.5 py-1.5 text-center text-red-300 border-r border-slate-700">
                    {monthlyExtremes?.maxTemp.value.toFixed(1) ?? "—"}
                  </td>
                  <td className="px-1.5 py-1.5 text-center text-amber-300 border-r border-slate-700">
                    {stats.avgTemp.toFixed(1)}
                  </td>
                  <td className="px-1.5 py-1.5 text-center text-sky-300 border-r border-slate-700">
                    {monthlyExtremes?.minTemp.value.toFixed(1) ?? "—"}
                  </td>
                  <td className="px-1.5 py-1.5 text-center text-cyan-300 border-r border-slate-700">
                    {monthlyExtremes ? Math.round(monthlyExtremes.maxHum.value) : "—"}
                  </td>
                  <td className="px-1.5 py-1.5 text-center text-white border-r border-slate-700">
                    {Math.round(stats.avgHum)}
                  </td>
                  <td className="px-1.5 py-1.5 text-center text-indigo-300 border-r border-slate-700">
                    {monthlyExtremes ? Math.round(monthlyExtremes.minHum.value) : "—"}
                  </td>
                  <td className="px-1.5 py-1.5 text-center text-violet-300 border-r border-slate-700">
                    {stats.avgPres.toFixed(1)}
                  </td>
                  <td className="px-1.5 py-1.5 text-center text-slate-300 border-r border-slate-700 text-[9px]">
                    {monthlyExtremes?.minPres.value.toFixed(1) ?? "—"}–{monthlyExtremes?.maxPres.value.toFixed(1) ?? "—"}
                  </td>
                  <td className="px-2 py-1.5 text-right text-sky-300 border-r border-slate-700">
                    {stats.totalRain.toFixed(1)}
                  </td>
                  <td className="px-2 py-1.5 text-center font-sans text-[9px] text-emerald-300">
                    {stats.rainyDays} hr
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* 5. Audit Provenansi & Kualitas Data */}
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-[10px] text-slate-700 space-y-1">
            <div className="font-extrabold uppercase tracking-wide text-slate-900 text-[10.5px]">
              5. Audit Provenansi & Kualitas Data Bulanan
            </div>
            <div className="grid grid-cols-3 gap-3 pt-0.5">
              <div>
                <span className="text-slate-500 block">Kelengkapan Observasi AWS:</span>
                <strong className="font-mono text-slate-900">
                  {imputationSummary.observedDays}/{imputationSummary.totalDays} hari (
                  {imputationSummary.completenessRawPercent}%) • {quality.actualTotal.toLocaleString("id-ID")} sampel
                </strong>
              </div>
              <div>
                <span className="text-slate-500 block">Status Imputasi Reanalisis:</span>
                <strong className="font-mono text-slate-900">
                  {imputationSummary.imputedDays > 0
                    ? `${imputationSummary.imputedDays} hari diisi (${imputationSummary.completenessFinalPercent}% final)`
                    : "Tidak diperlukan (100% AWS)"}
                </strong>
              </div>
              <div>
                <span className="text-slate-500 block">Status Koreksi Kalibrasi:</span>
                <strong className="font-mono text-slate-900">
                  {offsets.enabled
                    ? `Aktif (T:${offsets.tempOffset >= 0 ? "+" : ""}${offsets.tempOffset}°C, RH:${
                        offsets.humOffset >= 0 ? "+" : ""
                      }${offsets.humOffset}%, P:${offsets.pressOffset >= 0 ? "+" : ""}${offsets.pressOffset}hPa)`
                    : "Observasi Standar (Offset 0)"}
                </strong>
              </div>
            </div>
          </div>
        </div>

        <PrintOfficialFooter dataSource={dataSourceFooter} pageNumber={2} totalPages={2} />
      </PrintSheetPage>
    </div>
  );

  return (
    <div className="space-y-6">
      {/* Control Panel */}
      <Card className="no-print shadow-sm border-slate-200 dark:border-slate-800">
        <CardContent className="p-4 space-y-3.5">
          {/* Baris 1: Judul & Mode Switcher (Full-Width) */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 pb-3 border-b border-slate-100 dark:border-slate-800">
            <label className="text-sm font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-2 whitespace-nowrap">
              <CalendarIcon className="w-4 h-4 text-blue-600 shrink-0" />
              Periode Rekapitulasi Bulanan
            </label>

            <div className="flex flex-wrap items-center gap-2">
              {/* Observation Mode Toggle (UTC default / WIB) */}
              <div className="inline-flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-lg border border-slate-200/80 dark:border-slate-700">
                <Button
                  variant={observationMode === "utc" ? "default" : "ghost"}
                  size="sm"
                  onClick={() => setObservationMode("utc")}
                  className={cn(
                    "h-7 text-xs px-2.5 font-medium whitespace-nowrap",
                    observationMode === "utc" && "bg-white dark:bg-slate-900 text-sky-600 shadow-sm hover:bg-white dark:hover:bg-slate-900"
                  )}
                  title="00:00 – 24:00 UTC (07:00 – 07:00 WIB H+1) Standar Sinoptik UTC"
                >
                  UTC (Sinoptik)
                </Button>
                <Button
                  variant={observationMode === "calendar" ? "default" : "ghost"}
                  size="sm"
                  onClick={() => setObservationMode("calendar")}
                  className={cn(
                    "h-7 text-xs px-2.5 font-medium whitespace-nowrap",
                    observationMode === "calendar" && "bg-white dark:bg-slate-900 text-blue-600 shadow-sm hover:bg-white dark:hover:bg-slate-900"
                  )}
                  title="00:00 – 23:59 WIB (Kalender Lokal)"
                >
                  Localtime (WIB)
                </Button>
              </div>

              {/* 3-Way View Mode Toggle: Web | Poster Medsos | Cetak (A4) */}
              <div className="inline-flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-lg border border-slate-200/80 dark:border-slate-700">
                <Button
                  variant={viewMode === "web" ? "default" : "ghost"}
                  size="sm"
                  onClick={() => setViewMode("web")}
                  className={cn(
                    "h-7 text-xs px-2.5 font-medium whitespace-nowrap",
                    viewMode === "web" && "bg-white dark:bg-slate-900 text-blue-600 shadow-sm hover:bg-white dark:hover:bg-slate-900"
                  )}
                >
                  <LayoutDashboard className="w-3.5 h-3.5 mr-1.5" />
                  Web
                </Button>
                <Button
                  variant={viewMode === "social" ? "default" : "ghost"}
                  size="sm"
                  onClick={() => setViewMode("social")}
                  className={cn(
                    "h-7 text-xs px-2.5 font-medium whitespace-nowrap",
                    viewMode === "social" && "bg-white dark:bg-slate-900 text-emerald-600 shadow-sm hover:bg-white dark:hover:bg-slate-900"
                  )}
                >
                  <Share2 className="w-3.5 h-3.5 mr-1.5" />
                  Poster Medsos
                </Button>
                <Button
                  variant={viewMode === "print" ? "default" : "ghost"}
                  size="sm"
                  onClick={() => setViewMode("print")}
                  className={cn(
                    "h-7 text-xs px-2.5 font-medium whitespace-nowrap",
                    viewMode === "print" && "bg-white dark:bg-slate-900 text-indigo-600 shadow-sm hover:bg-white dark:hover:bg-slate-900"
                  )}
                >
                  <Eye className="w-3.5 h-3.5 mr-1.5" />
                  Cetak (A4)
                </Button>
              </div>
            </div>
          </div>

          {/* Baris 2: Pemilih Bulan/Tahun (Kiri) & Tombol Ekspor (Kanan) — sejajar h-9 */}
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-[140px] sm:w-[155px]">
                <Select value={String(selectedMonth)} onValueChange={(val) => setSelectedMonth(Number(val))}>
                  <SelectTrigger className="h-9 bg-white dark:bg-slate-900 font-medium text-xs sm:text-sm">
                    <SelectValue placeholder="Pilih Bulan" />
                  </SelectTrigger>
                  <SelectContent>
                    {MONTH_OPTIONS.map((m) => (
                      <SelectItem key={m.value} value={String(m.value)}>
                        {m.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="w-[95px] sm:w-[105px]">
                <Select value={String(selectedYear)} onValueChange={(val) => setSelectedYear(Number(val))}>
                  <SelectTrigger className="h-9 bg-white dark:bg-slate-900 font-medium text-xs sm:text-sm">
                    <SelectValue placeholder="Tahun" />
                  </SelectTrigger>
                  <SelectContent>
                    {yearsList.map((y) => (
                      <SelectItem key={y} value={String(y)}>
                        {y}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="inline-flex items-center gap-1">
                <Button variant="outline" size="icon" onClick={handlePrevMonth} title="Bulan Sebelumnya" className="h-9 w-9 shrink-0">
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <Button variant="outline" size="icon" onClick={handleNextMonth} title="Bulan Berikutnya" className="h-9 w-9 shrink-0">
                  <ChevronRight className="h-4 w-4" />
                </Button>
                <Button variant="outline" size="sm" onClick={handleCurrentMonth} className="h-9 text-xs px-3 whitespace-nowrap">
                  Bulan Ini
                </Button>
              </div>

              <Button
                onClick={generateReport}
                disabled={loading}
                className="bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs h-9 px-3.5 whitespace-nowrap"
              >
                {loading ? "Memproses..." : "Muat Laporan"}
              </Button>
            </div>

            {/* Export Buttons */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button variant="outline" size="sm" onClick={handleDownloadCSV} disabled={weatherData.length === 0} className="h-9 text-xs px-3 flex-1 sm:flex-none whitespace-nowrap">
                <Download className="mr-1.5 h-3.5 w-3.5 text-emerald-600" /> CSV
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleExportSocial("png")}
                disabled={weatherData.length === 0 || isExporting}
                className="h-9 text-xs px-3 flex-1 sm:flex-none whitespace-nowrap"
                title="Unduh Poster Medsos (1 lembar ringkas)"
              >
                <FileImage className="mr-1.5 h-3.5 w-3.5 text-green-600" /> Poster PNG
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleExportA4("pdf")}
                disabled={weatherData.length === 0 || isExporting}
                className="h-9 text-xs px-3 flex-1 sm:flex-none whitespace-nowrap"
                title="Unduh Dokumen Resmi PDF A4 (2 halaman)"
              >
                <FileType className="mr-1.5 h-3.5 w-3.5 text-red-600" /> PDF A4
              </Button>
              <Button
                className="bg-slate-800 hover:bg-slate-900 text-white h-9 text-xs px-3.5 flex-1 sm:flex-none whitespace-nowrap"
                size="sm"
                onClick={() => handleExportA4("print")}
                disabled={weatherData.length === 0 || isExporting}
                title="Cetak Dokumen Resmi A4 (2 halaman)"
              >
                <Printer className="mr-1.5 h-3.5 w-3.5" /> Cetak A4
              </Button>
            </div>
          </div>

          {/* Baris 3: Info Kalender & Toggle Imputasi ERA5-Land */}
          <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 flex-wrap">
              <Badge variant="outline" className="bg-slate-50 dark:bg-slate-800/60 font-medium py-1 px-2.5">
                Kalender: 1 – {daysInMonth} {monthLabel} {selectedYear} ({daysInMonth} Hari •{" "}
                {observationMode === "utc" ? "Standar Sinoptik UTC" : "Kalender Lokal WIB"})
              </Badge>
              {loadingEra5 && (
                <span className="text-[11px] text-slate-500 animate-pulse flex items-center gap-1">
                  <Sparkles className="w-3 h-3 text-amber-500" /> Sinkronisasi data reanalisis ERA5-Land...
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 px-3 py-1.5 bg-slate-50 dark:bg-slate-800/80 rounded-lg border border-slate-200 dark:border-slate-700">
              <Switch id="impute-toggle" checked={enableImputation} onCheckedChange={setEnableImputation} />
              <label
                htmlFor="impute-toggle"
                className="text-xs font-medium cursor-pointer flex items-center gap-1.5 text-slate-700 dark:text-slate-300 whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                Imputasi Data Kosong (Reanalisis ERA5-Land)
              </label>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Banner Status Integritas & Imputasi Data */}
      {weatherData.length > 0 && (
        <div
          className={cn(
            "p-3 rounded-lg border text-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xs",
            imputationSummary.imputedDays > 0
              ? "bg-amber-50/90 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200"
              : "bg-blue-50/70 dark:bg-blue-950/30 border-blue-200 dark:border-blue-800 text-blue-900 dark:text-blue-200"
          )}
        >
          <div className="flex items-start sm:items-center gap-2.5">
            {imputationSummary.imputedDays > 0 ? (
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5 sm:mt-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0 mt-0.5 sm:mt-0" />
            )}
            <div>
              <span className="font-bold">Integritas Observasi Bulanan:</span> {imputationSummary.observedDays} dari{" "}
              {imputationSummary.totalDays} hari kalender terobservasi AWS ({imputationSummary.completenessRawPercent}
              %).
              {imputationSummary.imputedDays > 0 ? (
                <span>
                  {" "}
                  Sebanyak{" "}
                  <strong className="text-amber-700 dark:text-amber-300 font-bold">
                    {imputationSummary.imputedDays} hari kosong berhasil diimputasi
                  </strong>{" "}
                  menggunakan data reanalisis ERA5-Land (Total data kontinu:{" "}
                  {imputationSummary.completenessFinalPercent}%).
                </span>
              ) : (
                <span> Seluruh hari dalam bulan kalender ini terisi penuh oleh stasiun cuaca AWS tanpa celah data.</span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {imputationSummary.imputedDays > 0 ? (
              <Badge className="bg-amber-500 hover:bg-amber-600 text-white text-[11px] font-medium shadow-xs">
                {imputationSummary.imputedDays} Hari Diimputasi ERA5
              </Badge>
            ) : (
              <Badge className="bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-medium shadow-xs">
                100% Observasi AWS
              </Badge>
            )}
          </div>
        </div>
      )}

      {/* --- PANEL VALIDASI & KOREKSI ERA5 --- */}
      <ERA5CorrectionPanel
        sensorId={sensorId}
        sensorName={sensorName}
        lat={lat}
        lon={lng}
        startDate={startDateStr}
        endDate={endDateStr}
        rawAwsData={rawWeatherData}
        offsets={offsets}
        onOffsetsChange={setOffsets}
      />

      {error && (
        <div className="text-red-600 p-4 bg-red-50 dark:bg-red-950/40 rounded-md border border-red-200">{error}</div>
      )}

      {/* --- VIEW MODE 1: DASHBOARD WEB INTERAKTIF --- */}
      {viewMode === "web" && weatherData.length > 0 && (
        <div className="space-y-6">
          {offsets.enabled && (
            <div className="flex items-center gap-2 p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-lg text-xs text-emerald-800 dark:text-emerald-200">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                <strong>Mode Kalibrasi Aktif:</strong> Observasi AWS telah dikoreksi dengan offset ERA5-Land (Suhu:{" "}
                {offsets.tempOffset > 0 ? "+" : ""}
                {offsets.tempOffset}°C, Kelembapan: {offsets.humOffset > 0 ? "+" : ""}
                {offsets.humOffset}%, Tekanan: {offsets.pressOffset > 0 ? "+" : ""}
                {offsets.pressOffset} hPa). Hari terimputasi ERA5 tidak ikut digeser ganda.
              </span>
            </div>
          )}

          <ReportPublicationCard
            title="Ringkasan Teks Publikasi Media Sosial"
            subtitle="Salin ringkasan laporan cuaca bulanan / periodik dengan satu klik."
            text={publicationCaption}
          />

          {/* Hero Grid Metrics */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Card className="border-orange-100 bg-gradient-to-br from-orange-50/60 via-white to-white dark:from-slate-900 dark:to-slate-800">
              <CardContent className="p-4 space-y-2">
                <div className="flex justify-between items-center text-xs font-semibold text-orange-700">
                  <span className="flex items-center gap-1.5">
                    <Thermometer className="w-4 h-4 text-orange-500" /> Suhu Udara
                  </span>
                  <Badge variant="outline" className="text-[10px] bg-orange-50 text-orange-700">
                    Bulanan
                  </Badge>
                </div>
                <div className="text-3xl font-black text-slate-900 dark:text-slate-100">
                  {stats.avgTemp != null ? `${stats.avgTemp}` : "—"}{" "}
                  <span className="text-sm font-normal text-slate-500">°C rata-rata</span>
                </div>
                <div className="grid grid-cols-2 gap-1 text-xs pt-1 border-t">
                  <div className="flex flex-col items-center p-1.5 bg-red-50 dark:bg-red-950/30 rounded">
                    <span className="text-red-500 font-bold text-base">
                      {monthlyExtremes?.maxTemp.value.toFixed(1) ?? "—"}°C
                    </span>
                    <span className="text-slate-500">Tertinggi ({monthlyExtremes?.maxTemp.date ?? "—"})</span>
                  </div>
                  <div className="flex flex-col items-center p-1.5 bg-blue-50 dark:bg-blue-950/30 rounded">
                    <span className="text-blue-600 font-bold text-base">
                      {monthlyExtremes?.minTemp.value.toFixed(1) ?? "—"}°C
                    </span>
                    <span className="text-slate-500">Terendah ({monthlyExtremes?.minTemp.date ?? "—"})</span>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card className="border-sky-100 bg-gradient-to-br from-sky-50/60 via-white to-white dark:from-slate-900 dark:to-slate-800">
              <CardContent className="p-4 space-y-2">
                <div className="flex justify-between items-center text-xs font-semibold text-sky-700">
                  <span className="flex items-center gap-1.5">
                    <Droplets className="w-4 h-4 text-sky-500" /> Kelembapan Udara
                  </span>
                  <Badge variant="outline" className="text-[10px] bg-sky-50 text-sky-700">
                    Relatif
                  </Badge>
                </div>
                <div className="text-3xl font-black text-slate-900 dark:text-slate-100">
                  {stats.avgHum != null ? `${Math.round(stats.avgHum)}` : "—"}{" "}
                  <span className="text-sm font-normal text-slate-500">% rata-rata</span>
                </div>
                <div className="grid grid-cols-2 gap-1 text-xs pt-1 border-t">
                  <div className="flex flex-col items-center p-1.5 bg-cyan-50 dark:bg-cyan-950/30 rounded">
                    <span className="text-cyan-600 font-bold text-base">
                      {monthlyExtremes ? `${Math.round(monthlyExtremes.maxHum.value)}` : "—"}%
                    </span>
                    <span className="text-slate-500">Tertinggi ({monthlyExtremes?.maxHum.date ?? "—"})</span>
                  </div>
                  <div className="flex flex-col items-center p-1.5 bg-indigo-50 dark:bg-indigo-950/30 rounded">
                    <span className="text-indigo-600 font-bold text-base">
                      {monthlyExtremes ? `${Math.round(monthlyExtremes.minHum.value)}` : "—"}%
                    </span>
                    <span className="text-slate-500">Terendah ({monthlyExtremes?.minHum.date ?? "—"})</span>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card className="border-violet-100 bg-gradient-to-br from-violet-50/60 via-white to-white dark:from-slate-900 dark:to-slate-800">
              <CardContent className="p-4 space-y-2">
                <div className="flex justify-between items-center text-xs font-semibold text-violet-700">
                  <span className="flex items-center gap-1.5">
                    <CloudRain className="w-4 h-4 text-violet-500" /> Curah Hujan
                  </span>
                  <Badge variant="outline" className="text-[10px] bg-violet-50 text-violet-700">
                    Akumulasi
                  </Badge>
                </div>
                <div className="text-3xl font-black text-violet-700">
                  {stats.totalRain ?? 0} <span className="text-sm font-normal text-slate-500">mm</span>
                </div>
                <div className="grid grid-cols-2 gap-1 text-xs pt-1 border-t">
                  <div className="flex flex-col items-center p-1.5 bg-sky-50 dark:bg-sky-950/30 rounded">
                    <span className="text-sky-700 font-bold text-base">{stats.rainyDays ?? 0}</span>
                    <span className="text-slate-500">Hari Hujan</span>
                  </div>
                  <div className="flex flex-col items-center p-1.5 bg-slate-50 dark:bg-slate-800/50 rounded">
                    <span className="text-slate-700 dark:text-slate-300 font-bold text-base">
                      {advancedStats?.maxDailyRain ?? 0} mm
                    </span>
                    <span className="text-slate-500">Maks Harian</span>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Advanced Meteorological Statistics Summary */}
          {advancedStats && (
            <Card className="border-slate-200 dark:border-slate-800 shadow-xs bg-white dark:bg-slate-900">
              <CardHeader className="py-3 px-4 border-b border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30">
                <CardTitle className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <Thermometer className="w-4 h-4 text-indigo-600" />
                  Statistik Parameter Meteorologi Periode Pengamatan
                </CardTitle>
              </CardHeader>
              <CardContent className="p-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                  <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-lg space-y-2 border border-slate-200/60 dark:border-slate-700/60">
                    <span className="font-bold text-orange-600 dark:text-orange-400 block border-b pb-1">
                      Termodinamika Suhu
                    </span>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Deviasi Standar (σ):</span>
                      <strong className="font-mono">{advancedStats.stdTemp} °C</strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Rata-rata Variabilitas Diurnal:</span>
                      <strong className="font-mono">{advancedStats.avgDiurnalRange} °C</strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Rentang Diurnal Maksimal:</span>
                      <strong className="font-mono">{advancedStats.maxDiurnalRange} °C</strong>
                    </div>
                  </div>

                  <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-lg space-y-2 border border-slate-200/60 dark:border-slate-700/60">
                    <span className="font-bold text-blue-600 dark:text-blue-400 block border-b pb-1">
                      Kelembapan & Tekanan
                    </span>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Deviasi Kelembapan (σ):</span>
                      <strong className="font-mono">{advancedStats.stdHum} %</strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Deviasi Tekanan (σ):</span>
                      <strong className="font-mono">{advancedStats.stdPress} hPa</strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Ketersediaan Data:</span>
                      <strong className="font-mono">
                        {quality.availabilityPercent.toFixed(1)}% ({quality.actualTotal} obs)
                      </strong>
                    </div>
                  </div>

                  <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-lg space-y-2 border border-slate-200/60 dark:border-slate-700/60">
                    <span className="font-bold text-teal-600 dark:text-teal-400 block border-b pb-1">
                      Distribusi Hari Hujan
                    </span>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Hari Kering (&lt; 1 mm):</span>
                      <strong className="font-mono">{advancedStats.dryDays} Hari</strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Hujan Ringan (1–20 mm):</span>
                      <strong className="font-mono">{advancedStats.lightRainDays} Hari</strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Hujan Sedang / Lebat (&gt;20 mm):</span>
                      <strong className="font-mono">
                        {advancedStats.moderateRainDays + advancedStats.heavyRainDays} Hari
                      </strong>
                    </div>
                    <div className="flex justify-between pt-0.5 border-t">
                      <span className="text-slate-500">Hujan Harian Terbesar:</span>
                      <strong className="font-mono text-sky-600">{advancedStats.maxDailyRain} mm</strong>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Interactive Web Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="shadow-sm">
              <CardHeader className="py-3 px-4 bg-orange-50/60 border-b">
                <CardTitle className="text-sm font-bold text-orange-950">
                  Tren Suhu Udara — Min / Rata-rata / Maks (°C)
                </CardTitle>
              </CardHeader>
              <CardContent className="p-2">
                <TemperatureTrendChart data={weatherData} />
              </CardContent>
            </Card>

            <Card className="shadow-sm">
              <CardHeader className="py-3 px-4 bg-sky-50/60 border-b">
                <CardTitle className="text-sm font-bold text-sky-950">
                  Tren Kelembapan — Min / Rata-rata / Maks (%)
                </CardTitle>
              </CardHeader>
              <CardContent className="p-2">
                <HumidityTrendChart data={weatherData} />
              </CardContent>
            </Card>

            <Card className="shadow-sm col-span-1 lg:col-span-2">
              <CardHeader className="py-3 px-4 bg-violet-50/60 border-b">
                <CardTitle className="text-sm font-bold text-violet-950">
                  Curah Hujan Harian & Akumulasi Bulanan (mm)
                </CardTitle>
              </CardHeader>
              <CardContent className="p-2">
                <RainfallChart data={weatherData} />
              </CardContent>
            </Card>
          </div>

          {/* Daily Calendar Summary Table */}
          <Card className="border-slate-200 dark:border-slate-800 shadow-xs">
            <CardHeader className="py-3 px-4 bg-slate-50/70 dark:bg-slate-800/40 border-b flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <CardTitle className="text-sm font-bold flex items-center gap-2 text-slate-800 dark:text-slate-200">
                <LayoutDashboard className="w-4 h-4 text-blue-600" />
                Daftar Observasi & Imputasi Harian Kalender ({monthLabel} {selectedYear})
              </CardTitle>
              <div className="flex items-center gap-3 text-xs">
                <span className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" /> Observasi AWS (
                  {imputationSummary.observedDays} hari)
                </span>
                {imputationSummary.imputedDays > 0 && (
                  <span className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-500 inline-block" /> Imputasi ERA5 (
                    {imputationSummary.imputedDays} hari)
                  </span>
                )}
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 sticky top-0 z-10">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Tanggal</th>
                      <th className="px-3 py-2 text-center font-semibold">Suhu Rata-rata</th>
                      <th className="px-3 py-2 text-center font-semibold">Suhu Min - Maks</th>
                      <th className="px-3 py-2 text-center font-semibold">Kelembapan</th>
                      <th className="px-3 py-2 text-center font-semibold">Tekanan</th>
                      <th className="px-3 py-2 text-center font-semibold">Curah Hujan</th>
                      <th className="px-3 py-2 text-center font-semibold">Sumber Data</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {weatherData.map((d, idx) => (
                      <tr
                        key={d.date}
                        className={cn(
                          idx % 2 === 0 ? "bg-white dark:bg-slate-900" : "bg-slate-50/60 dark:bg-slate-800/30",
                          d.isImputed && "bg-amber-50/50 dark:bg-amber-950/20"
                        )}
                      >
                        <td className="px-3 py-2 font-medium font-mono">{d.date}</td>
                        <td className="px-3 py-2 text-center font-mono font-semibold">
                          {d.temperatureAvg != null ? `${d.temperatureAvg.toFixed(1)}°C` : "—"}
                        </td>
                        <td className="px-3 py-2 text-center font-mono text-slate-600 dark:text-slate-400">
                          <span className="text-blue-600 font-semibold">
                            {d.temperatureMin != null ? `${d.temperatureMin.toFixed(1)}` : "—"}
                          </span>
                          {" - "}
                          <span className="text-red-600 font-semibold">
                            {d.temperatureMax != null ? `${d.temperatureMax.toFixed(1)}` : "—"}
                          </span>
                          {" °C"}
                        </td>
                        <td className="px-3 py-2 text-center font-mono">
                          {d.humidityAvg != null ? `${Math.round(d.humidityAvg)}%` : "—"}
                        </td>
                        <td className="px-3 py-2 text-center font-mono">
                          {d.pressureAvg != null ? `${d.pressureAvg.toFixed(1)} hPa` : "—"}
                        </td>
                        <td className="px-3 py-2 text-center font-mono">
                          <span className={d.rainfallTot > 0 ? "text-sky-600 font-bold" : "text-slate-400"}>
                            {d.rainfallTot != null ? `${d.rainfallTot.toFixed(1)} mm` : "0 mm"}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-center">
                          {d.isImputed ? (
                            <Badge
                              variant="outline"
                              className="text-[10px] bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-200 border-amber-300 font-medium"
                            >
                              Imputasi ERA5-Land
                            </Badge>
                          ) : (
                            <Badge
                              variant="outline"
                              className="text-[10px] bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border-emerald-300 font-medium"
                            >
                              AWS Observasi
                            </Badge>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* --- VIEW MODE 2: PRESERVED POSTER MEDSOS (1 LEMBAR RINGKAS) --- */}
      {viewMode === "social" && weatherData.length > 0 && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 bg-slate-100 dark:bg-slate-800 p-3 rounded-lg border">
            <span className="text-xs text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
              <Share2 className="w-4 h-4 text-emerald-600 shrink-0" />
              Desain poster ringkas 1-lembar untuk unggahan media sosial (bebas bocor Dark Mode & tanpa scrollbar).
            </span>
            <div className="flex flex-wrap gap-2 w-full sm:w-auto">
              <Button
                size="sm"
                variant="outline"
                onClick={() => handleExportSocial("jpg")}
                disabled={isExporting}
                className="h-8 text-xs flex-1 sm:flex-none"
              >
                <FileImage className="w-3.5 h-3.5 mr-1 text-amber-600" /> Unduh JPG
              </Button>
              <Button
                size="sm"
                onClick={() => handleExportSocial("png")}
                disabled={isExporting}
                className="h-8 text-xs bg-emerald-600 hover:bg-emerald-700 text-white flex-1 sm:flex-none"
              >
                <FileImage className="w-3.5 h-3.5 mr-1" /> Unduh Poster PNG
              </Button>
            </div>
          </div>

          <PrintPreviewViewport contentWidth={A4_PORTRAIT_WIDTH} contentHeight={A4_PORTRAIT_HEIGHT}>
            {renderSocialPoster("bulanan-social-area")}
          </PrintPreviewViewport>
        </div>
      )}

      {/* --- VIEW MODE 3: PRATINJAU CETAK RESMI (A4 2 HALAMAN) --- */}
      {viewMode === "print" && weatherData.length > 0 && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 bg-slate-100 dark:bg-slate-800 p-3 rounded-lg border">
            <span className="text-xs text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
              <Eye className="w-4 h-4 text-blue-600 shrink-0" />
              Pratinjau dokumen cetak resmi A4 Portrait (2 halaman: Ikhtisar + Dasarian & Log Harian 31 Hari).
            </span>
            <div className="flex flex-wrap gap-2 w-full sm:w-auto">
              <Button
                size="sm"
                variant="outline"
                onClick={() => handleExportA4("png")}
                disabled={isExporting}
                className="h-8 text-xs flex-1 sm:flex-none"
              >
                <FileImage className="w-3.5 h-3.5 mr-1 text-emerald-600" /> PNG A4
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => handleExportA4("pdf")}
                disabled={isExporting}
                className="h-8 text-xs flex-1 sm:flex-none"
              >
                <FileType className="w-3.5 h-3.5 mr-1 text-red-600" /> PDF A4
              </Button>
              <Button
                size="sm"
                onClick={() => handleExportA4("print")}
                disabled={isExporting}
                className="h-8 text-xs bg-slate-900 text-white flex-1 sm:flex-none"
              >
                <Printer className="w-3.5 h-3.5 mr-1" /> Cetak 2 Halaman
              </Button>
            </div>
          </div>

          <PrintPreviewViewport contentWidth={A4_PORTRAIT_WIDTH} contentHeight={A4_PORTRAIT_HEIGHT} pageCount={2}>
            {renderOfficialA4Pages("bulanan-a4-area")}
          </PrintPreviewViewport>
        </div>
      )}

      {/* On-Demand Offscreen Export Portal (mounts ONLY during active export from Web mode) */}
      {offscreenExportKind && weatherData.length > 0 && (
        <div
          aria-hidden="true"
          style={{
            position: "fixed",
            left: "-12000px",
            top: 0,
            opacity: 0,
            pointerEvents: "none",
            zIndex: -1,
          }}
        >
          {offscreenExportKind === "social"
            ? renderSocialPoster("bulanan-social-offscreen")
            : renderOfficialA4Pages("bulanan-a4-offscreen")}
        </div>
      )}
    </div>
  );
}
