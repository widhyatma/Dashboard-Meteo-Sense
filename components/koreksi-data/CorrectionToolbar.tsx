"use client";

import React, { useState, useMemo } from "react";
import { id as localeId } from "date-fns/locale";
import type { DateRange } from "react-day-picker";
import {
  Database,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  SlidersHorizontal,
  Check,
  Clock,
  RotateCcw,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { Device } from "@/lib/FetchingDevice";
import { setStoredActiveSensorId } from "@/lib/activeSensorStorage";
import {
  WeatherVarMeta,
  formatWibFullDisplayDate,
  formatWibMediumDisplayDate,
  formatWibYmd,
  getTodayWibDateStr,
} from "./types";
import { getVariableShortLabel, isRainProtectedVar } from "./nodeVariables";

const HOURS_24 = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));
const MINUTES_60 = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, "0"));

function splitTimeHm(timeStr: string): { hh: string; mm: string } {
  const [hRaw = "00", mRaw = "00"] = (timeStr || "00:00").split(":");
  const hNum = Math.min(23, Math.max(0, Number.parseInt(hRaw, 10) || 0));
  const mNum = Math.min(59, Math.max(0, Number.parseInt(mRaw, 10) || 0));
  return {
    hh: String(hNum).padStart(2, "0"),
    mm: String(mNum).padStart(2, "0"),
  };
}

