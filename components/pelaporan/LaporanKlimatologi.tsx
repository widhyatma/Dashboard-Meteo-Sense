"use client";

import { useState, useMemo, useCallback } from "react";
import {
  FileImage,
  FileType,
  Printer,
  Download,
  LayoutDashboard,
  Eye,
  Calendar,
  Layers,
} from "lucide-react";
import dynamic from "next/dynamic";
import useSWR from "swr";

import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { PresetSelector } from "@/components/climatology/PresetSelector";
import { SummaryCards } from "@/components/climatology/SummaryCards";
import { useToast } from "@/hooks/use-toast";
import {
  A4_LANDSCAPE_HEIGHT,
  A4_LANDSCAPE_WIDTH,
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
  generatePageCanvasesFromDOM,
  exportAsPNG,
  exportAsJPEG,
  exportAsPDF,
  printCanvases,
  stitchCanvasesVertically,
} from "@/lib/exportUtils";
import { cn } from "@/lib/utils";
import { ReportPublicationCard } from "./ReportPublicationCard";
import { SeasonalRepresentativenessReport } from "./SeasonalRepresentativenessReport";
import { detectIndonesianClimateRegime } from "@/lib/climatology/climateRepresentativeness";

const ReactECharts = dynamic(() => import("echarts-for-react"), { ssr: false });

const fetcher = (url: string) => fetch(url).then((res) => res.json());

interface LaporanKlimatologiProps {
  sensorId: string;
  sensorName: string;
  displayName: string;
  lat: number;
  lng: number;
}

const ROWS_PER_PANEL_LANDSCAPE = 16;
const ROWS_PER_PAGE_LANDSCAPE = ROWS_PER_PANEL_LANDSCAPE * 2; // 32 rows per 2-panel Landscape page

function driverStatus(value: number, positiveLabel = "Positif", negativeLabel = "Negatif") {
  if (value >= 0.5) return positiveLabel;
  if (value <= -0.5) return negativeLabel;
  return "Netral";
}

function getPrintSignalPillStyle(status?: string): { bg: string; color: string; border: string } {
  if (status === "Positif" || status === "El Niño" || status === "Active") {
    return { bg: "#fff1f2", color: "#be123c", border: "#fecdd3" };
  }
  if (status === "Negatif" || status === "La Niña" || status === "Enhanced") {
    return { bg: "#eff6ff", color: "#1d4ed8", border: "#bfdbfe" };
  }
  return { bg: "#f1f5f9", color: "#475569", border: "#cbd5e1" };
}

