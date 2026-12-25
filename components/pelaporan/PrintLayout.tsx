"use client";

import React, { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { APP_CONFIG } from "@/lib/appConfig";
import { formatDateTimeForDisplay, formatIdDateShort } from "@/lib/weatherUtils";

export const A4_PORTRAIT_WIDTH = 1000;
export const A4_PORTRAIT_HEIGHT = 1414;
export const A4_LANDSCAPE_WIDTH = 1414;
export const A4_LANDSCAPE_HEIGHT = 1000;

interface PrintLayoutProps {
  id: string;
  title: string;
  sensorName: string;
  periodLabel: string;
  generatedBy: string;
  orientation?: "portrait" | "landscape";
  dataSource?: string;
  children: React.ReactNode;
}

/**
 * Legacy single-canvas PrintLayout — preserved for Social Media Poster exports
 * (Poster Medsos on LaporanBulanan & LaporanMeteorologi) and hardened against Dark Mode
 * + aligned with Official Header/Footer standards (AGENTS.md Rule 5).
 */
export function PrintLayout({
  id,
  title,
  sensorName,
  periodLabel,
  generatedBy,
  orientation = "portrait",
  dataSource = "Stasiun Cuaca Otomatis (AWS) MeteoSense",
  children,
}: PrintLayoutProps) {
  const widthPx = orientation === "portrait" ? A4_PORTRAIT_WIDTH : A4_LANDSCAPE_WIDTH;
  const minHeightPx = orientation === "portrait" ? A4_PORTRAIT_HEIGHT : A4_LANDSCAPE_HEIGHT;

  return (
    <div
      id={id}
      className="bg-white text-slate-900 relative shrink-0"
      style={{
        width: `${widthPx}px`,
        minHeight: `${minHeightPx}px`,
        colorScheme: "light",
        backgroundColor: "#ffffff",
        color: "#0f172a",
      }}
    >
      <div className="p-9 space-y-6 flex flex-col justify-between" style={{ minHeight: `${minHeightPx}px` }}>
        <div>
          {/* Official Header (AGENTS.md Rule 5) */}
          <header className="border-b-4 border-slate-800 pb-4 flex justify-between items-start gap-4">
            <div className="flex items-center gap-4">
              <img
                src="/img/logo.webp"
                alt="Logo Jerukagung Meteorologi"
                className="h-16 w-16 object-contain shrink-0"
                crossOrigin="anonymous"
              />
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-slate-500">
                  Jerukagung Meteorologi • Automatic Weather Station
                </div>
                <h1 className="text-[28px] leading-tight font-black uppercase text-slate-900 tracking-tight mt-0.5">
                  {title}
                </h1>
                <div className="text-sm text-slate-600 font-semibold mt-1">
                  {sensorName} <span className="text-slate-400 font-normal">•</span>{" "}
                  <span className="font-medium text-slate-500">{periodLabel}</span>
                </div>
                <div className="w-32 h-1.5 bg-gradient-to-r from-orange-400 via-sky-400 to-blue-500 mt-2.5 rounded-full" />
              </div>
            </div>

            <div className="text-right text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5 shrink-0 space-y-0.5">
              <div>
                Dicetak: <strong className="text-slate-800">{formatIdDateShort(new Date())}</strong>
              </div>
              <div>
                Pelaksana: <strong className="text-slate-800">{generatedBy}</strong>
              </div>
            </div>
          </header>

          {/* Body Content */}
          <main className="mt-5">{children}</main>
        </div>

        {/* Standard Footer (AGENTS.md Rule 5) */}
        <footer className="mt-6 border-t-2 border-slate-200 pt-3.5 flex items-center justify-between gap-4 text-[11px] text-slate-500">
          <div>
            <strong className="text-slate-700">Sumber Data:</strong> {dataSource}
          </div>
          <div className="text-right">
            Diterbitkan otomatis oleh <strong className="text-slate-700">{APP_CONFIG.fullName}</strong> v{APP_CONFIG.version} • Sah tanpa tanda tangan basah
          </div>
        </footer>
      </div>
    </div>
  );
}

/**
 * Responsive viewport scaler for fixed-width A4 / Poster previews.
 * Scales visually via CSS transform so small screens never clip or require awkward horizontal scrolling,
 * while the inner element stays at exact unscaled pixel dimensions for html2canvas capture.
 */
export function PrintPreviewViewport({
  contentWidth,
  contentHeight,
  pageCount = 1,
  gapPx = 24,
  className,
  children,
}: {
  contentWidth: number;
  contentHeight: number;
  pageCount?: number;
  gapPx?: number;
  className?: string;
  children: React.ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState<number>(0.78);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const availableWidth = Math.max(260, el.clientWidth - 24);
      const nextScale = Math.min(1, availableWidth / contentWidth);
      setScale(nextScale);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [contentWidth]);

  const totalNaturalHeight = pageCount * contentHeight + Math.max(0, pageCount - 1) * gapPx;

  return (
    <div
      ref={containerRef}
      className={cn(
        "w-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-200/80 dark:bg-slate-950 p-3 sm:p-5 flex justify-center overflow-hidden shadow-inner",
        className
      )}
    >
      <div
        style={{
          width: `${Math.round(contentWidth * scale)}px`,
          height: `${Math.round(totalNaturalHeight * scale)}px`,
          position: "relative",
        }}
      >
        <div
          data-scale-wrapper="true"
          style={{
            width: `${contentWidth}px`,
            transform: `scale(${scale})`,
            transformOrigin: "top left",
          }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}

/**
 * Fixed-ratio A4 Official Print Sheet Page (`1000x1414` Portrait or `1414x1000` Landscape).
 * Marked with `data-print-page="true"` so `generatePageCanvasesFromDOM` captures each page individually.
 */
export function PrintSheetPage({
  orientation = "portrait",
  children,
  className,
}: {
  orientation?: "portrait" | "landscape";
  children: React.ReactNode;
  className?: string;
}) {
  const width = orientation === "portrait" ? A4_PORTRAIT_WIDTH : A4_LANDSCAPE_WIDTH;
  const height = orientation === "portrait" ? A4_PORTRAIT_HEIGHT : A4_LANDSCAPE_HEIGHT;

  return (
    <section
      data-print-page="true"
      className={cn(
        "bg-white text-slate-900 shadow-2xl border border-slate-200 rounded-sm overflow-hidden flex flex-col justify-between box-border",
        className
      )}
      style={{
        width: `${width}px`,
        height: `${height}px`,
        minWidth: `${width}px`,
        minHeight: `${height}px`,
        padding: orientation === "portrait" ? "30px 34px 24px 34px" : "24px 32px 20px 32px",
        backgroundColor: "#ffffff",
        color: "#0f172a",
        colorScheme: "light",
        fontFamily: "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif",
      }}
    >
      {children}
    </section>
  );
}

/**
 * Official Document Kop Surat for Page 1 (AGENTS.md Rule 5 compliant).
 */
export function PrintOfficialHeader({
  title,
  subtitle,
  periodLabel,
  statusLabel,
  generatedBy,
  compiledAt,
  compact = false,
}: {
  title: string;
  subtitle?: string;
  periodLabel: string;
  statusLabel: string;
  generatedBy: string;
  compiledAt?: string;
  compact?: boolean;
}) {
  const compiledText = compiledAt || `${formatDateTimeForDisplay(new Date())} WIB`;

  return (
    <header className="border-b-4 border-slate-800 pb-3.5 shrink-0">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <img
            src="/img/logo.webp"
            alt="Logo Jerukagung Meteorologi"
            width={compact ? 52 : 60}
            height={compact ? 52 : 60}
            className={cn("object-contain shrink-0", compact ? "h-[52px] w-[52px]" : "h-[60px] w-[60px]")}
            crossOrigin="anonymous"
          />
          <div className="min-w-0">
            <div className="text-[10.5px] font-bold tracking-[0.18em] text-slate-600 uppercase">
              Jerukagung Meteorologi • Automatic Weather Station
            </div>
            <h1
              className={cn(
                "font-black tracking-tight text-slate-900 uppercase leading-tight mt-0.5",
                compact ? "text-[22px]" : "text-[24px]"
              )}
            >
              {title}
            </h1>
            {subtitle && (
              <p className="text-[12px] font-medium text-slate-600 mt-0.5">{subtitle}</p>
            )}
          </div>
        </div>

        {/* Right Metadata Box */}
        <div className="shrink-0 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-[11px] leading-snug text-slate-600 min-w-[245px]">
          <div className="flex justify-between gap-3">
            <span className="text-slate-500">Periode:</span>
            <strong className="text-slate-900 font-semibold text-right">{periodLabel}</strong>
          </div>
          <div className="flex justify-between gap-3 mt-0.5">
            <span className="text-slate-500">Status:</span>
            <strong className="text-emerald-700 font-semibold text-right">{statusLabel}</strong>
          </div>
          <div className="flex justify-between gap-3 mt-0.5">
            <span className="text-slate-500">Dicetak:</span>
            <span className="text-slate-800 font-mono text-[10.5px] text-right">{compiledText}</span>
          </div>
          <div className="flex justify-between gap-3 mt-0.5">
            <span className="text-slate-500">Pelaksana:</span>
            <strong className="text-slate-800 text-right">{generatedBy}</strong>
          </div>
        </div>
      </div>

      {/* Signature Gradient Accent Bar (AGENTS.md Rule 5) */}
      <div className="w-36 h-1.5 bg-gradient-to-r from-orange-400 via-sky-400 to-blue-500 mt-2.5 rounded-full" />
    </header>
  );
}

/**
 * Compact Running Header for Page 2+ of multi-page A4 documents.
 */
export function PrintRunningHeader({
  title,
  sensorName,
  periodLabel,
  pageNumber,
  totalPages,
}: {
  title: string;
  sensorName: string;
  periodLabel: string;
  pageNumber: number;
  totalPages: number;
}) {
  return (
    <header className="border-b-2 border-slate-800 pb-2.5 shrink-0 flex items-center justify-between gap-4">
      <div className="flex items-center gap-2.5">
        <img
          src="/img/logo.webp"
          alt="Logo Jerukagung"
          width={32}
          height={32}
          className="h-8 w-8 object-contain shrink-0"
          crossOrigin="anonymous"
        />
        <div>
          <div className="text-[9.5px] font-bold tracking-[0.16em] text-slate-500 uppercase">
            Jerukagung Meteorologi • Automatic Weather Station
          </div>
          <div className="text-[14px] font-extrabold text-slate-900 uppercase leading-tight">
            {title} — <span className="font-semibold text-slate-600 normal-case">{sensorName}</span>
          </div>
        </div>
      </div>
      <div className="flex items-center gap-2.5 shrink-0">
        <span className="text-[11px] font-semibold text-slate-600">{periodLabel}</span>
        <span className="px-2.5 py-0.5 rounded-full bg-slate-900 text-white text-[10px] font-bold font-mono">
          Hal. {pageNumber} / {totalPages}
        </span>
      </div>
    </header>
  );
}

/**
 * Structured Station & Observation Metadata Strip.
 */
export function PrintMetaGrid({
  items,
  columns = 4,
}: {
  items: Array<{ label: string; value: string; mono?: boolean; highlight?: boolean }>;
  columns?: 3 | 4 | 5;
}) {
  const gridColsClass =
    columns === 5
      ? "grid-cols-5"
      : columns === 3
      ? "grid-cols-3"
      : "grid-cols-4";

  return (
    <div className={cn("grid gap-2.5 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5 shrink-0", gridColsClass)}>
      {items.map((item, idx) => (
        <div key={idx} className="min-w-0">
          <div className="text-[9.5px] font-bold uppercase tracking-wider text-slate-500">{item.label}</div>
          <div
            className={cn(
              "text-[11.5px] font-bold mt-0.5 truncate",
              item.mono && "font-mono",
              item.highlight ? "text-blue-700" : "text-slate-900"
            )}
            title={item.value}
          >
            {item.value}
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Official Section Title Bar.
 */
export function PrintSectionTitle({
  title,
  rightText,
  accentColor = "#0f172a",
}: {
  title: string;
  rightText?: string;
  accentColor?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3 pb-1 border-b border-slate-200 shrink-0">
      <div className="flex items-center gap-2">
        <span
          className="inline-block w-1.5 h-4 rounded-full shrink-0"
          style={{ backgroundColor: accentColor }}
        />
        <h2 className="text-[12.5px] font-extrabold uppercase tracking-wide text-slate-900">
          {title}
        </h2>
      </div>
      {rightText && (
        <span className="text-[10.5px] font-medium text-slate-500 font-mono">{rightText}</span>
      )}
    </div>
  );
}

/**
 * Official Document Footer with Data Attribution & Page Numbering (AGENTS.md Rules 5 & 13).
 */
export function PrintOfficialFooter({
  dataSource,
  pageNumber,
  totalPages,
}: {
  dataSource: string;
  pageNumber: number;
  totalPages: number;
}) {
  return (
    <footer className="border-t-2 border-slate-200 pt-2.5 mt-2 shrink-0 flex items-center justify-between gap-4 text-[10px] text-slate-500">
      <div className="min-w-0">
        <span className="font-bold text-slate-700">Sumber Data:</span> {dataSource}
      </div>
      <div className="flex items-center gap-3 shrink-0">
        <span>
          Diterbitkan otomatis oleh <strong className="text-slate-700">{APP_CONFIG.fullName}</strong> v{APP_CONFIG.version} • Sah tanpa tanda tangan basah
        </span>
        <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-300 text-slate-800 font-mono font-bold text-[10px]">
          Halaman {pageNumber} dari {totalPages}
        </span>
      </div>
    </footer>
  );
}