function parseWibMiddayDate(ymd: string): Date | undefined {
  if (!ymd) return undefined;
  const d = new Date(`${ymd}T12:00:00+07:00`);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

export interface CorrectionToolbarProps {
  devices: Device[];
  sensorId: string;
  onSelectStation: (id: string) => void;
  activeVariables: WeatherVarMeta[];
  excludedVarKeys: Set<string>;
  onToggleVariable: (varKey: string) => void;
  onSelectAllVariables: () => void;
  badgeCountByVar?: Record<string, number>;
  operationMode: "point_correction" | "gap_imputation";
  startDateStr: string;
  setStartDateStr: (val: string) => void;
  startTimeStr: string;
  setStartTimeStr: (val: string) => void;
  endDateStr: string;
  setEndDateStr: (val: string) => void;
  endTimeStr: string;
  setEndTimeStr: (val: string) => void;
  activePreset: "today" | "yesterday" | "last3days" | "last7days" | "custom";
  loading: boolean;
  handleFetchData: () => void;
  handlePrevDay: () => void;
  handleNextDay: () => void;
  isNextDayDisabled: boolean;
  handleApplyPreset: (preset: "today" | "yesterday" | "last3days" | "last7days") => void;
}

export function CorrectionToolbar({
  devices,
  sensorId,
  onSelectStation,
  activeVariables,
  excludedVarKeys,
  onToggleVariable,
  onSelectAllVariables,
  badgeCountByVar = {},
  operationMode,
  startDateStr,
  setStartDateStr,
  startTimeStr,
  setStartTimeStr,
  endDateStr,
  setEndDateStr,
  endTimeStr,
  setEndTimeStr,
  activePreset,
  loading,
  handleFetchData,
  handlePrevDay,
  handleNextDay,
  isNextDayDisabled,
  handleApplyPreset,
}: CorrectionToolbarProps) {
  const [customPopoverOpen, setCustomPopoverOpen] = useState(false);

  const selectedCount = activeVariables.filter((v) => !excludedVarKeys.has(v.key)).length;
  const hasExcluded = excludedVarKeys.size > 0;

  const startHm = useMemo(() => splitTimeHm(startTimeStr), [startTimeStr]);
  const endHm = useMemo(() => splitTimeHm(endTimeStr), [endTimeStr]);

  const calendarRange = useMemo<DateRange | undefined>(() => {
    const from = parseWibMiddayDate(startDateStr);
    const to = parseWibMiddayDate(endDateStr);
    if (!from) return undefined;
    return { from, to: to || from };
  }, [startDateStr, endDateStr]);

  const maxDateObj = useMemo(() => parseWibMiddayDate(getTodayWibDateStr()), []);

  const handleCalendarSelect = (range: DateRange | undefined) => {
    if (!range?.from) return;
    const fromStr = formatWibYmd(range.from.getTime());
    const toStr = range.to ? formatWibYmd(range.to.getTime()) : fromStr;
    setStartDateStr(fromStr);
    setEndDateStr(toStr);
  };

  const isSingleDay = startDateStr === endDateStr;
  const isFullDayHours = startTimeStr === "00:00" && endTimeStr === "23:59";
  const displayDateLabel = isSingleDay
    ? formatWibFullDisplayDate(startDateStr)
    : `${formatWibMediumDisplayDate(startDateStr)} – ${formatWibMediumDisplayDate(endDateStr)}`;

  return (
    <Card className="rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xs bg-white dark:bg-slate-900">
      <CardContent className="p-3 sm:p-3.5 space-y-2.5">
        {/* Row 1: Wide Station Selector (No single-parameter target dropdown) */}
        <div className="flex flex-col md:flex-row md:items-center gap-2.5">
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <Label
              htmlFor="station-selector"
              className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5 shrink-0"
            >
              <Database className="h-3.5 w-3.5 text-indigo-500" />
              <span className="hidden sm:inline">Stasiun AWS</span>
            </Label>
            <Select
              value={sensorId}
              onValueChange={(val) => {
                onSelectStation(val);
                const matched = devices.find((d) => (d.authToken || d.id) === val);
                if (matched) {
                  setStoredActiveSensorId(val, { label: matched.name });
                }
              }}
            >
              <SelectTrigger
                id="station-selector"
                className="h-9 flex-1 min-w-0 max-w-full md:max-w-[540px] text-xs sm:text-sm font-medium bg-slate-50/70 dark:bg-slate-950/50 border-slate-200 dark:border-slate-700"
              >
                <SelectValue placeholder="Pilih Stasiun Sensor AWS" />
              </SelectTrigger>
              <SelectContent>
                {devices.map((device) => {
                  const devVal = (device.authToken || device.id) as string;
                  return (
                    <SelectItem key={device.id} value={devVal} className="text-xs sm:text-sm">
                      {device.name} ({device.location})
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Badge
              variant="outline"
              className="text-[11px] font-mono border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 h-7 px-2.5"
            >
              {selectedCount}/{activeVariables.length} Variabel Aktif
            </Badge>
            {hasExcluded && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onSelectAllVariables}
                className="h-7 px-2 text-[11px] text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/40"
              >
                <RotateCcw className="h-3 w-3 mr-1" />
                Pilih Semua
              </Button>
            )}
          </div>
        </div>

        {/* Row 2: Auto-Detected Active Variable Interactive Chips */}
        <div
          role="group"
          aria-label="Variabel sensor aktif node"
          className="flex flex-wrap items-center gap-1.5 pt-0.5"
        >
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 mr-1">
            Variabel Node:
          </span>
          {activeVariables.map((v) => {
            const IconComp = v.icon;
            const isIncluded = !excludedVarKeys.has(v.key);
            const issueCount = badgeCountByVar[v.key] || 0;
            const isRain = isRainProtectedVar(v.key);
            return (
              <button
                key={v.key}
                type="button"
                aria-pressed={isIncluded}
                onClick={() => onToggleVariable(v.key)}
                title={
                  isIncluded
                    ? `${v.label} (${v.unit}) — Aktif. Klik untuk kecualikan sementara.`
                    : `${v.label} (${v.unit}) — Dikecualikan. Klik untuk aktifkan kembali.`
                }
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500",
                  isIncluded
                    ? operationMode === "gap_imputation"
                      ? "border-purple-300 dark:border-purple-700 bg-purple-50 dark:bg-purple-950/40 text-purple-900 dark:text-purple-100"
                      : "border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-900 dark:text-indigo-100"
                    : "border-dashed border-slate-300 dark:border-slate-700 bg-transparent text-slate-400 dark:text-slate-500 line-through opacity-75 hover:opacity-100"
                )}
              >
                {isIncluded && (
                  <Check
                    className={cn(
                      "h-3 w-3 shrink-0",
                      operationMode === "gap_imputation"
                        ? "text-purple-600 dark:text-purple-400"
                        : "text-indigo-600 dark:text-indigo-400"
                    )}
                    aria-hidden="true"
                  />
                )}
                <IconComp className="h-3 w-3 shrink-0 opacity-80" aria-hidden="true" />
                <span>{getVariableShortLabel(v.key)}</span>
                {isIncluded && issueCount > 0 && (
                  <span
                    className={cn(
                      "ml-0.5 rounded-full px-1.5 py-0 text-[10px] font-mono font-bold",
                      operationMode === "gap_imputation"
                        ? "bg-purple-600/15 text-purple-700 dark:text-purple-300"
                        : "bg-amber-500/20 text-amber-800 dark:text-amber-300"
                    )}
                  >
                    {issueCount}
                  </span>
                )}
                {isIncluded && isRain && (
                  <span className="text-[9px] font-mono text-sky-600 dark:text-sky-400">
                    aman
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Row 3: Unified Single-Row WIB 24-Hour Time Toolbar */}
        <div
          role="toolbar"
          aria-label="Kontrol periode waktu observasi WIB"
          className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800"
        >
          {/* Left: Day Stepper + Active Date Label */}
          <div className="flex flex-wrap items-center gap-1.5">
            <div role="group" aria-label="Navigasi harian" className="inline-flex items-center">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handlePrevDay}
                disabled={loading}
                aria-label="Hari Sebelumnya"
                title="Geser Mundur 1 Hari"
                className="h-8 px-2 text-xs rounded-r-none border-r-0 border-slate-200 dark:border-slate-700"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                <span className="hidden xl:inline ml-0.5">Sebelumnya</span>
              </Button>

              <div className="h-8 px-2.5 inline-flex items-center gap-1.5 border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 text-xs font-semibold text-slate-800 dark:text-slate-100">
                <CalendarDays className="h-3.5 w-3.5 text-indigo-500 shrink-0" aria-hidden="true" />
                <span className="whitespace-nowrap">{displayDateLabel}</span>
                {!isFullDayHours && (
                  <span className="font-mono text-[11px] text-indigo-600 dark:text-indigo-400">
                    {startTimeStr}–{endTimeStr} WIB
                  </span>
                )}
              </div>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleNextDay}
                disabled={loading || isNextDayDisabled}
                aria-label="Hari Sesudahnya"
                title="Geser Maju 1 Hari"
                className="h-8 px-2 text-xs rounded-l-none border-l-0 border-slate-200 dark:border-slate-700 disabled:opacity-40"
              >
                <span className="hidden xl:inline mr-0.5">Sesudahnya</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>

            <span
              role="separator"
              aria-orientation="vertical"
              className="hidden sm:inline-block h-5 w-px bg-slate-200 dark:bg-slate-700 mx-0.5"
            />

            {/* Single Preset Group (Exactly ONE 'Hari Ini' button) */}
            <div role="group" aria-label="Preset rentang waktu" className="inline-flex items-center gap-1">
              {(
                [
                  { id: "today", label: "Hari Ini" },
                  { id: "yesterday", label: "Kemarin" },
                  { id: "last3days", label: "3 Hari" },
                  { id: "last7days", label: "7 Hari" },
                ] as const
              ).map((preset) => {
                const active = activePreset === preset.id;
                return (
                  <Button
                    key={preset.id}
                    type="button"
                    variant={active ? "default" : "outline"}
                    size="sm"
                    aria-pressed={active}
                    disabled={loading}
                    onClick={() => handleApplyPreset(preset.id)}
                    className={cn(
                      "h-8 px-2.5 text-xs font-medium",
                      active
                        ? "bg-indigo-600 hover:bg-indigo-700 text-white border-indigo-600"
                        : "border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                    )}
                  >
                    {preset.label}
                  </Button>
                );
              })}
            </div>
          </div>

          {/* Right: Custom Range Popover (Collapsed by default, strict 24h WIB) + Load Button */}
          <div className="flex items-center gap-1.5 ml-auto">
            <Popover open={customPopoverOpen} onOpenChange={setCustomPopoverOpen}>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  variant={activePreset === "custom" ? "secondary" : "outline"}
                  size="sm"
                  className={cn(
                    "h-8 px-2.5 text-xs gap-1.5",
                    activePreset === "custom"
                      ? "border-indigo-400 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300"
                      : "border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                  )}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>Rentang Kustom</span>
                </Button>
              </PopoverTrigger>
              <PopoverContent
                align="end"
                sideOffset={6}
                className="w-[320px] sm:w-[360px] p-3.5 space-y-3 bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 shadow-lg"
              >
                <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5 text-indigo-500" />
                    Rentang Tanggal &amp; Jam (WIB 24 Jam)
                  </span>
                  <span className="text-[10px] font-mono text-slate-400">UTC+7</span>
                </div>

                {/* Indonesian Locale Calendar (No MM/DD/YYYY ambiguity) */}
                <div className="flex justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/30">
                  <Calendar
                    mode="range"
                    locale={localeId}
                    selected={calendarRange}
                    onSelect={handleCalendarSelect}
                    disabled={maxDateObj ? { after: maxDateObj } : undefined}
                    numberOfMonths={1}
                  />
                </div>

                {/* Formatted Selected Range + Explicit 24-Hour WIB Selectors (No AM/PM) */}
                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div className="space-y-1">
                    <Label className="text-[11px] font-medium text-slate-500">
                      Mulai ({formatWibMediumDisplayDate(startDateStr)})
                    </Label>
                    <div className="flex items-center gap-1">
                      <Select
                        value={startHm.hh}
                        onValueChange={(hh) => setStartTimeStr(`${hh}:${startHm.mm}`)}
                      >
                        <SelectTrigger className="h-8 text-xs font-mono px-2">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="max-h-56">
                          {HOURS_24.map((h) => (
                            <SelectItem key={h} value={h} className="text-xs font-mono">
                              {h}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <span className="font-mono text-slate-400">:</span>
                      <Select
                        value={startHm.mm}
                        onValueChange={(mm) => setStartTimeStr(`${startHm.hh}:${mm}`)}
                      >
                        <SelectTrigger className="h-8 text-xs font-mono px-2">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="max-h-56">
                          {MINUTES_60.map((m) => (
                            <SelectItem key={m} value={m} className="text-xs font-mono">
                              {m}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <span className="text-[10px] font-mono text-slate-400">WIB</span>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-[11px] font-medium text-slate-500">
                      Selesai ({formatWibMediumDisplayDate(endDateStr)})
                    </Label>
                    <div className="flex items-center gap-1">
                      <Select
                        value={endHm.hh}
                        onValueChange={(hh) => setEndTimeStr(`${hh}:${endHm.mm}`)}
                      >
                        <SelectTrigger className="h-8 text-xs font-mono px-2">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="max-h-56">
                          {HOURS_24.map((h) => (
                            <SelectItem key={h} value={h} className="text-xs font-mono">
                              {h}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <span className="font-mono text-slate-400">:</span>
                      <Select
                        value={endHm.mm}
                        onValueChange={(mm) => setEndTimeStr(`${endHm.hh}:${mm}`)}
                      >
                        <SelectTrigger className="h-8 text-xs font-mono px-2">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="max-h-56">
                          {MINUTES_60.map((m) => (
                            <SelectItem key={m} value={m} className="text-xs font-mono">
                              {m}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <span className="text-[10px] font-mono text-slate-400">WIB</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-[11px] text-slate-500"
                    onClick={() => {
                      setStartTimeStr("00:00");
                      setEndTimeStr("23:59");
                    }}
                  >
                    Penuh 00:00–23:59
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={loading}
                    className="h-8 px-3 text-xs bg-indigo-600 hover:bg-indigo-700 text-white"
                    onClick={() => {
                      setCustomPopoverOpen(false);
                      handleFetchData();
                    }}
                  >
                    Terapkan Rentang
                  </Button>
                </div>
              </PopoverContent>
            </Popover>

            <Button
              type="button"
              size="sm"
              className="h-8 px-3 text-xs bg-indigo-600 hover:bg-indigo-700 text-white font-semibold"
              onClick={handleFetchData}
              disabled={loading}
            >
              <RefreshCw className={cn("h-3.5 w-3.5 mr-1.5", loading && "animate-spin")} />
              {loading ? "Memuat..." : "Muat Data"}
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
