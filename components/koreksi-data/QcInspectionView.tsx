"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import dynamic from "next/dynamic";
import { useTheme } from "next-themes";
import {
  Activity,
  AlertCircle,
  Cpu,
  Download,
  Loader2,
  Play,
  RefreshCw,
  Server,
  ShieldCheck,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  AwsQcPipelineResult,
  AwsQcRow,
  AwsRawRecord,
  AwsReferenceRecord,
  CoreWeatherVar,
  QcFlag,
  runAwsQcInWorker,
} from "@/lib/aws-qc";

const ReactECharts = dynamic(() => import("echarts-for-react"), {
  ssr: false,
  loading: () => <Skeleton className="h-[300px] w-full rounded-xl" />,
});

const FLAG_META: Record<QcFlag, { label: string; short: string; color: string; badgeClass: string }> = {
  0: {
    label: "Raw / Good",
    short: "Flag 0",
    color: "#10B981",
    badgeClass: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  },
  1: {
    label: "Corrected (AWS Tetangga)",
    short: "Flag 1",
    color: "#0284C7",
    badgeClass: "border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  },
  2: {
    label: "Corrected (ERA5 Open-Meteo)",
    short: "Flag 2",
    color: "#6366F1",
    badgeClass: "border-indigo-500/40 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300",
  },
  3: {
    label: "Suspect / Clamped / Bad",
    short: "Flag 3",
    color: "#EF4444",
    badgeClass: "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300",
  },
};

const VAR_META: Record<CoreWeatherVar, { label: string; unit: string; decimals: number }> = {
  temperature: { label: "Suhu Udara (T)", unit: "°C", decimals: 2 },
  dew: { label: "Titik Embun (Td)", unit: "°C", decimals: 2 },
  humidity: { label: "Kelembapan Relatif (RH)", unit: "%", decimals: 1 },
  pressure: { label: "Tekanan Udara (P)", unit: "hPa", decimals: 2 },
};

const DEFAULT_STATIONS = [
  { id: "id-05", label: "id-05 (Klimatologi Jerukagung)", lat: -7.7366, lng: 109.6459 },
  { id: "id-03", label: "id-03 (Meteorologi Jerukagung)", lat: -7.7366, lng: 109.6459 },
  { id: "id-01", label: "id-01 (Agrometeorologi)", lat: -7.7366, lng: 109.6458 },
  { id: "id-02", label: "id-02 (Meteorologi Lumbu)", lat: -7.681, lng: 109.7605 },
  { id: "id-04", label: "id-04 (Riset Meteorologi)", lat: -7.7365, lng: 109.646 },
];

function getTodayWibStr(): string {
  const d = new Date(Date.now() + 7 * 3600 * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function parseWibDayBounds(dateStr: string, endOfDay: boolean): number {
  const suffix = endOfDay ? "T23:59:59+07:00" : "T00:00:00+07:00";
  return new Date(`${dateStr}${suffix}`).getTime();
}

function mapSensorApiPoints(points: any[]): AwsRawRecord[] {
  if (!Array.isArray(points)) return [];
  return points
    .map((p) => {
      const tsRaw = p.timestamp ?? p.unix_ts ?? p.ts;
      const tsNum = Number(tsRaw);
      if (!Number.isFinite(tsNum) || tsNum <= 0) return null;
      const timestampMs = tsNum < 1e11 ? Math.round(tsNum * 1000) : Math.round(tsNum);
      return {
        timestampMs,
        temperature: p.temperature != null ? Number(p.temperature) : null,
        dew: p.dew != null ? Number(p.dew) : p.dew_point != null ? Number(p.dew_point) : null,
        humidity: p.humidity != null ? Number(p.humidity) : null,
        pressure: p.pressure != null ? Number(p.pressure) : null,
        rainfall: p.rainfall != null ? Number(p.rainfall) : null,
        rainrate: p.rainrate != null ? Number(p.rainrate) : null,
        windSpeed: p.windSpeed != null ? Number(p.windSpeed) : p.wind_speed != null ? Number(p.wind_speed) : null,
        solarRadiation:
          p.solar_radiation != null
            ? Number(p.solar_radiation)
            : p.lux != null
              ? Number((Number(p.lux) / 126.7).toFixed(2))
              : null,
      } as AwsRawRecord;
    })
    .filter((x): x is AwsRawRecord => x !== null);
}

function computeDynamicBounds(
  values: (number | null)[],
  varKey: CoreWeatherVar
): { min?: number; max?: number } {
  const finite = values.filter((v): v is number => v !== null && Number.isFinite(v));
  if (finite.length === 0) return {};
  const vMin = Math.min(...finite);
  const vMax = Math.max(...finite);
  const span = Math.max(0.4, vMax - vMin);
  const pad = span * 0.08;
  let yMin = vMin - pad;
  let yMax = vMax + pad;
  if (varKey === "humidity") {
    yMin = Math.max(0, yMin);
    yMax = Math.min(100, yMax);
  }
  if (Math.abs(yMax - yMin) < 0.1) {
    yMin -= 0.5;
    yMax += 0.5;
  }
  return {
    min: Number(yMin.toFixed(2)),
    max: Number(yMax.toFixed(2)),
  };
}

function downsampleIndices(rows: AwsQcRow[], maxPoints = 900): number[] {
  const n = rows.length;
  if (n <= maxPoints) {
    return Array.from({ length: n }, (_, i) => i);
  }
  const step = Math.max(1, Math.floor(n / maxPoints));
  const picked = new Set<number>();
  for (let i = 0; i < n; i += step) picked.add(i);
  picked.add(n - 1);
  // Always retain flagged anomaly points so markers stay visible
  for (let i = 0; i < n; i++) {
    if (rows[i].qcFlag !== 0 && picked.size < maxPoints * 1.6) {
      picked.add(i);
    }
  }
  return Array.from(picked).sort((a, b) => a - b);
}

export interface QcInspectionViewProps {
  mode: "client_worker" | "dual_admin";
  defaultStationId?: string;
  defaultRefStationId?: string;
  activeVarKeys?: string[];
  initialRawRecords?: AwsRawRecord[];
  initialNeighborRecords?: AwsReferenceRecord[];
  initialEra5Records?: AwsReferenceRecord[];
  initialNeighborLabel?: string;
  initialEra5Label?: string;
  stationOptions?: Array<{ id: string; label: string; lat?: number; lng?: number }>;
  pythonBackendOnline?: boolean;
  onRunPythonServer?: (params: {
    station: string;
    startTs: number;
    endTs: number;
    refStation: string;
    thetaHigh: number;
    thetaLow: number;
    pressureGate: number;
    elevationM: number;
  }) => Promise<AwsQcPipelineResult>;
}

export function QcInspectionView({
  mode,
  defaultStationId = "id-05",
  defaultRefStationId = "id-03",
  activeVarKeys,
  initialRawRecords,
  initialNeighborRecords,
  initialEra5Records,
  initialNeighborLabel,
  initialEra5Label,
  stationOptions,
  pythonBackendOnline = false,
  onRunPythonServer,
}: QcInspectionViewProps) {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === "dark";

  const stations = useMemo(
    () => (stationOptions && stationOptions.length > 0 ? stationOptions : DEFAULT_STATIONS),
    [stationOptions]
  );

  const [engineChoice, setEngineChoice] = useState<"worker" | "python">(
    mode === "dual_admin" && pythonBackendOnline ? "python" : "worker"
  );
  const [stationId, setStationId] = useState<string>(defaultStationId);
  const [refStationId, setRefStationId] = useState<string>(defaultRefStationId);
  const [startDate, setStartDate] = useState<string>(getTodayWibStr);
  const [endDate, setEndDate] = useState<string>(getTodayWibStr);
  const [thetaHigh, setThetaHigh] = useState<string>("0.8");
  const [thetaLow, setThetaLow] = useState<string>("0.36");
  const [pressureGate, setPressureGate] = useState<string>("0.6");
  const [elevationM, setElevationM] = useState<string>("25");
  const [varFocus, setVarFocus] = useState<"all" | CoreWeatherVar>("all");

  const [loading, setLoading] = useState<boolean>(false);
  const [progressPct, setProgressPct] = useState<number>(0);
  const [progressLabel, setProgressLabel] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AwsQcPipelineResult | null>(null);
  const [runMeta, setRunMeta] = useState<{ engine: string; fromCache: boolean }>({
    engine: "Web Worker",
    fromCache: false,
  });

  useEffect(() => {
    if (defaultStationId) setStationId(defaultStationId);
  }, [defaultStationId]);

  useEffect(() => {
    if (defaultRefStationId) setRefStationId(defaultRefStationId);
  }, [defaultRefStationId]);

  // Auto-run in Web Worker whenever parent supplies loaded rawRecords
  useEffect(() => {
    if (!initialRawRecords || initialRawRecords.length === 0) return;
    let cancelled = false;
    const runLoaded = async () => {
      setLoading(true);
      setError(null);
      try {
        const out = await runAwsQcInWorker(
          initialRawRecords,
          {
            neighborRecords: initialNeighborRecords,
            neighborLabel: initialNeighborLabel || `AWS Tetangga (${refStationId})`,
            era5Records: initialEra5Records,
            era5Label: initialEra5Label || "ERA5 Open-Meteo",
          },
          {
            stationId,
            elevationM: Number(elevationM) || 25,
            thetaHighC: Number(thetaHigh) || 0.8,
            thetaLowC: Number(thetaLow) || 0.36,
            pressureDriftThresholdHpa: Number(pressureGate) || 0.6,
          },
          {
            chunkDays: 7,
            useCache: true,
            onProgress: (pct, lbl) => {
              if (!cancelled) {
                setProgressPct(pct);
                setProgressLabel(lbl);
              }
            },
          }
        );
        if (!cancelled) {
          setResult(out.result);
          setRunMeta({
            engine: out.usedWorker ? "Browser Web Worker" : "TS Engine (Inline)",
            fromCache: out.fromCache,
          });
        }
      } catch (err: any) {
        if (!cancelled) setError(err?.message || "Gagal menjalankan QC di Web Worker.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    runLoaded();
    return () => {
      cancelled = true;
    };
  }, [
    initialRawRecords,
    initialNeighborRecords,
    initialEra5Records,
    initialNeighborLabel,
    initialEra5Label,
    stationId,
    refStationId,
    elevationM,
    thetaHigh,
    thetaLow,
    pressureGate,
  ]);

  const handleRunInspection = useCallback(async () => {
    setLoading(true);
    setError(null);
    setProgressPct(10);
    setProgressLabel("Mengambil data target & referensi...");

    try {
      const startMs = parseWibDayBounds(startDate, false);
      const endMs = Math.min(Date.now(), parseWibDayBounds(endDate, true));
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs >= endMs) {
        throw new Error("Rentang tanggal tidak valid atau berada di masa depan.");
      }

      const thH = Number(thetaHigh) || 0.8;
      const thL = Number(thetaLow) || Math.max(0.25, Number((thH * 0.45).toFixed(2)));
      const pGate = Number(pressureGate) || 0.6;
      const elev = Number(elevationM) || 25;

      if (engineChoice === "python" && onRunPythonServer && pythonBackendOnline) {
        setProgressPct(45);
        setProgressLabel("Menjalankan Python aws_qc server (:8000)...");
        const pyRes = await onRunPythonServer({
          station: stationId,
          startTs: Math.floor(startMs / 1000),
          endTs: Math.floor(endMs / 1000),
          refStation: refStationId,
          thetaHigh: thH,
          thetaLow: thL,
          pressureGate: pGate,
          elevationM: elev,
        });
        setResult(pyRes);
        setRunMeta({ engine: "Python Server (:8000)", fromCache: false });
        setProgressPct(100);
        setProgressLabel("Selesai");
        return;
      }

      // Fetch target station, neighbor AWS station, and ERA5 Open-Meteo thin proxy in parallel
      const activeStationMeta = stations.find((s) => s.id === stationId) || DEFAULT_STATIONS[0];
      const lat = activeStationMeta.lat ?? -7.7366;
      const lng = activeStationMeta.lng ?? 109.6459;

      const targetUrl = `/api/sensors?sensorId=${encodeURIComponent(stationId)}&start=${startMs}&end=${endMs}&limit=20000&source=raw`;
      const nbUrl =
        refStationId && refStationId !== stationId
          ? `/api/sensors?sensorId=${encodeURIComponent(refStationId)}&start=${startMs}&end=${endMs}&limit=20000&source=raw`
          : null;
      const era5Url = `/api/weather/reference-guide?latitude=${lat}&longitude=${lng}&start_date=${startDate}&end_date=${endDate}&model=era5_seamless`;

      const [targetRes, nbRes, era5Res] = await Promise.all([
        fetch(targetUrl),
        nbUrl ? fetch(nbUrl).catch(() => null) : Promise.resolve(null),
        fetch(era5Url).catch(() => null),
      ]);

      if (!targetRes.ok) {
        throw new Error(`Gagal memuat data sensor ${stationId} (HTTP ${targetRes.status}).`);
      }
      const targetJson = await targetRes.json();
      const rawPoints = mapSensorApiPoints(targetJson?.data || targetJson?.points || []);

      let nbPoints: AwsReferenceRecord[] = [];
      if (nbRes && nbRes.ok) {
        const nbJson = await nbRes.json();
        nbPoints = mapSensorApiPoints(nbJson?.data || nbJson?.points || []);
      }

      let era5Points: AwsReferenceRecord[] = [];
      let era5Label = "ERA5 Open-Meteo";
      if (era5Res && era5Res.ok) {
        const e5Json = await era5Res.json();
        era5Label = e5Json?.modelName || era5Label;
        if (Array.isArray(e5Json?.points)) {
          era5Points = e5Json.points.map((pt: any) => ({
            timestampMs: Number(pt.timestamp),
            temperature: pt.temperature != null ? Number(pt.temperature) : null,
            dew: pt.dew != null ? Number(pt.dew) : null,
            humidity: pt.humidity != null ? Number(pt.humidity) : null,
            pressure: pt.pressure != null ? Number(pt.pressure) : null,
          }));
        }
      }

      const out = await runAwsQcInWorker(
        rawPoints,
        {
          neighborRecords: nbPoints,
          neighborLabel: `AWS Tetangga (${refStationId})`,
          era5Records: era5Points,
          era5Label,
        },
        {
          stationId,
          elevationM: elev,
          thetaHighC: thH,
          thetaLowC: thL,
          pressureDriftThresholdHpa: pGate,
        },
        {
          chunkDays: 7,
          useCache: false,
          onProgress: (pct, lbl) => {
            setProgressPct(pct);
            setProgressLabel(lbl);
          },
        }
      );

      setResult(out.result);
      setRunMeta({
        engine: out.usedWorker ? "Browser Web Worker" : "TS Engine (Inline)",
        fromCache: out.fromCache,
      });
    } catch (err: any) {
      setError(err?.message || "Gagal menjalankan pipeline QC.");
    } finally {
      setLoading(false);
    }
  }, [
    startDate,
    endDate,
    thetaHigh,
    thetaLow,
    pressureGate,
    elevationM,
    engineChoice,
    onRunPythonServer,
    pythonBackendOnline,
    stationId,
    refStationId,
    stations,
  ]);

  const handleExport = (fmt: "csv" | "json") => {
    if (!result || result.rows.length === 0) return;
    let blob: Blob;
    if (fmt === "json") {
      blob = new Blob([JSON.stringify(result, null, 2)], { type: "application/json" });
    } else {
      const header = [
        "unix_ts",
        "utc_time",
        "wib_time",
        "raw_temperature",
        "clean_temperature",
        "ref_temperature",
        "raw_dew",
        "clean_dew",
        "ref_dew",
        "raw_humidity",
        "clean_humidity",
        "ref_humidity",
        "raw_pressure",
        "clean_pressure",
        "ref_pressure",
        "excess_delta_t",
        "qc_flag",
        "qc_reasons",
      ].join(",");
      const lines = result.rows.map((r) =>
        [
          r.unixTs,
          `"${r.utcTime}"`,
          `"${r.wibTime}"`,
          r.raw.temperature ?? "",
          r.clean.temperature ?? "",
          r.reference.temperature ?? "",
          r.raw.dew ?? "",
          r.clean.dew ?? "",
          r.reference.dew ?? "",
          r.raw.humidity ?? "",
          r.clean.humidity ?? "",
          r.reference.humidity ?? "",
          r.raw.pressure ?? "",
          r.clean.pressure ?? "",
          r.reference.pressure ?? "",
          r.excessDeltaT ?? "",
          r.qcFlag,
          `"${r.qcReasons.join("; ").replace(/"/g, '""')}"`,
        ].join(",")
      );
      blob = new Blob([[header, ...lines].join("\n")], { type: "text/csv;charset=utf-8;" });
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `aws_qc_${result.stationId}_${startDate}_${endDate}.${fmt}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const sampledRows = useMemo(() => {
    if (!result || result.rows.length === 0) return [];
    const indices = downsampleIndices(result.rows, 900);
    return indices.map((idx) => result.rows[idx]);
  }, [result]);

  const buildVarChartOption = useCallback(
    (varKey: CoreWeatherVar) => {
      if (!result || sampledRows.length === 0) return null;
      const meta = VAR_META[varKey];
      const labels = sampledRows.map((r) => r.wibTime.slice(5, 16));
      const rawData = sampledRows.map((r) => r.raw[varKey]);
      const cleanData = sampledRows.map((r) => r.clean[varKey]);
      const refData = sampledRows.map((r) =>
        r.reference[varKey] != null ? Number(r.reference[varKey]!.toFixed(meta.decimals)) : null
      );

      // Flagged scatter points by qc_flag (0..3)
      const flagBuckets: Record<QcFlag, Array<[number, number]>> = { 0: [], 1: [], 2: [], 3: [] };
      for (let i = 0; i < sampledRows.length; i++) {
        const val = sampledRows[i].clean[varKey] ?? sampledRows[i].raw[varKey];
        if (val !== null && Number.isFinite(val)) {
          if (sampledRows[i].qcFlag !== 0 || sampledRows.length <= 180) {
            flagBuckets[sampledRows[i].qcFlag].push([i, val]);
          }
        }
      }

      // Map anomaly windows into sampled x-axis indices
      const markAreas: Array<[{ xAxis: number; itemStyle: { color: string } }, { xAxis: number }]> = [];
      for (let w = 0; w < result.windows.length; w++) {
        const win = result.windows[w];
        let sIdx = -1;
        let eIdx = -1;
        for (let i = 0; i < sampledRows.length; i++) {
          if (sampledRows[i].timestampMs >= win.startMs && sIdx === -1) sIdx = i;
          if (sampledRows[i].timestampMs <= win.endMs) eIdx = i;
        }
        if (sIdx !== -1 && eIdx >= sIdx) {
          markAreas.push([
            { xAxis: sIdx, itemStyle: { color: "rgba(245, 158, 11, 0.14)" } },
            { xAxis: eIdx },
          ]);
        }
      }

      const yBounds = computeDynamicBounds([...rawData, ...cleanData, ...refData], varKey);
      const axisText = isDark ? "#94A3B8" : "#475569";
      const gridLine = isDark ? "#1E293B" : "#E2E8F0";

      return {
        backgroundColor: "transparent",
        tooltip: {
          trigger: "axis",
          confine: true,
          backgroundColor: isDark ? "#0F172A" : "#FFFFFF",
          borderColor: isDark ? "#334155" : "#CBD5E1",
          textStyle: { color: isDark ? "#F8FAFC" : "#0F172A", fontSize: 11 },
          formatter: (params: any[]) => {
            const idx = params?.[0]?.dataIndex;
            if (idx == null || !sampledRows[idx]) return "";
            const row = sampledRows[idx];
            const rawV = row.raw[varKey];
            const cleanV = row.clean[varKey];
            const refV = row.reference[varKey];
            const delta =
              rawV !== null && cleanV !== null ? (cleanV - rawV).toFixed(meta.decimals) : "-";
            const fMeta = FLAG_META[row.qcFlag];
            return [
              `<div style="font-weight:700;margin-bottom:2px">${row.utcTime}</div>`,
              `<div style="font-size:10px;opacity:0.8;margin-bottom:6px">${row.wibTime}</div>`,
              `<div>Raw: <b>${rawV ?? "null"} ${meta.unit}</b></div>`,
              `<div>Clean: <b style="color:#10B981">${cleanV ?? "null"} ${meta.unit}</b> (Δ=${delta})</div>`,
              `<div>Ref: <b style="color:#0EA5E9">${refV != null ? refV.toFixed(meta.decimals) : "null"} ${meta.unit}</b></div>`,
              `<div style="margin-top:4px"><span style="color:${fMeta.color};font-weight:700">${fMeta.short}</span>: ${fMeta.label}</div>`,
              row.qcReasons.length > 0
                ? `<div style="font-size:10px;opacity:0.85">Alasan: ${row.qcReasons.join(", ")}</div>`
                : "",
            ].join("");
          },
        },
        legend: {
          type: "scroll",
          top: 2,
          left: 8,
          right: 8,
          textStyle: { color: axisText, fontSize: 10 },
          data: ["Raw", "Clean", "Reference", "Flag 1", "Flag 2", "Flag 3"],
        },
        grid: { left: 52, right: 18, top: 44, bottom: 28 },
        xAxis: {
          type: "category",
          data: labels,
          axisLabel: { color: axisText, fontSize: 10 },
          axisLine: { lineStyle: { color: gridLine } },
        },
        yAxis: {
          type: "value",
          name: meta.unit,
          min: yBounds.min,
          max: yBounds.max,
          nameTextStyle: { color: axisText, fontSize: 10 },
          axisLabel: { color: axisText, fontSize: 10 },
          splitLine: { lineStyle: { color: gridLine } },
        },
        series: [
          {
            name: "Raw",
            type: "line",
            data: rawData,
            showSymbol: false,
            connectNulls: false,
            lineStyle: { color: "#F43F5E", width: 1.6, type: "dashed" },
            itemStyle: { color: "#F43F5E" },
            markArea: { silent: true, data: markAreas },
          },
          {
            name: "Clean",
            type: "line",
            data: cleanData,
            showSymbol: false,
            connectNulls: false,
            lineStyle: { color: "#10B981", width: 2.2 },
            itemStyle: { color: "#10B981" },
          },
          {
            name: "Reference",
            type: "line",
            data: refData,
            showSymbol: false,
            connectNulls: false,
            lineStyle: { color: "#0EA5E9", width: 1.5, type: "dotted" },
            itemStyle: { color: "#0EA5E9" },
          },
          {
            name: "Flag 1",
            type: "scatter",
            data: flagBuckets[1],
            symbolSize: 5,
            itemStyle: { color: FLAG_META[1].color },
          },
          {
            name: "Flag 2",
            type: "scatter",
            data: flagBuckets[2],
            symbolSize: 5,
            itemStyle: { color: FLAG_META[2].color },
          },
          {
            name: "Flag 3",
            type: "scatter",
            data: flagBuckets[3],
            symbolSize: 6,
            itemStyle: { color: FLAG_META[3].color },
          },
        ],
      };
    },
    [result, sampledRows, isDark]
  );

  const excessOption = useMemo(() => {
    if (!result || sampledRows.length === 0) return null;
    const labels = sampledRows.map((r) => r.wibTime.slice(5, 16));
    const excessData = sampledRows.map((r) => r.excessDeltaT);
    const finite = excessData.filter((v): v is number => v !== null && Number.isFinite(v));
    if (finite.length === 0) return null;

    const thH = result.config.thetaHighC;
    const thL = result.config.thetaLowC;
    const vMin = Math.min(...finite, -0.5);
    const vMax = Math.max(...finite, thH + 0.4);
    const pad = Math.max(0.2, (vMax - vMin) * 0.08);
    const axisText = isDark ? "#94A3B8" : "#475569";
    const gridLine = isDark ? "#1E293B" : "#E2E8F0";

    return {
      backgroundColor: "transparent",
      tooltip: {
        trigger: "axis",
        confine: true,
        backgroundColor: isDark ? "#0F172A" : "#FFFFFF",
        borderColor: isDark ? "#334155" : "#CBD5E1",
        textStyle: { color: isDark ? "#F8FAFC" : "#0F172A", fontSize: 11 },
        formatter: (params: any[]) => {
          const idx = params?.[0]?.dataIndex;
          if (idx == null || !sampledRows[idx]) return "";
          const row = sampledRows[idx];
          return [
            `<div style="font-weight:700">${row.utcTime}</div>`,
            `<div style="font-size:10px;opacity:0.8;margin-bottom:4px">${row.wibTime}</div>`,
            `<div>Excess_ΔT(t): <b style="color:#D97706">${row.excessDeltaT ?? "null"} °C</b></div>`,
            `<div>Status Jendela: <b>${row.inSolarWindow ? "Anomali Radiatif" : "Normal"}</b></div>`,
          ].join("");
        },
      },
      grid: { left: 52, right: 24, top: 28, bottom: 28 },
      xAxis: {
        type: "category",
        data: labels,
        axisLabel: { color: axisText, fontSize: 10 },
        axisLine: { lineStyle: { color: gridLine } },
      },
      yAxis: {
        type: "value",
        name: "Excess ΔT (°C)",
        min: Number((vMin - pad).toFixed(2)),
        max: Number((vMax + pad).toFixed(2)),
        nameTextStyle: { color: axisText, fontSize: 10 },
        axisLabel: { color: axisText, fontSize: 10 },
        splitLine: { lineStyle: { color: gridLine } },
      },
      series: [
        {
          name: "Excess_ΔT(t)",
          type: "line",
          data: excessData,
          showSymbol: false,
          connectNulls: false,
          lineStyle: { color: "#D97706", width: 2 },
          itemStyle: { color: "#D97706" },
          areaStyle: { color: "rgba(217, 119, 6, 0.14)" },
          markLine: {
            silent: true,
            symbol: "none",
            label: {
              position: "insideEndTop",
              formatter: "{b}: {c}°C",
              fontSize: 10,
              color: isDark ? "#E2E8F0" : "#334155",
            },
            data: [
              { yAxis: thH, name: "θ_high", lineStyle: { color: "#EF4444", type: "dashed" } },
              { yAxis: thL, name: "θ_low", lineStyle: { color: "#F59E0B", type: "dashed" } },
              {
                yAxis: 0,
                name: `Baseline Mlm (${result.baselineNightOffsets.temperature >= 0 ? "+" : ""}${result.baselineNightOffsets.temperature.toFixed(2)})`,
                lineStyle: { color: "#10B981", type: "solid" },
              },
            ],
          },
        },
      ],
    };
  }, [result, sampledRows, isDark]);

  const coreVarsForNode = useMemo<CoreWeatherVar[]>(() => {
    const allCore: CoreWeatherVar[] = ["temperature", "dew", "humidity", "pressure"];
    if (!activeVarKeys || activeVarKeys.length === 0) return allCore;
    const set = new Set(activeVarKeys);
    const filtered = allCore.filter((k) => set.has(k));
    return filtered.length > 0 ? filtered : allCore;
  }, [activeVarKeys]);

  const totalNodeVarCount = activeVarKeys && activeVarKeys.length > 0 ? activeVarKeys.length : coreVarsForNode.length;

  useEffect(() => {
    if (varFocus !== "all" && !coreVarsForNode.includes(varFocus)) {
      setVarFocus("all");
    }
  }, [varFocus, coreVarsForNode]);

  const visibleVars: CoreWeatherVar[] =
    varFocus === "all" ? coreVarsForNode : [varFocus];

  return (
    <div className="space-y-4">
      {/* Parameter & Engine Control Card */}
      <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs">
        <CardHeader className="py-3.5 px-4 border-b border-slate-200 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-2.5">
          <div>
            <CardTitle className="text-sm font-bold flex items-center gap-2 text-slate-900 dark:text-slate-100">
              <ShieldCheck className="h-4 w-4 text-teal-600 dark:text-teal-400" />
              Inspeksi QC ({totalNodeVarCount} Variabel Aktif · Non-Destruktif)
            </CardTitle>
            <CardDescription className="text-xs text-slate-600 dark:text-slate-400">
              Audit perbandingan raw, hasil pemulihan, dan acuan untuk {coreVarsForNode.length} variabel inti termodinamika node.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {mode === "dual_admin" && (
              <div className="inline-flex rounded-lg bg-slate-200/70 dark:bg-slate-800 p-1 border border-slate-300/80 dark:border-slate-700 text-xs">
                <button
                  type="button"
                  onClick={() => setEngineChoice("worker")}
                  className={`px-2.5 py-1 rounded-md font-semibold flex items-center gap-1 cursor-pointer transition ${
                    engineChoice === "worker"
                      ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs"
                      : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  <Cpu className="h-3.5 w-3.5 text-teal-500" />
                  Web Worker (TS)
                </button>
                <button
                  type="button"
                  disabled={!pythonBackendOnline}
                  onClick={() => setEngineChoice("python")}
                  className={`px-2.5 py-1 rounded-md font-semibold flex items-center gap-1 transition ${
                    !pythonBackendOnline
                      ? "opacity-50 cursor-not-allowed text-slate-400"
                      : engineChoice === "python"
                        ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs cursor-pointer"
                        : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                  }`}
                >
                  <Server className="h-3.5 w-3.5 text-indigo-500" />
                  Python Server
                </button>
              </div>
            )}
            <Button
              type="button"
              size="sm"
              onClick={handleRunInspection}
              disabled={loading}
              className="h-8 text-xs font-semibold bg-teal-600 hover:bg-teal-700 text-white cursor-pointer"
            >
              {loading ? (
                <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5 mr-1.5" />
              )}
              Jalankan Inspeksi QC
            </Button>
            {result && result.rows.length > 0 && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => handleExport("csv")}
                  className="h-8 text-xs cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5 mr-1" /> CSV
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => handleExport("json")}
                  className="h-8 text-xs cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5 mr-1" /> JSON
                </Button>
              </>
            )}
          </div>
        </CardHeader>

        <CardContent className="p-4 space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-12 gap-3 items-end">
            <div className="space-y-1 col-span-2 lg:col-span-2">
              <Label htmlFor="qc-station" className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Stasiun Target
              </Label>
              <Select value={stationId} onValueChange={setStationId}>
                <SelectTrigger id="qc-station" className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {stations.map((s) => (
                    <SelectItem key={s.id} value={s.id} className="text-xs">
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1 col-span-2 lg:col-span-2">
              <Label htmlFor="qc-ref-station" className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                AWS Tetangga (Fallback: ERA5)
              </Label>
              <Select value={refStationId} onValueChange={setRefStationId}>
                <SelectTrigger id="qc-ref-station" className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {stations
                    .filter((s) => s.id !== stationId)
                    .map((s) => (
                      <SelectItem key={s.id} value={s.id} className="text-xs">
                        {s.label}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1 col-span-1 lg:col-span-2">
              <Label htmlFor="qc-start-date" className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Tanggal Mulai
              </Label>
              <Input
                id="qc-start-date"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="h-8 text-xs"
              />
            </div>

            <div className="space-y-1 col-span-1 lg:col-span-2">
              <Label htmlFor="qc-end-date" className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Tanggal Akhir
              </Label>
              <Input
                id="qc-end-date"
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="h-8 text-xs"
              />
            </div>

            <div className="space-y-1 col-span-2 lg:col-span-2">
              <Label htmlFor="qc-theta-high" className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                θ_high / θ_low (°C)
              </Label>
              <div className="flex gap-1">
                <Input
                  id="qc-theta-high"
                  type="number"
                  step="0.05"
                  value={thetaHigh}
                  onChange={(e) => setThetaHigh(e.target.value)}
                  className="h-8 text-xs font-mono px-2"
                  aria-label="Threshold High (°C)"
                />
                <Input
                  type="number"
                  step="0.05"
                  value={thetaLow}
                  onChange={(e) => setThetaLow(e.target.value)}
                  className="h-8 text-xs font-mono px-2"
                  aria-label="Threshold Low (°C)"
                />
              </div>
            </div>

            <div className="space-y-1 col-span-2 lg:col-span-2">
              <Label htmlFor="qc-p-gate" className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Gate P (hPa) / Elev (m)
              </Label>
              <div className="flex gap-1">
                <Input
                  id="qc-p-gate"
                  type="number"
                  step="0.1"
                  value={pressureGate}
                  onChange={(e) => setPressureGate(e.target.value)}
                  className="h-8 text-xs font-mono px-2"
                  aria-label="Pressure Drift Gate (hPa)"
                />
                <Input
                  type="number"
                  step="5"
                  value={elevationM}
                  onChange={(e) => setElevationM(e.target.value)}
                  className="h-8 text-xs font-mono px-2"
                  aria-label="Station Elevation (m)"
                />
              </div>
            </div>
          </div>

          {loading && (
            <div className="flex items-center gap-3 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200">
              <RefreshCw className="h-3.5 w-3.5 animate-spin text-teal-600 shrink-0" />
              <span>
                {progressLabel || "Memproses pipeline QC..."} ({progressPct}%)
              </span>
            </div>
          )}

          {error && (
            <div className="flex items-center gap-2.5 p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Empty State */}
      {!result && !loading && (
        <Card className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xs">
          <CardContent className="py-12 flex flex-col items-center justify-center text-center gap-2 text-slate-500 dark:text-slate-400">
            <Activity className="h-8 w-8 text-slate-300 dark:text-slate-700" />
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              Belum ada hasil inspeksi QC
            </p>
            <p className="text-xs max-w-md">
              Pilih stasiun, rentang tanggal, dan ambang hysteresis lalu klik &quot;Jalankan Inspeksi QC&quot; untuk memeriksa overlay Raw vs Clean vs Referensi secara non-destruktif.
            </p>
          </CardContent>
        </Card>
      )}

      {/* Results Dashboard */}
      {result && (
        <>
          {/* Summary KPI & QC Flag Distribution */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
              <CardContent className="p-3.5 space-y-1">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  Sumber Referensi &amp; Mesin
                </div>
                <div className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                  {result.referenceLabel}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <Badge variant="outline" className="text-[10px]">
                    {runMeta.engine} ({result.computeMs} ms)
                  </Badge>
                  {runMeta.fromCache && (
                    <Badge variant="outline" className="text-[10px] border-teal-500/40 text-teal-700 dark:text-teal-300">
                      Cache Lokal
                    </Badge>
                  )}
                </div>
              </CardContent>
            </Card>

            <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
              <CardContent className="p-3.5 space-y-1">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  Baseline Malam (22:00-05:00 WIB) &amp; Transisi
                </div>
                <div className="text-xs font-mono font-bold text-slate-900 dark:text-slate-100">
                  T: {result.baselineNightOffsets.temperature >= 0 ? "+" : ""}
                  {result.baselineNightOffsets.temperature.toFixed(2)}°C | Td:{" "}
                  {result.baselineNightOffsets.dew >= 0 ? "+" : ""}
                  {result.baselineNightOffsets.dew.toFixed(2)}°C
                </div>
                <div className="text-[11px] text-slate-600 dark:text-slate-300 font-mono">
                  Jendela Anomali: <strong>{result.windows.length}</strong> | Max Δ_edge:{" "}
                  <strong className="text-emerald-600 dark:text-emerald-400">
                    {result.maxBoundaryStepJumpC.toFixed(4)}°C
                  </strong>
                </div>
              </CardContent>
            </Card>

            <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
              <CardContent className="p-3.5 space-y-1">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  Gerbang Drift Tekanan &amp; Audit Waktu
                </div>
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Gate P ({result.config.pressureDriftThresholdHpa} hPa):{" "}
                  <span
                    className={
                      result.pressureGateTriggered
                        ? "text-amber-600 dark:text-amber-400 font-bold"
                        : "text-emerald-600 dark:text-emerald-400 font-bold"
                    }
                  >
                    {result.pressureGateTriggered ? "Terpicu" : "Tidak Terpicu"}
                  </span>{" "}
                  <span className="font-mono text-[11px] text-slate-500">
                    (max {result.pressureMaxDeviationHpa.toFixed(2)} hPa)
                  </span>
                </div>
                <div className="text-[11px] text-slate-600 dark:text-slate-300 font-mono">
                  Duplikat: {result.timestampReport.duplicateCount} | Gap Pendek:{" "}
                  {result.timestampReport.shortGapCount} | Gap Panjang (null):{" "}
                  {result.timestampReport.longGapCount}
                </div>
              </CardContent>
            </Card>

            <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
              <CardContent className="p-3.5 space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  Distribusi QC Flag ({result.rows.length} titik)
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {([0, 1, 2, 3] as QcFlag[]).map((qf) => (
                    <Badge
                      key={qf}
                      variant="outline"
                      className={`text-[10px] font-mono justify-between ${FLAG_META[qf].badgeClass}`}
                    >
                      <span>F{qf}</span>
                      <span>
                        {result.flagPercentages[qf]}% ({result.flagCounts[qf]})
                      </span>
                    </Badge>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Multi-Variable Time-Series Overlay Panel */}
          <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
            <CardHeader className="py-3.5 px-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <CardTitle className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Overlay Time-Series: Raw vs Clean vs Referensi (QC Flag 0–3)
              </CardTitle>
              <div className="inline-flex flex-wrap gap-1 p-1 rounded-lg border border-slate-300/80 dark:border-slate-700 bg-slate-200/70 dark:bg-slate-800 text-xs">
                {(["all", ...coreVarsForNode] as const).map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setVarFocus(key)}
                    className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer transition ${
                      varFocus === key
                        ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs"
                        : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                    }`}
                  >
                    {key === "all" ? `Semua (${coreVarsForNode.length} Var)` : VAR_META[key].label}
                  </button>
                ))}
              </div>
            </CardHeader>
            <CardContent className="p-4">
              {result.rows.length === 0 ? (
                <div className="h-[220px] flex items-center justify-center text-xs text-slate-500">
                  Tidak ada data observasi pada rentang waktu terpilih.
                </div>
              ) : (
                <div
                  className={
                    varFocus === "all"
                      ? "grid grid-cols-1 lg:grid-cols-2 gap-4"
                      : "grid grid-cols-1 gap-4"
                  }
                >
                  {visibleVars.map((vKey) => {
                    const opt = buildVarChartOption(vKey);
                    if (!opt) return null;
                    return (
                      <div
                        key={vKey}
                        className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 bg-slate-50/40 dark:bg-slate-950/40"
                      >
                        <div className="text-xs font-bold text-slate-800 dark:text-slate-200 mb-1">
                          {VAR_META[vKey].label}
                        </div>
                        <ReactECharts
                          option={opt}
                          notMerge={true}
                          style={{ height: varFocus === "all" ? "270px" : "360px", width: "100%" }}
                          opts={{ renderer: "canvas" }}
                        />
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Diagnostic Residual Excess_DeltaT(t) Chart */}
          {excessOption && (
            <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
              <CardHeader className="py-3 px-5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Diagnostik Residual &amp; Hysteresis: Excess_ΔT(t) = (T_target - T_ref) - Baseline Malam
                </CardTitle>
                <span className="text-xs font-mono text-slate-600 dark:text-slate-300">
                  θ_high={result.config.thetaHighC}°C | θ_low={result.config.thetaLowC}°C | Baseline=
                  {result.baselineNightOffsets.temperature >= 0 ? "+" : ""}
                  {result.baselineNightOffsets.temperature.toFixed(2)}°C
                </span>
              </CardHeader>
              <CardContent className="p-4">
                <ReactECharts
                  option={excessOption}
                  notMerge={true}
                  style={{ height: "220px", width: "100%" }}
                  opts={{ renderer: "canvas" }}
                />
              </CardContent>
            </Card>
          )}

          {/* Before vs After Statistics Table */}
          <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs overflow-hidden">
            <CardHeader className="py-3 px-5 border-b border-slate-200 dark:border-slate-800">
              <CardTitle className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Statistik Ringkasan Sebelum vs Sesudah QC ({coreVarsForNode.length} Variabel)
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-xs">Variabel</TableHead>
                    <TableHead className="text-xs text-right">Min (Raw / Clean)</TableHead>
                    <TableHead className="text-xs text-right">Max (Raw / Clean)</TableHead>
                    <TableHead className="text-xs text-right">Mean (Raw / Clean)</TableHead>
                    <TableHead className="text-xs text-right">Diurnal Range (Raw / Clean)</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {coreVarsForNode.map((k) => {
                    const s = result.statsBeforeAfter[k];
                    const u = VAR_META[k].unit;
                    return (
                      <TableRow key={k}>
                        <TableCell className="text-xs font-semibold">{VAR_META[k].label}</TableCell>
                        <TableCell className="text-xs font-mono text-right">
                          {s.before.min ?? "-"} /{" "}
                          <strong className="text-emerald-600 dark:text-emerald-400">
                            {s.after.min ?? "-"}
                          </strong>{" "}
                          {u}
                        </TableCell>
                        <TableCell className="text-xs font-mono text-right">
                          {s.before.max ?? "-"} /{" "}
                          <strong className="text-emerald-600 dark:text-emerald-400">
                            {s.after.max ?? "-"}
                          </strong>{" "}
                          {u}
                        </TableCell>
                        <TableCell className="text-xs font-mono text-right">
                          {s.before.mean ?? "-"} /{" "}
                          <strong className="text-emerald-600 dark:text-emerald-400">
                            {s.after.mean ?? "-"}
                          </strong>{" "}
                          {u}
                        </TableCell>
                        <TableCell className="text-xs font-mono text-right">
                          {s.before.diurnalRange ?? "-"} /{" "}
                          <strong className="text-indigo-600 dark:text-indigo-400">
                            {s.after.diurnalRange ?? "-"}
                          </strong>{" "}
                          {u}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
