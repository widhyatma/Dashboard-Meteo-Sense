// components/indeks-monsun/MonsoonIndicesHeader.tsx
"use client";

import React from "react";
import { Wind, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeaderBanner } from "@/components/ui/PageHeaderBanner";
import type { MonsoonModelKey } from "@/app/api/monsoon-indices/route";

const MODEL_OPTIONS: { id: MonsoonModelKey; label: string }[] = [
  { id: "ecmwf_ifs025", label: "IFS 0.25°" },
  { id: "gfs_seamless", label: "GFS" },
];

interface MonsoonIndicesHeaderProps {
  onRefresh?: () => void;
  isRefreshing?: boolean;
  lastUpdated?: string;
  referenceDate?: string;
  selectedModel?: MonsoonModelKey;
  onModelChange?: (model: MonsoonModelKey) => void;
}

export const MonsoonIndicesHeader: React.FC<MonsoonIndicesHeaderProps> = ({
  onRefresh,
  isRefreshing = false,
  lastUpdated,
  selectedModel = "ecmwf_ifs025",
  onModelChange,
}) => {
  return (
    <PageHeaderBanner
      gradient="teal"
      icon={Wind}
      title="Indeks Monsun & Sirkulasi Regional"
      subtitle="Pemantauan indeks monsun & sirkulasi Asia–Pasifik–Australia penentu dinamika musim Indonesia"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {onModelChange && (
            <div
              role="group"
              aria-label="Pilih model prediksi atmosfer"
              className="inline-flex items-center p-0.5 rounded-lg bg-slate-900/70 border border-slate-700/80 shadow-sm h-8 shrink-0"
            >
              {MODEL_OPTIONS.map((option) => {
                const isActive = selectedModel === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => {
                      if (!isActive) onModelChange(option.id);
                    }}
                    className={`px-2.5 h-full rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      isActive
                        ? "bg-teal-500 text-slate-950 shadow-sm"
                        : "text-slate-200 hover:text-white hover:bg-slate-800/80"
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          )}
          {lastUpdated && (
            <div className="px-2.5 py-1 bg-slate-800/80 rounded-lg border border-slate-700/80 text-left shrink-0">
              <span className="text-[11px] font-bold font-mono text-white tabular-nums">
                {lastUpdated}
              </span>
            </div>
          )}
          {onRefresh && (
            <Button
              variant="outline"
              size="sm"
              onClick={onRefresh}
              disabled={isRefreshing}
              className="gap-1.5 text-xs font-semibold text-white bg-slate-800/90 hover:bg-slate-700 border-slate-700 shadow-sm h-8"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 text-teal-400 ${isRefreshing ? "animate-spin" : ""}`}
              />
              <span>Perbarui Data</span>
            </Button>
          )}
        </div>
      }
    />
  );
};
