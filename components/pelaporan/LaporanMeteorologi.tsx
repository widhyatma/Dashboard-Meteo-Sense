"use client";

import { useEffect, useState, useMemo, useCallback } from "react";
import {
  FileImage,
  FileType,
  Printer,
  Download,
  ThermometerSun,
  Droplets,
  Gauge,
  CalendarIcon,
  Loader2,
  CloudRain,
  Eye,
  LayoutDashboard,
  CheckCircle2,
  Share2,
} from "lucide-react";
import { type DateRange } from "react-day-picker";
import dynamic from "next/dynamic";
import { DateRangePicker } from "@/components/ui/date-range-picker";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { fetchSensorDataByDateRange } from "@/lib/apiClient";
import { useToast } from "@/hooks/use-toast";
import {
  WeatherRecord,
  aggregateDaily,
  aggregateDailyUTC,
  formatIdDateShort,
  formatYMD,
  exportToCSV,
} from "@/lib/weatherUtils";
import { format } from "date-fns";
import { id } from "date-fns/locale";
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
import { CorrectionOffsets, applyCorrectionToDailyRecords } from "@/lib/reanalysis/era5Correction";
import { ERA5CorrectionPanel } from "./ERA5CorrectionPanel";
import { ReportPublicationCard } from "./ReportPublicationCard";

const ReactECharts = dynamic(() => import("echarts-for-react"), { ssr: false });

const formatShortDayLabel = (dateStr: string) => {
  try {
    const parts = dateStr.split("-");
    if (parts.length === 3) {
      const dateObj = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
      return dateObj.toLocaleDateString("id-ID", { day: "numeric", month: "short" });
    }
  } catch {}
  return dateStr;
};

// Interactive Triple Line Chart for Web Dashboard
const TripleLineChart = ({
  data,
  dataKeyMax,
  dataKeyMin,
  dataKeyAvg,
  colorMax,
  colorMin,
  colorAvg,
  unit,
  height = "300px",
}: any) => {
  const dates = data.map((d: any) => formatShortDayLabel(d.date));
  const allVals = data
    .flatMap((d: any) => [d[dataKeyMax], d[dataKeyAvg], d[dataKeyMin]])
    .filter((v: any) => typeof v === "number" && Number.isFinite(v));
  const minVal =
    allVals.length > 0
      ? unit === "%"
        ? Math.max(0, Math.floor(Math.min(...allVals)))
        : Math.floor(Math.min(...allVals))
      : undefined;
  const maxVal =
    allVals.length > 0
      ? unit === "%"
        ? Math.min(100, Math.ceil(Math.max(...allVals)))
        : Math.ceil(Math.max(...allVals))
      : undefined;

  const option = {
    tooltip: {
      trigger: "axis",
      backgroundColor: "rgba(255, 255, 255, 0.95)",
      borderColor: "#e2e8f0",
      textStyle: { color: "#1e293b", fontSize: 12 },
      formatter: (params: any[]) => {
        if (!params?.length) return "";
        let html = `<div style="font-weight:600;margin-bottom:4px;font-size:11px">${params[0].axisValue}</div>`;
        params.forEach((p: any) => {
          const val = p.value != null ? Number(p.value).toFixed(2) : "—";
          html += `<div style="display:flex;align-items:center;gap:6px;margin:2px 0">
            <span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${p.color}"></span>
            <span>${p.seriesName}: <b>${val} ${unit}</b></span>
          </div>`;
        });
        return html;
      },
    },
    legend: {
      data: ["Maksimum", "Rata-rata", "Minimum"],
      top: 0,
      textStyle: { color: "#64748b" },
    },
    grid: { left: "3%", right: "3%", bottom: "8%", top: "40px", containLabel: true },
    xAxis: {
      type: "category",
      data: dates,
      axisLine: { lineStyle: { color: "#cbd5e1" } },
      splitLine: { show: false },
    },
    yAxis: {
      type: "value",
      name: unit,
      scale: true,
      min: minVal,
      max: maxVal,
      splitLine: { lineStyle: { color: "#f1f5f9" } },
    },
    dataZoom: [
      { type: "inside", start: 0, end: 100 },
      { type: "slider", start: 0, end: 100, height: 16, bottom: 0 },
    ],
    series: [
      {
        name: "Maksimum",
        type: "line",
        data: data.map((d: any) => d[dataKeyMax]),
        itemStyle: { color: colorMax },
        smooth: true,
        lineStyle: { width: 2.5 },
      },
      {
        name: "Rata-rata",
        type: "line",
        data: data.map((d: any) => d[dataKeyAvg]),
        itemStyle: { color: colorAvg },
        smooth: true,
        lineStyle: { width: 2.5, type: "dashed" },
      },
      {
        name: "Minimum",
        type: "line",
        data: data.map((d: any) => d[dataKeyMin]),
        itemStyle: { color: colorMin },
        smooth: true,
        lineStyle: { width: 2.5 },
      },
    ],
  };

  return <ReactECharts option={option} style={{ width: "100%", height }} />;
};

// Bar chart for daily precipitation (Web Dashboard)
const PrecipitationBarChart = ({ data, height = "260px" }: { data: WeatherRecord[]; height?: string }) => {
  const dates = data.map((d) => formatShortDayLabel(d.date));
  const rainVals = data.map((d) => d.rainfallTot || 0).filter(Number.isFinite);
  const maxRain = rainVals.length > 0 ? Math.ceil(Math.max(...rainVals)) : undefined;

  const option = {
    tooltip: {
      trigger: "axis",
      formatter: (params: any[]) => {
        if (!params?.length) return "";
        const p = params[0];
        const val = p.value != null ? Number(p.value).toFixed(2) : "0.00";
        return `${p.axisValue}: <strong>${val} mm</strong>`;
      },
    },
    grid: { left: "3%", right: "3%", bottom: "8%", top: "30px", containLabel: true },
    xAxis: {
      type: "category",
      data: dates,
      axisLine: { lineStyle: { color: "#cbd5e1" } },
    },
    yAxis: {
      type: "value",
      name: "mm",
      min: 0,
      max: maxRain,
      splitLine: { lineStyle: { color: "#f1f5f9" } },
    },
    series: [
      {
        name: "Curah Hujan",
        type: "bar",
        data: data.map((d) => d.rainfallTot || 0),
        itemStyle: {
          color: "#0284C7",
          borderRadius: [4, 4, 0, 0],
        },
      },
    ],
  };

  return <ReactECharts option={option} style={{ width: "100%", height }} />;
};

interface LaporanMeteorologiProps {
  sensorId: string;
  sensorName: string;
  displayName: string;
  lat?: number;
  lng?: number;
}

type PeriodMode = "mingguan" | "dasarian" | "custom";
type ViewMode = "web" | "social" | "print";

function getWeekRange(offset: number): { from: Date; to: Date; label: string } {
  const now = new Date();
  const day = now.getDay();
  const mondayDiff = now.getDate() - day + (day === 0 ? -6 : 1);
  const monday = new Date(now);
  monday.setDate(mondayDiff + offset * 7);
  monday.setHours(0, 0, 0, 0);
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  sunday.setHours(23, 59, 59, 999);
  return {
    from: monday,
    to: sunday,
    label: offset === 0 ? "Minggu Ini" : offset === -1 ? "Minggu Lalu" : `${offset > 0 ? "+" : ""}${offset} Minggu`,
  };
}

function getDasarianRange(year: number, month: number, dasarian: 1 | 2 | 3): { from: Date; to: Date; label: string } {
  const start = new Date(year, month - 1, dasarian === 1 ? 1 : dasarian === 2 ? 11 : 21);
  start.setHours(0, 0, 0, 0);
  const end = new Date(year, month - 1, dasarian === 1 ? 10 : dasarian === 2 ? 20 : new Date(year, month, 0).getDate());
  end.setHours(23, 59, 59, 999);
  const labels = ["I", "II", "III"];
  return { from: start, to: end, label: `Dasarian ${labels[dasarian - 1]}` };
}

const MONTHS_ID = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
];

const ROWS_PER_EXTRA_PAGE = 26;

