"use client";

import React from "react";
import { LayoutGrid, Maximize2, Shield, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { WeatherVarMeta } from "./types";
import { getVariableShortLabel } from "./nodeVariables";

export interface MultiVarSummaryItem {
  meta: WeatherVarMeta;
  isIncluded: boolean;
  primaryBadgeCount: number;
  primaryBadgeLabel: string;
  secondaryCount?: number;
  secondaryLabel?: string;
  isRainProtected?: boolean;
  isAutoDewDerived?: boolean;
}

export interface MultiVarSummaryStripProps {
  mode: "correction" | "imputation";
  items: MultiVarSummaryItem[];
  previewVarKey: string;
  onSelectPreviewVar: (varKey: string) => void;
  viewMode: "focus" | "grid";
  onChangeViewMode: (mode: "focus" | "grid") => void;
}

export function MultiVarSummaryStrip({
  mode,
  items,
  previewVarKey,
  onSelectPreviewVar,
  viewMode,
  onChangeViewMode,
}: MultiVarSummaryStripProps) {
  if (items.length === 0) return null;

  const accentBorder =
    mode === "imputation"
      ? "border-purple-500 bg-purple-50/80 dark:bg-purple-950/35 ring-1 ring-purple-500/60"
      : "border-indigo-500 bg-indigo-50/80 dark:bg-indigo-950/35 ring-1 ring-indigo-500/60";

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2.5 shadow-2xs space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Ringkasan Variabel Aktif ({items.filter((i) => i.isIncluded).length}/{items.length} Terpilih)
          </span>
        </div>

        <div
          role="group"
          aria-label="Mode tampilan grafik"
          className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5 border border-slate-200 dark:border-slate-700"
        >
          <button
            type="button"
            aria-pressed={viewMode === "focus"}
            onClick={() => onChangeViewMode("focus")}
            className={cn(
              "px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors flex items-center gap-1 cursor-pointer",
              viewMode === "focus"
                ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs"
                : "text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
            )}
          >
            <Maximize2 className="h-3 w-3" /> Fokus
          </button>
          <button
            type="button"
            aria-pressed={viewMode === "grid"}
            onClick={() => onChangeViewMode("grid")}
            className={cn(
              "px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors flex items-center gap-1 cursor-pointer",
              viewMode === "grid"
                ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs"
                : "text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
            )}
          >
            <LayoutGrid className="h-3 w-3" /> Grid ({items.length})
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-2">
        {items.map((item) => {
          const IconComp = item.meta.icon;
          const isFocused = viewMode === "focus" && previewVarKey === item.meta.key;
          return (
            <button
              key={item.meta.key}
              type="button"
              onClick={() => {
                onSelectPreviewVar(item.meta.key);
                if (viewMode === "grid") {
                  onChangeViewMode("focus");
                }
              }}
              aria-pressed={isFocused}
              className={cn(
                "text-left rounded-lg border px-2.5 py-2 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500",
                !item.isIncluded
                  ? "border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 opacity-60 hover:opacity-85"
                  : isFocused
                    ? accentBorder
                    : "border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 hover:border-slate-300 dark:hover:border-slate-700"
              )}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="flex items-center gap-1.5 min-w-0">
                  <IconComp
                    className={cn(
                      "h-3.5 w-3.5 shrink-0",
                      isFocused
                        ? mode === "imputation"
                          ? "text-purple-600 dark:text-purple-400"
                          : "text-indigo-600 dark:text-indigo-400"
                        : "text-slate-400"
                    )}
                    aria-hidden="true"
                  />
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                    {getVariableShortLabel(item.meta.key)}
                  </span>
                </span>
                <span className="text-[10px] font-mono text-slate-400 shrink-0">
                  {item.meta.unit}
                </span>
              </div>

              <div className="mt-1.5 flex flex-wrap items-center gap-1">
                {!item.isIncluded ? (
                  <Badge
                    variant="outline"
                    className="text-[10px] px-1.5 py-0 h-4 border-slate-300 dark:border-slate-700 text-slate-500"
                  >
                    Dikecualikan
                  </Badge>
                ) : (
                  <>
                    <Badge
                      variant="outline"
                      className={cn(
                        "text-[10px] px-1.5 py-0 h-4 font-mono",
                        item.primaryBadgeCount > 0
                          ? mode === "imputation"
                            ? "border-purple-400/60 bg-purple-500/10 text-purple-700 dark:text-purple-300"
                            : "border-amber-400/60 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                          : "border-emerald-400/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                      )}
                    >
                      {item.primaryBadgeCount} {item.primaryBadgeLabel}
                    </Badge>
                    {item.secondaryCount !== undefined && item.secondaryCount > 0 && (
                      <Badge
                        variant="outline"
                        className="text-[10px] px-1.5 py-0 h-4 font-mono border-emerald-400/60 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                      >
                        {item.secondaryCount} {item.secondaryLabel}
                      </Badge>
                    )}
                    {item.isRainProtected && (
                      <span
                        title="Proteksi fisika curah hujan (non-interpolasi)"
                        className="inline-flex items-center text-[10px] text-sky-600 dark:text-sky-400"
                      >
                        <Shield className="h-3 w-3" />
                      </span>
                    )}
                    {item.isAutoDewDerived && (
                      <span
                        title="Titik embun dihitung ulang otomatis (August-Roche-Magnus)"
                        className="inline-flex items-center text-[10px] text-indigo-600 dark:text-indigo-400"
                      >
                        <Sparkles className="h-3 w-3" />
                      </span>
                    )}
                  </>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
