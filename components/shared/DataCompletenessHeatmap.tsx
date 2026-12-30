"use client";

import React, { useMemo, useState, useCallback } from "react";
import dynamic from "next/dynamic";
import {
  Grid,
  ChevronDown,
  ChevronUp,
  Wrench,
  AlertCircle,
  Crosshair,
} from "lucide-react";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { SensorDate } from "@/lib/FetchingSensorData";
import {
  WeatherVarMeta,
  formatWibYmd,
  formatWibMediumDisplayDate,
  getTodayWibDateStr,
  parseWibEpochMs,
  readFiniteField,
} from "@/components/koreksi-data/types";
import { getVariableShortLabel } from "@/components/koreksi-data/nodeVariables";
import {
  HEATMAP_STATUS_COLORS,
  HOURS_24,
  MINUTES_60,
  MINUTE_MS,
  HOUR_MS,
  snapMinute,
  listWibDatesInRange,
} from "./completenessHeatmapPalette";

const ReactECharts = dynamic(() => import("echarts-for-react"), {
  ssr: false,
  loading: () => <Skeleton className="h-[260px] w-full rounded-xl" />,
});

// Status kategori untuk mode 1-Hari (24 Jam x 60 Menit)
const MINUTE_STATUS = {
  COMPLETE: 0,
  PARTIAL: 1,
  MISSING: 2,
  INACTIVE: 3,
} as const;

type MinuteStatus = (typeof MINUTE_STATUS)[keyof typeof MINUTE_STATUS];

// Status kategori untuk mode Multi-Hari (Tanggal x 24 Jam)
const HOURLY_BUCKET_STATUS = {
  FULL: 0, // 100% lengkap semua variabel aktif
  NEAR_FULL: 1, // 90–99%
  PARTIAL_MED: 2, // 50–89% (atau 1/1 parsial pada mode hourly)
  PARTIAL_LOW: 3, // 1–49%
  MISSING: 4, // 0%
  INACTIVE: 5, // Di luar rentang / belum terjadi
} as const;

type HourlyBucketStatus = (typeof HOURLY_BUCKET_STATUS)[keyof typeof HOURLY_BUCKET_STATUS];

interface MinuteCellMeta {
  dateStr: string;
  hourStr: string;
  minuteStr: string;
  status: MinuteStatus;
  missingVars: string[];
}

interface HourlyBucketCellMeta {
  dateStr: string;
  hourStr: string;
  status: HourlyBucketStatus;
  observed: number;
  expected: number;
  pct: number;
  partialVars: Array<{ label: string; present: number; total: number }>;
}

export interface DataCompletenessHeatmapProps {
  records: SensorDate[];
  activeVariables: WeatherVarMeta[];
  sensorId: string;
  sensorLabel?: string;
  windowStartMs: number;
  windowEndMs: number;
  resolution: "raw" | "hourly";
  loading?: boolean;
  isDarkMode: boolean;
  isSearchActive?: boolean;
  defaultExpanded?: boolean;
  onOpenCorrection?: (dateStr: string) => void;
}

function formatShortWibDateAxis(ymd: string): string {
  const parts = ymd.split("-");
  if (parts.length !== 3) return ymd;
  const monthNames = [
    "Jan", "Feb", "Mar", "Apr", "Mei", "Jun",
    "Jul", "Agu", "Sep", "Okt", "Nov", "Des",
  ];
  const mIdx = Number(parts[1]) - 1;
  return `${Number(parts[2])} ${monthNames[mIdx] ?? parts[1]}`;
}