export default function LaporanMeteorologi({
  sensorId,
  sensorName,
  displayName,
  lat = -7.67,
  lng = 109.65,
}: LaporanMeteorologiProps) {
  const { toast } = useToast();

  const [mode, setMode] = useState<PeriodMode>("mingguan");
  const [viewMode, setViewMode] = useState<ViewMode>("web");

  // --- Mingguan state ---
  const [weekOffset, setWeekOffset] = useState<number>(0);

  // --- Dasarian state ---
  const now = new Date();
  const [dasarianYear, setDasarianYear] = useState<number>(now.getFullYear());
  const [dasarianMonth, setDasarianMonth] = useState<number>(now.getMonth() + 1);
  const [dasarianNum, setDasarianNum] = useState<1 | 2 | 3>(() => {
    const d = now.getDate();
    return d <= 10 ? 1 : d <= 20 ? 2 : 3;
  });

  const weekRangeData = getWeekRange(weekOffset);
  const dasarianRangeData = getDasarianRange(dasarianYear, dasarianMonth, dasarianNum);

  const [dateRange, setDateRange] = useState<DateRange | undefined>(() => {
    const r = getWeekRange(0);
    return { from: r.from, to: r.to };
  });

  const [loading, setLoading] = useState(false);
  const [rawWeatherData, setRawWeatherData] = useState<WeatherRecord[]>([]);
  const [isExporting, setIsExporting] = useState(false);
  const [offscreenExportKind, setOffscreenExportKind] = useState<"social" | "a4" | null>(null);
  // Default to UTC synoptic standard (AGENTS.md Rule 6), while preserving WIB calendar option
  const [observationMode, setObservationMode] = useState<"calendar" | "utc">("utc");

  // --- ERA5 Calibration & Correction State ---
  const [offsets, setOffsets] = useState<CorrectionOffsets>({
    tempOffset: 0,
    humOffset: 0,
    pressOffset: 0,
    enabled: false,
  });

  const weatherData = useMemo(() => applyCorrectionToDailyRecords(rawWeatherData, offsets), [rawWeatherData, offsets]);

  // Derived statistical summary metrics (all 4 parameters)
  const summaryStats = useMemo(() => {
    if (weatherData.length === 0) return null;

    const temps = weatherData.map((d) => d.temperatureAvg).filter((v): v is number => v != null && Number.isFinite(v));
    const maxTemps = weatherData.map((d) => d.temperatureMax).filter((v): v is number => v != null && Number.isFinite(v));
    const minTemps = weatherData.map((d) => d.temperatureMin).filter((v): v is number => v != null && Number.isFinite(v));

    const hums = weatherData.map((d) => d.humidityAvg).filter((v): v is number => v != null && Number.isFinite(v));
    const maxHums = weatherData.map((d) => d.humidityMax).filter((v): v is number => v != null && Number.isFinite(v));
    const minHums = weatherData.map((d) => d.humidityMin).filter((v): v is number => v != null && Number.isFinite(v));

    const press = weatherData.map((d) => d.pressureAvg).filter((v): v is number => v != null && Number.isFinite(v));
    const maxPressList = weatherData.map((d) => d.pressureMax).filter((v): v is number => v != null && Number.isFinite(v));
    const minPressList = weatherData.map((d) => d.pressureMin).filter((v): v is number => v != null && Number.isFinite(v));
    const rains = weatherData.map((d) => d.rainfallTot || 0);

    const avgTemp = temps.length ? temps.reduce((a, b) => a + b, 0) / temps.length : 0;
    const highestTemp = maxTemps.length ? Math.max(...maxTemps) : 0;
    const lowestTemp = minTemps.length ? Math.min(...minTemps) : 0;

    const avgHum = hums.length ? hums.reduce((a, b) => a + b, 0) / hums.length : 0;
    const highestHum = maxHums.length ? Math.max(...maxHums) : 0;
    const lowestHum = minHums.length ? Math.min(...minHums) : 0;

    const avgPress = press.length ? press.reduce((a, b) => a + b, 0) / press.length : 0;
    const highestPress = maxPressList.length ? Math.max(...maxPressList) : avgPress;
    const lowestPress = minPressList.length ? Math.min(...minPressList) : avgPress;

    const totalRain = rains.reduce((a, b) => a + b, 0);
    const maxDailyRain = rains.length ? Math.max(...rains) : 0;
    const rainyDays = rains.filter((r) => r >= 0.5).length;

    return {
      avgTemp: Number(avgTemp.toFixed(1)),
      highestTemp: Number(highestTemp.toFixed(1)),
      lowestTemp: Number(lowestTemp.toFixed(1)),
      avgHum: Number(avgHum.toFixed(0)),
      highestHum: Number(highestHum.toFixed(0)),
      lowestHum: Number(lowestHum.toFixed(0)),
      avgPress: Number(avgPress.toFixed(1)),
      highestPress: Number(highestPress.toFixed(1)),
      lowestPress: Number(lowestPress.toFixed(1)),
      totalRain: Number(totalRain.toFixed(1)),
      maxDailyRain: Number(maxDailyRain.toFixed(1)),
      rainyDays,
    };
  }, [weatherData]);

  const periodRangeText = useMemo(() => {
    const fromText = dateRange?.from ? formatIdDateShort(dateRange.from) : "";
    const toText = dateRange?.to ? format(dateRange.to, "dd MMMM yyyy", { locale: id }) : "";
    const modeSuffix = observationMode === "utc" ? "UTC" : "WIB";
    return `${fromText} – ${toText} (${modeSuffix})`;
  }, [dateRange, observationMode]);

  const periodModeTitle = useMemo(() => {
    if (mode === "mingguan") return `Mingguan (${weekRangeData.label})`;
    if (mode === "dasarian") return `${dasarianRangeData.label} ${MONTHS_ID[dasarianMonth - 1]} ${dasarianYear}`;
    return "Rentang Kustom";
  }, [mode, weekRangeData.label, dasarianRangeData.label, dasarianMonth, dasarianYear]);

  const publicationCaption = useMemo(() => {
    if (weatherData.length === 0 || !summaryStats) return "";

    let headerTitle = "LAPORAN METEOROLOGI";
    if (mode === "dasarian") {
      headerTitle = `LAPORAN METEOROLOGI ${dasarianRangeData.label.toUpperCase()} ${MONTHS_ID[
        dasarianMonth - 1
      ].toUpperCase()} (${format(dasarianRangeData.from, "dd")} - ${format(dasarianRangeData.to, "dd MMMM", {
        locale: id,
      }).toUpperCase()})`;
    } else if (dateRange?.from && dateRange?.to) {
      headerTitle = `LAPORAN METEOROLOGI PERIODIK (${format(dateRange.from, "dd LLL", {
        locale: id,
      }).toUpperCase()} - ${format(dateRange.to, "dd LLL yyyy", { locale: id }).toUpperCase()})`;
    }

    const rainTot = summaryStats.totalRain.toFixed(1);
    const rainDesc = summaryStats.totalRain === 0 ? "Tidak ada hujan" : `${summaryStats.rainyDays} hari hujan`;

    return `${headerTitle}
Curah Hujan: ${rainTot} mm (${rainDesc})
Suhu Udara Rata-Rata: ${summaryStats.avgTemp}°C (Min: ${summaryStats.lowestTemp}°C, Maks: ${summaryStats.highestTemp}°C)
Kelembapan Udara Rata-Rata: ${summaryStats.avgHum}% (Min: ${summaryStats.lowestHum}%, Maks: ${summaryStats.highestHum}%)
Tekanan Udara Rata-Rata: ${summaryStats.lowestPress.toFixed(1)} - ${summaryStats.highestPress.toFixed(1)} hPa`;
  }, [weatherData, summaryStats, mode, dasarianRangeData, dasarianMonth, dateRange]);

  const waitNextPaint = () =>
    new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 60)));
    });

  // Export Preserved Social Media Poster (PNG / JPG)
  const handleExportSocial = useCallback(
    async (formatType: "png" | "jpg") => {
      if (weatherData.length === 0) return;
      setIsExporting(true);
      toast({ title: "Memproses Poster Medsos...", description: "Merender gambar laporan meteorologi." });

      const needOffscreen = viewMode !== "social";
      const targetId = needOffscreen ? "meteorologi-social-offscreen" : "meteorologi-social-area";

      try {
        if (needOffscreen) {
          setOffscreenExportKind("social");
          await waitNextPaint();
        }

        const canvas = await generateCanvasFromDOM(targetId);
        if (!canvas) throw new Error("Gagal merender poster media sosial.");

        const modeSuffix = observationMode === "utc" ? "UTC" : "WIB";
        const filename = `Poster_Meteorologi_${sensorName.replace(/\s+/g, "_")}_${formatYMD(new Date())}_${modeSuffix}`;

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
    [weatherData.length, viewMode, observationMode, sensorName, toast]
  );

  // Export Official A4 Document (PDF / Print / PNG A4)
  const handleExportA4 = useCallback(
    async (type: "pdf" | "print" | "png") => {
      if (weatherData.length === 0) return;
      setIsExporting(true);
      toast({ title: "Memproses Dokumen A4...", description: "Menyiapkan berkas cetak resmi A4." });

      const needOffscreen = viewMode !== "print";
      const containerId = needOffscreen ? "meteorologi-a4-offscreen" : "meteorologi-a4-area";

      try {
        if (needOffscreen) {
          setOffscreenExportKind("a4");
          await waitNextPaint();
        }

        const canvases = await generatePageCanvasesFromDOM(containerId);
        if (canvases.length === 0) throw new Error("Gagal merender halaman cetak A4.");

        const modeSuffix = observationMode === "utc" ? "UTC" : "WIB";
        const filename = `Laporan_Meteorologi_A4_${sensorName.replace(/\s+/g, "_")}_${formatYMD(new Date())}_${modeSuffix}`;

        if (type === "pdf") {
          exportAsPDF(canvases, filename, "portrait");
          toast({ title: "Berhasil", description: `Dokumen PDF A4 (${canvases.length} halaman) berhasil diunduh.` });
        } else if (type === "print") {
          printCanvases(canvases, "portrait");
          toast({ title: "Siap Cetak", description: `Membuka dialog cetak (${canvases.length} halaman A4).` });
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
    [weatherData.length, viewMode, observationMode, sensorName, toast]
  );

  const generateReport = async () => {
    if (!sensorId) {
      toast({ title: "Peringatan", description: "Silakan pilih sensor terlebih dahulu", variant: "destructive" });
      return;
    }
    if (!dateRange?.from || !dateRange?.to) {
      toast({ title: "Peringatan", description: "Pilih rentang tanggal yang valid", variant: "destructive" });
      return;
    }

    setLoading(true);
    try {
      let startMs: number;
      let endMs: number;

      if (observationMode === "calendar") {
        const start = new Date(dateRange.from);
        start.setHours(0, 0, 0, 0);
        const end = new Date(dateRange.to);
        end.setHours(23, 59, 59, 999);
        startMs = start.getTime();
        endMs = end.getTime();
      } else {
        const fromDate = new Date(dateRange.from);
        const toDate = new Date(dateRange.to);
        startMs = Date.UTC(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate(), 0, 0, 0, 0);
        endMs = Date.UTC(toDate.getFullYear(), toDate.getMonth(), toDate.getDate(), 23, 59, 59, 999);
      }

      const raw = await fetchSensorDataByDateRange(sensorId, startMs, endMs, true, false, "hourly");

      if (!raw || raw.length === 0) {
        toast({ title: "Informasi", description: "Tidak ada data pada periode tersebut" });
        setRawWeatherData([]);
        setLoading(false);
        return;
      }

      const records: WeatherRecord[] = observationMode === "utc" ? aggregateDailyUTC(raw) : aggregateDaily(raw);
      records.sort((a, b) => a.date.localeCompare(b.date));
      setRawWeatherData(records);
    } catch (err) {
      console.error(err);
      toast({ title: "Error", description: "Gagal menarik data dari server", variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadCSV = () => {
    if (weatherData.length === 0) return;
    const modeSuffix = observationMode === "utc" ? "UTC" : "WIB";
    exportToCSV(weatherData, `Laporan_Meteorologi_${sensorName.replace(/\s+/g, "_")}_${formatYMD(new Date())}_${modeSuffix}`);
  };

  useEffect(() => {
    if (mode === "mingguan") {
      const r = getWeekRange(weekOffset);
      setDateRange({ from: r.from, to: r.to });
    }
  }, [mode, weekOffset]);

  useEffect(() => {
    if (mode === "dasarian") {
      const r = getDasarianRange(dasarianYear, dasarianMonth, dasarianNum);
      setDateRange({ from: r.from, to: r.to });
    }
  }, [mode, dasarianYear, dasarianMonth, dasarianNum]);

  useEffect(() => {
    if (mode === "custom") return;
    if (!sensorId || !dateRange?.from || !dateRange?.to) return;
    generateReport();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateRange, sensorId, observationMode]);

  const startDateStr = dateRange?.from ? format(dateRange.from, "yyyy-MM-dd") : "";
  const endDateStr = dateRange?.to ? format(dateRange.to, "yyyy-MM-dd") : "";

  const chartLabels = useMemo(() => weatherData.map((d) => formatShortDayLabel(d.date)), [weatherData]);

  // Pagination logic for Official A4 Print Document
  const fitsSingleA4 = weatherData.length <= 12;
  const paginatedTableChunks = useMemo(() => {
    if (fitsSingleA4) return [];
    const chunks: WeatherRecord[][] = [];
    for (let i = 0; i < weatherData.length; i += ROWS_PER_EXTRA_PAGE) {
      chunks.push(weatherData.slice(i, i + ROWS_PER_EXTRA_PAGE));
    }
    return chunks;
  }, [weatherData, fitsSingleA4]);

  const a4TotalPages = fitsSingleA4 ? 1 : 1 + paginatedTableChunks.length;
  const dataSourceFooter = `Stasiun Cuaca Otomatis (AWS) MeteoSense (${sensorName})`;

  // Shared table renderer for Official A4 Print
  const renderA4DailyTable = (rows: WeatherRecord[], includeSummaryFooter: boolean, compactRows: boolean) => (
    <div className="border border-slate-200 rounded-lg overflow-hidden bg-white">
      <table className="w-full text-[9.5px] border-collapse">
        <thead className="bg-slate-800 text-white">
          <tr>
            <th className="px-2 py-1.5 text-left font-bold border-r border-slate-700" rowSpan={2}>
              Tanggal
            </th>
            <th className="px-1.5 py-1 text-center font-bold border-b border-r border-slate-700" colSpan={3}>
              Suhu (°C)
            </th>
            <th className="px-1.5 py-1 text-center font-bold border-b border-r border-slate-700" colSpan={3}>
              Kelembapan (%)
            </th>
            <th className="px-1.5 py-1 text-center font-bold border-b border-r border-slate-700" colSpan={3}>
              Tekanan (hPa)
            </th>
            <th className="px-2 py-1.5 text-right font-bold" rowSpan={2}>
              Hujan (mm)
            </th>
          </tr>
          <tr className="bg-slate-700 text-slate-200 text-[9px]">
            <th className="px-1.5 py-1 text-center border-r border-slate-600">Maks</th>
            <th className="px-1.5 py-1 text-center border-r border-slate-600">Rerata</th>
            <th className="px-1.5 py-1 text-center border-r border-slate-600">Min</th>
            <th className="px-1.5 py-1 text-center border-r border-slate-600">Maks</th>
            <th className="px-1.5 py-1 text-center border-r border-slate-600">Rerata</th>
            <th className="px-1.5 py-1 text-center border-r border-slate-600">Min</th>
            <th className="px-1.5 py-1 text-center border-r border-slate-600">Maks</th>
            <th className="px-1.5 py-1 text-center border-r border-slate-600">Rerata</th>
            <th className="px-1.5 py-1 text-center border-r border-slate-600">Min</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 font-mono">
          {rows.map((day, idx) => (
            <tr key={day.date} style={{ backgroundColor: idx % 2 === 1 ? "#f8fafc" : "#ffffff" }}>
              <td
                className={cn(
                  "px-2 font-sans font-semibold text-slate-800 border-r border-slate-100 whitespace-nowrap",
                  compactRows ? "py-[4px]" : "py-[5.5px]"
                )}
              >
                {formatShortDayLabel(day.date)}
              </td>
              <td className="px-1.5 text-center text-red-600 border-r border-slate-100">{day.temperatureMax?.toFixed(1)}</td>
              <td className="px-1.5 text-center font-bold text-slate-900 border-r border-slate-100">
                {day.temperatureAvg?.toFixed(1)}
              </td>
              <td className="px-1.5 text-center text-blue-600 border-r border-slate-100">{day.temperatureMin?.toFixed(1)}</td>
              <td className="px-1.5 text-center text-emerald-700 border-r border-slate-100">{day.humidityMax?.toFixed(0)}</td>
              <td className="px-1.5 text-center font-bold text-slate-900 border-r border-slate-100">
                {day.humidityAvg?.toFixed(0)}
              </td>
              <td className="px-1.5 text-center text-amber-700 border-r border-slate-100">{day.humidityMin?.toFixed(0)}</td>
              <td className="px-1.5 text-center text-violet-700 border-r border-slate-100">{day.pressureMax?.toFixed(1)}</td>
              <td className="px-1.5 text-center font-bold text-slate-900 border-r border-slate-100">
                {day.pressureAvg?.toFixed(1)}
              </td>
              <td className="px-1.5 text-center text-slate-500 border-r border-slate-100">{day.pressureMin?.toFixed(1)}</td>
              <td
                className={cn(
                  "px-2 text-right",
                  day.rainfallTot > 0 ? "font-bold text-blue-700" : "text-slate-400"
                )}
              >
                {day.rainfallTot?.toFixed(1)}
              </td>
            </tr>
          ))}

          {includeSummaryFooter && summaryStats && (
            <tr className="bg-slate-900 text-white font-bold">
              <td className="px-2 py-1.5 font-sans uppercase text-[9.5px] border-r border-slate-700">Rerata / Total</td>
              <td className="px-1.5 py-1.5 text-center text-red-300 border-r border-slate-700">
                {summaryStats.highestTemp.toFixed(1)}
              </td>
              <td className="px-1.5 py-1.5 text-center text-amber-300 border-r border-slate-700">
                {summaryStats.avgTemp.toFixed(1)}
              </td>
              <td className="px-1.5 py-1.5 text-center text-sky-300 border-r border-slate-700">
                {summaryStats.lowestTemp.toFixed(1)}
              </td>
              <td className="px-1.5 py-1.5 text-center text-emerald-300 border-r border-slate-700">
                {summaryStats.highestHum}
              </td>
              <td className="px-1.5 py-1.5 text-center text-white border-r border-slate-700">{summaryStats.avgHum}</td>
              <td className="px-1.5 py-1.5 text-center text-amber-300 border-r border-slate-700">
                {summaryStats.lowestHum}
              </td>
              <td className="px-1.5 py-1.5 text-center text-violet-300 border-r border-slate-700">
                {summaryStats.highestPress.toFixed(1)}
              </td>
              <td className="px-1.5 py-1.5 text-center text-white border-r border-slate-700">
                {summaryStats.avgPress.toFixed(1)}
              </td>
              <td className="px-1.5 py-1.5 text-center text-slate-300 border-r border-slate-700">
                {summaryStats.lowestPress.toFixed(1)}
              </td>
              <td className="px-2 py-1.5 text-right text-sky-300">{summaryStats.totalRain.toFixed(1)}</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );

  // --- REUSABLE RENDERER 1: PRESERVED OLD DESIGN AS POSTER MEDSOS (DARK-MODE SAFE, NO DATAZOOM) ---
  const renderSocialPoster = (elementId: string) => (
    <PrintLayout
      id={elementId}
      title="Laporan Meteorologi"
      sensorName={sensorName}
      generatedBy={displayName}
      periodLabel={periodRangeText}
      orientation="portrait"
      dataSource={dataSourceFooter}
    >
      <section className="space-y-4 mt-2">
        {/* 2 Kolom Ringkasan Rata-rata Suhu & Kelembapan Kiri - Kanan (Desain Lama Dipertahankan) */}
        <div className="grid grid-cols-2 gap-4">
          <div className="p-3.5 bg-orange-50/80 border border-orange-200 rounded-xl flex items-center justify-between">
            <div>
              <div className="text-xs font-bold uppercase tracking-wide text-orange-800 flex items-center gap-1.5">
                <ThermometerSun className="w-4 h-4 text-orange-600" />
                Rata-rata Suhu Udara
              </div>
              <div className="text-2xl font-black text-orange-950 font-mono mt-0.5">
                {summaryStats?.avgTemp ?? "-"} <span className="text-sm font-sans font-normal text-orange-700">°C</span>
              </div>
            </div>
            <div className="text-right text-xs text-orange-800 font-medium font-mono">
              <div>
                Maks: <strong className="text-red-600">{summaryStats?.highestTemp ?? "-"}°C</strong>
              </div>
              <div>
                Min: <strong className="text-blue-600">{summaryStats?.lowestTemp ?? "-"}°C</strong>
              </div>
            </div>
          </div>

          <div className="p-3.5 bg-blue-50/80 border border-blue-200 rounded-xl flex items-center justify-between">
            <div>
              <div className="text-xs font-bold uppercase tracking-wide text-blue-800 flex items-center gap-1.5">
                <Droplets className="w-4 h-4 text-blue-600" />
                Rata-rata Kelembapan Udara
              </div>
              <div className="text-2xl font-black text-blue-950 font-mono mt-0.5">
                {summaryStats?.avgHum ?? "-"} <span className="text-sm font-sans font-normal text-blue-700">%</span>
              </div>
            </div>
            <div className="text-right text-xs text-blue-800 font-medium font-mono">
              <div>
                Maks: <strong className="text-emerald-700">{summaryStats?.highestHum ?? "-"}%</strong>
              </div>
              <div>
                Min: <strong className="text-amber-700">{summaryStats?.lowestHum ?? "-"}%</strong>
              </div>
            </div>
          </div>
        </div>

        {/* 2 Kolom Grafik Berdampingan: Suhu & Kelembapan (Bebas Dark Mode & tanpa dataZoom) */}
        <div className="grid grid-cols-2 gap-4">
          <PrintLineChart
            title="Fluktuasi Suhu Udara"
            unit="°C"
            labels={chartLabels}
            series={[
              { name: "Maks", color: "#dc2626", values: weatherData.map((d) => d.temperatureMax), strokeWidth: 1.8 },
              { name: "Rerata", color: "#f97316", values: weatherData.map((d) => d.temperatureAvg), dashed: true, strokeWidth: 2 },
              { name: "Min", color: "#2563eb", values: weatherData.map((d) => d.temperatureMin), strokeWidth: 1.8 },
            ]}
            width={445}
            height={215}
            accentBg="#fff7ed"
            accentTitle="#9a3412"
          />

          <PrintLineChart
            title="Fluktuasi Kelembapan Udara"
            unit="%"
            labels={chartLabels}
            series={[
              { name: "Maks", color: "#059669", values: weatherData.map((d) => d.humidityMax), strokeWidth: 1.8 },
              { name: "Rerata", color: "#0ea5e9", values: weatherData.map((d) => d.humidityAvg), dashed: true, strokeWidth: 2 },
              { name: "Min", color: "#0284c7", values: weatherData.map((d) => d.humidityMin), strokeWidth: 1.8 },
            ]}
            width={445}
            height={215}
            yMinOverride={Math.max(0, Math.floor((summaryStats?.lowestHum ?? 20) / 10) * 10 - 5)}
            yMaxOverride={100}
            accentBg="#eff6ff"
            accentTitle="#1e40af"
            decimals={0}
          />
        </div>
      </section>

      <section className="mt-5">
        <h2 className="text-base font-bold mb-2.5 border-l-4 border-slate-800 pl-3 text-slate-900">
          Tabel Rekapitulasi Harian
        </h2>
        <div className="border border-slate-200 rounded-lg overflow-hidden bg-white">
          <table className="w-full text-xs border-collapse">
            <thead className="bg-slate-100 text-slate-700">
              <tr>
                <th className="px-2.5 py-2 text-left font-semibold border-b border-r border-slate-200" rowSpan={2}>
                  Tanggal
                </th>
                <th className="px-2 py-1.5 text-center font-semibold border-b border-r border-slate-200 text-orange-700 bg-orange-50/70" colSpan={3}>
                  Suhu (°C)
                </th>
                <th className="px-2 py-1.5 text-center font-semibold border-b border-r border-slate-200 text-blue-700 bg-blue-50/70" colSpan={3}>
                  Kelembapan (%)
                </th>
                <th className="px-2 py-1.5 text-center font-semibold border-b border-r border-slate-200 text-violet-700 bg-violet-50/70" colSpan={3}>
                  Tekanan (hPa)
                </th>
                <th className="px-2 py-1.5 text-center font-semibold border-b border-slate-200 text-teal-700 bg-teal-50/70">
                  Hujan (mm)
                </th>
              </tr>
              <tr className="text-[10.5px]">
                <th className="px-2 py-1 text-center font-medium border-b border-r border-slate-200">Maks</th>
                <th className="px-2 py-1 text-center font-medium border-b border-r border-slate-200">Rata²</th>
                <th className="px-2 py-1 text-center font-medium border-b border-r border-slate-200">Min</th>
                <th className="px-2 py-1 text-center font-medium border-b border-r border-slate-200">Maks</th>
                <th className="px-2 py-1 text-center font-medium border-b border-r border-slate-200">Rata²</th>
                <th className="px-2 py-1 text-center font-medium border-b border-r border-slate-200">Min</th>
                <th className="px-2 py-1 text-center font-medium border-b border-r border-slate-200">Maks</th>
                <th className="px-2 py-1 text-center font-medium border-b border-r border-slate-200">Rata²</th>
                <th className="px-2 py-1 text-center font-medium border-b border-r border-slate-200">Min</th>
                <th className="px-2 py-1 text-center font-medium border-b border-slate-200">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 font-mono text-[11px]">
              {weatherData.map((day, idx) => (
                <tr key={day.date} style={{ backgroundColor: idx % 2 === 1 ? "#f8fafc" : "#ffffff" }}>
                  <td className="px-2.5 py-1.5 border-r border-slate-200 font-sans font-medium whitespace-nowrap text-slate-800">
                    {formatShortDayLabel(day.date)}
                  </td>
                  <td className="px-2 py-1.5 border-r border-slate-200 text-center text-red-600 font-medium">
                    {day.temperatureMax?.toFixed(1)}
                  </td>
                  <td className="px-2 py-1.5 border-r border-slate-200 text-center text-slate-900">
                    {day.temperatureAvg?.toFixed(1)}
                  </td>
                  <td className="px-2 py-1.5 border-r border-slate-200 text-center text-blue-600">
                    {day.temperatureMin?.toFixed(1)}
                  </td>
                  <td className="px-2 py-1.5 border-r border-slate-200 text-center text-emerald-700 font-medium">
                    {day.humidityMax?.toFixed(0)}
                  </td>
                  <td className="px-2 py-1.5 border-r border-slate-200 text-center text-slate-900">
                    {day.humidityAvg?.toFixed(0)}
                  </td>
                  <td className="px-2 py-1.5 border-r border-slate-200 text-center text-amber-700">
                    {day.humidityMin?.toFixed(0)}
                  </td>
                  <td className="px-2 py-1.5 border-r border-slate-200 text-center text-violet-700 font-medium">
                    {day.pressureMax?.toFixed(1)}
                  </td>
                  <td className="px-2 py-1.5 border-r border-slate-200 text-center text-slate-900">
                    {day.pressureAvg?.toFixed(1)}
                  </td>
                  <td className="px-2 py-1.5 border-r border-slate-200 text-center text-slate-500">
                    {day.pressureMin?.toFixed(1)}
                  </td>
                  <td className="px-2 py-1.5 text-center text-teal-700 font-semibold">
                    {day.rainfallTot?.toFixed(1)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </PrintLayout>
  );

  // --- REUSABLE RENDERER 2: NEW OFFICIAL A4 PORTRAIT (4 PARAMETERS + 2x2 CHARTS + PAGINATED TABLE) ---
  const renderOfficialA4Pages = (containerId: string) => (
    <div id={containerId} className="flex flex-col gap-6">
      {/* === HALAMAN 1 === */}
      <PrintSheetPage orientation="portrait">
        <div className="flex flex-col gap-3 flex-1">
          <PrintOfficialHeader
            title="Laporan Analisis Meteorologi Periodik"
            subtitle={`Stasiun ${sensorName} • ${periodModeTitle}`}
            periodLabel={periodRangeText}
            statusLabel={offsets.enabled ? "Terkalibrasi ERA5" : "Observasi AWS"}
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
                label: "Cakupan Periode",
                value: `${weatherData.length} Hari Observasi`,
                mono: true,
                highlight: true,
              },
            ]}
          />

          {/* 1. Ringkasan Statistik 4 Parameter */}
          <PrintSectionTitle
            title="1. Ringkasan Statistik 4 Parameter Meteorologi"
            rightText={offsets.enabled ? "Offset kalibrasi ERA5 aktif" : "Nilai observasi lapangan AWS"}
            accentColor="#0f172a"
          />

          {summaryStats && (
            <div className="border border-slate-200 rounded-lg overflow-hidden bg-white">
              <table className="w-full text-[10.5px] border-collapse">
                <thead className="bg-slate-800 text-white">
                  <tr>
                    <th className="px-2.5 py-1.5 text-left font-bold">Parameter Meteorologi</th>
                    <th className="px-2.5 py-1.5 text-right font-bold">Rerata / Total</th>
                    <th className="px-2.5 py-1.5 text-right font-bold">Maksimum</th>
                    <th className="px-2.5 py-1.5 text-right font-bold">Minimum</th>
                    <th className="px-2.5 py-1.5 text-left font-bold">Ringkasan Kondisi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  <tr>
                    <td className="px-2.5 py-1.5 font-bold text-slate-800">Suhu Udara (°C)</td>
                    <td className="px-2.5 py-1.5 text-right font-mono font-bold text-orange-700">
                      {summaryStats.avgTemp.toFixed(1)} °C
                    </td>
                    <td className="px-2.5 py-1.5 text-right font-mono text-red-600 font-semibold">
                      {summaryStats.highestTemp.toFixed(1)} °C
                    </td>
                    <td className="px-2.5 py-1.5 text-right font-mono text-blue-600 font-semibold">
                      {summaryStats.lowestTemp.toFixed(1)} °C
                    </td>
                    <td className="px-2.5 py-1.5 text-slate-600 font-mono text-[10px]">
                      Rentang {(summaryStats.highestTemp - summaryStats.lowestTemp).toFixed(1)} °C
                    </td>
                  </tr>
                  <tr className="bg-slate-50/70">
                    <td className="px-2.5 py-1.5 font-bold text-slate-800">Kelembapan Relatif (%)</td>
                    <td className="px-2.5 py-1.5 text-right font-mono font-bold text-sky-700">{summaryStats.avgHum} %</td>
                    <td className="px-2.5 py-1.5 text-right font-mono text-emerald-700 font-semibold">
                      {summaryStats.highestHum} %
                    </td>
                    <td className="px-2.5 py-1.5 text-right font-mono text-amber-700 font-semibold">
                      {summaryStats.lowestHum} %
                    </td>
                    <td className="px-2.5 py-1.5 text-slate-600 font-mono text-[10px]">
                      Rentang {summaryStats.highestHum - summaryStats.lowestHum} %
                    </td>
                  </tr>
                  <tr>
                    <td className="px-2.5 py-1.5 font-bold text-slate-800">Tekanan Barometrik (hPa)</td>
                    <td className="px-2.5 py-1.5 text-right font-mono font-bold text-violet-700">
                      {summaryStats.avgPress.toFixed(1)} hPa
                    </td>
                    <td className="px-2.5 py-1.5 text-right font-mono text-slate-700 font-semibold">
                      {summaryStats.highestPress.toFixed(1)} hPa
                    </td>
                    <td className="px-2.5 py-1.5 text-right font-mono text-slate-700 font-semibold">
                      {summaryStats.lowestPress.toFixed(1)} hPa
                    </td>
                    <td className="px-2.5 py-1.5 text-slate-600 font-mono text-[10px]">
                      Variasi {(summaryStats.highestPress - summaryStats.lowestPress).toFixed(1)} hPa
                    </td>
                  </tr>
                  <tr className="bg-slate-50/70">
                    <td className="px-2.5 py-1.5 font-bold text-slate-800">Curah Hujan (mm)</td>
                    <td className="px-2.5 py-1.5 text-right font-mono font-bold text-blue-700">
                      {summaryStats.totalRain.toFixed(1)} mm
                    </td>
                    <td className="px-2.5 py-1.5 text-right font-mono text-sky-700 font-semibold">
                      {summaryStats.maxDailyRain.toFixed(1)} mm/hr
                    </td>
                    <td className="px-2.5 py-1.5 text-right font-mono text-slate-500">0.0 mm</td>
                    <td className="px-2.5 py-1.5 text-slate-600 font-mono text-[10px]">
                      {summaryStats.rainyDays} hari hujan (≥ 0.5 mm)
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}

          {/* 2. Grid Grafik 2x2 Statis (Ke-4 Parameter Lengkap) */}
          <PrintSectionTitle
            title="2. Grafik Dinamika Meteorologi (4 Parameter Lengkap)"
            rightText="Statis vektor tanpa scrollbar"
            accentColor="#0284c7"
          />

          <div className="grid grid-cols-2 gap-3">
            <PrintLineChart
              title="Suhu Udara Harian"
              unit="°C"
              labels={chartLabels}
              series={[
                { name: "Maks", color: "#dc2626", values: weatherData.map((d) => d.temperatureMax), strokeWidth: 1.5 },
                { name: "Rerata", color: "#f97316", values: weatherData.map((d) => d.temperatureAvg), dashed: true, strokeWidth: 2 },
                { name: "Min", color: "#2563eb", values: weatherData.map((d) => d.temperatureMin), strokeWidth: 1.5 },
              ]}
              width={450}
              height={fitsSingleA4 ? 158 : 240}
              accentBg="#fff7ed"
              accentTitle="#9a3412"
            />
            <PrintLineChart
              title="Kelembapan Relatif"
              unit="%"
              labels={chartLabels}
              series={[
                { name: "Maks", color: "#059669", values: weatherData.map((d) => d.humidityMax), strokeWidth: 1.5 },
                { name: "Rerata", color: "#0ea5e9", values: weatherData.map((d) => d.humidityAvg), dashed: true, strokeWidth: 2 },
                { name: "Min", color: "#0284c7", values: weatherData.map((d) => d.humidityMin), strokeWidth: 1.5 },
              ]}
              width={450}
              height={fitsSingleA4 ? 158 : 240}
              yMinOverride={Math.max(0, Math.floor((summaryStats?.lowestHum ?? 20) / 10) * 10 - 5)}
              yMaxOverride={100}
              accentBg="#eff6ff"
              accentTitle="#1e40af"
              decimals={0}
            />
            <PrintLineChart
              title="Tekanan Barometrik Permukaan"
              unit="hPa"
              labels={chartLabels}
              series={[
                { name: "Maks", color: "#7c3aed", values: weatherData.map((d) => d.pressureMax), strokeWidth: 1.5 },
                { name: "Rerata", color: "#9333ea", values: weatherData.map((d) => d.pressureAvg), dashed: true, strokeWidth: 2 },
                { name: "Min", color: "#c084fc", values: weatherData.map((d) => d.pressureMin), strokeWidth: 1.5 },
              ]}
              width={450}
              height={fitsSingleA4 ? 158 : 240}
              accentBg="#f5f3ff"
              accentTitle="#5b21b6"
            />
            <PrintRainBarChart
              title="Akumulasi Curah Hujan Harian"
              labels={chartLabels}
              values={weatherData.map((d) => d.rainfallTot || 0)}
              showCumulative={false}
              width={450}
              height={fitsSingleA4 ? 158 : 240}
              accentBg="#f0f9ff"
              accentTitle="#0369a1"
            />
          </div>

          {/* 3. Tabel Harian (di Halaman 1 bila <= 12 hari, atau pengantar ke Halaman 2+ bila > 12 hari) */}
          {fitsSingleA4 ? (
            <>
              <PrintSectionTitle
                title="3. Tabel Rekapitulasi Harian & Ringkasan Periode"
                rightText={`${weatherData.length} hari + baris rerata/total`}
                accentColor="#0f172a"
              />
              {renderA4DailyTable(weatherData, true, true)}
            </>
          ) : (
            <div className="mt-auto p-3 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
              <strong className="text-slate-800">Lampiran Tabel Harian ({weatherData.length} Hari):</strong> Rincian
              rekapitulasi numerik harian beserta baris rerata dan total periode disajikan secara utuh pada{" "}
              <strong className="text-slate-900">
                Halaman 2{a4TotalPages > 2 ? ` s/d ${a4TotalPages}` : ""}
              </strong>{" "}
              untuk menjaga keterbacaan cetak A4.
            </div>
          )}
        </div>

        <PrintOfficialFooter dataSource={dataSourceFooter} pageNumber={1} totalPages={a4TotalPages} />
      </PrintSheetPage>

      {/* === HALAMAN 2+ (OTOMATIS JIKA RENTANG > 12 HARI) === */}
      {!fitsSingleA4 &&
        paginatedTableChunks.map((chunk, chunkIdx) => {
          const pageNo = chunkIdx + 2;
          const isLastPage = chunkIdx === paginatedTableChunks.length - 1;
          return (
            <PrintSheetPage key={pageNo} orientation="portrait">
              <div className="flex flex-col gap-3.5 flex-1">
                <PrintRunningHeader
                  title="Laporan Analisis Meteorologi Periodik"
                  sensorName={sensorName}
                  periodLabel={periodRangeText}
                  pageNumber={pageNo}
                  totalPages={a4TotalPages}
                />

                <PrintSectionTitle
                  title={`3. Tabel Rekapitulasi Harian${paginatedTableChunks.length > 1 ? ` (Bagian ${chunkIdx + 1}/${paginatedTableChunks.length})` : ""}`}
                  rightText={`${chunk.length} hari pada halaman ini`}
                  accentColor="#0f172a"
                />

                {renderA4DailyTable(chunk, isLastPage, false)}
              </div>

              <PrintOfficialFooter dataSource={dataSourceFooter} pageNumber={pageNo} totalPages={a4TotalPages} />
            </PrintSheetPage>
          );
        })}
    </div>
  );

  return (
    <div className="space-y-6">
      {/* --- CONTROL TOOLBAR --- */}
      <Card className="no-print shadow-sm border-slate-200 dark:border-slate-800">
        <CardContent className="p-4 space-y-3.5">
          {/* Baris 1: Judul & Mode Switcher (Full-Width, 1 baris bersih di desktop) */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 pb-3 border-b border-slate-100 dark:border-slate-800">
            <label className="text-sm font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-2 whitespace-nowrap">
              <CalendarIcon className="w-4 h-4 text-blue-600 shrink-0" />
              Periode Analisis Laporan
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
                  title="00:00 – 23:59 WIB (Localtime / Hari Kalender Lokal)"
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

          {/* Baris 2: Pilihan Mode Periode (Kiri) & Tombol Ekspor (Kanan) — sejajar h-9 */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant={mode === "mingguan" ? "default" : "outline"}
                size="sm"
                className={cn("h-9 text-xs px-3.5 whitespace-nowrap", mode === "mingguan" && "bg-blue-600 hover:bg-blue-700 text-white")}
                onClick={() => setMode("mingguan")}
              >
                Mingguan (Sen–Min)
              </Button>
              <Button
                variant={mode === "dasarian" ? "default" : "outline"}
                size="sm"
                className={cn("h-9 text-xs px-3.5 whitespace-nowrap", mode === "dasarian" && "bg-indigo-600 hover:bg-indigo-700 text-white")}
                onClick={() => setMode("dasarian")}
              >
                {dasarianRangeData.label}
              </Button>
              <Button
                variant={mode === "custom" ? "default" : "outline"}
                size="sm"
                className={cn("h-9 text-xs px-3.5 whitespace-nowrap", mode === "custom" && "bg-slate-700 hover:bg-slate-800 text-white")}
                onClick={() => setMode("custom")}
              >
                Custom Tanggal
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
                title="Unduh Poster Medsos (desain lama)"
              >
                <FileImage className="mr-1.5 h-3.5 w-3.5 text-green-600" /> Poster PNG
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleExportA4("pdf")}
                disabled={weatherData.length === 0 || isExporting}
                className="h-9 text-xs px-3 flex-1 sm:flex-none whitespace-nowrap"
                title="Unduh Dokumen Resmi PDF A4 (4 parameter lengkap)"
              >
                <FileType className="mr-1.5 h-3.5 w-3.5 text-red-600" /> PDF A4
              </Button>
              <Button
                className="bg-slate-800 hover:bg-slate-900 text-white h-9 text-xs px-3.5 flex-1 sm:flex-none whitespace-nowrap"
                size="sm"
                onClick={() => handleExportA4("print")}
                disabled={weatherData.length === 0 || isExporting}
                title="Cetak Dokumen Resmi A4"
              >
                <Printer className="mr-1.5 h-3.5 w-3.5" /> Cetak A4
              </Button>
            </div>
          </div>

          {/* Baris 3: Sub-Bar Navigator Periode Aktif */}
          <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800">
            {/* Mingguan Navigator */}
            {mode === "mingguan" && (
              <div className="flex items-center gap-2.5 flex-wrap">
                <div className="inline-flex items-center gap-1.5">
                  <Button variant="outline" size="icon" className="h-9 w-9 shrink-0" onClick={() => setWeekOffset((w) => w - 1)} title="Minggu sebelumnya">
                    ‹
                  </Button>
                  <div className="flex items-center gap-2.5 px-3.5 h-9 rounded-md bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800">
                    <CalendarIcon className="h-4 w-4 text-blue-500 shrink-0" />
                    <span className="text-xs font-semibold text-blue-700 dark:text-blue-300 whitespace-nowrap">
                      {weekRangeData.label}
                    </span>
                    <span className="text-slate-300 dark:text-blue-800">•</span>
                    <span className="text-xs text-blue-600 dark:text-blue-400 font-mono whitespace-nowrap">
                      {format(weekRangeData.from, "dd MMM", { locale: id })} –{" "}
                      {format(weekRangeData.to, "dd MMM yyyy", { locale: id })}
                    </span>
                  </div>
                  <Button
                    variant="outline"
                    size="icon"
                    className="h-9 w-9 shrink-0"
                    onClick={() => setWeekOffset((w) => w + 1)}
                    disabled={weekOffset >= 0}
                    title="Minggu berikutnya"
                  >
                    ›
                  </Button>
                </div>
                {weekOffset !== 0 && (
                  <Button variant="ghost" size="sm" className="h-9 text-xs text-blue-600 px-2.5" onClick={() => setWeekOffset(0)}>
                    Kembali ke Minggu Ini
                  </Button>
                )}
                {loading && <Loader2 className="h-4 w-4 animate-spin text-blue-500" />}
              </div>
            )}

            {/* Dasarian Navigator */}
            {mode === "dasarian" && (
              <div className="flex items-end gap-3 flex-wrap">
                <div className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-slate-500">Tahun</span>
                  <div className="inline-flex items-center gap-1">
                    <Button variant="outline" size="icon" className="h-9 w-8" onClick={() => setDasarianYear((y) => y - 1)}>
                      ‹
                    </Button>
                    <span className="text-xs font-semibold w-12 text-center font-mono">{dasarianYear}</span>
                    <Button
                      variant="outline"
                      size="icon"
                      className="h-9 w-8"
                      onClick={() => setDasarianYear((y) => y + 1)}
                      disabled={dasarianYear >= new Date().getFullYear()}
                    >
                      ›
                    </Button>
                  </div>
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-slate-500">Bulan</span>
                  <div className="inline-flex items-center gap-1">
                    <Button
                      variant="outline"
                      size="icon"
                      className="h-9 w-8"
                      onClick={() => {
                        if (dasarianMonth === 1) {
                          setDasarianMonth(12);
                          setDasarianYear((y) => y - 1);
                        } else setDasarianMonth((m) => m - 1);
                      }}
                    >
                      ‹
                    </Button>
                    <span className="text-xs font-semibold w-24 text-center">{MONTHS_ID[dasarianMonth - 1]}</span>
                    <Button
                      variant="outline"
                      size="icon"
                      className="h-9 w-8"
                      onClick={() => {
                        if (dasarianMonth === 12) {
                          setDasarianMonth(1);
                          setDasarianYear((y) => y + 1);
                        } else setDasarianMonth((m) => m + 1);
                      }}
                      disabled={dasarianYear >= new Date().getFullYear() && dasarianMonth >= new Date().getMonth() + 1}
                    >
                      ›
                    </Button>
                  </div>
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-slate-500">Periode</span>
                  <div className="inline-flex gap-1">
                    {([1, 2, 3] as const).map((n) => (
                      <Button
                        key={n}
                        variant={dasarianNum === n ? "default" : "outline"}
                        size="sm"
                        className={cn("h-9 text-xs px-3", dasarianNum === n && "bg-indigo-600 hover:bg-indigo-700 text-white")}
                        onClick={() => setDasarianNum(n)}
                      >
                        Das. {["I", "II", "III"][n - 1]}
                      </Button>
                    ))}
                  </div>
                </div>
                <div className="flex items-center gap-2 px-3 h-9 rounded-md bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800">
                  <CalendarIcon className="h-4 w-4 text-indigo-500 shrink-0" />
                  <span className="text-xs font-semibold text-indigo-700 dark:text-indigo-300 whitespace-nowrap">
                    {dasarianRangeData.label} – {MONTHS_ID[dasarianMonth - 1]} {dasarianYear}
                  </span>
                  <span className="text-indigo-300 dark:text-indigo-800">•</span>
                  <span className="text-xs text-indigo-600 dark:text-indigo-400 font-mono whitespace-nowrap">
                    {format(dasarianRangeData.from, "dd MMM", { locale: id })} –{" "}
                    {format(dasarianRangeData.to, "dd MMM yyyy", { locale: id })}
                  </span>
                </div>
                {loading && <Loader2 className="h-4 w-4 animate-spin text-indigo-500 mb-2.5" />}
              </div>
            )}

            {/* Custom date picker */}
            {mode === "custom" && (
              <div className="flex flex-wrap items-center gap-2">
                <DateRangePicker
                  value={dateRange}
                  onChange={setDateRange}
                  align="start"
                  triggerClassName="w-full sm:w-[300px] h-9"
                  disabled={(date) => date > new Date()}
                />
                <Button
                  onClick={generateReport}
                  disabled={loading}
                  className="w-full sm:w-auto h-9 bg-blue-600 hover:bg-blue-700 text-white flex items-center justify-center gap-2 text-xs font-semibold px-4"
                >
                  {loading ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Memproses...</span>
                    </>
                  ) : (
                    "Proses Laporan"
                  )}
                </Button>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* --- PANEL VALIDASI & KOREKSI ERA5 (dengan koordinat stasiun aktual) --- */}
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

      {/* --- VIEW MODE 1: DASHBOARD INTERAKTIF WEB --- */}
      {viewMode === "web" && (
        <div className="space-y-6">
          {offsets.enabled && (
            <div className="flex items-center gap-2 p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-lg text-xs text-emerald-800 dark:text-emerald-200">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                <strong>Mode Kalibrasi Aktif:</strong> Nilai pada grafik dan tabel telah dikoreksi dengan offset
                ERA5-Land (Suhu: {offsets.tempOffset > 0 ? "+" : ""}
                {offsets.tempOffset}°C, Kelembapan: {offsets.humOffset > 0 ? "+" : ""}
                {offsets.humOffset}%, Tekanan: {offsets.pressOffset > 0 ? "+" : ""}
                {offsets.pressOffset} hPa).
              </span>
            </div>
          )}

          <ReportPublicationCard
            title="Ringkasan Teks Publikasi Media Sosial"
            subtitle="Salin ringkasan laporan meteorologi periodik / dasarian untuk publikasi media sosial."
            text={publicationCaption}
          />

          {summaryStats && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <Card className="border-orange-100 bg-gradient-to-br from-orange-50/50 via-white to-white dark:from-slate-900 dark:to-slate-800">
                <CardContent className="p-4 space-y-2">
                  <div className="flex justify-between items-center text-xs font-semibold text-orange-700 dark:text-orange-300">
                    <span className="flex items-center gap-1.5">
                      <ThermometerSun className="w-4 h-4 text-orange-500" /> Suhu Udara
                    </span>
                    <Badge variant="outline" className="text-[10px] bg-orange-50 border-orange-200 text-orange-700">
                      Rata-rata
                    </Badge>
                  </div>
                  <div className="text-2xl font-black text-slate-900 dark:text-slate-100">
                    {summaryStats.avgTemp} <span className="text-sm font-normal text-slate-500">°C</span>
                  </div>
                  <div className="flex justify-between text-xs text-slate-500 pt-1 border-t">
                    <span>
                      Maks: <strong className="text-red-600">{summaryStats.highestTemp}°C</strong>
                    </span>
                    <span>
                      Min: <strong className="text-blue-600">{summaryStats.lowestTemp}°C</strong>
                    </span>
                  </div>
                </CardContent>
              </Card>

              <Card className="border-blue-100 bg-gradient-to-br from-blue-50/50 via-white to-white dark:from-slate-900 dark:to-slate-800">
                <CardContent className="p-4 space-y-2">
                  <div className="flex justify-between items-center text-xs font-semibold text-blue-700 dark:text-blue-300">
                    <span className="flex items-center gap-1.5">
                      <Droplets className="w-4 h-4 text-blue-500" /> Kelembapan Udara
                    </span>
                    <Badge variant="outline" className="text-[10px] bg-blue-50 border-blue-200 text-blue-700">
                      Rata-rata
                    </Badge>
                  </div>
                  <div className="text-2xl font-black text-slate-900 dark:text-slate-100">
                    {summaryStats.avgHum} <span className="text-sm font-normal text-slate-500">%</span>
                  </div>
                  <div className="flex justify-between text-xs text-slate-500 pt-1 border-t">
                    <span>
                      Maks: <strong className="text-emerald-600">{summaryStats.highestHum}%</strong>
                    </span>
                    <span>
                      Min: <strong className="text-amber-600">{summaryStats.lowestHum}%</strong>
                    </span>
                  </div>
                </CardContent>
              </Card>

              <Card className="border-violet-100 bg-gradient-to-br from-violet-50/50 via-white to-white dark:from-slate-900 dark:to-slate-800">
                <CardContent className="p-4 space-y-2">
                  <div className="flex justify-between items-center text-xs font-semibold text-violet-700 dark:text-violet-300">
                    <span className="flex items-center gap-1.5">
                      <Gauge className="w-4 h-4 text-violet-500" /> Tekanan Udara
                    </span>
                    <Badge variant="outline" className="text-[10px] bg-violet-50 border-violet-200 text-violet-700">
                      Rata-rata
                    </Badge>
                  </div>
                  <div className="text-2xl font-black text-slate-900 dark:text-slate-100">
                    {summaryStats.avgPress} <span className="text-sm font-normal text-slate-500">hPa</span>
                  </div>
                  <div className="text-xs text-slate-500 pt-1 border-t flex justify-between">
                    <span>Min: {summaryStats.lowestPress}</span>
                    <span>Maks: {summaryStats.highestPress}</span>
                  </div>
                </CardContent>
              </Card>

              <Card className="border-sky-100 bg-gradient-to-br from-sky-50/50 via-white to-white dark:from-slate-900 dark:to-slate-800">
                <CardContent className="p-4 space-y-2">
                  <div className="flex justify-between items-center text-xs font-semibold text-sky-700 dark:text-sky-300">
                    <span className="flex items-center gap-1.5">
                      <CloudRain className="w-4 h-4 text-sky-500" /> Akumulasi Hujan
                    </span>
                    <Badge variant="outline" className="text-[10px] bg-sky-50 border-sky-200 text-sky-700">
                      Total Periode
                    </Badge>
                  </div>
                  <div className="text-2xl font-black text-sky-600">
                    {summaryStats.totalRain} <span className="text-sm font-normal text-slate-500">mm</span>
                  </div>
                  <div className="text-xs text-slate-500 pt-1 border-t flex justify-between">
                    <span>Hari Hujan (≥0.5mm):</span>
                    <strong className="text-slate-700 dark:text-slate-300">{summaryStats.rainyDays} Hari</strong>
                  </div>
                </CardContent>
              </Card>
            </div>
          )}

          {/* Interactive Web Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="shadow-sm">
              <CardHeader className="py-3 px-4 bg-orange-50/60 dark:bg-orange-950/20 border-b">
                <CardTitle className="text-sm font-bold flex items-center text-orange-900 dark:text-orange-200">
                  <ThermometerSun className="w-4 h-4 mr-2 text-orange-600" />
                  Fluktuasi Suhu Udara Harian (Min, Rata-rata & Maks)
                </CardTitle>
              </CardHeader>
              <CardContent className="p-2">
                <TripleLineChart
                  data={weatherData}
                  dataKeyMax="temperatureMax"
                  dataKeyAvg="temperatureAvg"
                  dataKeyMin="temperatureMin"
                  colorMax="#dc2626"
                  colorAvg="#f97316"
                  colorMin="#2563eb"
                  unit="°C"
                  height="280px"
                />
              </CardContent>
            </Card>

            <Card className="shadow-sm">
              <CardHeader className="py-3 px-4 bg-blue-50/60 dark:bg-blue-950/20 border-b">
                <CardTitle className="text-sm font-bold flex items-center text-blue-900 dark:text-blue-200">
                  <Droplets className="w-4 h-4 mr-2 text-blue-600" />
                  Fluktuasi Kelembapan Udara Harian (Min, Rata-rata & Maks)
                </CardTitle>
              </CardHeader>
              <CardContent className="p-2">
                <TripleLineChart
                  data={weatherData}
                  dataKeyMax="humidityMax"
                  dataKeyAvg="humidityAvg"
                  dataKeyMin="humidityMin"
                  colorMax="#059669"
                  colorAvg="#0ea5e9"
                  colorMin="#0284c7"
                  unit="%"
                  height="280px"
                />
              </CardContent>
            </Card>

            <Card className="shadow-sm">
              <CardHeader className="py-3 px-4 bg-violet-50/60 dark:bg-violet-950/20 border-b">
                <CardTitle className="text-sm font-bold flex items-center text-violet-900 dark:text-violet-200">
                  <Gauge className="w-4 h-4 mr-2 text-violet-600" />
                  Tekanan Udara Permukaan (Min, Rata-rata & Maks)
                </CardTitle>
              </CardHeader>
              <CardContent className="p-2">
                <TripleLineChart
                  data={weatherData}
                  dataKeyMax="pressureMax"
                  dataKeyAvg="pressureAvg"
                  dataKeyMin="pressureMin"
                  colorMax="#7c3aed"
                  colorAvg="#a855f7"
                  colorMin="#c084fc"
                  unit="hPa"
                  height="280px"
                />
              </CardContent>
            </Card>

            <Card className="shadow-sm">
              <CardHeader className="py-3 px-4 bg-sky-50/60 dark:bg-sky-950/20 border-b">
                <CardTitle className="text-sm font-bold flex items-center text-sky-900 dark:text-sky-200">
                  <CloudRain className="w-4 h-4 mr-2 text-sky-600" />
                  Distribusi Curah Hujan Harian (Akumulasi 24 Jam)
                </CardTitle>
              </CardHeader>
              <CardContent className="p-2">
                <PrecipitationBarChart data={weatherData} height="280px" />
              </CardContent>
            </Card>
          </div>

          {/* Interactive Web Table */}
          <Card className="shadow-sm">
            <CardHeader className="py-3 px-4 border-b flex flex-row justify-between items-center">
              <CardTitle className="text-base font-bold">Tabel Rekapitulasi Meteorologi Harian</CardTitle>
              {offsets.enabled && (
                <Badge variant="outline" className="text-xs bg-emerald-50 text-emerald-700 border-emerald-300">
                  Data Terkalibrasi Aktif
                </Badge>
              )}
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 border-b">
                    <tr>
                      <th className="px-4 py-3 font-semibold border-r" rowSpan={2}>
                        Tanggal
                      </th>
                      <th className="px-3 py-2 text-center font-semibold border-r text-orange-600 bg-orange-50/40" colSpan={3}>
                        Suhu (°C)
                      </th>
                      <th className="px-3 py-2 text-center font-semibold border-r text-blue-600 bg-blue-50/40" colSpan={3}>
                        Kelembapan (%)
                      </th>
                      <th className="px-3 py-2 text-center font-semibold border-r text-violet-600 bg-violet-50/40" colSpan={3}>
                        Tekanan (hPa)
                      </th>
                      <th className="px-4 py-2 text-center font-semibold text-teal-600 bg-teal-50/40">Hujan (mm)</th>
                    </tr>
                    <tr className="border-b text-xs">
                      <th className="px-2 py-1.5 text-center text-slate-500 border-r">Maks</th>
                      <th className="px-2 py-1.5 text-center text-slate-500 border-r">Rata²</th>
                      <th className="px-2 py-1.5 text-center text-slate-500 border-r">Min</th>
                      <th className="px-2 py-1.5 text-center text-slate-500 border-r">Maks</th>
                      <th className="px-2 py-1.5 text-center text-slate-500 border-r">Rata²</th>
                      <th className="px-2 py-1.5 text-center text-slate-500 border-r">Min</th>
                      <th className="px-2 py-1.5 text-center text-slate-500 border-r">Maks</th>
                      <th className="px-2 py-1.5 text-center text-slate-500 border-r">Rata²</th>
                      <th className="px-2 py-1.5 text-center text-slate-500 border-r">Min</th>
                      <th className="px-2 py-1.5 text-center text-slate-500">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono text-xs">
                    {weatherData.map((day, idx) => (
                      <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                        <td className="px-4 py-2.5 font-sans font-medium border-r whitespace-nowrap text-slate-900 dark:text-slate-100">
                          {formatShortDayLabel(day.date)}
                        </td>
                        <td className="px-2 py-2 text-center text-red-600 border-r">{day.temperatureMax?.toFixed(1) ?? "-"}</td>
                        <td className="px-2 py-2 text-center font-semibold border-r">{day.temperatureAvg?.toFixed(1) ?? "-"}</td>
                        <td className="px-2 py-2 text-center text-blue-600 border-r">{day.temperatureMin?.toFixed(1) ?? "-"}</td>
                        <td className="px-2 py-2 text-center text-emerald-700 border-r">{day.humidityMax?.toFixed(0) ?? "-"}</td>
                        <td className="px-2 py-2 text-center font-semibold border-r">{day.humidityAvg?.toFixed(0) ?? "-"}</td>
                        <td className="px-2 py-2 text-center text-amber-600 border-r">{day.humidityMin?.toFixed(0) ?? "-"}</td>
                        <td className="px-2 py-2 text-center text-violet-700 border-r">{day.pressureMax?.toFixed(1) ?? "-"}</td>
                        <td className="px-2 py-2 text-center font-semibold border-r">{day.pressureAvg?.toFixed(1) ?? "-"}</td>
                        <td className="px-2 py-2 text-center text-violet-500 border-r">{day.pressureMin?.toFixed(1) ?? "-"}</td>
                        <td className="px-3 py-2 text-center text-teal-700 font-semibold">{day.rainfallTot?.toFixed(1) ?? "0.0"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* --- VIEW MODE 2: PRESERVED OLD DESIGN AS POSTER MEDSOS --- */}
      {viewMode === "social" && weatherData.length > 0 && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 bg-slate-100 dark:bg-slate-800 p-3 rounded-lg border">
            <span className="text-xs text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
              <Share2 className="w-4 h-4 text-emerald-600 shrink-0" />
              Desain visual poster media sosial (2 kartu ringkasan Suhu & RH + 2 grafik berdampingan + tabel ringkas).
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
            {renderSocialPoster("meteorologi-social-area")}
          </PrintPreviewViewport>
        </div>
      )}

      {/* --- VIEW MODE 3: NEW OFFICIAL A4 PRINT DOCUMENT --- */}
      {viewMode === "print" && weatherData.length > 0 && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 bg-slate-100 dark:bg-slate-800 p-3 rounded-lg border">
            <span className="text-xs text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
              <Eye className="w-4 h-4 text-blue-600 shrink-0" />
              Dokumen cetak resmi A4 Portrait ({a4TotalPages} halaman) dengan 4 parameter lengkap & grafik 2×2 statis.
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
                <Printer className="w-3.5 h-3.5 mr-1" /> Cetak A4
              </Button>
            </div>
          </div>

          <PrintPreviewViewport
            contentWidth={A4_PORTRAIT_WIDTH}
            contentHeight={A4_PORTRAIT_HEIGHT}
            pageCount={a4TotalPages}
          >
            {renderOfficialA4Pages("meteorologi-a4-area")}
          </PrintPreviewViewport>
        </div>
      )}

      {/* On-Demand Offscreen Export Portal */}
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
            ? renderSocialPoster("meteorologi-social-offscreen")
            : renderOfficialA4Pages("meteorologi-a4-offscreen")}
        </div>
      )}
    </div>
  );
}
