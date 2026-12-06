// components/climatology/ClimatologyLocationDialog.tsx
"use client";

import React, { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  MapPin,
  Globe,
  Radio,
  Search,
  Navigation2,
  Star,
  Check,
  Compass,
  Loader2,
  Calendar,
  SlidersHorizontal,
} from "lucide-react";
import {
  ClimatologyWorkspaceHook,
  INDONESIAN_CLIMATE_REGIONS,
} from "@/hooks/climatology/useClimatologyWorkspace";
import { PresetSelector } from "@/components/climatology/PresetSelector";

interface ClimatologyLocationDialogProps {
  ws: ClimatologyWorkspaceHook;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  trigger?: React.ReactNode;
  showTimeFilter?: "auto" | "always" | "never";
}

export function ClimatologyLocationDialog({
  ws,
  open: controlledOpen,
  onOpenChange: controlledOnOpenChange,
  trigger,
  showTimeFilter = "auto",
}: ClimatologyLocationDialogProps) {
  const [internalOpen, setInternalOpen] = useState(false);

  const isControlled = controlledOpen !== undefined;
  const isOpen = isControlled ? controlledOpen : internalOpen;
  const setOpen = (next: boolean) => {
    if (!isControlled) {
      setInternalOpen(next);
    }
    controlledOnOpenChange?.(next);
  };

  return (
    <Dialog open={isOpen} onOpenChange={setOpen}>
      {trigger ? <DialogTrigger asChild>{trigger}</DialogTrigger> : null}

      <DialogContent className="max-w-2xl p-0 overflow-hidden bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl gap-0">
        {/* ── HEADER CARD DIALOG ── */}
        <DialogHeader className="px-5 py-4 pr-12 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 text-left">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <DialogTitle className="text-base font-bold flex items-center gap-2 text-slate-900 dark:text-slate-100">
              <span className="p-1.5 rounded-lg bg-teal-500/10 text-teal-600 dark:text-teal-400">
                <SlidersHorizontal className="h-4 w-4" />
              </span>
              <span>Pemilihan Lokasi &amp; Wilayah Analisis</span>
            </DialogTitle>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
              <span
                className={`h-2 w-2 rounded-full shrink-0 ${
                  ws.locationMode === "station" ? "bg-teal-500" : "bg-indigo-500"
                }`}
              />
              <span className="truncate max-w-[160px]">{ws.activeLocation.name}</span>
              <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                ({ws.activeCoords.lat.toFixed(2)}°, {ws.activeCoords.lng.toFixed(2)}°)
              </span>
            </div>
          </div>
          <DialogDescription className="text-xs text-slate-600 dark:text-slate-400 mt-1">
            Pilih stasiun cuaca IoT terdaftar atau tentukan titik wilayah/kota di Indonesia dalam satu panel terpadu.
          </DialogDescription>
        </DialogHeader>

        {/* ── BODY CARDS ── */}
        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto max-h-[72dvh]">
          {/* CARD 1: MODE & PEMILIH LOKASI */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 sm:p-4 space-y-4">
            {/* Mode Switcher */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-200">
                Mode Analisis Lokasi
              </label>
              <div className="grid grid-cols-2 p-1 bg-slate-200/75 dark:bg-slate-800 rounded-xl text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => ws.setLocationMode("station")}
                  className={`flex items-center justify-center gap-1.5 py-2 rounded-lg transition cursor-pointer ${
                    ws.locationMode === "station"
                      ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs font-bold ring-1 ring-slate-200/80 dark:ring-slate-700"
                      : "text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  <Radio className="h-3.5 w-3.5 text-teal-500" />
                  <span>Stasiun IoT ({ws.devices.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => ws.setLocationMode("region")}
                  className={`flex items-center justify-center gap-1.5 py-2 rounded-lg transition cursor-pointer ${
                    ws.locationMode === "region"
                      ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs font-bold ring-1 ring-slate-200/80 dark:ring-slate-700"
                      : "text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  <Globe className="h-3.5 w-3.5 text-indigo-500" />
                  <span>Pencarian Wilayah</span>
                </button>
              </div>
            </div>

            {/* Mode 1: Station Card Picker */}
            {ws.locationMode === "station" ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Pilih Stasiun Terdaftar
                  </span>
                  {ws.currentDevice && (
                    <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      [{ws.activeCoords.lat.toFixed(4)}°, {ws.activeCoords.lng.toFixed(4)}°]
                    </span>
                  )}
                </div>

                {ws.devices.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {ws.devices.map((opt) => {
                      const isActive = ws.sensorId === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => ws.setSensorId(opt.value)}
                          className={`text-left p-3 rounded-xl border transition cursor-pointer flex items-start justify-between gap-2 ${
                            isActive
                              ? "bg-white dark:bg-slate-900 border-teal-500 ring-1 ring-teal-500/40 shadow-xs"
                              : "bg-white/80 dark:bg-slate-900/70 border-slate-200 dark:border-slate-800 hover:border-teal-300 dark:hover:border-teal-700"
                          }`}
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-1.5">
                              <MapPin
                                className={`h-3.5 w-3.5 shrink-0 ${
                                  isActive ? "text-teal-600 dark:text-teal-400" : "text-slate-400"
                                }`}
                              />
                              <span className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                                {opt.label}
                              </span>
                            </div>
                            {opt.location && (
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate pl-5">
                                {opt.location}
                              </p>
                            )}
                            {opt.coordinates && (
                              <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 pl-5">
                                {opt.coordinates.lat.toFixed(3)}°, {opt.coordinates.lng.toFixed(3)}°
                              </p>
                            )}
                          </div>
                          {isActive && (
                            <span className="h-5 w-5 rounded-full bg-teal-500/15 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
                              <Check className="h-3 w-3" />
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-400">
                    Belum ada stasiun IoT termuat untuk akun ini. Gunakan tab{" "}
                    <button
                      type="button"
                      onClick={() => ws.setLocationMode("region")}
                      className="font-semibold text-indigo-600 dark:text-indigo-400 underline cursor-pointer"
                    >
                      Pencarian Wilayah
                    </button>{" "}
                    untuk menganalisis wilayah mana saja di Indonesia.
                  </div>
                )}
              </div>
            ) : (
              /* Mode 2: Region Geocoding, Coordinates, Favorites & Quick Cities */
              <div className="space-y-4">
                {/* Search + Coordinates */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {/* Geocoding Search */}
                  <div className="space-y-1.5 relative">
                    <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center justify-between">
                      <span>Cari Nama Kota / Kecamatan</span>
                      {ws.isSearchingGeocode && (
                        <Loader2 className="h-3 w-3 animate-spin text-indigo-500" />
                      )}
                    </label>
                    <div className="relative">
                      <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                      <Input
                        type="text"
                        placeholder="Contoh: Kebumen, Surabaya, Kupang..."
                        value={ws.searchQuery}
                        onChange={(e) => ws.setSearchQuery(e.target.value)}
                        className="pl-8 text-xs h-9 bg-white dark:bg-slate-900"
                      />
                    </div>

                    {ws.suggestions.length > 0 && (
                      <div className="absolute z-50 w-full mt-1 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg shadow-xl max-h-48 overflow-y-auto text-xs divide-y divide-slate-100 dark:divide-slate-800">
                        {ws.suggestions.map((city) => (
                          <button
                            key={city.id}
                            type="button"
                            onClick={() => ws.handleSelectSuggestion(city)}
                            className="w-full text-left p-2 hover:bg-indigo-50/70 dark:hover:bg-slate-900 flex justify-between items-center transition cursor-pointer"
                          >
                            <div>
                              <div className="font-bold text-slate-800 dark:text-slate-100">
                                {city.name}
                              </div>
                              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                {city.admin1 || city.country}
                              </div>
                            </div>
                            <span className="text-[10px] font-mono text-indigo-600 dark:text-indigo-400">
                              {city.latitude.toFixed(2)}°, {city.longitude.toFixed(2)}°
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Manual Coordinates */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                      Koordinat Manual &amp; GPS
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <Input
                        type="number"
                        step="0.0001"
                        aria-label="Lintang (Lat)"
                        placeholder="Lat (-6.2146)"
                        value={ws.latInput}
                        onChange={(e) => ws.setLatInput(e.target.value)}
                        className="text-xs h-9 bg-white dark:bg-slate-900 font-mono"
                      />
                      <Input
                        type="number"
                        step="0.0001"
                        aria-label="Bujur (Lng)"
                        placeholder="Lng (106.8451)"
                        value={ws.lngInput}
                        onChange={(e) => ws.setLngInput(e.target.value)}
                        className="text-xs h-9 bg-white dark:bg-slate-900 font-mono"
                      />
                    </div>
                  </div>
                </div>

                {/* Coordinate Action Row */}
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    onClick={ws.handleApplyCoordinates}
                    size="sm"
                    className="h-8 text-xs px-3.5 bg-indigo-600 hover:bg-indigo-700 text-white"
                  >
                    <Check className="h-3.5 w-3.5 mr-1" /> Terapkan Koordinat
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={ws.triggerGeolocation}
                    className="h-8 px-2.5 text-xs bg-white dark:bg-slate-900"
                    title="Gunakan Lokasi GPS Perangkat"
                  >
                    <Navigation2 className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400 mr-1" />
                    <span>Lokasi GPS</span>
                  </Button>
                  <Button
                    type="button"
                    variant={ws.isCurrentFavorite ? "default" : "outline"}
                    size="sm"
                    onClick={ws.handleToggleFavorite}
                    className={`h-8 px-2.5 text-xs ${
                      ws.isCurrentFavorite
                        ? "bg-amber-500 hover:bg-amber-600 text-white border-amber-500"
                        : "bg-white dark:bg-slate-900"
                    }`}
                    title="Simpan atau hapus dari favorit"
                  >
                    <Star
                      className={`h-3.5 w-3.5 mr-1 ${
                        ws.isCurrentFavorite ? "fill-white text-white" : "text-amber-500"
                      }`}
                    />
                    <span>{ws.isCurrentFavorite ? "Tersimpan" : "Simpan Favorit"}</span>
                  </Button>
                </div>

                {/* Favorites List */}
                {ws.favorites.length > 0 && (
                  <div className="space-y-1.5 pt-2.5 border-t border-slate-200 dark:border-slate-800">
                    <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                      <Star className="h-3 w-3 text-amber-500 fill-amber-400" /> Lokasi Favorit:
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {ws.favorites.map((fav) => {
                        const isSelected =
                          ws.locationMode === "region" &&
                          Math.abs(ws.customCoords.lat - fav.latitude) < 0.01 &&
                          Math.abs(ws.customCoords.lng - fav.longitude) < 0.01;
                        return (
                          <button
                            key={`${fav.name}-${fav.latitude}-${fav.longitude}`}
                            type="button"
                            onClick={() => ws.handleSelectFavorite(fav)}
                            className={`text-[11px] px-2.5 py-1 rounded-lg border transition cursor-pointer ${
                              isSelected
                                ? "bg-indigo-600 text-white border-indigo-600 font-semibold shadow-2xs"
                                : "bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-indigo-300 dark:hover:border-indigo-700"
                            }`}
                          >
                            {fav.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Quick Preset Regions */}
                <div className="space-y-1.5 pt-2.5 border-t border-slate-200 dark:border-slate-800">
                  <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                    <Compass className="h-3 w-3 text-teal-500" /> Pilihan Cepat Kota Indonesia:
                  </span>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-1.5">
                    {INDONESIAN_CLIMATE_REGIONS.map((region) => {
                      const isSelected =
                        ws.locationMode === "region" &&
                        Math.abs(ws.customCoords.lat - region.lat) < 0.01 &&
                        Math.abs(ws.customCoords.lng - region.lng) < 0.01;
                      return (
                        <button
                          key={region.name}
                          type="button"
                          onClick={() => ws.handleSelectPresetRegion(region)}
                          title={`${region.name}, ${region.province} — ${region.climateZone}`}
                          className={`text-left px-2.5 py-1.5 rounded-lg border transition cursor-pointer ${
                            isSelected
                              ? "bg-indigo-600 text-white border-indigo-600 shadow-2xs"
                              : "bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-800 hover:border-indigo-300 dark:hover:border-indigo-700"
                          }`}
                        >
                          <div className="text-[11px] font-bold truncate">{region.name}</div>
                          <div
                            className={`text-[10px] truncate ${
                              isSelected
                                ? "text-indigo-100"
                                : "text-slate-500 dark:text-slate-400"
                            }`}
                          >
                            {region.province}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* CARD 2: RENTANG WAKTU OBSERVASI (Mobile/Tablet auto-shown when inline bar controls are hidden) */}
          {showTimeFilter !== "never" && (
            <div
              className={`rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 sm:p-4 space-y-2.5 ${
                showTimeFilter === "always" ? "block" : "block lg:hidden"
              }`}
            >
              <label className="text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 text-blue-500" />
                <span>Rentang Waktu Observasi</span>
              </label>
              <div className="bg-white dark:bg-slate-900 p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                <PresetSelector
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
            </div>
          )}
        </div>

        {/* ── FOOTER CARD DIALOG ── */}
        <DialogFooter className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 flex-row items-center justify-between gap-3">
          <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
            Aktif:{" "}
            <strong className="text-slate-900 dark:text-slate-100">{ws.activeLocation.name}</strong>
          </div>
          <Button
            type="button"
            onClick={() => setOpen(false)}
            size="sm"
            className="h-8 px-4 text-xs font-semibold bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 shrink-0"
          >
            Selesai &amp; Tampilkan Data
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