export function DataCompletenessHeatmap({
  records,
  activeVariables,
  sensorId,
  sensorLabel,
  windowStartMs,
  windowEndMs,
  resolution,
  loading = false,
  isDarkMode,
  isSearchActive = false,
  defaultExpanded = true,
  onOpenCorrection,
}: DataCompletenessHeatmapProps) {
  const [expanded, setExpanded] = useState<boolean>(defaultExpanded);

  const model = useMemo(() => {
    const validWindow =
      Number.isFinite(windowStartMs) &&
      Number.isFinite(windowEndMs) &&
      windowEndMs >= windowStartMs;

    if (!validWindow) {
      return {
        mode: "minute" as const,
        dates: [] as string[],
        totalObserved: 0,
        totalExpected: 0,
        totalMissing: 0,
        totalPartial: 0,
        completenessPct: 0,
        firstGapDateStr: getTodayWibDateStr(),
        minuteCells: [] as MinuteCellMeta[][],
        hourlyCells: [] as HourlyBucketCellMeta[][],
      };
    }

    const nowMs = Date.now();
    const nowMinuteMs = Math.floor(nowMs / MINUTE_MS) * MINUTE_MS;
    const effectiveEndMs = Math.min(windowEndMs, nowMs);

    const startYmd = formatWibYmd(windowStartMs);
    const endYmd = formatWibYmd(windowEndMs);
    const dates = listWibDatesInRange(startYmd, endYmd, 62);
    const isSingleDayRaw = resolution === "raw" && dates.length === 1;

    // ------------------------------------------------------------------
    // MODE A: 1 Hari (24 Jam x 60 Menit, resolusi 1 menit = 1440/hari)
    // ------------------------------------------------------------------
    if (isSingleDayRaw) {
      const targetDate = dates[0];
      const dayStartMs = parseWibEpochMs(targetDate, "00:00", "00");
      const snappedStart = Math.floor(windowStartMs / MINUTE_MS) * MINUTE_MS;
      const snappedEnd = Math.min(Math.floor(windowEndMs / MINUTE_MS) * MINUTE_MS, nowMinuteMs);

      const recByMinute = new Map<number, SensorDate>();
      for (let i = 0; i < records.length; i++) {
        const r = records[i];
        if (!Number.isFinite(r.timestamp)) continue;
        recByMinute.set(snapMinute(r.timestamp), r);
      }

      const minuteCells: MinuteCellMeta[][] = [];
      let totalExpected = 0;
      let totalObserved = 0;
      let totalMissing = 0;
      let totalPartial = 0;

      for (let h = 0; h < 24; h++) {
        const row: MinuteCellMeta[] = [];
        for (let m = 0; m < 60; m++) {
          const slotMs = dayStartMs + (h * 60 + m) * MINUTE_MS;
          const isInsideWindow = slotMs >= snappedStart && slotMs <= snappedEnd;

          if (!isInsideWindow) {
            row.push({
              dateStr: targetDate,
              hourStr: HOURS_24[h],
              minuteStr: MINUTES_60[m],
              status: MINUTE_STATUS.INACTIVE,
              missingVars: [],
            });
            continue;
          }

          totalExpected++;
          const rec = recByMinute.get(slotMs);
          if (!rec) {
            totalMissing++;
            row.push({
              dateStr: targetDate,
              hourStr: HOURS_24[h],
              minuteStr: MINUTES_60[m],
              status: MINUTE_STATUS.MISSING,
              missingVars: [],
            });
            continue;
          }

          totalObserved++;
          const missingVars: string[] = [];
          for (let v = 0; v < activeVariables.length; v++) {
            const meta = activeVariables[v];
            if (readFiniteField(rec, meta.key) === null) {
              missingVars.push(getVariableShortLabel(meta.key));
            }
          }

          if (missingVars.length > 0) {
            totalPartial++;
            row.push({
              dateStr: targetDate,
              hourStr: HOURS_24[h],
              minuteStr: MINUTES_60[m],
              status: MINUTE_STATUS.PARTIAL,
              missingVars,
            });
          } else {
            row.push({
              dateStr: targetDate,
              hourStr: HOURS_24[h],
              minuteStr: MINUTES_60[m],
              status: MINUTE_STATUS.COMPLETE,
              missingVars: [],
            });
          }
        }
        minuteCells.push(row);
      }

      const completenessPct =
        totalExpected > 0 ? Math.min(100, (totalObserved / totalExpected) * 100) : 0;

      return {
        mode: "minute" as const,
        dates,
        totalObserved,
        totalExpected,
        totalMissing,
        totalPartial,
        completenessPct,
        firstGapDateStr: targetDate,
        minuteCells,
        hourlyCells: [] as HourlyBucketCellMeta[][],
      };
    }

    // ------------------------------------------------------------------
    // MODE B & C: Multi-Hari (Tanggal WIB x 24 Jam) — raw (60/jam) atau hourly (1/jam)
    // ------------------------------------------------------------------
    const hourBuckets = new Map<
      string,
      {
        seenSlots: Set<number>;
        varPresentCounts: Map<string, number>;
      }
    >();

    for (let i = 0; i < records.length; i++) {
      const r = records[i];
      if (!Number.isFinite(r.timestamp)) continue;
      if (r.timestamp < windowStartMs || r.timestamp > windowEndMs) continue;

      const ymd = formatWibYmd(r.timestamp);
      const dayStartMs = parseWibEpochMs(ymd, "00:00", "00");
      const hourIdx = Math.floor((r.timestamp - dayStartMs) / HOUR_MS);
      if (hourIdx < 0 || hourIdx > 23) continue;

      const bucketKey = `${ymd}|${hourIdx}`;
      let bucket = hourBuckets.get(bucketKey);
      if (!bucket) {
        bucket = {
          seenSlots: new Set<number>(),
          varPresentCounts: new Map<string, number>(),
        };
        hourBuckets.set(bucketKey, bucket);
      }

      // Deduplikasi ke slot menit (raw) atau jam (hourly) agar dual-gateway tidak membuat >100%
      const slotKey = resolution === "hourly" ? hourIdx : snapMinute(r.timestamp);
      if (bucket.seenSlots.has(slotKey)) continue;
      bucket.seenSlots.add(slotKey);

      for (let v = 0; v < activeVariables.length; v++) {
        const vKey = activeVariables[v].key;
        if (readFiniteField(r, vKey) !== null) {
          bucket.varPresentCounts.set(vKey, (bucket.varPresentCounts.get(vKey) ?? 0) + 1);
        }
      }
    }

    const snappedStartMin = Math.floor(windowStartMs / MINUTE_MS) * MINUTE_MS;
    const snappedEndMin = Math.min(Math.floor(windowEndMs / MINUTE_MS) * MINUTE_MS, nowMinuteMs);
    const currentHourFloorMs = Math.floor(effectiveEndMs / HOUR_MS) * HOUR_MS;

    const hourlyCells: HourlyBucketCellMeta[][] = [];
    let totalExpected = 0;
    let totalObserved = 0;
    let totalMissing = 0;
    let totalPartial = 0;
    let firstGapDateStr: string | null = null;

    for (let dIdx = 0; dIdx < dates.length; dIdx++) {
      const ymd = dates[dIdx];
      const dayStartMs = parseWibEpochMs(ymd, "00:00", "00");
      const row: HourlyBucketCellMeta[] = [];

      for (let h = 0; h < 24; h++) {
        const hourStartMs = dayStartMs + h * HOUR_MS;
        const hourLastMinMs = hourStartMs + 59 * MINUTE_MS;

        let expected = 0;
        if (resolution === "hourly") {
          const isHourActive =
            hourStartMs >= Math.floor(windowStartMs / HOUR_MS) * HOUR_MS &&
            hourStartMs <= currentHourFloorMs &&
            hourStartMs <= windowEndMs;
          expected = isHourActive ? 1 : 0;
        } else {
          const overlapStart = Math.max(hourStartMs, snappedStartMin);
          const overlapEnd = Math.min(hourLastMinMs, snappedEndMin);
          if (overlapEnd >= overlapStart) {
            expected = Math.floor((overlapEnd - overlapStart) / MINUTE_MS) + 1;
          }
        }

        if (expected === 0) {
          row.push({
            dateStr: ymd,
            hourStr: HOURS_24[h],
            status: HOURLY_BUCKET_STATUS.INACTIVE,
            observed: 0,
            expected: 0,
            pct: 0,
            partialVars: [],
          });
          continue;
        }

        const bucket = hourBuckets.get(`${ymd}|${h}`);
        const rawObserved = bucket ? bucket.seenSlots.size : 0;
        const observed = Math.min(expected, rawObserved);
        const pct = Math.min(100, (observed / expected) * 100);

        const partialVars: Array<{ label: string; present: number; total: number }> = [];
        if (bucket && rawObserved > 0) {
          for (let v = 0; v < activeVariables.length; v++) {
            const meta = activeVariables[v];
            const present = bucket.varPresentCounts.get(meta.key) ?? 0;
            if (present < rawObserved) {
              partialVars.push({
                label: getVariableShortLabel(meta.key),
                present,
                total: rawObserved,
              });
            }
          }
        }

        let status: HourlyBucketStatus;
        if (observed === 0) {
          status = HOURLY_BUCKET_STATUS.MISSING;
          if (!firstGapDateStr) firstGapDateStr = ymd;
        } else if (resolution === "hourly") {
          if (partialVars.length > 0) {
            status = HOURLY_BUCKET_STATUS.PARTIAL_MED;
            totalPartial++;
            if (!firstGapDateStr) firstGapDateStr = ymd;
          } else {
            status = HOURLY_BUCKET_STATUS.FULL;
          }
        } else if (observed >= expected && partialVars.length === 0) {
          status = HOURLY_BUCKET_STATUS.FULL;
        } else if (pct >= 90) {
          status = HOURLY_BUCKET_STATUS.NEAR_FULL;
          if (partialVars.length > 0) totalPartial++;
          if (!firstGapDateStr) firstGapDateStr = ymd;
        } else if (pct >= 50) {
          status = HOURLY_BUCKET_STATUS.PARTIAL_MED;
          totalPartial++;
          if (!firstGapDateStr) firstGapDateStr = ymd;
        } else {
          status = HOURLY_BUCKET_STATUS.PARTIAL_LOW;
          totalPartial++;
          if (!firstGapDateStr) firstGapDateStr = ymd;
        }

        totalExpected += expected;
        totalObserved += observed;
        totalMissing += Math.max(0, expected - observed);

        row.push({
          dateStr: ymd,
          hourStr: HOURS_24[h],
          status,
          observed,
          expected,
          pct,
          partialVars,
        });
      }
      hourlyCells.push(row);
    }

    const completenessPct =
      totalExpected > 0 ? Math.min(100, (totalObserved / totalExpected) * 100) : 0;

    return {
      mode: "hourly_grid" as const,
      dates,
      totalObserved,
      totalExpected,
      totalMissing,
      totalPartial,
      completenessPct,
      firstGapDateStr: firstGapDateStr || dates[dates.length - 1] || getTodayWibDateStr(),
      minuteCells: [] as MinuteCellMeta[][],
      hourlyCells,
    };
  }, [records, activeVariables, windowStartMs, windowEndMs, resolution]);

  const chartOption = useMemo(() => {
    const textColor = isDarkMode ? "#cbd5e1" : "#475569";
    const axisLineColor = isDarkMode ? "#334155" : "#cbd5e1";
    const splitLineColor = isDarkMode
      ? "rgba(51, 65, 85, 0.35)"
      : "rgba(203, 213, 225, 0.45)";
    const cellBorder = isDarkMode ? "#0f172a" : "#ffffff";
    const inactiveColor = isDarkMode
      ? HEATMAP_STATUS_COLORS.inactiveDark
      : HEATMAP_STATUS_COLORS.inactiveLight;

    const baseTooltip = {
      position: "top" as const,
      confine: true,
      backgroundColor: isDarkMode ? "rgba(15, 23, 42, 0.96)" : "rgba(255, 255, 255, 0.97)",
      borderColor: isDarkMode ? "#334155" : "#e2e8f0",
      borderWidth: 1,
      textStyle: {
        color: isDarkMode ? "#f8fafc" : "#0f172a",
        fontSize: 11,
      },
    };

    // --------------------------------------------------------------
    // OPTION MODE A: 1-Hari 24 Jam x 60 Menit
    // --------------------------------------------------------------
    if (model.mode === "minute") {
      const points: Array<[number, number, number]> = [];
      for (let h = 0; h < model.minuteCells.length; h++) {
        for (let m = 0; m < model.minuteCells[h].length; m++) {
          points.push([m, h, model.minuteCells[h][m].status]);
        }
      }

      const statusLabelMap: Record<MinuteStatus, string> = {
        [MINUTE_STATUS.COMPLETE]: "Lengkap (1/1 titik — 100%)",
        [MINUTE_STATUS.PARTIAL]: "Parsial (variabel aktif tidak lengkap)",
        [MINUTE_STATUS.MISSING]: "Kosong / Celah (0/1 titik — 0%)",
        [MINUTE_STATUS.INACTIVE]: "Di Luar Rentang / Belum Terjadi",
      };

      const statusDotMap: Record<MinuteStatus, string> = {
        [MINUTE_STATUS.COMPLETE]: HEATMAP_STATUS_COLORS.complete,
        [MINUTE_STATUS.PARTIAL]: HEATMAP_STATUS_COLORS.partial,
        [MINUTE_STATUS.MISSING]: HEATMAP_STATUS_COLORS.missing,
        [MINUTE_STATUS.INACTIVE]: HEATMAP_STATUS_COLORS.futureBadge,
      };

      return {
        backgroundColor: "transparent",
        animation: false,
        grid: {
          show: true,
          backgroundColor: isDarkMode ? "rgba(2, 6, 23, 0.45)" : "#f8fafc",
          borderColor: axisLineColor,
          borderWidth: 1,
          top: 16,
          right: 18,
          bottom: 78,
          left: 68,
          containLabel: false,
        },
        tooltip: {
          ...baseTooltip,
          formatter: (p: any) => {
            const rawArr = Array.isArray(p?.data) ? p.data : p?.data?.value;
            if (!Array.isArray(rawArr)) return "";
            const mIdx = Number(rawArr[0]);
            const hIdx = Number(rawArr[1]);
            const meta = model.minuteCells[hIdx]?.[mIdx];
            if (!meta) return "";

            let html = `
              <div style="font-family:Inter,sans-serif; min-width:190px; max-width:290px; white-space:normal;">
                <div style="font-weight:700; font-size:12px; margin-bottom:4px;">
                  ${formatWibMediumDisplayDate(meta.dateStr)} • ${meta.hourStr}:${meta.minuteStr} WIB
                </div>
                <div style="display:flex; align-items:center; gap:6px; font-size:11px;">
                  <span style="display:inline-block; width:8px; height:8px; border-radius:2px; background:${statusDotMap[meta.status]}; flex-shrink:0;"></span>
                  <span>${statusLabelMap[meta.status]}</span>
                </div>
            `;

            if (meta.missingVars.length > 0) {
              html += `
                <div style="font-size:10px; color:${HEATMAP_STATUS_COLORS.partial}; margin-top:4px;">
                  Variabel kosong: ${meta.missingVars.join(", ")}
                </div>
              `;
            }

            if (
              onOpenCorrection &&
              (meta.status === MINUTE_STATUS.MISSING || meta.status === MINUTE_STATUS.PARTIAL)
            ) {
              html += `<div style="font-size:10px; color:${isDarkMode ? "#38bdf8" : "#0284c7"}; margin-top:5px;">Klik sel untuk buka di Koreksi Data</div>`;
            }

            html += `</div>`;
            return html;
          },
        },
        xAxis: {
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
          nameGap: 24,
          nameTextStyle: { color: textColor, fontSize: 10, fontWeight: 600 },
        },
        yAxis: {
          type: "category",
          inverse: true,
          data: HOURS_24.map((h) => `${h}:00`),
          axisLine: { lineStyle: { color: axisLineColor } },
          axisTick: { alignWithLabel: true },
          axisLabel: { color: textColor, fontSize: 10, interval: 0 },
          splitLine: { show: true, lineStyle: { color: splitLineColor, width: 0.5 } },
          name: "Jam (WIB)",
          nameLocation: "middle",
          nameGap: 46,
          nameTextStyle: { color: textColor, fontSize: 10, fontWeight: 600 },
        },
        visualMap: {
          type: "piecewise",
          orient: "horizontal",
          left: "center",
          bottom: 2,
          itemWidth: 11,
          itemHeight: 11,
          itemGap: 12,
          textStyle: { color: textColor, fontSize: 10 },
          pieces: [
            { value: MINUTE_STATUS.COMPLETE, label: "Lengkap (100%)", color: HEATMAP_STATUS_COLORS.complete },
            { value: MINUTE_STATUS.PARTIAL, label: "Parsial", color: HEATMAP_STATUS_COLORS.partial },
            { value: MINUTE_STATUS.MISSING, label: "Kosong / Celah", color: HEATMAP_STATUS_COLORS.missing },
            { value: MINUTE_STATUS.INACTIVE, label: "Di Luar Rentang", color: inactiveColor },
          ],
        },
        series: [
          {
            name: "Kelengkapan Data",
            type: "heatmap",
            data: points,
            itemStyle: { borderColor: cellBorder, borderWidth: 0.5 },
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

    // --------------------------------------------------------------
    // OPTION MODE B & C: Multi-Hari (Tanggal WIB x 24 Jam)
    // --------------------------------------------------------------
    const points: Array<[number, number, number]> = [];
    for (let dIdx = 0; dIdx < model.hourlyCells.length; dIdx++) {
      for (let h = 0; h < model.hourlyCells[dIdx].length; h++) {
        points.push([h, dIdx, model.hourlyCells[dIdx][h].status]);
      }
    }

    const bucketDotMap: Record<HourlyBucketStatus, string> = {
      [HOURLY_BUCKET_STATUS.FULL]: HEATMAP_STATUS_COLORS.complete,
      [HOURLY_BUCKET_STATUS.NEAR_FULL]: HEATMAP_STATUS_COLORS.nearComplete,
      [HOURLY_BUCKET_STATUS.PARTIAL_MED]: HEATMAP_STATUS_COLORS.partial,
      [HOURLY_BUCKET_STATUS.PARTIAL_LOW]: HEATMAP_STATUS_COLORS.lowPartial,
      [HOURLY_BUCKET_STATUS.MISSING]: HEATMAP_STATUS_COLORS.missing,
      [HOURLY_BUCKET_STATUS.INACTIVE]: HEATMAP_STATUS_COLORS.futureBadge,
    };

    const yLabels = model.dates.map(formatShortWibDateAxis);
    const unitLabel = resolution === "hourly" ? "slot jam" : "titik";

    const pieces =
      resolution === "hourly"
        ? [
            { value: HOURLY_BUCKET_STATUS.FULL, label: "Lengkap (1/1)", color: HEATMAP_STATUS_COLORS.complete },
            { value: HOURLY_BUCKET_STATUS.PARTIAL_MED, label: "Parsial", color: HEATMAP_STATUS_COLORS.partial },
            { value: HOURLY_BUCKET_STATUS.MISSING, label: "Kosong (0/1)", color: HEATMAP_STATUS_COLORS.missing },
            { value: HOURLY_BUCKET_STATUS.INACTIVE, label: "Di Luar Rentang", color: inactiveColor },
          ]
        : [
            { value: HOURLY_BUCKET_STATUS.FULL, label: "100%", color: HEATMAP_STATUS_COLORS.complete },
            { value: HOURLY_BUCKET_STATUS.NEAR_FULL, label: "90–99%", color: HEATMAP_STATUS_COLORS.nearComplete },
            { value: HOURLY_BUCKET_STATUS.PARTIAL_MED, label: "50–89%", color: HEATMAP_STATUS_COLORS.partial },
            { value: HOURLY_BUCKET_STATUS.PARTIAL_LOW, label: "1–49%", color: HEATMAP_STATUS_COLORS.lowPartial },
            { value: HOURLY_BUCKET_STATUS.MISSING, label: "0% (Kosong)", color: HEATMAP_STATUS_COLORS.missing },
            { value: HOURLY_BUCKET_STATUS.INACTIVE, label: "Di Luar Rentang", color: inactiveColor },
          ];

    return {
      backgroundColor: "transparent",
      animation: false,
      grid: {
        show: true,
        backgroundColor: isDarkMode ? "rgba(2, 6, 23, 0.45)" : "#f8fafc",
        borderColor: axisLineColor,
        borderWidth: 1,
        top: 16,
        right: 18,
        bottom: 78,
        left: 72,
        containLabel: false,
      },
      tooltip: {
        ...baseTooltip,
        formatter: (p: any) => {
          const rawArr = Array.isArray(p?.data) ? p.data : p?.data?.value;
          if (!Array.isArray(rawArr)) return "";
          const hIdx = Number(rawArr[0]);
          const dIdx = Number(rawArr[1]);
          const meta = model.hourlyCells[dIdx]?.[hIdx];
          if (!meta) return "";

          let html = `
            <div style="font-family:Inter,sans-serif; min-width:205px; max-width:300px; white-space:normal;">
              <div style="font-weight:700; font-size:12px; margin-bottom:4px;">
                ${formatWibMediumDisplayDate(meta.dateStr)} • ${meta.hourStr}:00–${meta.hourStr}:59 WIB
              </div>
          `;

          if (meta.status === HOURLY_BUCKET_STATUS.INACTIVE) {
            html += `
              <div style="display:flex; align-items:center; gap:6px; font-size:11px; color:${isDarkMode ? "#94a3b8" : "#64748b"};">
                <span style="display:inline-block; width:8px; height:8px; border-radius:2px; background:${bucketDotMap[meta.status]};"></span>
                <span>Di Luar Rentang / Belum Terjadi</span>
              </div>
            `;
          } else {
            html += `
              <div style="display:flex; align-items:center; gap:6px; font-size:11px;">
                <span style="display:inline-block; width:8px; height:8px; border-radius:2px; background:${bucketDotMap[meta.status]}; flex-shrink:0;"></span>
                <strong>${meta.observed}/${meta.expected} ${unitLabel} — ${meta.pct.toFixed(1)}%</strong>
              </div>
            `;

            if (meta.partialVars.length > 0) {
              const varListHtml = meta.partialVars
                .slice(0, 5)
                .map(
                  (v) =>
                    `<div style="display:flex; justify-content:space-between; gap:10px;">
                      <span>${v.label}</span>
                      <span style="font-family:monospace;">${v.present}/${v.total}</span>
                    </div>`
                )
                .join("");
              html += `
                <div style="margin-top:5px; padding-top:4px; border-top:1px solid ${isDarkMode ? "#334155" : "#e2e8f0"}; font-size:10px; color:${HEATMAP_STATUS_COLORS.partial};">
                  <div style="font-weight:600; margin-bottom:2px;">Variabel parsial / kosong:</div>
                  ${varListHtml}
                </div>
              `;
            }

            if (
              onOpenCorrection &&
              (meta.status === HOURLY_BUCKET_STATUS.MISSING ||
                meta.status === HOURLY_BUCKET_STATUS.PARTIAL_LOW ||
                meta.status === HOURLY_BUCKET_STATUS.PARTIAL_MED ||
                meta.status === HOURLY_BUCKET_STATUS.NEAR_FULL)
            ) {
              html += `<div style="font-size:10px; color:${isDarkMode ? "#38bdf8" : "#0284c7"}; margin-top:5px;">Klik sel untuk buka di Koreksi Data</div>`;
            }
          }

          html += `</div>`;
          return html;
        },
      },
      xAxis: {
        type: "category",
        data: HOURS_24.map((h) => `${h}:00`),
        axisLine: { lineStyle: { color: axisLineColor } },
        axisTick: { alignWithLabel: true },
        axisLabel: {
          color: textColor,
          fontSize: 10,
          interval: 1,
          formatter: (val: string) => val.slice(0, 2),
        },
        splitLine: { show: true, lineStyle: { color: splitLineColor, width: 0.5 } },
        name: "Jam (WIB)",
        nameLocation: "middle",
        nameGap: 24,
        nameTextStyle: { color: textColor, fontSize: 10, fontWeight: 600 },
      },
      yAxis: {
        type: "category",
        inverse: true,
        data: yLabels,
        axisLine: { lineStyle: { color: axisLineColor } },
        axisTick: { alignWithLabel: true },
        axisLabel: { color: textColor, fontSize: 10, interval: 0 },
        splitLine: { show: true, lineStyle: { color: splitLineColor, width: 0.5 } },
      },
      visualMap: {
        type: "piecewise",
        orient: "horizontal",
        left: "center",
        bottom: 2,
        itemWidth: 11,
        itemHeight: 11,
        itemGap: 10,
        textStyle: { color: textColor, fontSize: 10 },
        pieces,
      },
      series: [
        {
          name: "Kelengkapan Data",
          type: "heatmap",
          data: points,
          itemStyle: { borderColor: cellBorder, borderWidth: 0.8 },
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
  }, [model, isDarkMode, resolution, onOpenCorrection]);

  const handleChartClick = useCallback(
    (params: any) => {
      if (!onOpenCorrection || !params?.data) return;
      const rawArr = Array.isArray(params.data) ? params.data : params.data.value;
      if (!Array.isArray(rawArr)) return;

      if (model.mode === "minute") {
        const mIdx = Number(rawArr[0]);
        const hIdx = Number(rawArr[1]);
        const meta = model.minuteCells[hIdx]?.[mIdx];
        if (!meta || meta.status === MINUTE_STATUS.INACTIVE) return;
        if (meta.status === MINUTE_STATUS.MISSING || meta.status === MINUTE_STATUS.PARTIAL) {
          onOpenCorrection(meta.dateStr);
        }
        return;
      }

      const hIdx = Number(rawArr[0]);
      const dIdx = Number(rawArr[1]);
      const meta = model.hourlyCells[dIdx]?.[hIdx];
      if (!meta || meta.status === HOURLY_BUCKET_STATUS.INACTIVE) return;
      if (meta.status !== HOURLY_BUCKET_STATUS.FULL) {
        onOpenCorrection(meta.dateStr);
      }
    },
    [model, onOpenCorrection]
  );

  const chartEvents = useMemo(
    () => ({
      click: handleChartClick,
    }),
    [handleChartClick]
  );

  const chartHeightPx = useMemo(() => {
    if (model.mode === "minute") return 440;
    return Math.max(205, Math.min(540, 118 + model.dates.length * 22));
  }, [model.mode, model.dates.length]);

  const completenessToneClass =
    model.completenessPct >= 95
      ? "bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800"
      : model.completenessPct >= 75
        ? "bg-amber-50/70 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800"
        : "bg-rose-50/70 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800";

  const unitShort = resolution === "hourly" ? "slot jam" : "titik";

  return (
    <Card className="mb-6 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xs bg-white dark:bg-slate-900 overflow-hidden">
      <CardHeader className="py-3 px-4 border-b border-slate-200/80 dark:border-slate-800 space-y-2">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <CardTitle className="text-sm font-bold flex items-center gap-2 text-slate-900 dark:text-slate-100">
              <Grid className="h-4 w-4 text-indigo-500 shrink-0" />
              Heatmap Kelengkapan Data
            </CardTitle>
            <Badge
              variant="outline"
              className="text-[10px] font-mono px-1.5 py-0 h-5 bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700"
            >
              {model.mode === "minute"
                ? "24 Jam × 60 Menit (WIB)"
                : resolution === "hourly"
                  ? `${model.dates.length} Hari × 24 Jam · Per-Jam`
                  : `${model.dates.length} Hari × 24 Jam · 1 Menit`}
            </Badge>
            {isSearchActive && (
              <Badge
                variant="outline"
                className="text-[10px] px-1.5 py-0 h-5 bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800"
              >
                Rentang waktu aktif
              </Badge>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {onOpenCorrection && sensorId && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onOpenCorrection(model.firstGapDateStr)}
                className="h-7 text-xs font-semibold px-2.5 gap-1.5 border-indigo-200 dark:border-indigo-900/70 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 cursor-pointer"
                title="Buka stasiun & tanggal celah ini di halaman Koreksi Data"
              >
                <Wrench className="h-3 w-3" />
                Buka di Koreksi Data
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setExpanded((prev) => !prev)}
              aria-expanded={expanded}
              className="h-7 text-xs font-semibold px-2 gap-1 text-slate-600 dark:text-slate-300 cursor-pointer"
            >
              {expanded ? (
                <>
                  <ChevronUp className="h-3.5 w-3.5" />
                  Sembunyikan
                </>
              ) : (
                <>
                  <ChevronDown className="h-3.5 w-3.5" />
                  Tampilkan
                </>
              )}
            </Button>
          </div>
        </div>

        {/* Ringkasan Metrik Kelengkapan */}
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {loading ? (
            <>
              <Skeleton className="h-5 w-32 rounded-md" />
              <Skeleton className="h-5 w-36 rounded-md" />
              <Skeleton className="h-5 w-28 rounded-md" />
            </>
          ) : (
            <>
              <Badge variant="outline" className={`font-mono text-[11px] ${completenessToneClass}`}>
                Kelengkapan: {model.completenessPct.toFixed(1)}%
              </Badge>
              <Badge
                variant="outline"
                className="font-mono text-[11px] bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700"
              >
                Tersedia: {model.totalObserved.toLocaleString("id-ID")} /{" "}
                {model.totalExpected.toLocaleString("id-ID")} {unitShort}
              </Badge>
              <Badge
                variant="outline"
                className={`font-mono text-[11px] ${
                  model.totalMissing > 0
                    ? "bg-rose-50/70 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800"
                    : "bg-slate-50 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700"
                }`}
              >
                Celah Kosong: {model.totalMissing.toLocaleString("id-ID")}
              </Badge>
              {model.totalPartial > 0 && (
                <Badge
                  variant="outline"
                  className="font-mono text-[11px] bg-amber-50/70 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800"
                >
                  Parsial: {model.totalPartial.toLocaleString("id-ID")}
                </Badge>
              )}
              {activeVariables.length > 0 && (
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  · {activeVariables.length} variabel aktif
                  {sensorLabel ? ` (${sensorLabel})` : ""}
                </span>
              )}
              {expanded && onOpenCorrection && model.totalMissing + model.totalPartial > 0 && (
                <span className="text-[11px] text-slate-500 dark:text-slate-400 inline-flex items-center gap-1 ml-auto">
                  <Crosshair className="h-3 w-3 text-sky-500" />
                  Klik sel celah untuk buka di Koreksi Data
                </span>
              )}
            </>
          )}
        </div>
      </CardHeader>

      {expanded && (
        <CardContent className="p-3 overflow-x-auto">
          {loading ? (
            <Skeleton className="h-[240px] w-full rounded-lg" />
          ) : !sensorId || model.totalExpected === 0 ? (
            <div className="h-[160px] flex flex-col items-center justify-center gap-2 text-slate-500 dark:text-slate-400 text-xs border border-dashed border-slate-200 dark:border-slate-800 rounded-lg px-4 text-center">
              <AlertCircle className="h-5 w-5 text-slate-400" />
              <span>Pilih stasiun dan rentang waktu untuk menampilkan heatmap kelengkapan data.</span>
            </div>
          ) : records.length === 0 ? (
            <div className="h-[170px] flex flex-col items-center justify-center gap-2 text-slate-500 dark:text-slate-400 text-xs border border-dashed border-rose-200 dark:border-rose-900/60 bg-rose-50/30 dark:bg-rose-950/15 rounded-lg px-4 text-center">
              <AlertCircle className="h-5 w-5 text-rose-500" />
              <span className="font-medium text-slate-700 dark:text-slate-200">
                Belum ada rekaman data pada rentang ini (0 /{" "}
                {model.totalExpected.toLocaleString("id-ID")} {unitShort} — 0.0%).
              </span>
              {onOpenCorrection && sensorId && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onOpenCorrection(model.firstGapDateStr)}
                  className="mt-1 h-7 text-xs gap-1.5"
                >
                  <Wrench className="h-3 w-3" />
                  Periksa di Koreksi Data
                </Button>
              )}
            </div>
          ) : (
            <div className="min-w-[680px]">
              <ReactECharts
                option={chartOption}
                onEvents={chartEvents}
                notMerge={true}
                lazyUpdate={true}
                style={{ width: "100%", height: `${chartHeightPx}px` }}
                opts={{ renderer: "canvas" }}
              />
            </div>
          )}
        </CardContent>
      )}
    </Card>
  );
}
