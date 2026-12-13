// components/indeks-monsun/MonsoonIndicesSummaryCards.tsx
"use client";

import React from "react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Wind,
  Compass,
  CloudRain,
  ShieldAlert,
  Activity,
  Globe,
  Waves,
  Zap,
  ArrowDown,
  Snowflake,
  ArrowLeftRight,
  Navigation,
  AlertTriangle,
  CheckCircle2,
} from "lucide-react";

export interface MonsoonIndexMetric {
  value: number;
  unit: string;
  status: string;
  description: string;
  isActive?: boolean;
}

export interface IndonesiaMonsoonSummary {
  monsoonRegime: "Muson Barat (Baratan)" | "Muson Timur (Timuran)" | "Transisi / Netral";
  surgeStatus:
    | "Seruakan Lintas Ekuator Aktif"
    | "Seruakan Dingin SCS Aktif"
    | "Waspada Seruakan"
    | "Normal";
  isSurgeActive: boolean;
  isCensActive: boolean;
  indonesiaImpact: string;
  ausmi: number;
  csi: number;
  cens: number;
  eawmi: number;
}

export interface MonsoonIndicesSummaryCardsProps {
  current: {
    ausmi: MonsoonIndexMetric;
    wnpmi: MonsoonIndexMetric;
    scsmi: MonsoonIndexMetric;
    csi: MonsoonIndexMetric & { isSurgeActive: boolean };
    cens: MonsoonIndexMetric & { isCensActive: boolean };
    wyi: MonsoonIndexMetric;
    sasmi: MonsoonIndexMetric;
    easmi: MonsoonIndexMetric;
    imi: MonsoonIndexMetric;
    eawmi: MonsoonIndexMetric;
    wci: MonsoonIndexMetric;
    indonesiaSummary?: IndonesiaMonsoonSummary;
  };
}

const getStatusBadgeClass = (status: string) => {
  if (
    status === "Seruakan Aktif" ||
    status === "CENS Aktif" ||
    status === "Seruakan Lintas Ekuator Aktif" ||
    status === "Seruakan Dingin SCS Aktif"
  ) {
    return "bg-rose-100 dark:bg-rose-950/80 text-rose-800 dark:text-rose-200 border-rose-500 font-bold animate-pulse shadow-sm";
  }
  if (
    status === "Positif" ||
    status === "Baratan Aktif" ||
    status === "Baratan" ||
    status === "Walker Kuat" ||
    status === "Aktif"
  ) {
    return "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800/80 font-semibold";
  }
  if (status === "Monsun Dingin Kuat") {
    return "bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border-sky-300 dark:border-sky-800/80 font-bold";
  }
  if (
    status === "Negatif" ||
    status === "Timuran Aktif" ||
    status === "Timuran" ||
    status === "Walker Melemah"
  ) {
    return "bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-800/80 font-semibold";
  }
  if (status === "Waspada" || status === "Waspada Seruakan") {
    return "bg-amber-100 dark:bg-amber-950/80 text-amber-800 dark:text-amber-200 border-amber-400 font-bold";
  }
  return "bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 font-medium";
};

const formatSigned = (val: number) => {
  if (!Number.isFinite(val)) return "0.00";
  return val > 0 ? `+${val.toFixed(2)}` : val.toFixed(2);
};

