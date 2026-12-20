"use client";

import React, { useMemo, useState, useEffect } from "react";
import dynamic from "next/dynamic";
import { useTheme } from "next-themes";
import {
  History,
  RefreshCw,
  Download,
  Search,
  Database,
  CheckCircle2,
  Eye,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  Layers,
  Activity,
  BarChart3,
  Clock,
  X,
} from "lucide-react";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";

const ReactECharts = dynamic(() => import("echarts-for-react"), {
  ssr: false,
  loading: () => <Skeleton className="h-[220px] w-full rounded-lg" />,
});
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Device } from "@/lib/FetchingDevice";
import {
  type SensorCorrectionAuditLog,
  ACTION_CATEGORY_LABELS,
  FIELD_LABELS_ID,
  FIELD_UNITS,
  formatAuditTime,
  formatAuditRangeLabel,
  formatAuditParameters,
} from "@/lib/correctionAuditFirestore";
import { AuditDetailDialog } from "./AuditDetailDialog";
import { WEATHER_VARIABLES } from "./types";

export interface CorrectionAuditTabProps {
  selectedStationName: string;
  sensorId: string;
  devices: Device[];
  isAdmin: boolean;
  currentReviewerName: string;
  loadAuditTrail: (targetSensorId?: string, limitCount?: number) => Promise<void>;
  loadingAudit: boolean;
  auditLogs: SensorCorrectionAuditLog[];
  highlightedAuditId?: string | null;
  onRecheckRange: (log: SensorCorrectionAuditLog) => void;
}

const PAGE_SIZE = 10;

const CATEGORY_BADGE_STYLES: Record<string, string> = {
  solar_qc:
    "border-amber-400 text-amber-700 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/40",
  gap_imputation:
    "border-purple-400 text-purple-700 dark:text-purple-300 bg-purple-50/70 dark:bg-purple-950/40",
  anomaly_fix:
    "border-rose-400 text-rose-700 dark:text-rose-300 bg-rose-50/70 dark:bg-rose-950/40",
  batch_correction:
    "border-indigo-400 text-indigo-700 dark:text-indigo-300 bg-indigo-50/70 dark:bg-indigo-950/40",
};

