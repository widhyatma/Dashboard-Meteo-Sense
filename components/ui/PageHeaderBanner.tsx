// components/ui/PageHeaderBanner.tsx
"use client";

import React, { useId, useRef } from "react";
import { ArrowLeft, LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export interface PageHeaderBannerProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: LucideIcon;
  gradient?: "indigo" | "teal" | "sky" | "purple" | "emerald" | "blue" | "slate";
  onBack?: () => void;
  actions?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
}

const GRADIENT_THEMES = {
  indigo: {
    container: "bg-gradient-to-br from-indigo-950 via-slate-900 to-slate-950 border-indigo-500/25",
    glow: "bg-indigo-500/20",
    spotlight: "rgba(99, 102, 241, 0.22)",
    topHighlight: "via-indigo-400/50",
    badge: "bg-indigo-500/15 text-indigo-300 border-indigo-400/30 group-hover:border-indigo-400/60 group-hover:bg-indigo-500/25",
    icon: "text-indigo-300",
    bottomBorder: "border-indigo-500/15",
  },
  teal: {
    container: "bg-gradient-to-br from-teal-950 via-slate-900 to-slate-950 border-teal-500/25",
    glow: "bg-teal-500/20",
    spotlight: "rgba(20, 184, 166, 0.22)",
    topHighlight: "via-teal-400/50",
    badge: "bg-teal-500/15 text-teal-300 border-teal-400/30 group-hover:border-teal-400/60 group-hover:bg-teal-500/25",
    icon: "text-teal-300",
    bottomBorder: "border-teal-500/15",
  },
  sky: {
    container: "bg-gradient-to-br from-sky-950 via-slate-900 to-slate-950 border-sky-500/25",
    glow: "bg-sky-500/20",
    spotlight: "rgba(14, 165, 233, 0.22)",
    topHighlight: "via-sky-400/50",
    badge: "bg-sky-500/15 text-sky-300 border-sky-400/30 group-hover:border-sky-400/60 group-hover:bg-sky-500/25",
    icon: "text-sky-300",
    bottomBorder: "border-sky-500/15",
  },
  purple: {
    container: "bg-gradient-to-br from-purple-950 via-slate-900 to-slate-950 border-purple-500/25",
    glow: "bg-purple-500/20",
    spotlight: "rgba(168, 85, 247, 0.22)",
    topHighlight: "via-purple-400/50",
    badge: "bg-purple-500/15 text-purple-300 border-purple-400/30 group-hover:border-purple-400/60 group-hover:bg-purple-500/25",
    icon: "text-purple-300",
    bottomBorder: "border-purple-500/15",
  },
  emerald: {
    container: "bg-gradient-to-br from-emerald-950 via-slate-900 to-slate-950 border-emerald-500/25",
    glow: "bg-emerald-500/20",
    spotlight: "rgba(16, 185, 129, 0.22)",
    topHighlight: "via-emerald-400/50",
    badge: "bg-emerald-500/15 text-emerald-300 border-emerald-400/30 group-hover:border-emerald-400/60 group-hover:bg-emerald-500/25",
    icon: "text-emerald-300",
    bottomBorder: "border-emerald-500/15",
  },
  blue: {
    container: "bg-gradient-to-br from-blue-950 via-slate-900 to-slate-950 border-blue-500/25",
    glow: "bg-blue-500/20",
    spotlight: "rgba(59, 130, 246, 0.22)",
    topHighlight: "via-blue-400/50",
    badge: "bg-blue-500/15 text-blue-300 border-blue-400/30 group-hover:border-blue-400/60 group-hover:bg-blue-500/25",
    icon: "text-blue-300",
    bottomBorder: "border-blue-500/15",
  },
  slate: {
    container: "bg-gradient-to-br from-slate-900 via-slate-900 to-slate-950 border-slate-700/60",
    glow: "bg-slate-400/10",
    spotlight: "rgba(148, 163, 184, 0.16)",
    topHighlight: "via-slate-400/40",
    badge: "bg-slate-800/80 text-slate-200 border-slate-600/50 group-hover:border-slate-500",
    icon: "text-slate-300",
    bottomBorder: "border-slate-800",
  },
};

