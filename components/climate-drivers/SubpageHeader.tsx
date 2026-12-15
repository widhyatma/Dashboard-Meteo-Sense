// components/climate-drivers/SubpageHeader.tsx
"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Globe, ArrowLeft, Layers, Waves, CloudRain, Compass, RefreshCw, LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeaderBanner } from "@/components/ui/PageHeaderBanner";
import { cn } from "@/lib/utils";

interface SubpageHeaderProps {
  title: string;
  subtitle: string;
  icon?: LucideIcon;
  gradient?: "indigo" | "sky" | "teal" | "blue" | "emerald" | "purple" | "slate";
  activeTab?: string;
  onRefresh?: () => void;
  isRefreshing?: boolean;
  lastUpdated?: string;
  actions?: React.ReactNode;
}

export const SubpageHeader: React.FC<SubpageHeaderProps> = ({
  title,
  subtitle,
  icon: HeaderIcon = Globe,
  gradient = "indigo",
  onRefresh,
  isRefreshing,
  lastUpdated,
  actions,
}) => {
  const pathname = usePathname();

  const tabs = [
    { id: "overview", label: "Ringkasan Dinamika", href: "/dashboard/pengendali-iklim", icon: Layers },
    { id: "enso", label: "ENSO (El Niño / La Niña)", href: "/dashboard/pengendali-iklim/enso", icon: Waves },
    { id: "mjo", label: "MJO & Dinamika Tropis", href: "/dashboard/tropical-dynamics", icon: CloudRain },
    { id: "iod", label: "IOD (Indian Ocean Dipole)", href: "/dashboard/pengendali-iklim/iod", icon: Compass },
  ];

  return (
    <PageHeaderBanner
      gradient={gradient}
      icon={HeaderIcon}
      title={
        <span className="flex items-center gap-2">
          {pathname !== "/dashboard/pengendali-iklim" && (
            <Button variant="ghost" size="icon" asChild className="h-7 w-7 text-white hover:bg-white/10 shrink-0">
              <Link href="/dashboard/pengendali-iklim" title="Kembali ke Indeks Iklim Global">
                <ArrowLeft className="h-4 w-4" />
              </Link>
            </Button>
          )}
          <span className="truncate">{title}</span>
        </span>
      }
      subtitle={subtitle}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {actions}
          {lastUpdated && (
            <div className="px-2.5 py-1 bg-slate-800/80 rounded-lg border border-slate-700/80 text-left shrink-0">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 block leading-none">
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
              <RefreshCw className={cn("h-3.5 w-3.5 text-indigo-400", isRefreshing && "animate-spin")} />
              Perbarui Data
            </Button>
          )}
          <Button size="sm" asChild className="gap-1.5 text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm h-8">
            <Link href="/dashboard/klimatologi">
              <Compass className="h-3.5 w-3.5" /> Analisis Stasiun
            </Link>
          </Button>
        </div>
      }
    >
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = pathname === tab.href;

          return (
            <Link
              key={tab.id}
              href={tab.href}
              className={cn(
                "flex items-center gap-2 px-3 py-1.5 text-xs font-semibold rounded-xl transition-all duration-200 whitespace-nowrap border tracking-tight",
                isActive
                  ? "bg-indigo-600 text-white border-indigo-500 shadow-sm"
                  : "bg-slate-900/70 text-slate-300 border-slate-800/80 hover:bg-slate-800 hover:text-white"
              )}
            >
              <Icon className={cn("h-3.5 w-3.5", isActive ? "text-white" : "text-slate-400")} />
              <span>{tab.label}</span>
            </Link>
          );
        })}
      </div>
    </PageHeaderBanner>
  );
};