function downloadBlob(content: string, filename: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function escapeCsv(val: unknown): string {
  const str = String(val ?? "");
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function CorrectionAuditTab({
  selectedStationName,
  sensorId,
  devices,
  isAdmin,
  currentReviewerName,
  loadAuditTrail,
  loadingAudit,
  auditLogs,
  highlightedAuditId,
  onRecheckRange,
}: CorrectionAuditTabProps) {
  const { resolvedTheme } = useTheme();
  const isDarkMode = resolvedTheme === "dark";

  // Filter & pagination states
  const [filterStation, setFilterStation] = useState<string>("all");
  const [filterMethod, setFilterMethod] = useState<string>("all");
  const [filterField, setFilterField] = useState<string>("all");
  const [filterDateStart, setFilterDateStart] = useState<string>("");
  const [filterDateEnd, setFilterDateEnd] = useState<string>("");
  const [searchText, setSearchText] = useState<string>("");
  const [page, setPage] = useState<number>(1);

  // Local mirror so reviewNote updates reflect immediately without full reload
  const [localLogs, setLocalLogs] = useState<SensorCorrectionAuditLog[]>(auditLogs);
  useEffect(() => {
    setLocalLogs(auditLogs);
  }, [auditLogs]);

  // Detail modal state
  const [selectedLog, setSelectedLog] = useState<SensorCorrectionAuditLog | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);

  const stationNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of devices) {
      const id = (d.authToken || d.id) as string;
      if (id) map.set(id, `${d.name} (${id})`);
    }
    return map;
  }, [devices]);

  const stationOptions = useMemo(() => {
    const ids = new Set<string>();
    const opts: Array<{ id: string; label: string }> = [];
    for (const d of devices) {
      const id = (d.authToken || d.id) as string;
      if (id && !ids.has(id)) {
        ids.add(id);
        opts.push({ id, label: `${d.name} (${id})` });
      }
    }
    for (const log of localLogs) {
      if (log.sensorId && !ids.has(log.sensorId)) {
        ids.add(log.sensorId);
        opts.push({ id: log.sensorId, label: log.sensorId });
      }
    }
    return opts;
  }, [devices, localLogs]);

  const filteredLogs = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return localLogs.filter((log) => {
      if (filterStation !== "all" && log.sensorId !== filterStation) return false;

      if (filterMethod !== "all") {
        if (
          filterMethod === "gap_imputation" ||
          filterMethod === "solar_qc" ||
          filterMethod === "anomaly_fix"
        ) {
          if (log.actionCategory !== filterMethod) return false;
        } else {
          if (log.method.toLowerCase() !== filterMethod) return false;
        }
      }

      if (filterField !== "all") {
        const affected = log.affectedFields?.length ? log.affectedFields : [log.field];
        if (!affected.includes(filterField)) return false;
      }

      if (filterDateStart || filterDateEnd) {
        const logWibDate = formatAuditTime(log.timestamp).wibDate;
        if (filterDateStart && logWibDate < filterDateStart) return false;
        if (filterDateEnd && logWibDate > filterDateEnd) return false;
      }

      if (q) {
        const haystack = [
          log.auditCode || "",
          log.sensorId,
          log.field,
          ...(log.affectedFields || []),
          log.method,
          log.appliedBy,
          log.notes || "",
          log.reviewNote || "",
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    });
  }, [localLogs, filterStation, filterMethod, filterField, filterDateStart, filterDateEnd, searchText]);

  // Reset to page 1 when filters change
  useEffect(() => {
    setPage(1);
  }, [filterStation, filterMethod, filterField, filterDateStart, filterDateEnd, searchText]);

  // KPI calculations
  const kpis = useMemo(() => {
    const totalActions = filteredLogs.length;
    const totalPoints = filteredLogs.reduce((acc, l) => acc + (Number(l.pointCount) || 0), 0);

    const methodCounts = new Map<string, number>();
    const fieldCounts = new Map<string, number>();
    for (const log of filteredLogs) {
      const mKey = log.actionCategory ? ACTION_CATEGORY_LABELS[log.actionCategory] : log.method;
      methodCounts.set(mKey, (methodCounts.get(mKey) || 0) + 1);
      const affected = log.affectedFields?.length ? log.affectedFields : [log.field];
      for (const f of affected) {
        fieldCounts.set(f, (fieldCounts.get(f) || 0) + 1);
      }
    }

    const topMethod = Array.from(methodCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || "-";
    const topFieldKey = Array.from(fieldCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
    const topField = topFieldKey ? FIELD_LABELS_ID[topFieldKey] || topFieldKey : "-";

    const latestLog = filteredLogs[0];
    const latestTime = latestLog ? formatAuditTime(latestLog.appliedAt || latestLog.timestamp) : null;

    return { totalActions, totalPoints, topMethod, topField, latestTime };
  }, [filteredLogs]);

  // ECharts activity chart (actions & points per WIB date)
  const activityChartOption = useMemo(() => {
    const byDate = new Map<string, { actions: number; points: number }>();
    for (const log of filteredLogs) {
      const d = formatAuditTime(log.timestamp).wibDate;
      if (d === "-") continue;
      const cur = byDate.get(d) || { actions: 0, points: 0 };
      cur.actions += 1;
      cur.points += Number(log.pointCount) || 0;
      byDate.set(d, cur);
    }

    const dates = Array.from(byDate.keys()).sort();
    const actionSeries = dates.map((d) => byDate.get(d)!.actions);
    const pointSeries = dates.map((d) => byDate.get(d)!.points);
    const textColor = isDarkMode ? "#94A3B8" : "#64748B";
    const splitLineColor = isDarkMode ? "#1E293B" : "#E2E8F0";

    return {
      tooltip: {
        trigger: "axis",
        confine: true,
        axisPointer: { type: "shadow" },
        backgroundColor: isDarkMode ? "#0F172A" : "#FFFFFF",
        borderColor: isDarkMode ? "#334155" : "#CBD5E1",
        textStyle: { color: isDarkMode ? "#F1F5F9" : "#0F172A", fontSize: 11 },
        formatter: (params: any[]) => {
          if (!Array.isArray(params) || params.length === 0) return "";
          const label = params[0]?.axisValue ?? "";
          const lines = params.map((p) => {
            const val = Number(p?.value ?? 0).toLocaleString("id-ID");
            const unit = p?.seriesIndex === 0 ? "aksi" : "titik";
            return `<div style="display:flex;align-items:center;justify-content:space-between;gap:14px;margin-top:2px;">
              <span style="display:inline-flex;align-items:center;gap:6px;">${p?.marker ?? ""}${p?.seriesName ?? ""}</span>
              <strong style="font-variant-numeric:tabular-nums;">${val} ${unit}</strong>
            </div>`;
          });
          return `<div style="font-weight:700;margin-bottom:4px;">${label} (WIB)</div>${lines.join("")}`;
        },
      },
      legend: {
        type: "scroll",
        top: 0,
        textStyle: { color: textColor, fontSize: 11 },
      },
      grid: { top: 36, right: 56, bottom: 28, left: 46 },
      xAxis: {
        type: "category",
        data: dates,
        axisLabel: { color: textColor, fontSize: 10 },
        axisLine: { lineStyle: { color: splitLineColor } },
      },
      yAxis: [
        {
          type: "value",
          name: "Aksi",
          min: 0,
          minInterval: 1,
          nameTextStyle: { color: textColor, fontSize: 10 },
          axisLabel: {
            color: textColor,
            fontSize: 10,
            formatter: (v: number) => Number(v).toLocaleString("id-ID"),
          },
          splitLine: { lineStyle: { color: splitLineColor } },
        },
        {
          type: "value",
          name: "Titik",
          min: 0,
          nameTextStyle: { color: textColor, fontSize: 10 },
          axisLabel: {
            color: textColor,
            fontSize: 10,
            formatter: (v: number) => Number(v).toLocaleString("id-ID"),
          },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: "Jumlah Aksi",
          type: "bar",
          yAxisIndex: 0,
          data: actionSeries,
          barMaxWidth: 28,
          barMinHeight: 2,
          itemStyle: { color: "#6366F1", borderRadius: [4, 4, 0, 0] },
        },
        {
          name: "Titik Terkoreksi",
          type: "bar",
          yAxisIndex: 1,
          data: pointSeries,
          barMaxWidth: 28,
          barMinHeight: 2,
          itemStyle: { color: "#14B8A6", borderRadius: [4, 4, 0, 0] },
        },
      ],
    };
  }, [filteredLogs, isDarkMode]);

  const totalPages = Math.max(1, Math.ceil(filteredLogs.length / PAGE_SIZE));
  const paginatedLogs = filteredLogs.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const handleExportJson = () => {
    downloadBlob(
      JSON.stringify(filteredLogs, null, 2),
      `correction_audit_logs_${formatAuditTime(Date.now()).wibDate}.json`,
      "application/json;charset=utf-8;"
    );
  };

  const handleExportCsv = () => {
    const header = [
      "auditCode",
      "timestampUtc",
      "timestampWib",
      "sensorId",
      "actionCategory",
      "method",
      "field",
      "affectedFields",
      "pointCount",
      "totalCheckedCount",
      "rangeStartWib",
      "rangeEndWib",
      "appliedBy",
      "notes",
      "reviewNote",
      "reviewedBy",
      "migratedFromRtdb",
    ].join(",");

    const lines = filteredLogs.map((l) => {
      const t = formatAuditTime(l.appliedAt || l.timestamp);
      const r = formatAuditRangeLabel(l.range);
      return [
        escapeCsv(l.auditCode || l.id),
        escapeCsv(t.utc),
        escapeCsv(t.wib),
        escapeCsv(l.sensorId),
        escapeCsv(l.actionCategory || ""),
        escapeCsv(l.method),
        escapeCsv(l.field),
        escapeCsv((l.affectedFields || [l.field]).join("|")),
        escapeCsv(l.pointCount),
        escapeCsv(l.totalCheckedCount ?? ""),
        escapeCsv(r.wib.split(" – ")[0] || ""),
        escapeCsv(r.wib.split(" – ")[1] || ""),
        escapeCsv(l.appliedBy),
        escapeCsv(l.notes || ""),
        escapeCsv(l.reviewNote || ""),
        escapeCsv(l.reviewedBy || ""),
        escapeCsv(l.migratedFromRtdb ? "true" : "false"),
      ].join(",");
    });

    downloadBlob(
      [header, ...lines].join("\n"),
      `correction_audit_logs_${formatAuditTime(Date.now()).wibDate}.csv`,
      "text/csv;charset=utf-8;"
    );
  };

  const handleReviewSaved = (
    logId: string,
    review: { reviewNote: string; reviewedAt: string; reviewedBy: string }
  ) => {
    setLocalLogs((prev) =>
      prev.map((item) => (item.id === logId ? { ...item, ...review } : item))
    );
    setSelectedLog((prev) => (prev && prev.id === logId ? { ...prev, ...review } : prev));
  };

  const hasActiveFilter =
    filterStation !== "all" ||
    filterMethod !== "all" ||
    filterField !== "all" ||
    Boolean(filterDateStart) ||
    Boolean(filterDateEnd) ||
    Boolean(searchText.trim());

  const handleResetFilters = () => {
    setFilterStation("all");
    setFilterMethod("all");
    setFilterField("all");
    setFilterDateStart("");
    setFilterDateEnd("");
    setSearchText("");
    loadAuditTrail("all", 100);
  };

  return (
    <div className="space-y-4">
      {/* 1. Header & Utilitas Admin */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <History className="h-4 w-4 text-indigo-500" />
            Riwayat Audit Koreksi Data
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Catatan permanen setiap perubahan dan imputasi data sensor
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={handleExportCsv}
            disabled={filteredLogs.length === 0}
            className="text-xs h-8 gap-1 bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700"
          >
            <Download className="h-3.5 w-3.5" /> CSV
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={handleExportJson}
            disabled={filteredLogs.length === 0}
            className="text-xs h-8 gap-1 bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700"
          >
            <Download className="h-3.5 w-3.5" /> JSON
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => loadAuditTrail(filterStation === "all" ? "all" : filterStation, 100)}
            disabled={loadingAudit}
            className="text-xs h-8 gap-1 bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingAudit ? "animate-spin" : ""}`} />
            Segarkan
          </Button>
        </div>
      </div>

      {/* 2. 4 Kartu KPI Ringkas */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
          <CardContent className="p-4 flex flex-col justify-between h-full">
            <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-medium">Total Aksi Koreksi</span>
              <span className="h-7 w-7 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                <Activity className="h-4 w-4" />
              </span>
            </div>
            <div className="mt-2">
              <div className="text-2xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-slate-100 leading-tight">
                {kpis.totalActions.toLocaleString("id-ID")}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Sesuai filter aktif
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
          <CardContent className="p-4 flex flex-col justify-between h-full">
            <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-medium">Total Titik Diperbarui</span>
              <span className="h-7 w-7 rounded-lg bg-teal-50 dark:bg-teal-950/50 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
                <Layers className="h-4 w-4" />
              </span>
            </div>
            <div className="mt-2">
              <div className="text-2xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-slate-100 leading-tight">
                {kpis.totalPoints.toLocaleString("id-ID")}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Akumulasi titik diubah
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
          <CardContent className="p-4 flex flex-col justify-between h-full">
            <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-medium">Metode &amp; Variabel Teratas</span>
              <span className="h-7 w-7 rounded-lg bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                <BarChart3 className="h-4 w-4" />
              </span>
            </div>
            <div className="mt-2 min-w-0">
              <div className="text-base font-bold text-slate-900 dark:text-slate-100 truncate leading-tight">
                {kpis.topMethod}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-1">
                {kpis.topField}
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
          <CardContent className="p-4 flex flex-col justify-between h-full">
            <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-medium">Aktivitas Terakhir</span>
              <span className="h-7 w-7 rounded-lg bg-sky-50 dark:bg-sky-950/50 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                <Clock className="h-4 w-4" />
              </span>
            </div>
            {kpis.latestTime ? (
              <div className="mt-2 font-mono text-[11px] leading-snug text-slate-900 dark:text-slate-100 tabular-nums">
                <div className="font-semibold text-xs">{kpis.latestTime.wib}</div>
                <div className="text-slate-500 dark:text-slate-400 mt-0.5">{kpis.latestTime.utc}</div>
              </div>
            ) : (
              <div className="text-sm font-semibold text-slate-400 mt-2">-</div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* 3. Grafik Aktivitas Audit (ECharts) */}
      {filteredLogs.length > 0 && (
        <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
          <CardHeader className="py-3 px-4 border-b border-slate-200 dark:border-slate-800">
            <CardTitle className="text-xs font-bold text-slate-800 dark:text-slate-200">
              Aktivitas Audit Harian (WIB)
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-3 pb-2 px-3">
            <div className="h-[220px] w-full">
              <ReactECharts
                option={activityChartOption}
                style={{ height: "100%", width: "100%" }}
                notMerge={true}
              />
            </div>
          </CardContent>
        </Card>
      )}

      {/* 4. Toolbar Filter & Pencarian */}
      <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
        <CardContent className="p-3.5 flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <Input
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Cari kode, catatan, admin..."
              className="pl-8 h-9 text-xs bg-white dark:bg-slate-950"
            />
          </div>

          <Select
            value={filterStation}
            onValueChange={(val) => {
              setFilterStation(val);
              loadAuditTrail(val, 100);
            }}
          >
            <SelectTrigger className="h-9 text-xs w-full sm:w-[180px] bg-white dark:bg-slate-950">
              <SelectValue placeholder="Stasiun" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all" className="text-xs">
                Semua Stasiun
              </SelectItem>
              {stationOptions.map((opt) => (
                <SelectItem key={opt.id} value={opt.id} className="text-xs">
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={filterMethod} onValueChange={setFilterMethod}>
            <SelectTrigger className="h-9 text-xs w-full sm:w-[190px] bg-white dark:bg-slate-950">
              <SelectValue placeholder="Kategori / Metode" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all" className="text-xs">Semua Kategori / Metode</SelectItem>
              <SelectItem value="solar_qc" className="text-xs">Solar QC</SelectItem>
              <SelectItem value="gap_imputation" className="text-xs">Gap Imputation</SelectItem>
              <SelectItem value="anomaly_fix" className="text-xs">Perbaikan Anomali</SelectItem>
              <SelectItem value="offset" className="text-xs">Offset</SelectItem>
              <SelectItem value="drift" className="text-xs">Drift</SelectItem>
              <SelectItem value="clamp" className="text-xs">Clamp</SelectItem>
              <SelectItem value="scale" className="text-xs">Scale</SelectItem>
              <SelectItem value="interpolate" className="text-xs">Interpolate</SelectItem>
            </SelectContent>
          </Select>

          <Select value={filterField} onValueChange={setFilterField}>
            <SelectTrigger className="h-9 text-xs w-full sm:w-[170px] bg-white dark:bg-slate-950">
              <SelectValue placeholder="Variabel" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all" className="text-xs">Semua Variabel</SelectItem>
              {WEATHER_VARIABLES.map((v) => (
                <SelectItem key={v.key} value={v.key} className="text-xs">
                  {v.label} ({v.key})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <div className="flex items-center gap-1.5 w-full sm:w-auto min-w-0">
            <Input
              type="date"
              value={filterDateStart}
              onChange={(e) => setFilterDateStart(e.target.value)}
              className="h-9 text-xs min-w-0 flex-1 sm:w-[140px] sm:flex-none px-2.5 bg-white dark:bg-slate-950"
              aria-label="Tanggal mulai filter audit"
              title="Tanggal Mulai (WIB)"
            />
            <span className="text-xs text-slate-400 shrink-0">–</span>
            <Input
              type="date"
              value={filterDateEnd}
              onChange={(e) => setFilterDateEnd(e.target.value)}
              className="h-9 text-xs min-w-0 flex-1 sm:w-[140px] sm:flex-none px-2.5 bg-white dark:bg-slate-950"
              aria-label="Tanggal akhir filter audit"
              title="Tanggal Akhir (WIB)"
            />
          </div>

          {hasActiveFilter && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={handleResetFilters}
              className="h-9 text-xs px-2.5 text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 gap-1 shrink-0"
            >
              <X className="h-3.5 w-3.5" />
              Reset
            </Button>
          )}
        </CardContent>
      </Card>

      {/* 5. Daftar Kartu Timeline Audit */}
      <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs overflow-hidden">
        <CardContent className="p-0">
          {!loadingAudit && filteredLogs.length > 0 && (
            <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400">
              <span className="font-medium">
                Menampilkan{" "}
                <strong className="font-mono text-slate-900 dark:text-slate-100">
                  {((page - 1) * PAGE_SIZE + 1).toLocaleString("id-ID")}–
                  {Math.min(page * PAGE_SIZE, filteredLogs.length).toLocaleString("id-ID")}
                </strong>{" "}
                dari{" "}
                <strong className="font-mono text-slate-900 dark:text-slate-100">
                  {filteredLogs.length.toLocaleString("id-ID")}
                </strong>{" "}
                rekaman audit
              </span>
              <span className="font-mono text-[10px] text-slate-500">
                Halaman {page} / {totalPages}
              </span>
            </div>
          )}
          {loadingAudit ? (
            <div className="p-4 space-y-3">
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  className="h-28 rounded-xl bg-slate-100 dark:bg-slate-800/70 animate-pulse"
                />
              ))}
            </div>
          ) : paginatedLogs.length === 0 ? (
            <div className="p-10 text-center text-slate-400">
              <History className="h-9 w-9 mx-auto mb-2 opacity-40" />
              <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Belum ada rekaman audit yang sesuai dengan filter.
              </p>
              <p className="text-[11px] mt-1">
                {selectedStationName ? `Stasiun aktif saat ini: ${selectedStationName} (${sensorId})` : ""}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {paginatedLogs.map((log, idx) => {
                const isHighlighted =
                  highlightedAuditId &&
                  (log.id === highlightedAuditId || log.auditCode === highlightedAuditId);
                const affectedFields =
                  log.affectedFields && log.affectedFields.length > 0
                    ? log.affectedFields
                    : [log.field];
                const appliedTime = formatAuditTime(log.appliedAt || log.timestamp);
                const rangeLabel = formatAuditRangeLabel(log.range);
                const formattedParams = formatAuditParameters(log);
                const primaryStats = log.statsSummary?.[log.field];
                const catKey = log.actionCategory || "batch_correction";
                const catStyle =
                  CATEGORY_BADGE_STYLES[catKey] || CATEGORY_BADGE_STYLES.batch_correction;

                return (
                  <div
                    key={log.id || idx}
                    className={`p-4 text-xs transition-colors ${
                      isHighlighted
                        ? "bg-emerald-50/80 dark:bg-emerald-950/30 ring-2 ring-inset ring-emerald-500/60"
                        : "hover:bg-slate-50 dark:hover:bg-slate-900/40"
                    }`}
                  >
                    {/* Header Bar */}
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2 mb-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge
                          variant="outline"
                          className="font-mono text-[10px] font-bold border-slate-300 dark:border-slate-700"
                        >
                          {log.auditCode || log.id}
                        </Badge>
                        <Badge variant="outline" className={`text-[10px] font-semibold ${catStyle}`}>
                          {ACTION_CATEGORY_LABELS[catKey] || catKey}
                        </Badge>
                        <Badge variant="secondary" className="font-mono text-[10px]">
                          {log.method.toUpperCase()}
                        </Badge>
                        <Badge
                          variant="outline"
                          className="text-[10px] font-mono text-sky-700 dark:text-sky-300 border-sky-300 dark:border-sky-800"
                        >
                          {stationNameMap.get(log.sensorId) || log.sensorId}
                        </Badge>
                        {log.migratedFromRtdb && (
                          <Badge
                            variant="outline"
                            className="text-[10px] border-amber-400 text-amber-700 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/40"
                          >
                            <Database className="h-3 w-3 mr-1" /> Migrasi RTDB
                          </Badge>
                        )}
                        {log.reviewNote && (
                          <Badge
                            variant="outline"
                            className="text-[10px] border-teal-400 text-teal-700 dark:text-teal-300 bg-teal-50/60 dark:bg-teal-950/30"
                          >
                            <CheckCircle2 className="h-3 w-3 mr-1" /> Sudah Ditinjau
                          </Badge>
                        )}
                      </div>

                      <div className="text-[11px] font-mono text-slate-500 text-left lg:text-right">
                        <div>
                          {appliedTime.wib} · <strong className="text-slate-700 dark:text-slate-300">{log.appliedBy}</strong>
                        </div>
                        <div className="text-[10px]">{appliedTime.utc}</div>
                      </div>
                    </div>

                    {/* Variabel Terdampak & Dampak */}
                    <div className="flex flex-wrap items-center gap-1.5 mb-2.5">
                      {affectedFields.map((f) => {
                        const count = log.fieldCounts?.[f];
                        return (
                          <Badge
                            key={f}
                            variant="outline"
                            className="text-[10px] font-mono bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700"
                          >
                            {FIELD_LABELS_ID[f] || f}
                            {typeof count === "number" ? ` (${count})` : ""}
                          </Badge>
                        );
                      })}
                      <span className="text-slate-400 mx-0.5">•</span>
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        {log.pointCount}{" "}
                        {log.actionCategory === "gap_imputation" ? "node menit" : "titik berubah"}
                        {log.totalCheckedCount != null ? ` dari ${log.totalCheckedCount} diperiksa` : ""}
                      </span>
                      {primaryStats?.meanDelta != null && (
                        <Badge
                          variant="outline"
                          className="text-[10px] font-mono text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800"
                        >
                          Δ Mean: {primaryStats.meanDelta > 0 ? "+" : ""}
                          {primaryStats.meanDelta} {FIELD_UNITS[log.field] || ""}
                        </Badge>
                      )}
                    </div>

                    {/* Rentang & Parameter Terformat (Tanpa JSON.stringify mentah) */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[11px] bg-slate-50 dark:bg-slate-900/60 p-3 rounded-lg border border-slate-200/70 dark:border-slate-800/70">
                      <div className="space-y-0.5">
                        <div className="font-semibold text-slate-600 dark:text-slate-400">
                          Rentang Data
                        </div>
                        <div className="font-mono text-slate-800 dark:text-slate-200">
                          {rangeLabel.wib}
                        </div>
                        <div className="font-mono text-[10px] text-slate-500">{rangeLabel.utc}</div>
                      </div>

                      <div className="space-y-1">
                        <div className="font-semibold text-slate-600 dark:text-slate-400">
                          Parameter Operasi
                        </div>
                        {formattedParams.length === 0 ? (
                          <span className="text-slate-400 italic">Standar default</span>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {formattedParams.slice(0, 6).map((p) => (
                              <span
                                key={p.key}
                                className="inline-flex items-center px-2 py-0.5 rounded bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[10px]"
                              >
                                <span className="text-slate-500 mr-1">{p.label}:</span>
                                <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                                  {p.value}
                                </span>
                              </span>
                            ))}
                            {formattedParams.length > 6 && (
                              <span className="text-[10px] text-slate-500 self-center">
                                +{formattedParams.length - 6} lainnya
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      {log.notes && (
                        <div className="md:col-span-2 pt-1.5 border-t border-slate-200/70 dark:border-slate-800 text-slate-700 dark:text-slate-300 italic">
                          &ldquo;{log.notes}&rdquo;
                        </div>
                      )}
                    </div>

                    {/* Tombol Aksi */}
                    <div className="flex flex-wrap items-center justify-end gap-2 mt-2.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => onRecheckRange(log)}
                        className="h-7 text-[11px] gap-1"
                      >
                        <RotateCcw className="h-3 w-3" />
                        Cek Ulang Rentang Data
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          setSelectedLog(log);
                          setDetailOpen(true);
                        }}
                        className="h-7 text-[11px] gap-1 bg-indigo-600 hover:bg-indigo-700 text-white"
                      >
                        <Eye className="h-3 w-3" />
                        Lihat Detail &amp; Diff
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Paginasi */}
          {filteredLogs.length > PAGE_SIZE && (
            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
              <span className="text-slate-500">
                Halaman {page} dari {totalPages} ({filteredLogs.length} log)
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="h-7 px-2 text-xs"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="h-7 px-2 text-xs"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Modal Detail & Review Note */}
      <AuditDetailDialog
        log={selectedLog}
        open={detailOpen}
        onOpenChange={setDetailOpen}
        stationNameMap={stationNameMap}
        isAdmin={isAdmin}
        currentReviewerName={currentReviewerName}
        onReviewSaved={handleReviewSaved}
      />
    </div>
  );
}
