"use client";

import React, { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import {
  CloudRain,
  AlertTriangle,
  CheckCircle2,
  Download,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  RotateCcw,
  Filter,
  ChevronLeft,
  ChevronRight,
  Clock,
  Activity,
  Database,
  Loader2,
  Check,
  Info,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import type { Device } from "@/lib/FetchingDevice";
import {
  batchUpdateSensorFields,
  type AuditSampleDiff,
  type BatchSensorFieldUpdate,
  type LogCorrectionResult,
  type SensorDate,
  type VariableStatsSummary,
} from "@/lib/FetchingSensorData";
import { computeStatsSummary } from "@/lib/correctionAuditHelpers";
import { isReanalysisNode } from "@/lib/nodeRole";
import type { ReferenceGuidePoint } from "@/app/api/weather/reference-guide/route";
import type { LoadedDataContext, ReferenceModelType } from "./types";
import {
  analyzeRainfallReview,
  getRainfallFlagLabel,
  type RainfallCorrectionMode,
  type RainfallFlagCode,
  type RainfallRefMode,
} from "@/lib/rainfall-qc/rainfallReviewEngine";

const ReactECharts = dynamic(() => import("echarts-for-react"), {
  ssr: false,
  loading: () => <Skeleton className="h-[320px] w-full rounded-xl" />,
});

export interface RainfallReviewPanelProps {
  rawRecords: SensorDate[];
  refStationRecords: SensorDate[];
  referenceGuidePoints: ReferenceGuidePoint[];
  referenceModelName: string;
  referenceModelType: ReferenceModelType;
  setReferenceModelType: (val: ReferenceModelType) => void;
  fetchReferenceGuide: (
    dev?: Device,
    s?: string,
    e?: string,
    m?: ReferenceModelType
  ) => void;
  loadingReference: boolean;
  solarRefStationId: string;
  setSolarRefStationId: (id: string) => void;
  fetchRefStationData: (id?: string) => void;
  loadingRefStation: boolean;
  devices: Device[];
  sensorId: string;
  selectedStationName: string;
  loadedContext: LoadedDataContext | null;
  startDateStr: string;
  endDateStr: string;
  isFilterDirty: boolean;
  isDarkMode: boolean;
  isAdmin: boolean;
  onCorrectionSuccess?: (auditResult: LogCorrectionResult | null) => Promise<void> | void;
}

type ChartViewMode = "hourly_sum" | "cumulative_curve" | "rainrate_curve";
type TableViewMode = "points" | "hourly" | "daily";

function escapeCsvCell(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return "";
  const s = String(val);
  return /[,"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function formatNum(val: number | null | undefined, decimals: number = 2): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return val.toFixed(decimals);
}

export function RainfallReviewPanel({
  rawRecords,
  refStationRecords,
  referenceGuidePoints,
  referenceModelName,
  referenceModelType,
  setReferenceModelType,
  fetchReferenceGuide,
  loadingReference,
  solarRefStationId,
  setSolarRefStationId,
  fetchRefStationData,
  loadingRefStation,
  devices,
  sensorId,
  selectedStationName,
  loadedContext,
  startDateStr,
  endDateStr,
  isFilterDirty,
  isDarkMode,
  isAdmin,
  onCorrectionSuccess,
}: RainfallReviewPanelProps) {
  const { toast } = useToast();

  // Mode analisis & pembanding
  const [correctionMode, setCorrectionMode] = useState<RainfallCorrectionMode>("repair_anomalies");
  const [refMode, setRefMode] = useState<RainfallRefMode>("reference_model");
  const [chartMode, setChartMode] = useState<ChartViewMode>("hourly_sum");
  const [tableMode, setTableMode] = useState<TableViewMode>("points");

  // Filter tabel rinci
  const [dateFilter, setDateFilter] = useState<string>("all");
  const [onlyFlagged, setOnlyFlagged] = useState<boolean>(false);
  const [onlyRainy, setOnlyRainy] = useState<boolean>(false);
  const [flagCategory, setFlagCategory] = useState<string>("all");
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(100);

  // Dialog konfirmasi simpan khusus Admin
  const [showApplyModal, setShowApplyModal] = useState<boolean>(false);
  const [confirmApplyChecked, setConfirmApplyChecked] = useState<boolean>(false);
  const [auditNotes, setAuditNotes] = useState<string>("");
  const [isApplying, setIsApplying] = useState<boolean>(false);

  const neighborStationLabel = useMemo(() => {
    if (!solarRefStationId) return "AWS Tetangga";
    const found = devices.find((d) => (d.authToken || d.id) === solarRefStationId);
    return found ? `${found.name} (${solarRefStationId})` : `Stasiun ${solarRefStationId}`;
  }, [devices, solarRefStationId]);

  const effectiveMode: RainfallCorrectionMode = isAdmin ? correctionMode : "repair_anomalies";

  // Jalankan mesin analisis curah hujan pure-TS secara sinkron & memoized
  const review = useMemo(() => {
    return analyzeRainfallReview({
      rawRecords,
      mode: effectiveMode,
      refMode,
      referenceGuidePoints,
      referenceModelLabel: referenceModelName,
      refStationRecords,
      refStationLabel: neighborStationLabel,
      rangeStartMs: loadedContext?.startMs,
      rangeEndMs: loadedContext?.endMs,
    });
  }, [
    rawRecords,
    effectiveMode,
    refMode,
    referenceGuidePoints,
    referenceModelName,
    refStationRecords,
    neighborStationLabel,
    loadedContext?.startMs,
    loadedContext?.endMs,
  ]);

  const availableDates = useMemo(() => {
    const set = new Set<string>();
    for (const p of review.points) set.add(p.wibDate);
    return Array.from(set).sort();
  }, [review.points]);

  const safeDateFilter =
    dateFilter === "all" || availableDates.includes(dateFilter) ? dateFilter : "all";

  // Filter tabel untuk mode Per Titik
  const filteredPoints = useMemo(() => {
    return review.points.filter((p) => {
      if (safeDateFilter !== "all" && p.wibDate !== safeDateFilter) return false;
      if (onlyFlagged && !p.isFlagged && !p.isModified) return false;
      if (
        onlyRainy &&
        p.deltaAfterMm <= 0 &&
        p.deltaBeforeMm <= 0 &&
        !p.isTraceTtu &&
        (p.rainrateBefore ?? 0) <= 0
      ) {
        return false;
      }
      if (flagCategory !== "all" && !p.flags.includes(flagCategory as RainfallFlagCode)) {
        return false;
      }
      return true;
    });
  }, [review.points, safeDateFilter, onlyFlagged, onlyRainy, flagCategory]);

  // Filter tabel untuk mode Per Jam (SUM)
  const filteredHourly = useMemo(() => {
    return review.hourly.filter((h) => {
      if (safeDateFilter !== "all" && h.wibDate !== safeDateFilter) return false;
      if (onlyFlagged && h.flaggedCount === 0 && h.repairedCount === 0) return false;
      if (
        onlyRainy &&
        h.sumAfterMm <= 0 &&
        h.sumBeforeMm <= 0 &&
        !h.isTraceTtu &&
        (h.referenceMm ?? 0) <= 0
      ) {
        return false;
      }
      if (flagCategory !== "all" && !h.flags.includes(flagCategory as RainfallFlagCode)) {
        return false;
      }
      return true;
    });
  }, [review.hourly, safeDateFilter, onlyFlagged, onlyRainy, flagCategory]);

  const activeTableCount =
    tableMode === "points"
      ? filteredPoints.length
      : tableMode === "hourly"
        ? filteredHourly.length
        : review.daily.length;

  const totalPages = Math.max(1, Math.ceil(activeTableCount / pageSize));
  const safePage = Math.min(page, totalPages);

  const pagedPoints = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredPoints.slice(start, start + pageSize);
  }, [filteredPoints, safePage, pageSize]);

  const pagedHourly = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredHourly.slice(start, start + pageSize);
  }, [filteredHourly, safePage, pageSize]);

  const modifiedPoints = useMemo(
    () => review.points.filter((p) => p.isModified),
    [review.points]
  );

  // Opsi Grafik Apache ECharts (sumbu-Y wajib mulai 0, mendukung Light/Dark mode)
  const chartOption = useMemo(() => {
    const axisLabelColor = isDarkMode ? "#94a3b8" : "#475569";
    const splitLineColor = isDarkMode ? "rgba(148,163,184,0.12)" : "rgba(15,23,42,0.08)";
    const tooltipBg = isDarkMode ? "rgba(15,23,42,0.95)" : "rgba(255,255,255,0.96)";
    const tooltipBorder = isDarkMode ? "#334155" : "#cbd5e1";
    const tooltipText = isDarkMode ? "#f8fafc" : "#0f172a";

    if (chartMode === "hourly_sum") {
      const hours = review.hourly;
      const labels = hours.map((h) => `${h.wibDate.slice(5)} ${h.hourLabel}`);
      const hasRef = review.referenceMetrics.available;
      const hasBeforeDiff = hours.some((h) => Math.abs(h.sumBeforeMm - h.sumAfterMm) > 0.005);

      return {
        animationDuration: 250,
        tooltip: {
          trigger: "axis",
          axisPointer: { type: "shadow" },
          backgroundColor: tooltipBg,
          borderColor: tooltipBorder,
          textStyle: { color: tooltipText, fontSize: 12 },
          formatter: (paramsList: any[]) => {
            if (!Array.isArray(paramsList) || paramsList.length === 0) return "";
            const idx = paramsList[0].dataIndex;
            const h = hours[idx];
            if (!h) return "";
            const utcStart = new Date(h.timestampMs).toISOString().replace("T", " ").slice(0, 16) + " UTC";
            const lines = [
              `<div style="font-weight:700;margin-bottom:4px;">${h.hourKeyWib} WIB</div>`,
              `<div style="font-size:11px;opacity:0.75;margin-bottom:6px;">${utcStart} · ${h.sampleCount} sampel</div>`,
            ];
            for (const p of paramsList) {
              const v = p.value == null ? "—" : `${Number(p.value).toFixed(2)} mm`;
              lines.push(
                `<div style="display:flex;justify-content:space-between;gap:14px;"><span>${p.marker}${p.seriesName}</span><b>${v}</b></div>`
              );
            }
            if (h.isTraceTtu) {
              lines.push(`<div style="margin-top:4px;color:#0284c7;font-size:11px;">Status: TTU (Trace &lt; 0.1 mm)</div>`);
            }
            if (h.flaggedCount > 0) {
              lines.push(`<div style="margin-top:2px;color:#f59e0b;font-size:11px;">Ditandai: ${h.flaggedCount} titik (${h.repairedCount} diperbaiki)</div>`);
            }
            return lines.join("");
          },
        },
        legend: {
          bottom: 4,
          type: "scroll",
          textStyle: { color: axisLabelColor, fontSize: 11 },
        },
        grid: {
          top: 38,
          left: 52,
          right: 20,
          bottom: hours.length > 24 ? 76 : 44,
        },
        ...(hours.length > 24
          ? {
              dataZoom: [
                { type: "inside", start: 0, end: 100 },
                { type: "slider", height: 18, bottom: 28 },
              ],
            }
          : {}),
        xAxis: {
          type: "category",
          data: labels,
          axisLabel: { color: axisLabelColor, fontSize: 11 },
          axisLine: { lineStyle: { color: splitLineColor } },
        },
        yAxis: {
          type: "value",
          name: "mm/jam (SUM)",
          min: 0,
          nameTextStyle: { color: axisLabelColor, fontSize: 11 },
          axisLabel: { color: axisLabelColor, fontSize: 11 },
          splitLine: { lineStyle: { color: splitLineColor } },
        },
        series: [
          ...(hasBeforeDiff
            ? [
                {
                  name: "Mentah (SUM)",
                  type: "bar",
                  barMaxWidth: 18,
                  itemStyle: { color: "rgba(239, 68, 68, 0.45)", borderRadius: [3, 3, 0, 0] },
                  data: hours.map((h) => h.sumBeforeMm),
                },
              ]
            : []),
          {
            name: "Terkoreksi (SUM)",
            type: "bar",
            barMaxWidth: 20,
            itemStyle: { color: "#0284c7", borderRadius: [3, 3, 0, 0] },
            data: hours.map((h) => h.sumAfterMm),
          },
          ...(hasRef
            ? [
                {
                  name: `Referensi (${review.referenceMetrics.sourceLabel})`,
                  type: "line",
                  smooth: false,
                  symbol: "circle",
                  symbolSize: 5,
                  lineStyle: { color: "#10b981", width: 2, type: "dashed" },
                  itemStyle: { color: "#10b981" },
                  data: hours.map((h) => h.referenceMm),
                },
              ]
            : []),
        ],
      };
    }

    // Mode kurva kronologis: Counter Kumulatif (`rainfall`) atau Laju Hujan (`rainrate`)
    // Sampling ringan agar ECharts tetap mulus bila ribuan titik
    const pts = review.points;
    const maxChartPts = 600;
    const step = Math.max(1, Math.floor(pts.length / maxChartPts));
    const sampledIndices = new Set<number>();
    for (let i = 0; i < pts.length; i += step) sampledIndices.add(i);
    for (let i = 0; i < pts.length; i++) {
      if (pts[i].isModified || pts[i].isFlagged) sampledIndices.add(i);
    }
    if (pts.length > 0) sampledIndices.add(pts.length - 1);
    const sampled = Array.from(sampledIndices)
      .sort((a, b) => a - b)
      .map((idx) => pts[idx]);

    const isCum = chartMode === "cumulative_curve";
    const beforeData = sampled.map((p) => [
      p.timestampMs,
      isCum ? p.rainfallBefore : p.rainrateBefore,
    ]);
    const afterData = sampled.map((p) => [
      p.timestampMs,
      isCum ? p.rainfallAfter : p.rainrateAfter,
    ]);
    const flaggedScatter = sampled
      .filter((p) => p.isFlagged || p.isModified)
      .map((p) => ({
        value: [p.timestampMs, isCum ? p.rainfallBefore ?? p.rainfallAfter : p.rainrateBefore ?? p.rainrateAfter],
        name: p.flags.map(getRainfallFlagLabel).join(", "),
      }))
      .filter((d) => d.value[1] !== null);

    return {
      animationDuration: 250,
      tooltip: {
        trigger: "axis",
        backgroundColor: tooltipBg,
        borderColor: tooltipBorder,
        textStyle: { color: tooltipText, fontSize: 12 },
        formatter: (paramsList: any[]) => {
          if (!Array.isArray(paramsList) || paramsList.length === 0) return "";
          const tsMs = Number(paramsList[0].value?.[0]);
          const matched = sampled.find((p) => p.timestampMs === tsMs);
          const headerWib = matched?.wibDateTime || "";
          const headerUtc = matched?.utcDateTime || "";
          const unit = isCum ? "mm" : "mm/jam";
          const lines = [
            `<div style="font-weight:700;margin-bottom:2px;">${headerWib}</div>`,
            `<div style="font-size:11px;opacity:0.75;margin-bottom:6px;">${headerUtc}</div>`,
          ];
          for (const p of paramsList) {
            const yVal = p.value?.[1];
            const fmtVal = yVal == null ? "—" : `${Number(yVal).toFixed(2)} ${unit}`;
            lines.push(
              `<div style="display:flex;justify-content:space-between;gap:14px;"><span>${p.marker}${p.seriesName}</span><b>${fmtVal}</b></div>`
            );
          }
          if (matched && matched.flags.length > 0) {
            lines.push(
              `<div style="margin-top:4px;color:#f59e0b;font-size:11px;">${matched.flags.map(getRainfallFlagLabel).join(" · ")}</div>`
            );
          }
          return lines.join("");
        },
      },
      legend: {
        bottom: 4,
        type: "scroll",
        textStyle: { color: axisLabelColor, fontSize: 11 },
      },
      grid: {
        top: 38,
        left: 56,
        right: 20,
        bottom: sampled.length > 48 ? 76 : 44,
      },
      ...(sampled.length > 48
        ? {
            dataZoom: [
              { type: "inside", start: 0, end: 100 },
              { type: "slider", height: 18, bottom: 28 },
            ],
          }
        : {}),
      xAxis: {
        type: "time",
        axisLabel: {
          color: axisLabelColor,
          fontSize: 11,
          formatter: (val: number) => {
            const d = new Date(val + 7 * 3600_000);
            const dd = String(d.getUTCDate()).padStart(2, "0");
            const mo = String(d.getUTCMonth() + 1).padStart(2, "0");
            const hh = String(d.getUTCHours()).padStart(2, "0");
            const mi = String(d.getUTCMinutes()).padStart(2, "0");
            return `${dd}/${mo}\n${hh}:${mi}`;
          },
        },
        axisLine: { lineStyle: { color: splitLineColor } },
      },
      yAxis: {
        type: "value",
        name: isCum ? "Akumulasi (mm)" : "Laju (mm/jam)",
        min: 0,
        nameTextStyle: { color: axisLabelColor, fontSize: 11 },
        axisLabel: { color: axisLabelColor, fontSize: 11 },
        splitLine: { lineStyle: { color: splitLineColor } },
      },
      series: [
        {
          name: isCum ? "Mentah (Kumulatif)" : "Mentah (Laju Hujan)",
          type: "line",
          showSymbol: false,
          lineStyle: { color: "#ef4444", width: 1.8, type: "dashed" },
          itemStyle: { color: "#ef4444" },
          data: beforeData,
        },
        {
          name: isCum ? "Terkoreksi (Kumulatif)" : "Terkoreksi (Laju Hujan)",
          type: "line",
          showSymbol: false,
          lineStyle: { color: isCum ? "#0284c7" : "#0ea5e9", width: 2.4 },
          itemStyle: { color: isCum ? "#0284c7" : "#0ea5e9" },
          data: afterData,
        },
        ...(flaggedScatter.length > 0
          ? [
              {
                name: "Titik Ditandai / Diperbaiki",
                type: "scatter",
                symbolSize: 8,
                itemStyle: { color: "#f59e0b", borderColor: "#ffffff", borderWidth: 1 },
                data: flaggedScatter,
              },
            ]
          : []),
      ],
    };
  }, [chartMode, review, isDarkMode]);

  // Ekspor aman client-side (CSV UTF-8 BOM / JSON)
  const handleExportCsv = () => {
    if (tableMode === "hourly") {
      if (filteredHourly.length === 0) return;
      const headers = [
        "Jam_WIB",
        "Sampel",
        "Mentah_SUM_mm",
        "Terkoreksi_SUM_mm",
        "Selisih_Koreksi_mm",
        "Referensi_mm",
        "Selisih_vs_Ref_mm",
        "Puncak_Laju_mm_jam",
        "Status_TTU",
        "Titik_Ditandai",
        "Flag",
      ];
      const rows = filteredHourly.map((h) =>
        [
          `${h.hourKeyWib} WIB`,
          h.sampleCount,
          h.sumBeforeMm,
          h.sumAfterMm,
          h.deltaCorrectionMm,
          h.referenceMm ?? "",
          h.diffVsRefMm ?? "",
          h.maxRainrateAfter,
          h.isTraceTtu ? "TTU" : "",
          h.flaggedCount,
          h.flags.map(getRainfallFlagLabel).join("; "),
        ]
          .map(escapeCsvCell)
          .join(",")
      );
      const blob = new Blob(["\uFEFF" + [headers.join(","), ...rows].join("\r\n")], {
        type: "text/csv;charset=utf-8;",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `tinjauan_hujan_perjam_${sensorId || "aws"}_${startDateStr}_${endDateStr}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 100);
      return;
    }

    if (tableMode === "daily") {
      if (review.daily.length === 0) return;
      const headers = [
        "Tanggal_Sinoptik_UTC",
        "Periode_WIB",
        "Total_Mentah_mm",
        "Total_Terkoreksi_mm",
        "Total_Referensi_mm",
        "Puncak_PerJam_mm",
        "Puncak_Laju_mm_jam",
        "Jam_Hujan",
        "Klasifikasi",
        "Titik_Ditandai",
      ];
      const rows = review.daily.map((d) =>
        [
          d.synopticDateUtc,
          d.periodLabelWib,
          d.totalBeforeMm,
          d.totalAfterMm,
          d.referenceTotalMm ?? "",
          d.peakHourlyMm,
          d.peakRainrateMmHr,
          d.rainyHoursCount,
          d.intensityClass,
          d.flaggedCount,
        ]
          .map(escapeCsvCell)
          .join(",")
      );
      const blob = new Blob(["\uFEFF" + [headers.join(","), ...rows].join("\r\n")], {
        type: "text/csv;charset=utf-8;",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `tinjauan_hujan_harian_${sensorId || "aws"}_${startDateStr}_${endDateStr}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 100);
      return;
    }

    if (filteredPoints.length === 0) return;
    const headers = [
      "Waktu_WIB",
      "Waktu_UTC",
      "Epoch_Sec",
      "Rainfall_Mentah_mm",
      "Rainfall_Terkoreksi_mm",
      "Rainrate_Mentah_mm_jam",
      "Rainrate_Terkoreksi_mm_jam",
      "Delta_Mentah_mm",
      "Delta_Terkoreksi_mm",
      "Status",
      "Flag",
      "Catatan",
    ];
    const rows = filteredPoints.map((p) =>
      [
        p.wibDateTime,
        p.utcDateTime,
        p.timestampSec,
        p.rainfallBefore ?? "",
        p.rainfallAfter ?? "",
        p.rainrateBefore ?? "",
        p.rainrateAfter ?? "",
        p.deltaBeforeMm,
        p.deltaAfterMm,
        p.severity,
        p.flags.map(getRainfallFlagLabel).join("; "),
        p.notes,
      ]
        .map(escapeCsvCell)
        .join(",")
    );
    const blob = new Blob(["\uFEFF" + [headers.join(","), ...rows].join("\r\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `tinjauan_hujan_titik_${sensorId || "aws"}_${startDateStr}_${endDateStr}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 100);
  };

  const handleExportJson = () => {
    if (review.points.length === 0) return;
    const payload = {
      stationId: sensorId,
      stationName: selectedStationName,
      range: { startDateStr, endDateStr },
      mode: effectiveMode,
      summary: review.summary,
      referenceMetrics: review.referenceMetrics,
      staleStatus: review.staleStatus,
      daily: review.daily,
      hourly: review.hourly,
      flaggedOrModifiedPoints: review.points.filter((p) => p.isFlagged || p.isModified),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `tinjauan_hujan_${sensorId || "aws"}_${startDateStr}_${endDateStr}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 100);
  };

  // Simpan koreksi khusus Admin melalui server-side POST /api/sensors/batch-correct
  const handleAdminApplyCorrection = async () => {
    if (!isAdmin || !sensorId || isReanalysisNode(sensorId) || modifiedPoints.length === 0) return;
    if (isFilterDirty) {
      toast({
        title: "Filter Berubah",
        description: "Muat ulang data terbaru terlebih dahulu sebelum menerapkan koreksi.",
        variant: "destructive",
      });
      return;
    }

    setIsApplying(true);
    try {
      const updates: BatchSensorFieldUpdate[] = [];
      const recordFlags: Array<{
        timestampInSeconds: number;
        status: string;
        qc_flag: 0 | 1 | 2 | 3;
      }> = [];
      const fullDiffs: Array<{ ts: number; f: string; raw: number | null; clean: number | null }> = [];
      const sampleDiffs: AuditSampleDiff[] = [];
      const statsInput: Record<string, Array<{ raw: number | null; corrected: number | null }>> = {};
      let rfCount = 0;
      let rrCount = 0;

      for (const p of modifiedPoints) {
        const rfChanged =
          p.rainfallAfter !== null &&
          (p.rainfallBefore === null || Math.abs(p.rainfallAfter - p.rainfallBefore) >= 1e-4);
        const rrChanged =
          p.rainrateAfter !== null &&
          (p.rainrateBefore === null || Math.abs(p.rainrateAfter - p.rainrateBefore) >= 1e-4);

        if (rfChanged && p.rainfallAfter !== null) {
          const cleanRf = Number(Math.max(0, Math.min(2000, p.rainfallAfter)).toFixed(3));
          updates.push({
            timestampInSeconds: p.timestampSec,
            field: "rainfall",
            newValue: cleanRf,
          });
          fullDiffs.push({
            ts: p.timestampSec,
            f: "rainfall",
            raw: p.rainfallBefore,
            clean: cleanRf,
          });
          if (!statsInput.rainfall) statsInput.rainfall = [];
          statsInput.rainfall.push({ raw: p.rainfallBefore, corrected: cleanRf });
          if (sampleDiffs.length < 20) {
            sampleDiffs.push({
              timestamp: p.timestampSec,
              field: "rainfall",
              rawVal: p.rainfallBefore,
              correctedVal: cleanRf,
              diff:
                p.rainfallBefore !== null
                  ? Number((cleanRf - p.rainfallBefore).toFixed(3))
                  : null,
              reason: p.notes,
            });
          }
          rfCount++;
        }
        if (rrChanged && p.rainrateAfter !== null) {
          const cleanRr = Number(Math.max(0, Math.min(500, p.rainrateAfter)).toFixed(3));
          updates.push({
            timestampInSeconds: p.timestampSec,
            field: "rainrate",
            newValue: cleanRr,
          });
          fullDiffs.push({
            ts: p.timestampSec,
            f: "rainrate",
            raw: p.rainrateBefore,
            clean: cleanRr,
          });
          if (!statsInput.rainrate) statsInput.rainrate = [];
          statsInput.rainrate.push({ raw: p.rainrateBefore, corrected: cleanRr });
          if (sampleDiffs.length < 20 && !rfChanged) {
            sampleDiffs.push({
              timestamp: p.timestampSec,
              field: "rainrate",
              rawVal: p.rainrateBefore,
              correctedVal: cleanRr,
              diff:
                p.rainrateBefore !== null
                  ? Number((cleanRr - p.rainrateBefore).toFixed(3))
                  : null,
              reason: p.notes,
            });
          }
          rrCount++;
        }

        if (rfChanged || rrChanged) {
          recordFlags.push({
            timestampInSeconds: p.timestampSec,
            status: effectiveMode === "reset_zero" ? "corrected_rain_reset" : "corrected_rain_qc",
            qc_flag: effectiveMode === "reset_zero" ? 3 : 1,
          });
        }
      }

      if (updates.length === 0) {
        toast({
          title: "Tidak Ada Nilai untuk Disimpan",
          description: "Tidak ditemukan nilai numerik curah hujan yang berubah.",
        });
        setShowApplyModal(false);
        return;
      }

      const affectedFields: string[] = [];
      const fieldCounts: Record<string, number> = {};
      if (rfCount > 0) {
        affectedFields.push("rainfall");
        fieldCounts.rainfall = rfCount;
      }
      if (rrCount > 0) {
        affectedFields.push("rainrate");
        fieldCounts.rainrate = rrCount;
      }
      const statsSummary: Record<string, VariableStatsSummary> = computeStatsSummary(statsInput);

      const rangeStartSec = Math.floor((loadedContext?.startMs ?? review.points[0].timestampMs) / 1000);
      const rangeEndSec = Math.floor(
        (loadedContext?.endMs ?? review.points[review.points.length - 1].timestampMs) / 1000
      );

      const res = await batchUpdateSensorFields(sensorId, updates, 250, {
        recordFlags,
        auditLog: {
          actionCategory: "anomaly_fix",
          field: "rainfall",
          affectedFields,
          fieldCounts,
          method:
            effectiveMode === "reset_zero"
              ? "rainfall_calibration_zero_reset"
              : "rainfall_counter_drop_and_qc_repair",
          parameters: {
            mode: effectiveMode,
            totalBeforeMm: review.summary.totalBeforeMm,
            totalAfterMm: review.summary.totalAfterMm,
            ghostRainReducedMm: review.summary.ghostRainReducedMm,
            transientDropCount: review.summary.transientDropCount,
          },
          range: {
            start: rangeStartSec,
            end: rangeEndSec,
            startDateFormatted: `${loadedContext?.startDateStr || startDateStr} ${loadedContext?.startTimeStr || "00:00"} WIB`,
            endDateFormatted: `${loadedContext?.endDateStr || endDateStr} ${loadedContext?.endTimeStr || "23:59"} WIB`,
          },
          pointCount: modifiedPoints.length,
          totalCheckedCount: review.summary.totalRecords,
          statsSummary,
          sampleDiffs,
          fullDiffs: fullDiffs.slice(0, 15000),
          notes:
            auditNotes.trim() ||
            (effectiveMode === "reset_zero"
              ? "Reset curah hujan & laju hujan ke 0.0 untuk pembersihan hujan palsu kalibrasi"
              : "Perbaikan drop counter kumulatif semu & sanitasi anomali curah hujan"),
        },
      });

      setShowApplyModal(false);
      setConfirmApplyChecked(false);
      setAuditNotes("");

      toast({
        variant: "success",
        title: "Koreksi Curah Hujan Tersimpan",
        description: `${res.updatedCount} pembaruan field diterapkan (${review.summary.totalBeforeMm.toFixed(2)} → ${review.summary.totalAfterMm.toFixed(2)} mm).`,
      });

      if (onCorrectionSuccess) {
        await onCorrectionSuccess(res.auditResult);
      }
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "Gagal Menyimpan Koreksi Curah Hujan",
        description: err?.message || "Terjadi kesalahan saat menyimpan koreksi ke server.",
      });
    } finally {
      setIsApplying(false);
    }
  };

  const { summary, referenceMetrics, staleStatus } = review;

  return (
    <div className="space-y-4">
      {/* 1. Header Kontrol Tinjauan Curah Hujan */}
      <Card className="rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xs bg-white dark:bg-slate-900">
        <CardHeader className="py-3.5 px-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="space-y-1">
              <CardTitle className="text-sm font-semibold flex flex-wrap items-center gap-2 text-slate-900 dark:text-slate-100">
                <CloudRain className="h-4 w-4 text-sky-600 dark:text-sky-400" />
                <span>Tinjauan &amp; Kendali Mutu Curah Hujan</span>
                <Badge
                  variant="outline"
                  className={
                    isAdmin
                      ? "text-[10px] font-semibold border-indigo-400/50 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300"
                      : "text-[10px] font-semibold border-emerald-400/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  }
                >
                  {isAdmin ? "Mode Admin · Dapat Koreksi" : "Mode Tinjauan · Hanya Baca"}
                </Badge>
              </CardTitle>
              <CardDescription className="text-xs">
                Evaluasi akumulasi curah hujan (<code>SUM</code> per jam &amp; harian 07:00–07:00 WIB), deteksi{" "}
                <em>drop</em> counter semu di luar reset 00:00 UTC, nilai sentinel, dan status TTU (&lt;0.1 mm).
              </CardDescription>
            </div>

            {/* Pemilih Mode Koreksi (Hanya untuk Admin) */}
            {isAdmin && (
              <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5 border border-slate-200 dark:border-slate-700 gap-0.5 self-start">
                <button
                  type="button"
                  onClick={() => setCorrectionMode("repair_anomalies")}
                  className={`px-2.5 py-1.5 text-xs font-semibold rounded-md transition-all flex items-center gap-1.5 cursor-pointer ${
                    correctionMode === "repair_anomalies"
                      ? "bg-white dark:bg-slate-900 text-sky-600 dark:text-sky-400 shadow-2xs"
                      : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Perbaiki Drop &amp; Anomali
                </button>
                <button
                  type="button"
                  onClick={() => setCorrectionMode("reset_zero")}
                  className={`px-2.5 py-1.5 text-xs font-semibold rounded-md transition-all flex items-center gap-1.5 cursor-pointer ${
                    correctionMode === "reset_zero"
                      ? "bg-white dark:bg-slate-900 text-rose-600 dark:text-rose-400 shadow-2xs"
                      : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                  }`}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Nolkan Hujan (Kalibrasi)
                </button>
              </div>
            )}
          </div>
        </CardHeader>

        <CardContent className="p-4 space-y-3">
          {/* Baris Pengaturan Sumber Pembanding */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-slate-500 dark:text-slate-400 font-medium">Pembanding Hujan:</span>
              <Select
                value={refMode}
                onValueChange={(v) => setRefMode(v as RainfallRefMode)}
              >
                <SelectTrigger className="h-8 text-xs w-[190px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="reference_model">Model / Reanalisis Global</SelectItem>
                  <SelectItem value="neighbor_aws">Stasiun AWS Tetangga</SelectItem>
                  <SelectItem value="none">Tanpa Pembanding</SelectItem>
                </SelectContent>
              </Select>

              {refMode === "reference_model" && (
                <>
                  <Select
                    value={referenceModelType}
                    onValueChange={(v) => {
                      const next = v as ReferenceModelType;
                      setReferenceModelType(next);
                      fetchReferenceGuide(
                        undefined,
                        loadedContext?.startDateStr || startDateStr,
                        loadedContext?.endDateStr || endDateStr,
                        next
                      );
                    }}
                  >
                    <SelectTrigger className="h-8 text-xs w-[210px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="reanalysis_firestore">Reanalisis Terpadu (30m)</SelectItem>
                      <SelectItem value="global_nwp">Model Prakiraan Global (9 km)</SelectItem>
                      <SelectItem value="global_reanalysis">Arsip Reanalisis Permukaan</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      fetchReferenceGuide(
                        undefined,
                        loadedContext?.startDateStr || startDateStr,
                        loadedContext?.endDateStr || endDateStr,
                        referenceModelType
                      )
                    }
                    disabled={loadingReference}
                    className="h-8 text-xs px-2.5"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 mr-1 ${loadingReference ? "animate-spin" : ""}`} />
                    Muat Pembanding
                  </Button>
                </>
              )}

              {refMode === "neighbor_aws" && (
                <>
                  <Select
                    value={solarRefStationId}
                    onValueChange={(v) => {
                      setSolarRefStationId(v);
                      fetchRefStationData(v);
                    }}
                  >
                    <SelectTrigger className="h-8 text-xs w-[210px]">
                      <SelectValue placeholder="Pilih AWS Tetangga" />
                    </SelectTrigger>
                    <SelectContent>
                      {devices
                        .filter((d) => (d.authToken || d.id) !== sensorId)
                        .map((d) => {
                          const id = (d.authToken || d.id) as string;
                          return (
                            <SelectItem key={d.id} value={id}>
                              {d.name} ({id})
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
                    disabled={loadingRefStation || !solarRefStationId}
                    className="h-8 text-xs px-2.5"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 mr-1 ${loadingRefStation ? "animate-spin" : ""}`} />
                    Muat Tetangga
                  </Button>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className="text-[11px] font-mono tabular-nums">
                Cakupan Jam: {summary.coveragePct.toFixed(1)}%
              </Badge>
              {staleStatus.latestWibLabel && (
                <Badge
                  variant="outline"
                  className={`text-[11px] font-mono tabular-nums ${
                    staleStatus.isStale
                      ? "border-amber-500/60 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                      : "border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                  }`}
                >
                  <Clock className="h-3 w-3 mr-1" />
                  Terakhir: {staleStatus.latestWibLabel}
                </Badge>
              )}
            </div>
          </div>

          {/* Peringatan Data Basi / Drop Counter / Tidak Ada Aktivitas Hujan */}
          {staleStatus.isStale && staleStatus.message && (
            <Alert className="border-amber-500/50 bg-amber-500/10 text-amber-900 dark:text-amber-200 py-2.5">
              <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              <AlertTitle className="text-xs font-semibold">Peringatan Keterlambatan Data</AlertTitle>
              <AlertDescription className="text-xs">{staleStatus.message}</AlertDescription>
            </Alert>
          )}

          {summary.totalRecords > 0 && !summary.hasRainActivity && (
            <Alert className="border-sky-500/40 bg-sky-500/10 text-sky-900 dark:text-sky-200 py-2.5">
              <Info className="h-4 w-4 text-sky-600 dark:text-sky-400" />
              <AlertTitle className="text-xs font-semibold">Tidak Ada Kejadian Hujan Terukur</AlertTitle>
              <AlertDescription className="text-xs">
                Seluruh {summary.totalRecords.toLocaleString("id-ID")} titik pada rentang terpilih mencatat 0.00 mm (cuaca kering atau stasiun tidak memiliki penakar hujan aktif).
              </AlertDescription>
            </Alert>
          )}

          {summary.transientDropCount > 0 && effectiveMode === "repair_anomalies" && (
            <Alert className="border-emerald-500/50 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200 py-2.5">
              <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <AlertTitle className="text-xs font-semibold">
                Terdeteksi {summary.transientDropCount} Titik Penurunan Counter Semu
              </AlertTitle>
              <AlertDescription className="text-xs tabular-nums">
                Rekonstruksi linear di luar reset 00:00 UTC (07:00 WIB) menghilangkan potensi hujan semu sebesar{" "}
                <strong>{summary.ghostRainReducedMm.toFixed(2)} mm</strong> ({summary.totalBeforeMm.toFixed(2)} →{" "}
                <strong>{summary.totalAfterMm.toFixed(2)} mm</strong>).
              </AlertDescription>
            </Alert>
          )}

          {effectiveMode === "reset_zero" && isAdmin && (
            <Alert className="border-rose-500/50 bg-rose-500/10 text-rose-900 dark:text-rose-200 py-2.5">
              <AlertTriangle className="h-4 w-4 text-rose-600 dark:text-rose-400" />
              <AlertTitle className="text-xs font-semibold">Mode Simulasi Nolkan Curah Hujan (Kalibrasi)</AlertTitle>
              <AlertDescription className="text-xs">
                Seluruh {modifiedPoints.length.toLocaleString("id-ID")} titik curah hujan/laju hujan non-nol pada rentang aktif disimulasikan menjadi <code>0.0</code>. Perubahan baru ditulis ke server setelah Anda menekan tombol terapkan &amp; mengonfirmasi dialog.
              </AlertDescription>
            </Alert>
          )}
        </CardContent>
      </Card>

      {/* 2. Ringkasan Metrik Cepat (6 Kartu KPI) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
        <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <CardContent className="p-3.5 space-y-1">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Total Hujan (SUM)
            </div>
            <div className="text-lg font-bold font-mono tabular-nums text-sky-600 dark:text-sky-400">
              {summary.isPeriodTraceTtu ? "TTU" : `${summary.totalAfterMm.toFixed(2)} mm`}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              Asli: {summary.totalBeforeMm.toFixed(2)} mm
              {summary.ghostRainReducedMm > 0.01 && (
                <span className="text-emerald-600 dark:text-emerald-400 ml-1">
                  (-{summary.ghostRainReducedMm.toFixed(2)})
                </span>
              )}
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <CardContent className="p-3.5 space-y-1">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Mutu Data Observasi
            </div>
            <div className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {summary.validRecords.toLocaleString("id-ID")}
              <span className="text-xs font-normal text-slate-400"> / {summary.totalRecords.toLocaleString("id-ID")}</span>
            </div>
            <div className="text-[11px] flex flex-wrap gap-1.5 font-mono tabular-nums">
              <span className="text-amber-600 dark:text-amber-400">Flag: {summary.flaggedRecords}</span>
              <span className="text-emerald-600 dark:text-emerald-400">Koreksi: {summary.repairedRecords}</span>
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <CardContent className="p-3.5 space-y-1">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Puncak Intensitas
            </div>
            <div className="text-lg font-bold font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
              {summary.peakHourlyAfterMm.toFixed(2)} <span className="text-xs font-medium">mm/jam</span>
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate" title={summary.peakHourlyWibLabel || undefined}>
              Laju maks: {summary.peakRainrateAfterMmHr.toFixed(1)} mm/jam
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <CardContent className="p-3.5 space-y-1">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Kejadian &amp; Intensitas
            </div>
            <div className="text-base font-bold text-slate-900 dark:text-slate-100 truncate">
              {summary.dominantIntensityClass}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {summary.rainyHoursCount} jam hujan · {summary.rainyDaysCount} hari · TTU: {summary.traceTtuCount}
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <CardContent className="p-3.5 space-y-1">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Selisih vs Referensi
            </div>
            <div className="text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
              {referenceMetrics.available
                ? `${referenceMetrics.biasTotalMm >= 0 ? "+" : ""}${referenceMetrics.biasTotalMm.toFixed(2)} mm`
                : "—"}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
              {referenceMetrics.available
                ? `Ref: ${referenceMetrics.refTotalMm.toFixed(2)} mm (${referenceMetrics.pairedHours} jam)`
                : "Pembanding belum tersedia"}
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <CardContent className="p-3.5 space-y-1">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              MAE &amp; Korelasi (Per Jam)
            </div>
            <div className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {referenceMetrics.available && referenceMetrics.maeMmPerHour !== null
                ? `${referenceMetrics.maeMmPerHour.toFixed(2)} mm/j`
                : "—"}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              r = {formatNum(referenceMetrics.pearsonR, 3)}
              {referenceMetrics.available && (
                <span className="ml-1.5">
                  · H/M/FA: {referenceMetrics.hit}/{referenceMetrics.miss}/{referenceMetrics.falseAlarm}
                </span>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 3. Grafik Perbandingan Interaktif (Apache ECharts) */}
      <Card className="rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xs bg-white dark:bg-slate-900 overflow-hidden">
        <CardHeader className="py-3 px-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div>
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <Activity className="h-4 w-4 text-sky-500" />
              Grafik Perbandingan Curah Hujan (WIB)
            </CardTitle>
            <CardDescription className="text-xs">
              Sumbu vertikal dimulai dari 0 ·{" "}
              {chartMode === "hourly_sum"
                ? "Akumulasi total per jam (SUM)"
                : chartMode === "cumulative_curve"
                  ? "Kurva counter kumulatif harian (reset 07:00 WIB / 00:00 UTC)"
                  : "Laju intensitas hujan sesaat (mm/jam)"}
            </CardDescription>
          </div>

          <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5 border border-slate-200 dark:border-slate-700 gap-0.5 self-start sm:self-auto">
            {[
              { id: "hourly_sum", label: "Per Jam (SUM)" },
              { id: "cumulative_curve", label: "Kumulatif (mm)" },
              { id: "rainrate_curve", label: "Laju (mm/jam)" },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setChartMode(tab.id as ChartViewMode)}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-all cursor-pointer ${
                  chartMode === tab.id
                    ? "bg-white dark:bg-slate-900 text-sky-600 dark:text-sky-400 shadow-2xs"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </CardHeader>

        <CardContent className="p-4">
          {review.points.length === 0 ? (
            <div className="h-[300px] flex flex-col items-center justify-center text-slate-400 space-y-2">
              <Database className="h-9 w-9 text-slate-300 dark:text-slate-700" />
              <p className="text-sm">Pilih stasiun dan rentang waktu lalu klik &quot;Muat Data&quot;.</p>
            </div>
          ) : (
            <ReactECharts
              key={chartMode}
              option={chartOption}
              notMerge={true}
              style={{ height: "330px", width: "100%" }}
              opts={{ renderer: "canvas" }}
            />
          )}
        </CardContent>

        {/* Footer Aksi Admin (Hanya Dirender Bila role Admin) */}
        {isAdmin && review.points.length > 0 && (
          <CardFooter className="py-3 px-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-3 text-slate-600 dark:text-slate-300 font-mono tabular-nums">
              <span>
                Titik berubah: <strong className="text-sky-600 dark:text-sky-400">{modifiedPoints.length}</strong>
              </span>
              <span>
                Drop semu: <strong>{summary.transientDropCount}</strong>
              </span>
              <span>
                Sentinel/Negatif: <strong>{summary.sentinelOrNegativeCount}</strong>
              </span>
              <span>
                Reset UTC sah: <strong>{summary.utcResetCount}</strong>
              </span>
            </div>

            <Button
              type="button"
              size="sm"
              onClick={() => {
                setConfirmApplyChecked(false);
                setShowApplyModal(true);
              }}
              disabled={
                modifiedPoints.length === 0 ||
                isApplying ||
                isFilterDirty ||
                isReanalysisNode(sensorId)
              }
              className={
                effectiveMode === "reset_zero"
                  ? "bg-rose-600 hover:bg-rose-700 text-white font-semibold h-9 px-4 text-xs"
                  : "bg-emerald-600 hover:bg-emerald-700 text-white font-semibold h-9 px-4 text-xs"
              }
            >
              {isApplying ? (
                <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
              ) : (
                <Check className="h-4 w-4 mr-1.5" />
              )}
              {effectiveMode === "reset_zero"
                ? `Terapkan Reset 0.0 (${modifiedPoints.length} Titik)`
                : `Terapkan Koreksi Hujan (${modifiedPoints.length} Titik)`}
            </Button>
          </CardFooter>
        )}
      </Card>

      {/* 4. Tabel Tinjauan Rinci dengan Filter & Ekspor Aman Client-Side */}
      <Card className="rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xs bg-white dark:bg-slate-900 overflow-hidden">
        <CardHeader className="py-3 px-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
            <div className="flex items-center gap-2">
              <Filter className="h-4 w-4 text-slate-500" />
              <CardTitle className="text-sm font-semibold">
                Tabel Tinjauan Rinci ({activeTableCount.toLocaleString("id-ID")} Baris)
              </CardTitle>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5 border border-slate-200 dark:border-slate-700 gap-0.5">
                {[
                  { id: "points", label: "Per Titik" },
                  { id: "hourly", label: "Per Jam (SUM)" },
                  { id: "daily", label: "Harian (07–07 WIB)" },
                ].map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setTableMode(m.id as TableViewMode);
                      setPage(1);
                    }}
                    className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-all cursor-pointer ${
                      tableMode === m.id
                        ? "bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-2xs"
                        : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleExportCsv}
                disabled={activeTableCount === 0}
                className="h-8 text-xs gap-1.5"
              >
                <Download className="h-3.5 w-3.5" />
                Unduh CSV
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleExportJson}
                disabled={review.points.length === 0}
                className="h-8 text-xs gap-1.5"
              >
                <Download className="h-3.5 w-3.5" />
                JSON
              </Button>
            </div>
          </div>

          {tableMode !== "daily" && (
            <div className="flex flex-wrap items-center gap-3 text-xs pt-1">
              {availableDates.length > 1 && (
                <Select
                  value={safeDateFilter}
                  onValueChange={(v) => {
                    setDateFilter(v);
                    setPage(1);
                  }}
                >
                  <SelectTrigger className="h-8 text-xs w-[165px]">
                    <SelectValue placeholder="Semua Tanggal" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Semua Tanggal ({availableDates.length} hr)</SelectItem>
                    {availableDates.map((d) => (
                      <SelectItem key={d} value={d}>
                        {d} (WIB)
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}

              <Select
                value={flagCategory}
                onValueChange={(v) => {
                  setFlagCategory(v);
                  setPage(1);
                }}
              >
                <SelectTrigger className="h-8 text-xs w-[205px]">
                  <SelectValue placeholder="Semua Kategori Flag" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Semua Kategori Status</SelectItem>
                  <SelectItem value="TRANSIENT_ZERO_DROP">Drop Counter Semu</SelectItem>
                  <SelectItem value="SENTINEL_ERROR">Nilai Sentinel</SelectItem>
                  <SelectItem value="NEGATIVE_VALUE">Nilai Negatif</SelectItem>
                  <SelectItem value="OUT_OF_BOUNDS">Di Luar Batas Fisik</SelectItem>
                  <SelectItem value="EXTREME_SPIKE">Lonjakan Ekstrem</SelectItem>
                  <SelectItem value="RATE_ACCUM_MISMATCH">Selisih Laju vs Akumulasi</SelectItem>
                  <SelectItem value="TRACE_TTU">TTU (Trace &lt;0.1 mm)</SelectItem>
                  <SelectItem value="UTC_DAILY_RESET_VALID">Reset Harian 00:00 UTC</SelectItem>
                </SelectContent>
              </Select>

              <label className="flex items-center gap-2 cursor-pointer">
                <Switch
                  checked={onlyFlagged}
                  onCheckedChange={(v) => {
                    setOnlyFlagged(v);
                    setPage(1);
                  }}
                />
                <span>Hanya Bermasalah / Berubah</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer">
                <Switch
                  checked={onlyRainy}
                  onCheckedChange={(v) => {
                    setOnlyRainy(v);
                    setPage(1);
                  }}
                />
                <span>Hanya Hujan (&gt;0 mm / TTU)</span>
              </label>
            </div>
          )}
        </CardHeader>

        <CardContent className="p-0">
          <ScrollArea className="max-h-[440px] w-full">
            {tableMode === "points" && (
              <Table>
                <TableHeader>
                  <TableRow className="text-[11px] bg-slate-50/70 dark:bg-slate-800/40">
                    <TableHead className="whitespace-nowrap">Waktu WIB</TableHead>
                    <TableHead className="whitespace-nowrap">Akumulasi (Asli → Koreksi)</TableHead>
                    <TableHead className="whitespace-nowrap">Laju (mm/jam)</TableHead>
                    <TableHead className="whitespace-nowrap text-right">Delta (mm)</TableHead>
                    <TableHead className="whitespace-nowrap">Status &amp; Catatan</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pagedPoints.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={5} className="text-center py-8 text-xs text-slate-400">
                        Tidak ada baris observasi yang sesuai dengan filter aktif.
                      </TableCell>
                    </TableRow>
                  ) : (
                    pagedPoints.map((p) => (
                      <TableRow
                        key={p.index}
                        className={`text-xs ${
                          p.isModified
                            ? "bg-amber-50/50 dark:bg-amber-950/15"
                            : p.isFlagged
                              ? "bg-rose-50/40 dark:bg-rose-950/15"
                              : ""
                        }`}
                      >
                        <TableCell className="whitespace-nowrap font-mono tabular-nums">
                          <div>{p.wibDateTime.replace(" WIB", "")}</div>
                          <div className="text-[10px] text-slate-400">{p.utcDateTime}</div>
                        </TableCell>
                        <TableCell className="whitespace-nowrap font-mono tabular-nums">
                          <span className={p.isModified ? "text-rose-600 dark:text-rose-400 line-through mr-1" : ""}>
                            {formatNum(p.rainfallBefore, 2)}
                          </span>
                          {p.isModified && (
                            <>
                              <span className="text-slate-400 mr-1">→</span>
                              <strong className="text-emerald-600 dark:text-emerald-400">
                                {formatNum(p.rainfallAfter, 2)}
                              </strong>
                            </>
                          )}
                          <span className="text-[10px] text-slate-400 ml-1">mm</span>
                        </TableCell>
                        <TableCell className="whitespace-nowrap font-mono tabular-nums">
                          {formatNum(p.rainrateBefore, 2)}
                          {p.rainrateBefore !== p.rainrateAfter && (
                            <span className="text-emerald-600 dark:text-emerald-400 font-semibold ml-1">
                              → {formatNum(p.rainrateAfter, 2)}
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-right font-mono tabular-nums">
                          {p.isTraceTtu ? (
                            <Badge variant="outline" className="text-[10px] border-sky-400 text-sky-600 dark:text-sky-300">
                              TTU ({p.deltaAfterMm.toFixed(3)})
                            </Badge>
                          ) : (
                            <span className={p.deltaAfterMm > 0 ? "font-semibold text-sky-600 dark:text-sky-400" : "text-slate-400"}>
                              {p.deltaAfterMm.toFixed(2)}
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="min-w-[220px]">
                          <div className="flex flex-wrap items-center gap-1 mb-0.5">
                            {p.flags.length === 0 ? (
                              <Badge variant="outline" className="text-[10px] border-emerald-400/50 text-emerald-700 dark:text-emerald-300">
                                Valid
                              </Badge>
                            ) : (
                              p.flags.map((f) => (
                                <Badge
                                  key={f}
                                  variant="outline"
                                  className={`text-[10px] ${
                                    f === "UTC_DAILY_RESET_VALID"
                                      ? "border-slate-300 text-slate-600 dark:text-slate-300"
                                      : f === "TRACE_TTU"
                                        ? "border-sky-400 text-sky-700 dark:text-sky-300"
                                        : f === "TRANSIENT_ZERO_DROP"
                                          ? "border-amber-500 text-amber-700 dark:text-amber-300"
                                          : "border-rose-500 text-rose-700 dark:text-rose-300"
                                  }`}
                                >
                                  {getRainfallFlagLabel(f)}
                                </Badge>
                              ))
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">{p.notes}</div>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            )}

            {tableMode === "hourly" && (
              <Table>
                <TableHeader>
                  <TableRow className="text-[11px] bg-slate-50/70 dark:bg-slate-800/40">
                    <TableHead className="whitespace-nowrap">Slot Jam (WIB)</TableHead>
                    <TableHead className="text-right whitespace-nowrap">Sampel</TableHead>
                    <TableHead className="text-right whitespace-nowrap">Mentah (SUM mm)</TableHead>
                    <TableHead className="text-right whitespace-nowrap">Terkoreksi (SUM mm)</TableHead>
                    <TableHead className="text-right whitespace-nowrap">Referensi (mm)</TableHead>
                    <TableHead className="text-right whitespace-nowrap">Selisih vs Ref</TableHead>
                    <TableHead className="text-right whitespace-nowrap">Maks Laju</TableHead>
                    <TableHead className="whitespace-nowrap">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pagedHourly.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={8} className="text-center py-8 text-xs text-slate-400">
                        Tidak ada slot jam yang sesuai dengan filter aktif.
                      </TableCell>
                    </TableRow>
                  ) : (
                    pagedHourly.map((h) => (
                      <TableRow key={h.hourKeyWib} className="text-xs font-mono tabular-nums">
                        <TableCell className="whitespace-nowrap">{h.hourKeyWib} WIB</TableCell>
                        <TableCell className="text-right">{h.sampleCount}</TableCell>
                        <TableCell className="text-right text-slate-500">{h.sumBeforeMm.toFixed(2)}</TableCell>
                        <TableCell className="text-right font-semibold text-sky-600 dark:text-sky-400">
                          {h.isTraceTtu ? "TTU" : h.sumAfterMm.toFixed(2)}
                        </TableCell>
                        <TableCell className="text-right text-emerald-600 dark:text-emerald-400">
                          {formatNum(h.referenceMm, 2)}
                        </TableCell>
                        <TableCell className="text-right">
                          {h.diffVsRefMm !== null
                            ? `${h.diffVsRefMm >= 0 ? "+" : ""}${h.diffVsRefMm.toFixed(2)}`
                            : "—"}
                        </TableCell>
                        <TableCell className="text-right">{h.maxRainrateAfter.toFixed(1)}</TableCell>
                        <TableCell className="font-sans">
                          {h.flaggedCount > 0 ? (
                            <Badge variant="outline" className="text-[10px] border-amber-500 text-amber-700 dark:text-amber-300">
                              {h.flaggedCount} flag · {h.repairedCount} koreksi
                            </Badge>
                          ) : h.isTraceTtu ? (
                            <Badge variant="outline" className="text-[10px] border-sky-400 text-sky-700 dark:text-sky-300">
                              TTU
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="text-[10px] border-emerald-400/50 text-emerald-700 dark:text-emerald-300">
                              Valid
                            </Badge>
                          )}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            )}

            {tableMode === "daily" && (
              <Table>
                <TableHeader>
                  <TableRow className="text-[11px] bg-slate-50/70 dark:bg-slate-800/40">
                    <TableHead className="whitespace-nowrap">Periode Harian (00:00–24:00 UTC)</TableHead>
                    <TableHead className="text-right whitespace-nowrap">Mentah (mm)</TableHead>
                    <TableHead className="text-right whitespace-nowrap">Terkoreksi (mm)</TableHead>
                    <TableHead className="text-right whitespace-nowrap">Referensi (mm)</TableHead>
                    <TableHead className="text-right whitespace-nowrap">Puncak/Jam</TableHead>
                    <TableHead className="text-right whitespace-nowrap">Jam Hujan</TableHead>
                    <TableHead className="whitespace-nowrap">Klasifikasi</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {review.daily.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className="text-center py-8 text-xs text-slate-400">
                        Belum ada data harian pada rentang ini.
                      </TableCell>
                    </TableRow>
                  ) : (
                    review.daily.map((d) => (
                      <TableRow key={d.synopticDateUtc} className="text-xs font-mono tabular-nums">
                        <TableCell className="whitespace-nowrap">
                          <div className="font-semibold">{d.synopticDateUtc}</div>
                          <div className="text-[10px] text-slate-400 font-sans">{d.periodLabelWib}</div>
                        </TableCell>
                        <TableCell className="text-right text-slate-500">{d.totalBeforeMm.toFixed(2)}</TableCell>
                        <TableCell className="text-right font-bold text-sky-600 dark:text-sky-400">
                          {d.isTraceTtu ? "TTU" : d.totalAfterMm.toFixed(2)}
                        </TableCell>
                        <TableCell className="text-right text-emerald-600 dark:text-emerald-400">
                          {formatNum(d.referenceTotalMm, 2)}
                        </TableCell>
                        <TableCell className="text-right">{d.peakHourlyMm.toFixed(2)} mm</TableCell>
                        <TableCell className="text-right">{d.rainyHoursCount}</TableCell>
                        <TableCell className="font-sans">
                          <Badge variant="outline" className="text-[10px]">
                            {d.intensityClass}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            )}
          </ScrollArea>
        </CardContent>

        {tableMode !== "daily" && activeTableCount > 0 && (
          <CardFooter className="py-2.5 px-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-slate-500">
              <span>Baris per halaman:</span>
              <Select
                value={String(pageSize)}
                onValueChange={(v) => {
                  setPageSize(Number(v));
                  setPage(1);
                }}
              >
                <SelectTrigger className="h-7 w-20 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="50">50</SelectItem>
                  <SelectItem value="100">100</SelectItem>
                  <SelectItem value="250">250</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-2 font-mono tabular-nums">
              <span className="text-slate-500">
                Halaman {safePage} / {totalPages}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="h-7 px-2"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="h-7 px-2"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </CardFooter>
        )}
      </Card>

      {/* 5. Dialog Konfirmasi Simpan Khusus Admin */}
      {isAdmin && (
        <Dialog open={showApplyModal} onOpenChange={setShowApplyModal}>
          <DialogContent className="sm:max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <DialogHeader>
              <DialogTitle className="text-base font-semibold flex items-center gap-2">
                {effectiveMode === "reset_zero" ? (
                  <RotateCcw className="h-4 w-4 text-rose-500" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                )}
                {effectiveMode === "reset_zero"
                  ? "Konfirmasi Reset Curah Hujan (0.0 mm)"
                  : "Konfirmasi Terapkan Koreksi Curah Hujan"}
              </DialogTitle>
              <DialogDescription className="text-xs">
                Perubahan ditulis melalui endpoint server terautentikasi dan tercatat otomatis di Riwayat Audit.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3 text-xs">
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3 space-y-1.5 font-mono tabular-nums">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 font-sans">Stasiun Target:</span>
                  <span className="font-semibold text-right">{selectedStationName} ({sensorId})</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 font-sans">Rentang WIB:</span>
                  <span>
                    {loadedContext?.startDateStr || startDateStr} – {loadedContext?.endDateStr || endDateStr}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 font-sans">Titik Diperbarui:</span>
                  <span className="font-semibold">{modifiedPoints.length} titik</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 font-sans">Akumulasi Periode:</span>
                  <span>
                    {summary.totalBeforeMm.toFixed(2)} mm →{" "}
                    <strong className="text-emerald-600 dark:text-emerald-400">
                      {summary.totalAfterMm.toFixed(2)} mm
                    </strong>
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="rainfall-audit-notes" className="text-xs">
                  Catatan Audit (Opsional)
                </Label>
                <Input
                  id="rainfall-audit-notes"
                  value={auditNotes}
                  onChange={(e) => setAuditNotes(e.target.value)}
                  placeholder="mis. Perbaikan drop counter semu / pembersihan hujan palsu pasca kalibrasi"
                  className="h-9 text-xs"
                />
              </div>

              <label className="flex items-start gap-2.5 rounded-lg border border-amber-300/70 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/20 p-2.5 cursor-pointer">
                <Checkbox
                  checked={confirmApplyChecked}
                  onCheckedChange={(v) => setConfirmApplyChecked(Boolean(v))}
                  className="mt-0.5"
                />
                <span className="text-[11px] leading-relaxed text-amber-950 dark:text-amber-200">
                  Saya telah meninjau grafik &amp; tabel sebelum–sesudah serta menyetujui pembaruan nilai{" "}
                  <code>rainfall</code> / <code>rainrate</code> untuk {modifiedPoints.length} titik observasi pada stasiun{" "}
                  <strong>{sensorId}</strong>.
                </span>
              </label>
            </div>

            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setShowApplyModal(false)}
                disabled={isApplying}
              >
                Batal
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={!confirmApplyChecked || isApplying}
                onClick={handleAdminApplyCorrection}
                className={
                  effectiveMode === "reset_zero"
                    ? "bg-rose-600 hover:bg-rose-700 text-white"
                    : "bg-emerald-600 hover:bg-emerald-700 text-white"
                }
              >
                {isApplying ? (
                  <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5 mr-1.5" />
                )}
                Simpan Koreksi
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