export default function LaporanKlimatologi({
  sensorId,
  sensorName,
  displayName,
  lat,
  lng,
}: LaporanKlimatologiProps) {
  const { toast } = useToast();

  const [preset, setPreset] = useState<string>("monthly");
  const [selectedMonth, setSelectedMonth] = useState<number>(() => new Date().getUTCMonth() + 1);
  const [selectedYear, setSelectedYear] = useState<number>(() => new Date().getUTCFullYear());
  const [selectedDasarian, setSelectedDasarian] = useState<number>(1);
  const [viewMode, setViewMode] = useState<"web" | "print">("web");

  const [isExporting, setIsExporting] = useState(false);
  const [offscreenExportActive, setOffscreenExportActive] = useState(false);

  // Construct API Query String (Always calibrated)
  const apiPath = useMemo(() => {
    if (!sensorId) return null;
    let queryParams = `sensorId=${sensorId}&preset=${preset}&calibration=true`;
    if (preset === "monthly") {
      queryParams += `&month=${selectedMonth}&year=${selectedYear}`;
    } else if (preset === "dasarian") {
      queryParams += `&month=${selectedMonth}&year=${selectedYear}&dasarian=${selectedDasarian}`;
    } else if (preset === "yearly") {
      queryParams += `&year=${selectedYear}`;
    }
    return `/api/climatology?${queryParams}`;
  }, [sensorId, preset, selectedMonth, selectedYear, selectedDasarian]);

  const { data, error, isLoading, mutate } = useSWR(apiPath, fetcher, {
    revalidateOnFocus: false,
    dedupingInterval: 10000,
  });

  // Deduped SWR (shared cache with SeasonalRepresentativenessReport) for A4 Landscape Page 1
  const { data: monsoon } = useSWR("/api/monsoon-indices", fetcher, {
    revalidateOnFocus: false,
    dedupingInterval: 60000,
  });
  const { data: drivers } = useSWR("/api/climate-drivers/summary", fetcher, {
    revalidateOnFocus: false,
    dedupingInterval: 60000,
  });

  const periodDisplayLabel = useMemo(() => {
    const monthName = new Date(selectedYear, selectedMonth - 1, 1).toLocaleString("id-ID", { month: "long" });
    if (preset === "monthly") return `${monthName} ${selectedYear}`;
    if (preset === "dasarian") {
      const roman = selectedDasarian === 1 ? "I" : selectedDasarian === 2 ? "II" : "III";
      return `Dasarian ${roman} — ${monthName} ${selectedYear}`;
    }
    if (preset === "yearly") return `Tahun ${selectedYear}`;
    return preset.toUpperCase();
  }, [preset, selectedMonth, selectedYear, selectedDasarian]);

  const climateProfile = useMemo(() => detectIndonesianClimateRegime(lat, lng), [lat, lng]);

  const driverRows = useMemo(
    () => [
      {
        label: "AUSMI",
        desc: "Monsun Australia–Indonesia",
        value:
          typeof monsoon?.current?.ausmi?.value === "number"
            ? `${monsoon.current.ausmi.value >= 0 ? "+" : ""}${monsoon.current.ausmi.value.toFixed(2)} m/s`
            : "—",
        status: monsoon?.current?.ausmi?.status || "Netral",
        source: "Open-Meteo",
      },
      {
        label: "WNPMI",
        desc: "Monsun Pasifik Barat Laut",
        value:
          typeof monsoon?.current?.wnpmi?.value === "number"
            ? `${monsoon.current.wnpmi.value >= 0 ? "+" : ""}${monsoon.current.wnpmi.value.toFixed(2)} m/s`
            : "—",
        status: monsoon?.current?.wnpmi?.status || "Netral",
        source: "Open-Meteo",
      },
      {
        label: "ONI / ENSO",
        desc: "Anomali SST Niño 3.4",
        value:
          typeof drivers?.enso?.oni === "number"
            ? `${drivers.enso.oni >= 0 ? "+" : ""}${drivers.enso.oni.toFixed(2)} °C`
            : "—",
        status: drivers?.enso?.status || driverStatus(Number(drivers?.enso?.oni ?? 0), "El Niño", "La Niña"),
        source: "NOAA CPC",
      },
      {
        label: "DMI / IOD",
        desc: "Dipol Samudra Hindia",
        value:
          typeof drivers?.iod?.dmi === "number"
            ? `${drivers.iod.dmi >= 0 ? "+" : ""}${drivers.iod.dmi.toFixed(2)} °C`
            : "—",
        status: drivers?.iod?.status || "Netral",
        source: "NOAA / BoM",
      },
      {
        label: "MJO",
        desc: `Osilasi Madden-Julian (Fase ${drivers?.mjo?.phase ?? "-"})`,
        value: typeof drivers?.mjo?.amplitude === "number" ? drivers.mjo.amplitude.toFixed(2) : "—",
        status: drivers?.mjo?.status || "Netral",
        source: "BoM Australia",
      },
    ],
    [monsoon, drivers]
  );

  const waitNextPaint = () =>
    new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 60)));
    });

  const handleExport = useCallback(
    async (type: "pdf" | "png" | "jpg" | "print") => {
      if (!data?.points || data.points.length === 0) return;
      setIsExporting(true);
      toast({ title: "Memproses Dokumen Klimatologi (A4 Landscape)...", description: "Merender halaman cetak." });

      const needOffscreen = viewMode !== "print";
      const containerId = needOffscreen ? "klimatologi-a4-offscreen" : "klimatologi-a4-area";

      try {
        if (needOffscreen) {
          setOffscreenExportActive(true);
          await waitNextPaint();
        }

        const canvases = await generatePageCanvasesFromDOM(containerId);
        if (canvases.length === 0) throw new Error("Gagal merender halaman cetak A4 Landscape.");

        const filename = `Laporan_Klimatologi_A4_${sensorName.replace(/\s+/g, "_")}_${preset}_${selectedYear}`;

        if (type === "pdf") {
          exportAsPDF(canvases, filename, "landscape");
          toast({ title: "Berhasil", description: `Dokumen PDF A4 Landscape (${canvases.length} halaman) berhasil diunduh.` });
        } else if (type === "print") {
          printCanvases(canvases, "landscape");
          toast({ title: "Siap Cetak", description: `Membuka dialog cetak (${canvases.length} halaman Landscape).` });
        } else {
          const stitched = stitchCanvasesVertically(canvases);
          if (stitched) {
            if (type === "png") exportAsPNG(stitched, filename);
            else exportAsJPEG(stitched, filename);
          }
          toast({ title: "Berhasil", description: `Gambar laporan klimatologi berhasil diunduh (${type.toUpperCase()}).` });
        }
      } catch (err: any) {
        toast({
          variant: "destructive",
          title: "Ekspor Gagal",
          description: err?.message || "Gagal membuat dokumen klimatologi.",
        });
      } finally {
        setOffscreenExportActive(false);
        setIsExporting(false);
      }
    },
    [data?.points, viewMode, sensorName, preset, selectedYear, toast]
  );

  const handleDownloadCSV = () => {
    if (!data?.points || data.points.length === 0) return;
    const headers = [
      "Timestamp (UTC)",
      "Suhu Rata-rata (°C)",
      "Suhu Maks (°C)",
      "Suhu Min (°C)",
      "Curah Hujan (mm)",
      "Kelembapan Rata-rata (%)",
      "Tekanan Rata-rata (hPa)",
    ];
    const rows = data.points.map(
      (p: any) =>
        `"${p.timeKey}",${p.temperatureMean},${p.temperatureMax},${p.temperatureMin},${
          p.rainfallAccumulation ?? p.rainfallTotal ?? 0
        },${p.humidityMean},${p.pressureMean}`
    );
    const csvContent = [headers.join(","), ...rows].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `Laporan_Klimatologi_${sensorName.replace(/\s+/g, "_")}_${preset}.csv`);
    link.click();
    URL.revokeObjectURL(url);
  };

  // Interactive ECharts Climatology Multi-Series Chart (Web Mode)
  const climatologyChartOption = useMemo(() => {
    if (!data?.points || data.points.length === 0) return null;

    const labels = data.points.map((p: any) => p.timeKey);
    const temps = data.points.map((p: any) => p.temperatureMean);
    const tempMaxs = data.points.map((p: any) => p.temperatureMax);
    const tempMins = data.points.map((p: any) => p.temperatureMin);
    const rains = data.points.map((p: any) => p.rainfallAccumulation ?? p.rainfallTotal ?? 0);
    const hums = data.points.map((p: any) => p.humidityMean);

    return {
      tooltip: {
        trigger: "axis",
        axisPointer: {
          type: "cross",
          label: {
            backgroundColor: "#334155",
            formatter: (params: any) => {
              if (params.axisDimension === "y") {
                const val = Number(params.value);
                return Number.isFinite(val) ? val.toFixed(2) : params.value;
              }
              return params.value;
            },
          },
        },
        formatter: (params: any) => {
          if (!Array.isArray(params) || params.length === 0) return "";
          let html = `<div class="text-xs font-sans"><div class="font-bold mb-1 border-b pb-1 text-slate-500">${params[0].axisValue}</div>`;
          params.forEach((item: any) => {
            let unit = "°C";
            if (item.seriesName === "Curah Hujan") unit = "mm";
            else if (item.seriesName === "Kelembapan") unit = "%";
            const val = item.value != null ? `${Number(item.value).toFixed(2)} ${unit}` : "—";
            html += `<div class="flex items-center justify-between gap-4 py-0.5">
              <span>${item.marker} ${item.seriesName}:</span>
              <strong class="font-mono">${val}</strong>
            </div>`;
          });
          html += "</div>";
          return html;
        },
      },
      legend: {
        data: ["Suhu Rata²", "Suhu Maks", "Suhu Min", "Curah Hujan", "Kelembapan"],
        top: 0,
        textStyle: { color: "#64748B" },
      },
      grid: { left: "3%", right: "3%", bottom: "8%", top: "40px", containLabel: true },
      xAxis: {
        type: "category",
        data: labels,
        axisLine: { lineStyle: { color: "#CBD5E1" } },
      },
      yAxis: [
        {
          type: "value",
          name: "°C / %",
          scale: true,
          splitLine: { lineStyle: { color: "#F1F5F9" } },
        },
        {
          type: "value",
          name: "Hujan (mm)",
          position: "right",
          splitLine: { show: false },
        },
      ],
      dataZoom: [
        { type: "inside", start: 0, end: 100 },
        { type: "slider", start: 0, end: 100, height: 16, bottom: 0 },
      ],
      series: [
        {
          name: "Curah Hujan",
          type: "bar",
          yAxisIndex: 1,
          data: rains,
          itemStyle: { color: "#38BDF8", borderRadius: [4, 4, 0, 0] },
        },
        {
          name: "Suhu Rata²",
          type: "line",
          data: temps,
          itemStyle: { color: "#F97316" },
          lineStyle: { width: 3 },
          smooth: true,
        },
        {
          name: "Suhu Maks",
          type: "line",
          data: tempMaxs,
          itemStyle: { color: "#EF4444" },
          smooth: true,
        },
        {
          name: "Suhu Min",
          type: "line",
          data: tempMins,
          itemStyle: { color: "#3B82F6" },
          smooth: true,
        },
        {
          name: "Kelembapan",
          type: "line",
          data: hums,
          itemStyle: { color: "#10B981" },
          lineStyle: { width: 2, type: "dashed" },
          smooth: true,
        },
      ],
    };
  }, [data]);

  // Bug #2 fix: read `st.rainfall?.rainDaysCount` (not nonexistent `rainyDays`)
  const publicationCaption = useMemo(() => {
    if (!data?.stats) return "";
    const st = data.stats;

    let periodLabel = "";
    if (preset === "monthly") {
      const monthName = new Date(selectedYear, selectedMonth - 1, 1)
        .toLocaleString("id-ID", { month: "long" })
        .toUpperCase();
      periodLabel = `${monthName} ${selectedYear}`;
    } else if (preset === "dasarian") {
      const monthName = new Date(selectedYear, selectedMonth - 1, 1)
        .toLocaleString("id-ID", { month: "long" })
        .toUpperCase();
      const dasarianRoman = selectedDasarian === 1 ? "I" : selectedDasarian === 2 ? "II" : "III";
      periodLabel = `DASARIAN ${dasarianRoman} ${monthName} ${selectedYear}`;
    } else if (preset === "yearly") {
      periodLabel = `TAHUN ${selectedYear}`;
    } else {
      periodLabel = preset.toUpperCase();
    }

    const rainTot = st.rainfall?.total != null ? `${st.rainfall.total.toFixed(1)} mm` : "0.0 mm";
    const rainDaysCount = st.rainfall?.rainDaysCount ?? 0;
    const rainDesc = st.rainfall?.total === 0 ? "Tidak ada hujan" : `${rainDaysCount} hari hujan`;
    const tempAvg = st.temperature?.mean != null ? `${st.temperature.mean.toFixed(1)}°C` : "—";
    const tempMax = st.temperature?.max != null ? `${st.temperature.max.toFixed(1)}°C` : "—";
    const tempMin = st.temperature?.min != null ? `${st.temperature.min.toFixed(1)}°C` : "—";
    const humAvg = st.humidity?.mean != null ? `${Math.round(st.humidity.mean)}%` : "—";
    const humMin = st.humidity?.min != null ? `${Math.round(st.humidity.min)}%` : "—";
    const humMax = st.humidity?.max != null ? `${Math.round(st.humidity.max)}%` : "—";

    const pressList = data.points
      ? data.points.map((p: any) => p.pressureMean).filter((v: any) => v != null && !isNaN(v))
      : [];
    const minPress =
      pressList.length > 0
        ? Math.min(...pressList).toFixed(1)
        : st.pressure?.mean != null
        ? st.pressure.mean.toFixed(1)
        : "—";
    const maxPress =
      pressList.length > 0
        ? Math.max(...pressList).toFixed(1)
        : st.pressure?.mean != null
        ? st.pressure.mean.toFixed(1)
        : "—";

    return `LAPORAN KLIMATOLOGI (${periodLabel})
Curah Hujan: ${rainTot} (${rainDesc})
Suhu Udara Rata-Rata: ${tempAvg} (Min: ${tempMin}, Maks: ${tempMax})
Kelembapan Udara Rata-Rata: ${humAvg} (Min: ${humMin}, Maks: ${humMax})
Tekanan Udara Rata-Rata: ${minPress} - ${maxPress} hPa`;
  }, [data, preset, selectedMonth, selectedYear, selectedDasarian]);

  // Paginate points into Landscape Page 2+ chunks (up to 32 rows per page in 2x16 side-by-side panels)
  const pointsList: any[] = useMemo(() => (Array.isArray(data?.points) ? data.points : []), [data?.points]);
  const tablePageChunks = useMemo(() => {
    if (pointsList.length === 0) return [];
    const pages: any[][] = [];
    for (let i = 0; i < pointsList.length; i += ROWS_PER_PAGE_LANDSCAPE) {
      pages.push(pointsList.slice(i, i + ROWS_PER_PAGE_LANDSCAPE));
    }
    return pages;
  }, [pointsList]);

  const a4TotalPages = 1 + Math.max(1, tablePageChunks.length);
  const dataSourceFooter = `AWS MeteoSense (${sensorName}) • Konteks Iklim Regional: Open-Meteo, NOAA CPC, BoM`;

  const formatCompactTimeKey = (timeKey: string) => {
    if (!timeKey) return "";
    if (timeKey.length >= 10 && timeKey[4] === "-" && timeKey[7] === "-") {
      return timeKey.slice(5); // MM-DD or MM-DDTHH
    }
    return timeKey;
  };

  // Helper to render one crisp panel table of climatology points
  const renderPointPanelTable = (rows: any[], startIdx: number, title?: string) => (
    <div className="border border-slate-200 rounded-lg overflow-hidden bg-white">
      {title && (
        <div className="bg-slate-800 text-white px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider">{title}</div>
      )}
      <table className="w-full text-[10px] border-collapse">
        <thead className="bg-slate-100 text-slate-700">
          <tr>
            <th className="px-2 py-1.5 text-center font-bold border-b border-r border-slate-200 w-7">#</th>
            <th className="px-2.5 py-1.5 text-left font-bold border-b border-r border-slate-200">Waktu (UTC)</th>
            <th className="px-2 py-1.5 text-center font-bold border-b border-r border-slate-200 text-orange-700">
              T Rerata
            </th>
            <th className="px-2 py-1.5 text-center font-bold border-b border-r border-slate-200 text-red-700">T Maks</th>
            <th className="px-2 py-1.5 text-center font-bold border-b border-r border-slate-200 text-blue-700">T Min</th>
            <th className="px-2 py-1.5 text-right font-bold border-b border-r border-slate-200 text-sky-700">
              Hujan (mm)
            </th>
            <th className="px-2 py-1.5 text-center font-bold border-b border-r border-slate-200 text-emerald-700">
              RH (%)
            </th>
            <th className="px-2 py-1.5 text-center font-bold border-b border-slate-200 text-violet-700">P (hPa)</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 font-mono">
          {rows.map((p: any, idx: number) => {
            const rainVal = Number(p.rainfallAccumulation ?? p.rainfallTotal ?? 0);
            return (
              <tr key={idx} style={{ backgroundColor: idx % 2 === 1 ? "#f8fafc" : "#ffffff" }}>
                <td className="px-2 py-[6px] text-center text-slate-400 border-r border-slate-100">
                  {String(startIdx + idx + 1).padStart(2, "0")}
                </td>
                <td className="px-2.5 py-[6px] font-semibold text-slate-800 border-r border-slate-100 whitespace-nowrap">
                  {p.timeKey}
                </td>
                <td className="px-2 py-[6px] text-center font-bold text-slate-900 border-r border-slate-100">
                  {p.temperatureMean != null ? `${p.temperatureMean.toFixed(1)}°` : "—"}
                </td>
                <td className="px-2 py-[6px] text-center text-red-600 border-r border-slate-100">
                  {p.temperatureMax != null ? `${p.temperatureMax.toFixed(1)}°` : "—"}
                </td>
                <td className="px-2 py-[6px] text-center text-blue-600 border-r border-slate-100">
                  {p.temperatureMin != null ? `${p.temperatureMin.toFixed(1)}°` : "—"}
                </td>
                <td
                  className={cn(
                    "px-2 py-[6px] text-right border-r border-slate-100",
                    rainVal > 0 ? "font-bold text-blue-700" : "text-slate-400"
                  )}
                >
                  {rainVal.toFixed(1)}
                </td>
                <td className="px-2 py-[6px] text-center text-emerald-700 border-r border-slate-100">
                  {p.humidityMean != null ? `${Math.round(p.humidityMean)}` : "—"}
                </td>
                <td className="px-2 py-[6px] text-center text-violet-700">
                  {p.pressureMean != null ? `${p.pressureMean.toFixed(1)}` : "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  // --- REUSABLE RENDERER: 2-PAGE A4 LANDSCAPE OFFICIAL DOCUMENT ---
  const renderOfficialLandscapePages = (containerId: string) => {
    const st = data?.stats;
    if (!st) return null;

    const chartLabels = pointsList.map((p: any) => formatCompactTimeKey(p.timeKey));

    const kpiCards = [
      {
        label: "Suhu Rerata",
        value: `${st.temperature.mean.toFixed(1)} °C`,
        sub: `Deviasi ±${st.temperature.stdDev.toFixed(1)}°C`,
        bg: "#fff7ed",
        border: "#fed7aa",
        accent: "#c2410c",
      },
      {
        label: "Suhu Maksimum",
        value: `${st.temperature.max.toFixed(1)} °C`,
        sub: "Puncak Termal",
        bg: "#fef2f2",
        border: "#fecaca",
        accent: "#b91c1c",
      },
      {
        label: "Suhu Minimum",
        value: `${st.temperature.min.toFixed(1)} °C`,
        sub: "Terendah Periode",
        bg: "#eff6ff",
        border: "#bfdbfe",
        accent: "#1d4ed8",
      },
      {
        label: "Total Curah Hujan",
        value: `${st.rainfall.total.toFixed(1)} mm`,
        sub: `Maks ${st.rainfall.maxDailyRainfall.toFixed(1)} mm/hr`,
        bg: "#eef2ff",
        border: "#c7d2fe",
        accent: "#3730a3",
      },
      {
        label: "Hari Hujan",
        value: `${st.rainfall.rainDaysCount} hari`,
        sub: "Ambang > 0.2 mm",
        bg: "#f5f3ff",
        border: "#ddd6fe",
        accent: "#6d28d9",
      },
      {
        label: "Kelembapan Rerata",
        value: `${st.humidity.mean.toFixed(1)} %`,
        sub: `${st.humidity.min.toFixed(0)}–${st.humidity.max.toFixed(0)}%`,
        bg: "#ecfdf5",
        border: "#a7f3d0",
        accent: "#047857",
      },
      {
        label: "Tekanan Rerata",
        value: `${st.pressure.mean.toFixed(1)} hPa`,
        sub: `${st.pressure.min.toFixed(0)}–${st.pressure.max.toFixed(0)} hPa`,
        bg: "#f8fafc",
        border: "#cbd5e1",
        accent: "#334155",
      },
    ];

    return (
      <div id={containerId} className="flex flex-col gap-6">
        {/* === HALAMAN 1 DARI N: STATISTIK 7 INDIKATOR, GRAFIK MULTI-VARIABEL & DIAGNOSTIK IKLIM === */}
        <PrintSheetPage orientation="landscape">
          <div className="flex flex-col gap-3 flex-1">
            <PrintOfficialHeader
              title="Laporan Analisis Klimatologi & Representativitas Musim"
              subtitle={`Stasiun ${sensorName} • Rezim ${climateProfile.regime} (Zona ${climateProfile.climateZone.code})`}
              periodLabel={periodDisplayLabel}
              statusLabel="Data Terkalibrasi"
              generatedBy={displayName}
              compact
            />

            <PrintMetaGrid
              columns={5}
              items={[
                { label: "Stasiun & ID", value: `${sensorName} (${sensorId})` },
                { label: "Koordinat", value: `${lat.toFixed(4)}°, ${lng.toFixed(4)}°`, mono: true },
                { label: "Rezim Iklim Lokal", value: climateProfile.regime },
                {
                  label: "Zona i-TMY",
                  value: `${climateProfile.climateZone.code} — ${climateProfile.climateZone.title}`,
                },
                {
                  label: "Titik Agregasi",
                  value: `${pointsList.length} interval (${st.totalRecordsCount.toLocaleString("id-ID")} rek.)`,
                  mono: true,
                  highlight: true,
                },
              ]}
            />

            {/* 7 Pure Light KPI Cards (immune to Dark Mode, no animate-pulse, exact 7-column fit) */}
            <div className="grid grid-cols-7 gap-2.5 shrink-0">
              {kpiCards.map((c) => (
                <div
                  key={c.label}
                  className="rounded-lg border px-2.5 py-2 flex flex-col justify-between"
                  style={{ backgroundColor: c.bg, borderColor: c.border }}
                >
                  <div className="text-[9px] font-extrabold uppercase tracking-wider" style={{ color: c.accent }}>
                    {c.label}
                  </div>
                  <div className="text-[19px] font-black font-mono text-slate-900 leading-tight mt-1">{c.value}</div>
                  <div className="text-[9.5px] text-slate-600 font-medium mt-0.5 truncate">{c.sub}</div>
                </div>
              ))}
            </div>

            {/* Main 2-Column Landscape Content: Left Charts (7 cols), Right Drivers & Synthesis (5 cols) */}
            <div className="grid grid-cols-12 gap-3.5 flex-1">
              {/* Left: Thermal + Precipitation Print Charts */}
              <div className="col-span-7 flex flex-col gap-2.5">
                <PrintSectionTitle
                  title="1. Grafik Seri Waktu Klimatologi (Termal & Presipitasi)"
                  rightText={`Agregasi ${preset.toUpperCase()} • ${pointsList.length} titik`}
                  accentColor="#0284c7"
                />

                <PrintLineChart
                  title="Dinamika Suhu Udara (Maks / Rerata / Min)"
                  unit="°C"
                  labels={chartLabels}
                  series={[
                    { name: "Maks", color: "#ef4444", values: pointsList.map((p) => p.temperatureMax), strokeWidth: 1.5 },
                    { name: "Rerata", color: "#f97316", values: pointsList.map((p) => p.temperatureMean), strokeWidth: 2.2 },
                    { name: "Min", color: "#3b82f6", values: pointsList.map((p) => p.temperatureMin), strokeWidth: 1.5 },
                  ]}
                  width={760}
                  height={190}
                  accentBg="#fff7ed"
                  accentTitle="#9a3412"
                />

                <PrintRainBarChart
                  title="Distribusi Curah Hujan & Akumulasi Periode"
                  labels={chartLabels}
                  values={pointsList.map((p) => Number(p.rainfallAccumulation ?? p.rainfallTotal ?? 0))}
                  showCumulative
                  width={760}
                  height={185}
                  accentBg="#f0f9ff"
                  accentTitle="#0369a1"
                />
              </div>

              {/* Right: Regional Monsoon & Climate Drivers + Synthesis */}
              <div className="col-span-5 flex flex-col gap-2.5">
                <PrintSectionTitle
                  title="2. Diagnostik Monsun & Pengendali Iklim"
                  rightText="Konteks regional terkini"
                  accentColor="#4f46e5"
                />

                <div className="border border-slate-200 rounded-lg overflow-hidden bg-white">
                  <table className="w-full text-[10.5px] border-collapse">
                    <thead className="bg-slate-800 text-white">
                      <tr>
                        <th className="px-2.5 py-1.5 text-left font-bold">Indeks Iklim</th>
                        <th className="px-2 py-1.5 text-right font-bold">Nilai</th>
                        <th className="px-2 py-1.5 text-center font-bold">Status</th>
                        <th className="px-2 py-1.5 text-left font-bold">Sumber</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {driverRows.map((row, idx) => {
                        const pill = getPrintSignalPillStyle(row.status);
                        return (
                          <tr key={row.label} style={{ backgroundColor: idx % 2 === 1 ? "#f8fafc" : "#ffffff" }}>
                            <td className="px-2.5 py-2">
                              <div className="font-bold text-slate-900 leading-tight">{row.label}</div>
                              <div className="text-[9px] text-slate-500">{row.desc}</div>
                            </td>
                            <td className="px-2 py-2 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                              {row.value}
                            </td>
                            <td className="px-2 py-2 text-center">
                              <span
                                className="inline-block px-1.5 py-0.5 rounded text-[9px] font-bold border whitespace-nowrap"
                                style={{
                                  backgroundColor: pill.bg,
                                  color: pill.color,
                                  borderColor: pill.border,
                                }}
                              >
                                {row.status}
                              </span>
                            </td>
                            <td className="px-2 py-2 text-[9.5px] text-slate-500 whitespace-nowrap">{row.source}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Synthesis Narrative Box */}
                <div className="border border-slate-200 rounded-lg bg-slate-50/90 p-3 flex-1 flex flex-col justify-between text-[10.5px] text-slate-700">
                  <div>
                    <div className="text-[10.5px] font-extrabold uppercase tracking-wide text-slate-900 border-b border-slate-200 pb-1 mb-2">
                      3. Sintesis Representativitas Musim Lokal
                    </div>
                    <ul className="space-y-1.5 list-disc pl-4 leading-snug">
                      <li>
                        <strong className="text-slate-900">Fase Monsun Regional:</strong>{" "}
                        {monsoon?.current?.seasonType || "Kondisi transisi / normal regional"}.
                      </li>
                      <li>
                        <strong className="text-slate-900">Karakteristik Termal & Hidrologi:</strong> Suhu rerata{" "}
                        <strong className="font-mono">{st.temperature.mean.toFixed(1)}°C</strong> (rentang{" "}
                        <span className="font-mono">
                          {st.temperature.min.toFixed(1)}–{st.temperature.max.toFixed(1)}°C
                        </span>
                        ) dengan akumulasi hujan <strong className="font-mono">{st.rainfall.total.toFixed(1)} mm</strong>{" "}
                        pada <strong className="font-mono">{st.rainfall.rainDaysCount}</strong> hari hujan.
                      </li>
                      <li>
                        <strong className="text-slate-900">Profil Klimatologis Lokasi:</strong> Rezim{" "}
                        <strong>{climateProfile.regime}</strong> ({climateProfile.climateZone.code}{" "}
                        {climateProfile.climateZone.title}) pada koordinat{" "}
                        <span className="font-mono">
                          {lat.toFixed(2)}°, {lng.toFixed(2)}°
                        </span>
                        .
                      </li>
                    </ul>
                  </div>

                  <div className="mt-2 pt-2 border-t border-slate-200 text-[9.5px] text-slate-500">
                    Tabel lengkap rincian seri waktu agregasi ({pointsList.length} interval) disajikan pada{" "}
                    <strong className="text-slate-800">
                      Halaman 2{a4TotalPages > 2 ? ` s/d ${a4TotalPages}` : ""}
                    </strong>
                    .
                  </div>
                </div>
              </div>
            </div>
          </div>

          <PrintOfficialFooter dataSource={dataSourceFooter} pageNumber={1} totalPages={a4TotalPages} />
        </PrintSheetPage>

        {/* === HALAMAN 2+: TABEL SERI WAKTU AGREGASI (1-PANEL ATAU 2-PANEL SIDE-BY-SIDE) === */}
        {(tablePageChunks.length > 0 ? tablePageChunks : [[]]).map((chunk, chunkIdx) => {
          const pageNo = chunkIdx + 2;
          const isLastPage = chunkIdx === Math.max(0, tablePageChunks.length - 1);
          const baseIndex = chunkIdx * ROWS_PER_PAGE_LANDSCAPE;
          const useTwoPanels = chunk.length > ROWS_PER_PANEL_LANDSCAPE;
          const leftPanel = useTwoPanels ? chunk.slice(0, ROWS_PER_PANEL_LANDSCAPE) : chunk;
          const rightPanel = useTwoPanels ? chunk.slice(ROWS_PER_PANEL_LANDSCAPE) : [];

          return (
            <PrintSheetPage key={pageNo} orientation="landscape">
              <div className="flex flex-col gap-3 flex-1">
                <PrintRunningHeader
                  title="Laporan Analisis Klimatologi & Representativitas Musim"
                  sensorName={sensorName}
                  periodLabel={periodDisplayLabel}
                  pageNumber={pageNo}
                  totalPages={a4TotalPages}
                />

                <PrintSectionTitle
                  title={`4. Tabel Seri Waktu Agregasi Klimatologi (${preset.toUpperCase()})${
                    tablePageChunks.length > 1 ? ` — Bagian ${chunkIdx + 1}/${tablePageChunks.length}` : ""
                  }`}
                  rightText={`${chunk.length} baris pada halaman ini • Total ${pointsList.length} interval`}
                  accentColor="#0f172a"
                />

                {useTwoPanels ? (
                  <div className="grid grid-cols-2 gap-3.5 items-start">
                    {renderPointPanelTable(
                      leftPanel,
                      baseIndex,
                      `Panel A (Baris ${baseIndex + 1} – ${baseIndex + leftPanel.length})`
                    )}
                    {renderPointPanelTable(
                      rightPanel,
                      baseIndex + leftPanel.length,
                      `Panel B (Baris ${baseIndex + leftPanel.length + 1} – ${baseIndex + chunk.length})`
                    )}
                  </div>
                ) : (
                  renderPointPanelTable(chunk, baseIndex)
                )}

                {isLastPage && (
                  <div className="mt-auto bg-slate-900 text-white rounded-lg px-4 py-2.5 flex items-center justify-between text-[11px] shrink-0">
                    <span className="font-bold uppercase tracking-wide">
                      Ringkasan Agregasi Periode ({periodDisplayLabel})
                    </span>
                    <div className="flex items-center gap-5 font-mono">
                      <span>
                        T Rerata: <strong className="text-amber-300">{st.temperature.mean.toFixed(1)}°C</strong> (
                        {st.temperature.min.toFixed(1)}–{st.temperature.max.toFixed(1)}°C)
                      </span>
                      <span>
                        RH: <strong className="text-emerald-300">{st.humidity.mean.toFixed(1)}%</strong>
                      </span>
                      <span>
                        Tekanan: <strong className="text-violet-300">{st.pressure.mean.toFixed(1)} hPa</strong>
                      </span>
                      <span>
                        Total Hujan: <strong className="text-sky-300">{st.rainfall.total.toFixed(1)} mm</strong> (
                        {st.rainfall.rainDaysCount} hr)
                      </span>
                    </div>
                  </div>
                )}
              </div>

              <PrintOfficialFooter dataSource={dataSourceFooter} pageNumber={pageNo} totalPages={a4TotalPages} />
            </PrintSheetPage>
          );
        })}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Control Toolbar */}
      <Card className="no-print shadow-sm border-slate-200 dark:border-slate-800">
        <CardContent className="p-4 space-y-3.5">
          {/* Baris 1: Judul & Mode Switcher (Full-Width) */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-3 border-b border-slate-100 dark:border-slate-800">
            <label className="text-sm font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-2 whitespace-nowrap">
              <Calendar className="w-4 h-4 text-indigo-600 shrink-0" />
              Parameter Agregasi Klimatologi
            </label>

            {/* View Mode Toggle */}
            <div className="inline-flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-lg border border-slate-200/80 dark:border-slate-700 self-start sm:self-auto">
              <Button
                variant={viewMode === "web" ? "default" : "ghost"}
                size="sm"
                onClick={() => setViewMode("web")}
                className={cn(
                  "h-7 text-xs px-3 font-medium whitespace-nowrap",
                  viewMode === "web" && "bg-white dark:bg-slate-900 text-blue-600 shadow-sm hover:bg-white dark:hover:bg-slate-900"
                )}
              >
                <LayoutDashboard className="w-3.5 h-3.5 mr-1.5" />
                Dashboard Web
              </Button>
              <Button
                variant={viewMode === "print" ? "default" : "ghost"}
                size="sm"
                onClick={() => setViewMode("print")}
                className={cn(
                  "h-7 text-xs px-3 font-medium whitespace-nowrap",
                  viewMode === "print" && "bg-white dark:bg-slate-900 text-indigo-600 shadow-sm hover:bg-white dark:hover:bg-slate-900"
                )}
              >
                <Eye className="w-3.5 h-3.5 mr-1.5" />
                Cetak (A4 Landscape)
              </Button>
            </div>
          </div>

          {/* Baris 2: Preset Selector (Kiri) & Tombol Ekspor (Kanan, baseline sejajar) */}
          <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-3">
            <PresetSelector
              preset={preset}
              setPreset={setPreset}
              selectedMonth={selectedMonth}
              setSelectedMonth={setSelectedMonth}
              selectedYear={selectedYear}
              setSelectedYear={setSelectedYear}
              selectedDasarian={selectedDasarian}
              setSelectedDasarian={setSelectedDasarian}
              isLoading={isLoading}
              onRefresh={() => mutate()}
            />

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                variant="outline"
                size="sm"
                onClick={handleDownloadCSV}
                disabled={!data?.points || data.points.length === 0}
                className="h-10 text-xs px-3 flex-1 sm:flex-none whitespace-nowrap"
              >
                <Download className="mr-1.5 h-3.5 w-3.5 text-emerald-600" /> CSV
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleExport("png")}
                disabled={!data?.points || data.points.length === 0 || isExporting}
                className="h-10 text-xs px-3 flex-1 sm:flex-none whitespace-nowrap"
              >
                <FileImage className="mr-1.5 h-3.5 w-3.5 text-green-600" /> PNG
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleExport("pdf")}
                disabled={!data?.points || data.points.length === 0 || isExporting}
                className="h-10 text-xs px-3 flex-1 sm:flex-none whitespace-nowrap"
              >
                <FileType className="mr-1.5 h-3.5 w-3.5 text-red-600" /> PDF A4
              </Button>
              <Button
                className="bg-slate-800 hover:bg-slate-900 text-white h-10 text-xs px-3.5 flex-1 sm:flex-none whitespace-nowrap"
                size="sm"
                onClick={() => handleExport("print")}
                disabled={!data?.points || data.points.length === 0 || isExporting}
              >
                <Printer className="mr-1.5 h-3.5 w-3.5" /> Cetak A4
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* --- VIEW MODE 1: DASHBOARD WEB INTERAKTIF --- */}
      {viewMode === "web" && (
        <div className="space-y-6">
          {publicationCaption && (
            <ReportPublicationCard
              title="Ringkasan Teks Publikasi Media Sosial"
              subtitle="Salin ringkasan laporan klimatologi periodik / bulanan untuk media sosial."
              text={publicationCaption}
            />
          )}

          {data?.stats && (
            <SeasonalRepresentativenessReport
              stats={data.stats}
              pointsCount={data.points?.length ?? 0}
              preset={preset}
              periodLabel={
                publicationCaption.split("\n")[0]?.replace("LAPORAN KLIMATOLOGI ", "") || preset.toUpperCase()
              }
              latitude={lat}
              longitude={lng}
            />
          )}

          {data?.stats && <SummaryCards stats={data.stats} />}

          {climatologyChartOption && (
            <Card className="shadow-sm">
              <CardHeader className="py-3 px-4 bg-slate-50 dark:bg-slate-800/60 border-b flex flex-row justify-between items-center">
                <CardTitle className="text-sm font-bold flex items-center gap-2">
                  <Layers className="w-4 h-4 text-indigo-600" />
                  Grafik Agregasi Klimatologi ({preset.toUpperCase()})
                </CardTitle>
                <Badge variant="outline" className="text-xs bg-indigo-50 text-indigo-700 border-indigo-200">
                  Kalibrasi Aktif
                </Badge>
              </CardHeader>
              <CardContent className="p-4">
                <ReactECharts option={climatologyChartOption} style={{ width: "100%", height: "320px" }} />
              </CardContent>
            </Card>
          )}

          {data?.points && data.points.length > 0 && (
            <Card className="shadow-sm">
              <CardHeader className="py-3 px-4 border-b">
                <CardTitle className="text-sm font-bold">Tabel Rincian Agregasi Data ({preset})</CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left font-mono">
                    <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 font-sans border-b">
                      <tr>
                        <th className="px-4 py-3 font-semibold border-r">Waktu (UTC)</th>
                        <th className="px-3 py-2 text-center font-semibold border-r text-orange-600">Suhu Rata² (°C)</th>
                        <th className="px-3 py-2 text-center font-semibold border-r text-red-600">Suhu Maks (°C)</th>
                        <th className="px-3 py-2 text-center font-semibold border-r text-blue-600">Suhu Min (°C)</th>
                        <th className="px-3 py-2 text-center font-semibold border-r text-sky-700">Total Hujan (mm)</th>
                        <th className="px-3 py-2 text-center font-semibold border-r text-emerald-700">Kelembapan (%)</th>
                        <th className="px-3 py-2 text-center font-semibold text-violet-700">Tekanan (hPa)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {data.points.map((p: any, idx: number) => (
                        <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                          <td className="px-4 py-2 font-sans font-medium border-r">{p.timeKey}</td>
                          <td className="px-3 py-2 text-center border-r font-semibold">
                            {p.temperatureMean?.toFixed(1) ?? "-"}
                          </td>
                          <td className="px-3 py-2 text-center border-r text-red-600">
                            {p.temperatureMax?.toFixed(1) ?? "-"}
                          </td>
                          <td className="px-3 py-2 text-center border-r text-blue-600">
                            {p.temperatureMin?.toFixed(1) ?? "-"}
                          </td>
                          <td className="px-3 py-2 text-center border-r font-semibold text-sky-700">
                            {(p.rainfallAccumulation ?? p.rainfallTotal)?.toFixed(1) ?? "0.0"}
                          </td>
                          <td className="px-3 py-2 text-center border-r text-emerald-700">
                            {p.humidityMean?.toFixed(0) ?? "-"}
                          </td>
                          <td className="px-3 py-2 text-center text-violet-700">
                            {p.pressureMean?.toFixed(1) ?? "-"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* --- VIEW MODE 2: PRATINJAU CETAK RESMI (A4 LANDSCAPE MULTI-HALAMAN) --- */}
      {viewMode === "print" && data?.stats && !error && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 bg-slate-100 dark:bg-slate-800 p-3 rounded-lg border">
            <span className="text-xs text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
              <Eye className="w-4 h-4 text-blue-600 shrink-0" />
              Pratinjau dokumen cetak resmi A4 Landscape ({a4TotalPages} halaman: Indikator + Grafik + Iklim & Tabel
              Agregasi).
            </span>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => handleExport("png")}
                disabled={isExporting}
                className="h-8 text-xs"
              >
                <FileImage className="w-3.5 h-3.5 mr-1 text-emerald-600" /> PNG
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => handleExport("pdf")}
                disabled={isExporting}
                className="h-8 text-xs"
              >
                <FileType className="w-3.5 h-3.5 mr-1 text-red-600" /> Export PDF A4
              </Button>
              <Button
                size="sm"
                onClick={() => handleExport("print")}
                disabled={isExporting}
                className="h-8 text-xs bg-slate-900 text-white"
              >
                <Printer className="w-3.5 h-3.5 mr-1" /> Cetak Landscape
              </Button>
            </div>
          </div>

          <PrintPreviewViewport
            contentWidth={A4_LANDSCAPE_WIDTH}
            contentHeight={A4_LANDSCAPE_HEIGHT}
            pageCount={a4TotalPages}
          >
            {renderOfficialLandscapePages("klimatologi-a4-area")}
          </PrintPreviewViewport>
        </div>
      )}

      {/* On-Demand Offscreen Export Portal */}
      {offscreenExportActive && data?.stats && !error && (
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
          {renderOfficialLandscapePages("klimatologi-a4-offscreen")}
        </div>
      )}
    </div>
  );
}