export const MonsoonIndicesSummaryCards: React.FC<MonsoonIndicesSummaryCardsProps> = ({ current }) => {
  const summary = current.indonesiaSummary;

  return (
    <div className="space-y-7">
      {/* 0. Ringkasan Operasional Monsun & Seruakan Indonesia */}
      {summary && (
        <Card
          className={`rounded-2xl shadow-sm overflow-hidden transition-all ${
            summary.isCensActive || summary.isSurgeActive
              ? "border-2 border-rose-500/80 bg-rose-50/40 dark:bg-rose-950/20"
              : "border border-teal-200/80 dark:border-teal-900/60 bg-teal-50/30 dark:bg-teal-950/15"
          }`}
        >
          <CardContent className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <span
                className={`p-2.5 rounded-xl shrink-0 ${
                  summary.isCensActive || summary.isSurgeActive
                    ? "bg-rose-500 text-white animate-pulse"
                    : "bg-teal-500/15 text-teal-600 dark:text-teal-400"
                }`}
              >
                {summary.isCensActive || summary.isSurgeActive ? (
                  <AlertTriangle className="h-5 w-5" />
                ) : (
                  <CheckCircle2 className="h-5 w-5" />
                )}
              </span>
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-extrabold uppercase tracking-wider text-slate-900 dark:text-slate-100">
                    Status Sirkulasi Indonesia
                  </span>
                  <Badge variant="outline" className="text-[11px] font-semibold bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700">
                    {summary.monsoonRegime}
                  </Badge>
                  <Badge variant="outline" className={`text-[11px] px-2 py-0.5 rounded-full ${getStatusBadgeClass(summary.surgeStatus)}`}>
                    {summary.surgeStatus}
                  </Badge>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {summary.indonesiaImpact}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-2 shrink-0">
              {[
                { label: "EAWMI", val: summary.eawmi },
                { label: "CSI", val: summary.csi },
                { label: "CENS", val: summary.cens },
                { label: "AUSMI", val: summary.ausmi },
              ].map((item) => (
                <div
                  key={item.label}
                  className="px-2.5 py-2 rounded-xl bg-white/90 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800 text-center"
                >
                  <span className="text-[10px] font-mono font-bold text-slate-500 dark:text-slate-400 block">
                    {item.label}
                  </span>
                  <span className="text-xs sm:text-sm font-extrabold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {formatSigned(item.val)}
                  </span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* 1. Kategori: 5 Indeks Pengaruh Langsung ke Indonesia */}
      <div className="space-y-3.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-xl bg-teal-500/10 text-teal-600 dark:text-teal-400">
              <Zap className="h-4 w-4" />
            </span>
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-teal-600 dark:text-teal-400 font-mono block">
                Wilayah Maritim Indonesia
              </span>
              <h3 className="text-base sm:text-lg font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
                Indeks Monsun &amp; Seruakan Berpengaruh Langsung
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-normal">
                Indikator utama rezim hujan/kemarau dan penjalaran seruakan dingin lintas ekuator (CSI → CENS)
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          {/* 1. AUSMI Card */}
          <Card className="flex flex-col justify-between border-slate-200/80 dark:border-slate-800 shadow-sm hover:shadow-md transition-all duration-300 dark:bg-slate-900 bg-white group overflow-hidden relative rounded-2xl">
            <div className="absolute top-0 right-0 w-24 h-24 bg-cyan-500/10 rounded-full blur-2xl group-hover:bg-cyan-500/20 transition-all pointer-events-none" />
            <CardHeader className="pb-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="p-2 bg-cyan-50 dark:bg-cyan-950/60 rounded-xl text-cyan-600 dark:text-cyan-400 shrink-0">
                  <Wind className="h-5 w-5" />
                </div>
                <Badge variant="outline" className={`text-[11px] px-2 py-0.5 rounded-full ${getStatusBadgeClass(current.ausmi.status)}`}>
                  {current.ausmi.status}
                </Badge>
              </div>
              <div className="mt-2.5 space-y-0.5">
                <div className="flex items-center justify-between">
                  <span className="text-lg font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
                    AUSMI
                  </span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 font-semibold">
                    #1
                  </span>
                </div>
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Australian–Indonesian Monsoon
                </p>
                <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500 pt-0.5">
                  5°–15°S, 110°–130°E
                </p>
              </div>
            </CardHeader>

            <CardContent className="space-y-3 flex-1 pt-1">
              <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400 block font-semibold">
                    U850 Spasial
                  </span>
                  <span className="text-xl font-extrabold text-slate-900 dark:text-slate-100 font-mono tracking-tight tabular-nums">
                    {formatSigned(current.ausmi.value)}{" "}
                    <span className="text-xs font-sans font-medium text-slate-500">m/s</span>
                  </span>
                </div>
                <span className="text-[10px] font-semibold text-cyan-700 dark:text-cyan-300 text-right bg-cyan-50 dark:bg-cyan-950/60 px-2 py-1 rounded-lg border border-cyan-200/80 dark:border-cyan-800/60">
                  {current.ausmi.value > 2 ? "Muson Barat" : current.ausmi.value < -2 ? "Muson Timur" : "Transisi"}
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed font-normal">
                {current.ausmi.description}
              </p>
            </CardContent>
          </Card>

          {/* 2. WNPMI Card */}
          <Card className="flex flex-col justify-between border-slate-200/80 dark:border-slate-800 shadow-sm hover:shadow-md transition-all duration-300 dark:bg-slate-900 bg-white group overflow-hidden relative rounded-2xl">
            <div className="absolute top-0 right-0 w-24 h-24 bg-amber-500/10 rounded-full blur-2xl group-hover:bg-amber-500/20 transition-all pointer-events-none" />
            <CardHeader className="pb-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="p-2 bg-amber-50 dark:bg-amber-950/60 rounded-xl text-amber-600 dark:text-amber-400 shrink-0">
                  <Compass className="h-5 w-5" />
                </div>
                <Badge variant="outline" className={`text-[11px] px-2 py-0.5 rounded-full ${getStatusBadgeClass(current.wnpmi.status)}`}>
                  {current.wnpmi.status}
                </Badge>
              </div>
              <div className="mt-2.5 space-y-0.5">
                <div className="flex items-center justify-between">
                  <span className="text-lg font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
                    WNPMI
                  </span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 font-semibold">
                    #2
                  </span>
                </div>
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Western North Pacific Monsoon
                </p>
                <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500 pt-0.5">
                  5°–15°N vs 20°–30°N
                </p>
              </div>
            </CardHeader>

            <CardContent className="space-y-3 flex-1 pt-1">
              <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400 block font-semibold">
                    Shear U850
                  </span>
                  <span className="text-xl font-extrabold text-slate-900 dark:text-slate-100 font-mono tracking-tight tabular-nums">
                    {formatSigned(current.wnpmi.value)}{" "}
                    <span className="text-xs font-sans font-medium text-slate-500">m/s</span>
                  </span>
                </div>
                <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-300 text-right bg-amber-50 dark:bg-amber-950/60 px-2 py-1 rounded-lg border border-amber-200/80 dark:border-amber-800/60">
                  {current.wnpmi.value > 2 ? "Palung Kuat" : "Tenang"}
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed font-normal">
                {current.wnpmi.description}
              </p>
            </CardContent>
          </Card>

          {/* 3. SCSMI Card */}
          <Card className="flex flex-col justify-between border-slate-200/80 dark:border-slate-800 shadow-sm hover:shadow-md transition-all duration-300 dark:bg-slate-900 bg-white group overflow-hidden relative rounded-2xl">
            <div className="absolute top-0 right-0 w-24 h-24 bg-teal-500/10 rounded-full blur-2xl group-hover:bg-teal-500/20 transition-all pointer-events-none" />
            <CardHeader className="pb-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="p-2 bg-teal-50 dark:bg-teal-950/60 rounded-xl text-teal-600 dark:text-teal-400 shrink-0">
                  <Activity className="h-5 w-5" />
                </div>
                <Badge variant="outline" className={`text-[11px] px-2 py-0.5 rounded-full ${getStatusBadgeClass(current.scsmi.status)}`}>
                  {current.scsmi.status}
                </Badge>
              </div>
              <div className="mt-2.5 space-y-0.5">
                <div className="flex items-center justify-between">
                  <span className="text-lg font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
                    SCSMI
                  </span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 font-semibold">
                    #3
                  </span>
                </div>
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  South China Sea Monsoon
                </p>
                <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500 pt-0.5">
                  5°–15°N, 110°–120°E
                </p>
              </div>
            </CardHeader>

            <CardContent className="space-y-3 flex-1 pt-1">
              <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400 block font-semibold">
                    U850 LCS
                  </span>
                  <span className="text-xl font-extrabold text-slate-900 dark:text-slate-100 font-mono tracking-tight tabular-nums">
                    {formatSigned(current.scsmi.value)}{" "}
                    <span className="text-xs font-sans font-medium text-slate-500">m/s</span>
                  </span>
                </div>
                <span className="text-[10px] font-semibold text-teal-700 dark:text-teal-300 text-right bg-teal-50 dark:bg-teal-950/60 px-2 py-1 rounded-lg border border-teal-200/80 dark:border-teal-800/60">
                  {current.scsmi.value > 2 ? "Onset Aktif" : "Timuran/Pra"}
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed font-normal">
                {current.scsmi.description}
              </p>
            </CardContent>
          </Card>

          {/* 4. Cold Surge Index (CSI) Card */}
          <Card
            className={`flex flex-col justify-between shadow-sm hover:shadow-md transition-all duration-300 dark:bg-slate-900 bg-white group overflow-hidden relative rounded-2xl ${
              current.csi.isSurgeActive
                ? "border-2 border-rose-500 shadow-rose-500/20"
                : "border border-slate-200/80 dark:border-slate-800"
            }`}
          >
            <div className="absolute top-0 right-0 w-24 h-24 bg-rose-500/10 rounded-full blur-2xl group-hover:bg-rose-500/20 transition-all pointer-events-none" />
            <CardHeader className="pb-2.5">
              <div className="flex items-center justify-between gap-2">
                <div
                  className={`p-2 rounded-xl shrink-0 ${
                    current.csi.isSurgeActive
                      ? "bg-rose-500 text-white animate-pulse"
                      : "bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400"
                  }`}
                >
                  <ShieldAlert className="h-5 w-5" />
                </div>
                <Badge variant="outline" className={`text-[11px] px-2 py-0.5 rounded-full ${getStatusBadgeClass(current.csi.status)}`}>
                  {current.csi.status}
                </Badge>
              </div>
              <div className="mt-2.5 space-y-0.5">
                <div className="flex items-center justify-between">
                  <span className="text-lg font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
                    CSI
                  </span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 font-semibold">
                    #4
                  </span>
                </div>
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Cold Surge Index (SCS)
                </p>
                <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500 pt-0.5">
                  V925: 10°–15°N, 110°–115°E
                </p>
              </div>
            </CardHeader>

            <CardContent className="space-y-3 flex-1 pt-1">
              <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400 block font-semibold">
                    V925 Utara
                  </span>
                  <span className="text-xl font-extrabold text-slate-900 dark:text-slate-100 font-mono tracking-tight tabular-nums">
                    {formatSigned(current.csi.value)}{" "}
                    <span className="text-xs font-sans font-medium text-slate-500">m/s</span>
                  </span>
                </div>
                <span className="text-[10px] font-semibold text-rose-700 dark:text-rose-300 text-right bg-rose-50 dark:bg-rose-950/60 px-2 py-1 rounded-lg border border-rose-200/80 dark:border-rose-800/60">
                  {current.csi.isSurgeActive ? "≤ -8 m/s" : "Normal"}
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed font-normal">
                {current.csi.description}
              </p>
            </CardContent>
          </Card>

          {/* 5. CENS Card */}
          <Card
            className={`flex flex-col justify-between shadow-sm hover:shadow-md transition-all duration-300 dark:bg-slate-900 bg-white group overflow-hidden relative rounded-2xl ${
              current.cens.isCensActive
                ? "border-2 border-rose-500 shadow-rose-500/20"
                : "border border-slate-200/80 dark:border-slate-800"
            }`}
          >
            <div className="absolute top-0 right-0 w-24 h-24 bg-orange-500/10 rounded-full blur-2xl group-hover:bg-orange-500/20 transition-all pointer-events-none" />
            <CardHeader className="pb-2.5">
              <div className="flex items-center justify-between gap-2">
                <div
                  className={`p-2 rounded-xl shrink-0 ${
                    current.cens.isCensActive
                      ? "bg-rose-500 text-white animate-pulse"
                      : "bg-orange-50 dark:bg-orange-950/60 text-orange-600 dark:text-orange-400"
                  }`}
                >
                  <ArrowDown className="h-5 w-5" />
                </div>
                <Badge variant="outline" className={`text-[11px] px-2 py-0.5 rounded-full ${getStatusBadgeClass(current.cens.status)}`}>
                  {current.cens.status}
                </Badge>
              </div>
              <div className="mt-2.5 space-y-0.5">
                <div className="flex items-center justify-between">
                  <span className="text-lg font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
                    CENS
                  </span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 font-semibold">
                    #5
                  </span>
                </div>
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Cross-Equatorial Northerly Surge
                </p>
                <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500 pt-0.5">
                  V925: 5°S–0°, 105°–115°E
                </p>
              </div>
            </CardHeader>

            <CardContent className="space-y-3 flex-1 pt-1">
              <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400 block font-semibold">
                    V925 Ekuator
                  </span>
                  <span className="text-xl font-extrabold text-slate-900 dark:text-slate-100 font-mono tracking-tight tabular-nums">
                    {formatSigned(current.cens.value)}{" "}
                    <span className="text-xs font-sans font-medium text-slate-500">m/s</span>
                  </span>
                </div>
                <span className="text-[10px] font-semibold text-orange-700 dark:text-orange-300 text-right bg-orange-50 dark:bg-orange-950/60 px-2 py-1 rounded-lg border border-orange-200/80 dark:border-orange-800/60">
                  {current.cens.isCensActive ? "≤ -5 m/s" : "Laut Jawa"}
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed font-normal">
                {current.cens.description}
              </p>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* 2. Kategori: 6 Indeks Sirkulasi Skala Luas Asia–Pasifik */}
      <div className="space-y-3.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
              <Globe className="h-4 w-4" />
            </span>
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400 font-mono block">
                Skala Luas Asia–Hindia–Pasifik
              </span>
              <h3 className="text-base sm:text-lg font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
                Indeks Makro Monsun &amp; Sirkulasi Walker
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-normal">
                Monsun musim panas &amp; musim dingin Asia (WYI, SASMI, EASMI, IMI, EAWMI) serta proksi shear Sirkulasi Walker (WCI)
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {/* 6. WYI Card */}
          <Card className="flex flex-col justify-between border-slate-200/80 dark:border-slate-800 shadow-sm hover:shadow-md transition-all duration-300 dark:bg-slate-900 bg-white group overflow-hidden relative rounded-2xl">
            <div className="absolute top-0 right-0 w-24 h-24 bg-indigo-500/10 rounded-full blur-2xl group-hover:bg-indigo-500/20 transition-all pointer-events-none" />
            <CardHeader className="pb-2.5">
              <div className="flex items-center justify-between">
                <div className="p-2 bg-indigo-50 dark:bg-indigo-950/60 rounded-xl text-indigo-600 dark:text-indigo-400">
                  <Globe className="h-5 w-5" />
                </div>
                <Badge variant="outline" className={`text-xs px-2.5 py-0.5 rounded-full ${getStatusBadgeClass(current.wyi.status)}`}>
                  {current.wyi.status}
                </Badge>
              </div>
              <div className="mt-2.5 space-y-0.5">
                <div className="flex items-center justify-between">
                  <span className="text-lg font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
                    WYI
                  </span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 font-semibold">
                    #6
                  </span>
                </div>
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Webster–Yang Monsoon Index
                </p>
                <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500 pt-0.5">
                  U850 − U200 (0°–20°N, 40°–110°E)
                </p>
              </div>
            </CardHeader>

            <CardContent className="space-y-3 flex-1 pt-1">
              <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-100 dark:border-slate-800 flex items-center justify-between">
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400 block font-semibold">
                    Shear Zonal Vertikal
                  </span>
                  <span className="text-xl font-extrabold text-slate-900 dark:text-slate-100 font-mono tracking-tight tabular-nums">
                    {formatSigned(current.wyi.value)}{" "}
                    <span className="text-xs font-sans font-medium text-slate-500">m/s</span>
                  </span>
                </div>
                <span className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 text-right bg-indigo-50 dark:bg-indigo-950/60 px-2.5 py-1 rounded-lg border border-indigo-200/80 dark:border-indigo-800/60">
                  Makro Asia
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed font-normal">
                {current.wyi.description}
              </p>
            </CardContent>
          </Card>

          {/* 7. SASMI Card */}
          <Card className="flex flex-col justify-between border-slate-200/80 dark:border-slate-800 shadow-sm hover:shadow-md transition-all duration-300 dark:bg-slate-900 bg-white group overflow-hidden relative rounded-2xl">
            <div className="absolute top-0 right-0 w-24 h-24 bg-emerald-500/10 rounded-full blur-2xl group-hover:bg-emerald-500/20 transition-all pointer-events-none" />
            <CardHeader className="pb-2.5">
              <div className="flex items-center justify-between">
                <div className="p-2 bg-emerald-50 dark:bg-emerald-950/60 rounded-xl text-emerald-600 dark:text-emerald-400">
                  <CloudRain className="h-5 w-5" />
                </div>
                <Badge variant="outline" className={`text-xs px-2.5 py-0.5 rounded-full ${getStatusBadgeClass(current.sasmi.status)}`}>
                  {current.sasmi.status}
                </Badge>
              </div>
              <div className="mt-2.5 space-y-0.5">
                <div className="flex items-center justify-between">
                  <span className="text-lg font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
                    SASMI
                  </span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 font-semibold">
                    #7
                  </span>
                </div>
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  South Asian Summer Monsoon
                </p>
                <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500 pt-0.5">
                  V850 − V200 (10°–30°N, 70°–110°E)
                </p>
              </div>
            </CardHeader>

            <CardContent className="space-y-3 flex-1 pt-1">
              <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-100 dark:border-slate-800 flex items-center justify-between">
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400 block font-semibold">
                    Shear Meridional V
                  </span>
                  <span className="text-xl font-extrabold text-slate-900 dark:text-slate-100 font-mono tracking-tight tabular-nums">
                    {formatSigned(current.sasmi.value)}{" "}
                    <span className="text-xs font-sans font-medium text-slate-500">m/s</span>
                  </span>
                </div>
                <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 text-right bg-emerald-50 dark:bg-emerald-950/60 px-2.5 py-1 rounded-lg border border-emerald-200/80 dark:border-emerald-800/60">
                  Teluk Benggala
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed font-normal">
                {current.sasmi.description}
              </p>
            </CardContent>
          </Card>

          {/* 8. EASMI Card */}
          <Card className="flex flex-col justify-between border-slate-200/80 dark:border-slate-800 shadow-sm hover:shadow-md transition-all duration-300 dark:bg-slate-900 bg-white group overflow-hidden relative rounded-2xl">
            <div className="absolute top-0 right-0 w-24 h-24 bg-purple-500/10 rounded-full blur-2xl group-hover:bg-purple-500/20 transition-all pointer-events-none" />
            <CardHeader className="pb-2.5">
              <div className="flex items-center justify-between">
                <div className="p-2 bg-purple-50 dark:bg-purple-950/60 rounded-xl text-purple-600 dark:text-purple-400">
                  <Waves className="h-5 w-5" />
                </div>
                <Badge variant="outline" className={`text-xs px-2.5 py-0.5 rounded-full ${getStatusBadgeClass(current.easmi.status)}`}>
                  {current.easmi.status}
                </Badge>
              </div>
              <div className="mt-2.5 space-y-0.5">
                <div className="flex items-center justify-between">
                  <span className="text-lg font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
                    EASMI
                  </span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 font-semibold">
                    #8
                  </span>
                </div>
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  East Asian Summer Monsoon
                </p>
                <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500 pt-0.5">
                  Shear U850 (10°–20°N vs 25°–35°N)
                </p>
              </div>
            </CardHeader>

            <CardContent className="space-y-3 flex-1 pt-1">
              <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-100 dark:border-slate-800 flex items-center justify-between">
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400 block font-semibold">
                    Shear Horizontal U850
                  </span>
                  <span className="text-xl font-extrabold text-slate-900 dark:text-slate-100 font-mono tracking-tight tabular-nums">
                    {formatSigned(current.easmi.value)}{" "}
                    <span className="text-xs font-sans font-medium text-slate-500">m/s</span>
                  </span>
                </div>
                <span className="text-[11px] font-semibold text-purple-700 dark:text-purple-300 text-right bg-purple-50 dark:bg-purple-950/60 px-2.5 py-1 rounded-lg border border-purple-200/80 dark:border-purple-800/60">
                  Meiyu–Baiu
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed font-normal">
                {current.easmi.description}
              </p>
            </CardContent>
          </Card>

          {/* 9. IMI Card */}
          <Card className="flex flex-col justify-between border-slate-200/80 dark:border-slate-800 shadow-sm hover:shadow-md transition-all duration-300 dark:bg-slate-900 bg-white group overflow-hidden relative rounded-2xl">
            <div className="absolute top-0 right-0 w-24 h-24 bg-lime-500/10 rounded-full blur-2xl group-hover:bg-lime-500/20 transition-all pointer-events-none" />
            <CardHeader className="pb-2.5">
              <div className="flex items-center justify-between">
                <div className="p-2 bg-lime-50 dark:bg-lime-950/60 rounded-xl text-lime-600 dark:text-lime-400">
                  <Navigation className="h-5 w-5" />
                </div>
                <Badge variant="outline" className={`text-xs px-2.5 py-0.5 rounded-full ${getStatusBadgeClass(current.imi.status)}`}>
                  {current.imi.status}
                </Badge>
              </div>
              <div className="mt-2.5 space-y-0.5">
                <div className="flex items-center justify-between">
                  <span className="text-lg font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
                    IMI
                  </span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 font-semibold">
                    #9
                  </span>
                </div>
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Indian Monsoon Index
                </p>
                <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500 pt-0.5">
                  U850 (5°–15°N vs 20°–30°N)
                </p>
              </div>
            </CardHeader>

            <CardContent className="space-y-3 flex-1 pt-1">
              <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-100 dark:border-slate-800 flex items-center justify-between">
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400 block font-semibold">
                    Shear U850 Hindia
                  </span>
                  <span className="text-xl font-extrabold text-slate-900 dark:text-slate-100 font-mono tracking-tight tabular-nums">
                    {formatSigned(current.imi.value)}{" "}
                    <span className="text-xs font-sans font-medium text-slate-500">m/s</span>
                  </span>
                </div>
                <span className="text-[11px] font-semibold text-lime-700 dark:text-lime-300 text-right bg-lime-50 dark:bg-lime-950/60 px-2.5 py-1 rounded-lg border border-lime-200/80 dark:border-lime-800/60">
                  Laut Arab
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed font-normal">
                {current.imi.description}
              </p>
            </CardContent>
          </Card>

          {/* 10. EAWMI Card */}
          <Card className="flex flex-col justify-between border-slate-200/80 dark:border-slate-800 shadow-sm hover:shadow-md transition-all duration-300 dark:bg-slate-900 bg-white group overflow-hidden relative rounded-2xl">
            <div className="absolute top-0 right-0 w-24 h-24 bg-sky-500/10 rounded-full blur-2xl group-hover:bg-sky-500/20 transition-all pointer-events-none" />
            <CardHeader className="pb-2.5">
              <div className="flex items-center justify-between">
                <div className="p-2 bg-sky-50 dark:bg-sky-950/60 rounded-xl text-sky-600 dark:text-sky-400">
                  <Snowflake className="h-5 w-5" />
                </div>
                <Badge variant="outline" className={`text-xs px-2.5 py-0.5 rounded-full ${getStatusBadgeClass(current.eawmi.status)}`}>
                  {current.eawmi.status}
                </Badge>
              </div>
              <div className="mt-2.5 space-y-0.5">
                <div className="flex items-center justify-between">
                  <span className="text-lg font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
                    EAWMI
                  </span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 font-semibold">
                    #10
                  </span>
                </div>
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  East Asian Winter Monsoon
                </p>
                <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500 pt-0.5">
                  Shear U300 (27.5°–37.5°N vs 50°–60°N)
                </p>
              </div>
            </CardHeader>

            <CardContent className="space-y-3 flex-1 pt-1">
              <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-100 dark:border-slate-800 flex items-center justify-between">
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400 block font-semibold">
                    Jet Shear U300
                  </span>
                  <span className="text-xl font-extrabold text-slate-900 dark:text-slate-100 font-mono tracking-tight tabular-nums">
                    {formatSigned(current.eawmi.value)}{" "}
                    <span className="text-xs font-sans font-medium text-slate-500">m/s</span>
                  </span>
                </div>
                <span className="text-[11px] font-semibold text-sky-700 dark:text-sky-300 text-right bg-sky-50 dark:bg-sky-950/60 px-2.5 py-1 rounded-lg border border-sky-200/80 dark:border-sky-800/60">
                  Hulu Seruakan
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed font-normal">
                {current.eawmi.description}
              </p>
            </CardContent>
          </Card>

          {/* 11. WCI Card */}
          <Card className="flex flex-col justify-between border-slate-200/80 dark:border-slate-800 shadow-sm hover:shadow-md transition-all duration-300 dark:bg-slate-900 bg-white group overflow-hidden relative rounded-2xl">
            <div className="absolute top-0 right-0 w-24 h-24 bg-blue-500/10 rounded-full blur-2xl group-hover:bg-blue-500/20 transition-all pointer-events-none" />
            <CardHeader className="pb-2.5">
              <div className="flex items-center justify-between">
                <div className="p-2 bg-blue-50 dark:bg-blue-950/60 rounded-xl text-blue-600 dark:text-blue-400">
                  <ArrowLeftRight className="h-5 w-5" />
                </div>
                <Badge variant="outline" className={`text-xs px-2.5 py-0.5 rounded-full ${getStatusBadgeClass(current.wci.status)}`}>
                  {current.wci.status}
                </Badge>
              </div>
              <div className="mt-2.5 space-y-0.5">
                <div className="flex items-center justify-between">
                  <span className="text-lg font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
                    WCI
                  </span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 font-semibold">
                    #11
                  </span>
                </div>
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Walker Circulation Wind Proxy
                </p>
                <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500 pt-0.5">
                  U200 − U850 (5°S–5°N, 150°E–170°W)
                </p>
              </div>
            </CardHeader>

            <CardContent className="space-y-3 flex-1 pt-1">
              <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-100 dark:border-slate-800 flex items-center justify-between">
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400 block font-semibold">
                    Shear Vertikal Pasifik
                  </span>
                  <span className="text-xl font-extrabold text-slate-900 dark:text-slate-100 font-mono tracking-tight tabular-nums">
                    {formatSigned(current.wci.value)}{" "}
                    <span className="text-xs font-sans font-medium text-slate-500">m/s</span>
                  </span>
                </div>
                <span className="text-[11px] font-semibold text-blue-700 dark:text-blue-300 text-right bg-blue-50 dark:bg-blue-950/60 px-2.5 py-1 rounded-lg border border-blue-200/80 dark:border-blue-800/60">
                  {current.wci.value > 8 ? "Basah (Kuat)" : current.wci.value < -2 ? "Melemah" : "Netral"}
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed font-normal">
                {current.wci.description}
              </p>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
};