export const PageHeaderBanner: React.FC<PageHeaderBannerProps> = ({
  title,
  subtitle,
  icon: MainIcon,
  gradient = "indigo",
  onBack,
  actions,
  children,
  className,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const rawId = useId();
  const noiseFilterId = `banner-noise-${rawId.replace(/:/g, "")}`;
  const theme = GRADIENT_THEMES[gradient] || GRADIENT_THEMES.indigo;

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    el.style.setProperty("--mouse-x", `${e.clientX - rect.left}px`);
    el.style.setProperty("--mouse-y", `${e.clientY - rect.top}px`);
  };

  return (
    <div
      ref={containerRef}
      onMouseMove={handleMouseMove}
      style={{ "--spotlight": theme.spotlight } as React.CSSProperties}
      className={cn(
        "group relative mb-6 overflow-hidden rounded-2xl border text-white shadow-lg ring-1 ring-inset ring-white/10 transition-colors",
        theme.container,
        className
      )}
    >
      {/* Top Specular Edge Highlight */}
      <div
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent to-transparent",
          theme.topHighlight
        )}
      />

      {/* Interactive Cursor Spotlight */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 group-hover:opacity-100"
        style={{
          background:
            "radial-gradient(420px circle at var(--mouse-x, 80%) var(--mouse-y, 20%), var(--spotlight), transparent 65%)",
        }}
      />

      {/* Ambient Glow */}
      <div
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute -top-20 -right-16 h-64 w-64 rounded-full blur-3xl transition-transform duration-500 group-hover:scale-110",
          theme.glow
        )}
      />

      {/* Subtle Technical Grid Mask */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-[0.07]"
        style={{
          opacity: 0.07,
          backgroundImage:
            "linear-gradient(to right, rgba(255,255,255,0.6) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.6) 1px, transparent 1px)",
          backgroundSize: "32px 32px",
          maskImage: "radial-gradient(ellipse at 85% 20%, black 15%, transparent 75%)",
          WebkitMaskImage: "radial-gradient(ellipse at 85% 20%, black 15%, transparent 75%)",
        }}
      />

      {/* Subtle Noise Grain (mengurangi color banding pada gradasi gelap) */}
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.035] mix-blend-overlay"
        style={{ opacity: 0.035, mixBlendMode: "overlay" }}
      >
        <filter id={noiseFilterId}>
          <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="3" stitchTiles="stitch" />
        </filter>
        <rect width="100%" height="100%" filter={`url(#${noiseFilterId})`} />
      </svg>

      {/* Subtle Watermark Icon */}
      {MainIcon && (
        <MainIcon
          aria-hidden="true"
          className="pointer-events-none absolute -right-5 -bottom-7 h-36 w-36 -rotate-12 text-white/[0.04] transition-transform duration-500 group-hover:-rotate-6 group-hover:scale-105"
          style={{ right: "-1.25rem", bottom: "-1.75rem", color: "rgba(255,255,255,0.04)" }}
          strokeWidth={1.2}
        />
      )}

      {/* Main Content */}
      <div className="relative z-10 flex flex-col justify-between gap-4 p-4 sm:p-5 md:flex-row md:items-center">
        <div className="flex min-w-0 items-start gap-3">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              aria-label="Kembali"
              title="Kembali"
              className="mt-0.5 flex h-11 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-white/15 bg-white/5 text-slate-200 transition-colors hover:bg-white/15 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
          )}

          {MainIcon && (
            <div
              className={cn(
                "mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border shadow-inner backdrop-blur-sm transition-all duration-300 group-hover:scale-105",
                theme.badge
              )}
            >
              <MainIcon className={cn("h-5 w-5", theme.icon)} />
            </div>
          )}

          <div className="min-w-0 space-y-1">
            <h1 className="truncate text-xl font-extrabold leading-tight tracking-tight text-white sm:text-2xl">
              {title}
            </h1>

            {subtitle && (
              <div className="max-w-3xl text-xs font-normal leading-relaxed text-slate-300/90 sm:text-sm">
                {subtitle}
              </div>
            )}
          </div>
        </div>

        {/* Actions */}
        {actions && (
          <div className="z-10 flex shrink-0 flex-wrap items-center gap-2 self-start md:self-auto">
            {actions}
          </div>
        )}
      </div>

      {/* Optional Footer Bar (Tabs / Filter) */}
      {children && (
        <div
          className={cn(
            "relative z-10 border-t bg-slate-950/45 px-4 py-2.5 backdrop-blur-md sm:px-5",
            theme.bottomBorder
          )}
        >
          {children}
        </div>
      )}
    </div>
  );
};