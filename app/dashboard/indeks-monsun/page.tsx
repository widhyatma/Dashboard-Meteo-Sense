// app/dashboard/indeks-monsun/page.tsx
"use client";

import React, { useEffect, useState } from "react";
import useSWR from "swr";
import { Loader2 } from "lucide-react";
import type { MonsoonIndicesResponse, MonsoonModelKey } from "@/app/api/monsoon-indices/route";
import { MonsoonIndicesHeader } from "@/components/indeks-monsun/MonsoonIndicesHeader";
import { MonsoonIndicesSummaryCards } from "@/components/indeks-monsun/MonsoonIndicesSummaryCards";
import { MonsoonIndicesCharts } from "@/components/indeks-monsun/MonsoonIndicesCharts";
import { ItczTrackerSection } from "@/components/indeks-monsun/ItczTrackerSection";
import { MonsoonScientificGuide } from "@/components/indeks-monsun/MonsoonScientificGuide";

type MonsoonApiResult = MonsoonIndicesResponse & {
  error?: string;
  details?: string;
};

const fetcher = async (url: string): Promise<MonsoonApiResult> => {
  const res = await fetch(url);
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(json?.details || json?.error || `HTTP ${res.status}`);
  }
  return json as MonsoonApiResult;
};

export default function IndeksMonsunPage() {
  const [selectedModel, setSelectedModel] = useState<MonsoonModelKey>("ecmwf_ifs025");
  const [refreshKey, setRefreshKey] = useState<number>(0);
  const [isDarkMode, setIsDarkMode] = useState(false);

  useEffect(() => {
    const checkDarkMode = () => {
      setIsDarkMode(document.documentElement.classList.contains("dark"));
    };
    checkDarkMode();
    const observer = new MutationObserver(checkDarkMode);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => observer.disconnect();
  }, []);

  const apiUrl = `/api/monsoon-indices?model=${selectedModel}${refreshKey ? `&_t=${refreshKey}` : ""}`;
  const { data, error, isLoading, isValidating } = useSWR<MonsoonApiResult>(
    apiUrl,
    fetcher,
    {
      revalidateOnFocus: false,
      dedupingInterval: 60000,
      keepPreviousData: true,
    }
  );

  const handleModelChange = (model: MonsoonModelKey) => {
    setSelectedModel(model);
    setRefreshKey(0);
  };

  const handleRefresh = () => {
    setRefreshKey(Date.now());
  };

  const errorMessage = error?.message || data?.error;

  return (
    <div className="space-y-6 pb-12">
      {/* Unified Single Header Banner */}
      <MonsoonIndicesHeader
        onRefresh={handleRefresh}
        isRefreshing={isLoading || isValidating}
        lastUpdated={data?.lastUpdated}
        referenceDate={data?.referenceDate}
        selectedModel={selectedModel}
        onModelChange={handleModelChange}
      />

      {isLoading && !data ? (
        <div className="flex flex-col items-center justify-center min-h-[350px] gap-3 bg-white dark:bg-slate-900 rounded-2xl p-8 border dark:border-slate-800">
          <Loader2 className="h-8 w-8 animate-spin text-teal-500" />
          <p className="text-sm text-slate-500 font-medium animate-pulse">
            Memuat data 11 indeks monsun &amp; sirkulasi regional...
          </p>
        </div>
      ) : errorMessage ? (
        <div className="p-6 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 rounded-2xl border border-rose-200 dark:border-rose-900">
          <p className="font-bold text-sm">Gagal memuat data:</p>
          <p className="text-xs mt-1">{errorMessage}</p>
        </div>
      ) : (
        <>
          {/* Ringkasan Operasional & 11 Kartu Indeks Monsun */}
          {data?.current && <MonsoonIndicesSummaryCards current={data.current} />}

          {/* Visualisasi Deret Waktu & Rantai Sirkulasi Monsun */}
          {data?.timeSeries && (
            <MonsoonIndicesCharts
              timeSeries={data.timeSeries}
              indonesiaSummary={data.current?.indonesiaSummary}
              isDarkMode={isDarkMode}
              dataSource={data.dataSource}
              pastDays={data.pastDays}
              forecastDays={data.forecastDays}
            />
          )}

          {/* ITCZ (Intertropical Convergence Zone) Tracker & Seasonal Migration Section */}
          <ItczTrackerSection isDarkMode={isDarkMode} />

          {/* Panduan Ilmiah 11 Indeks Monsun */}
          <div className="pt-2">
            <MonsoonScientificGuide />
          </div>
        </>
      )}
    </div>
  );
}