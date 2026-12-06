// components/climatology/ClimatologyStickyBar.tsx
"use client";

import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Radio,
  Globe,
  MapPin,
  RefreshCw,
  ChevronDown,
  SlidersHorizontal,
} from "lucide-react";
import { ClimatologyWorkspaceHook } from "@/hooks/climatology/useClimatologyWorkspace";
import { PresetSelector } from "@/components/climatology/PresetSelector";
import { ClimatologyLocationDialog } from "@/components/climatology/ClimatologyLocationDialog";

interface ClimatologyStickyBarProps {
  ws: ClimatologyWorkspaceHook;
}

export function ClimatologyStickyBar({ ws }: ClimatologyStickyBarProps) {
  const [locationDialogOpen, setLocationDialogOpen] = useState(false);

  return (
    <div className="sticky top-0 z-30 w-full bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200/80 dark:border-slate-800 rounded-xl transition-all duration-200 shadow-2xs">
      <div className="px-3 sm:px-4 min-h-14 py-2 flex flex-wrap items-center justify-between gap-2.5">
        {/* Left Side: Unified Mode Switcher & Location Dialog Trigger */}
        <div className="flex items-center gap-2 min-w-0 flex-1 sm:flex-initial">
          {/* Mode Pill Toggle (Desktop) */}
          <div className="hidden md:flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg text-xs font-semibold shrink-0">
            <button
              type="button"
              onClick={() => ws.setLocationMode("station")}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-md transition cursor-pointer ${
                ws.locationMode === "station"
                  ? "bg-white dark:bg-slate-900 text-teal-700 dark:text-teal-300 shadow-2xs font-bold"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
              }`}
            >
              <Radio className="h-3 w-3 text-teal-500" />
              <span>Stasiun</span>
            </button>
            <button
              type="button"
              onClick={() => ws.setLocationMode("region")}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-md transition cursor-pointer ${
                ws.locationMode === "region"
                  ? "bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-2xs font-bold"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
              }`}
            >
              <Globe className="h-3 w-3 text-indigo-500" />
              <span>Wilayah</span>
            </button>
          </div>

          {/* Desktop Unified Location Selector / Dialog Trigger */}
          <div className="hidden md:flex items-center min-w-0 gap-1.5">
            {ws.locationMode === "station" ? (
              <>
                <Select
                  value={ws.sensorId}
                  onValueChange={(val) => ws.setSensorId(val)}
                  disabled={ws.devices.length === 0}
                >
                  <SelectTrigger className="h-8 text-xs bg-slate-50 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 w-[190px] xl:w-[220px] font-medium text-slate-800 dark:text-slate-100">
                    <MapPin className="h-3.5 w-3.5 mr-1 text-teal-500 shrink-0" />
                    <SelectValue placeholder="Pilih Stasiun" />
                  </SelectTrigger>
                  <SelectContent>
                    {ws.devices.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value} className="text-xs">
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setLocationDialogOpen(true)}
                  className="h-8 w-8 p-0 border-slate-200 dark:border-slate-700 text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white shrink-0"
                  title="Buka Card Pilihan Stasiun & Wilayah"
                  aria-label="Buka Card Pilihan Stasiun & Wilayah"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
                </Button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setLocationDialogOpen(true)}
                title="Klik untuk mengganti wilayah, kota, atau koordinat"
                className="flex items-center gap-1.5 px-2.5 h-8 rounded-md bg-indigo-50/80 hover:bg-indigo-100/90 dark:bg-indigo-950/50 dark:hover:bg-indigo-900/60 border border-indigo-200 dark:border-indigo-800/70 text-xs font-semibold text-indigo-800 dark:text-indigo-200 truncate max-w-[280px] transition cursor-pointer"
              >
                <Globe className="h-3.5 w-3.5 text-indigo-500 shrink-0" />
                <span className="truncate">{ws.activeLocation.name}</span>
                <span className="text-[10px] text-indigo-600/80 dark:text-indigo-300/80 font-mono font-normal shrink-0">
                  ({ws.activeCoords.lat.toFixed(2)}°, {ws.activeCoords.lng.toFixed(2)}°)
                </span>
                <ChevronDown className="h-3.5 w-3.5 text-indigo-500 shrink-0 ml-0.5" />
              </button>
            )}
          </div>

          {/* Mobile Interactive Active Location Pill */}
          <button
            type="button"
            onClick={() => setLocationDialogOpen(true)}
            className="flex md:hidden items-center gap-1.5 min-w-0 px-2 py-1 rounded-lg bg-slate-100/80 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700 transition cursor-pointer"
          >
            <span
              className={`p-1 rounded-md shrink-0 ${
                ws.locationMode === "station"
                  ? "bg-teal-500/10 text-teal-600 dark:text-teal-400"
                  : "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400"
              }`}
            >
              {ws.locationMode === "station" ? (
                <Radio className="h-3.5 w-3.5" />
              ) : (
                <Globe className="h-3.5 w-3.5" />
              )}
            </span>
            <span className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate max-w-[160px] sm:max-w-[220px]">
              {ws.activeLocation.name}
            </span>
            <ChevronDown className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
          </button>
        </div>

        {/* Right Side: Compact Desktop Time Controls & Mobile Filter Trigger */}
        <div className="flex items-center gap-2 flex-wrap">
          {/* Desktop Compact Preset Selector */}
          <div className="hidden lg:flex items-center">
            <PresetSelector
              variant="compact"
              preset={ws.preset}
              setPreset={ws.setPreset}
              selectedMonth={ws.selectedMonth}
              setSelectedMonth={ws.setSelectedMonth}
              selectedYear={ws.selectedYear}
              setSelectedYear={ws.setSelectedYear}
              selectedDasarian={ws.selectedDasarian}
              setSelectedDasarian={ws.setSelectedDasarian}
              isLoading={ws.isKlimLoading}
              onRefresh={ws.handleRefreshKlim}
            />
          </div>

          {/* Refresh Action Button */}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={ws.handleRefreshKlim}
            disabled={ws.isKlimLoading}
            className="h-8 w-8 p-0 border-slate-200 dark:border-slate-700 text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100 shrink-0"
            title="Segarkan data iklim"
            aria-label="Segarkan data iklim"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${ws.isKlimLoading ? "animate-spin text-teal-500" : ""}`} />
          </Button>

          {/* Compact Filter & Location Trigger (Mobile/Tablet where inline PresetSelector is hidden) */}
          <div className="flex lg:hidden">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setLocationDialogOpen(true)}
              className="h-8 px-2.5 text-xs flex items-center gap-1.5 bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 shadow-xs font-semibold text-slate-700 dark:text-slate-200"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
              <span>Filter &amp; Lokasi</span>
            </Button>
          </div>
        </div>
      </div>

      {/* Unified Centered Location & Filter Card Dialog */}
      <ClimatologyLocationDialog
        ws={ws}
        open={locationDialogOpen}
        onOpenChange={setLocationDialogOpen}
      />
    </div>
  );
}
