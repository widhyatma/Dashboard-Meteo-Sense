// components/indeks-monsun/MonsoonIndicesHeader.tsx
"use client";

import React from "react";
import { Wind, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeaderBanner } from "@/components/ui/PageHeaderBanner";

interface MonsoonIndicesHeaderProps {
  onRefresh?: () => void;
  isRefreshing?: boolean;
  lastUpdated?: string;
}

export const MonsoonIndicesHeader: React.FC<MonsoonIndicesHeaderProps> = ({
  onRefresh,
  isRefreshing = false,
  lastUpdated,
}) => {
  return (
    <PageHeaderBanner
      gradient="teal"
      icon={Wind}
      title="Indeks Monsun & Sirkulasi Regional"
      subtitle="Pemantauan sirkulasi monsun Asia–Pasifik–Australia (AUSMI, WNPMI, SCSMI, Cold Surge CSI, dan BSISO) penentu transisi musim Indonesia."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {lastUpdated && (
            <div className="px-2.5 py-1 bg-slate-800/80 rounded-lg border border-slate-700/80 text-left shrink-0">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-teal-300 block leading-none">
                Diperbarui
              </span>
              <span className="text-[11px] font-bold font-mono text-white tabular-nums">{lastUpdated}</span>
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
              <RefreshCw className={`h-3.5 w-3.5 text-teal-400 ${isRefreshing ? "animate-spin" : ""}`} />
              <span>Perbarui Data</span>
            </Button>
          )}
        </div>
      }
    />
  );
};
