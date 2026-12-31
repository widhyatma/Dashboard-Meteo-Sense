// components/climate-drivers/ENSOCharts.tsx
"use client";

import React, { useMemo } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Waves, TrendingUp, BarChart2 } from "lucide-react";
import dynamic from "next/dynamic";
import { EnsoData } from "@/lib/climate-drivers/types";

import { getEnsoCategory, getEnsoColor } from "@/lib/climate-drivers/climateData";

import { ResponsiveEChart } from "@/components/climate-drivers/ResponsiveEChart";

interface ENSOChartsProps {
  data: EnsoData;
  isDarkMode?: boolean;
}

export const ENSOCharts: React.FC<ENSOChartsProps> = ({ data, isDarkMode = false }) => {
  const textColor = isDarkMode ? "#cbd5e1" : "#475569";
  const gridColor = isDarkMode ? "rgba(71, 85, 105, 0.2)" : "rgba(203, 213, 225, 0.2)";

  // 1. ONI Chart Option
  const oniOption = useMemo(() => {
    const dates = data.historicalOni.map((d) => d.date);
    const values = data.historicalOni.map((d) => d.oni);

    return {
      tooltip: {
        trigger: "axis",
        formatter: (params: any) => {
          const p = params[0];
          const val = p.value;
          const cat = getEnsoCategory(val);
          const color = getEnsoColor(val);

          return `<div class="font-semibold">${p.name}</div>
            <div class="text-xs mt-1">ONI: <span class="font-bold">${val >= 0 ? "+" : ""}${val.toFixed(1)}°C</span></div>
            <div class="text-xs mt-0.5 font-bold" style="color:${color}">${cat}</div>`;
        },
      },
      grid: { left: "3%", right: "4%", top: "12%", bottom: "10%", containLabel: true },
      xAxis: {
        type: "category",
        data: dates,
        axisLabel: { color: textColor },
      },
      yAxis: {
        type: "value",
        name: "ONI (°C)",
        nameTextStyle: { color: textColor },
        axisLabel: { color: textColor },
        splitLine: { lineStyle: { color: gridColor } },
      },
      series: [
        {
          name: "Indeks ONI",
          type: "bar",
          data: values.map((val) => ({
            value: val,
            itemStyle: {
              color: getEnsoColor(val),
            },
          })),
          markLine: {
            silent: true,
            symbol: "none",
            data: [
              {
                yAxis: 1.5,
                lineStyle: { color: "#dc2626", type: "dashed", width: 1.5 },
                label: { formatter: "El Niño Kuat (+1.5)", color: "#dc2626", position: "insideEndTop" },
              },
              {
                yAxis: 0.5,
                lineStyle: { color: "#f97316", type: "dashed", width: 1.5 },
                label: { formatter: "El Niño Lemah (+0.5)", color: "#f97316", position: "insideEndTop" },
              },
              {
                yAxis: -0.5,
                lineStyle: { color: "#0284c7", type: "dashed", width: 1.5 },
                label: { formatter: "La Niña Lemah (-0.5)", color: "#0284c7", position: "insideEndBottom" },
              },
              {
                yAxis: -1.5,
                lineStyle: { color: "#1d4ed8", type: "dashed", width: 1.5 },
                label: { formatter: "La Niña Kuat (-1.5)", color: "#1d4ed8", position: "insideEndBottom" },
              },
              {
                yAxis: 0.0,
                lineStyle: { color: textColor, type: "dotted", width: 1 },
              },
            ],
          },
        },
      ],
    };
  }, [data, textColor, gridColor]);

  // 2. Niño 3.4 SST Anomaly Option
  const nino34Option = useMemo(() => {
    const dates = data.historicalNino34.map((d) => d.date);
    const values = data.historicalNino34.map((d) => d.value);

    return {
      tooltip: {
        trigger: "axis",
        formatter: (params: any) => {
          const p = params[0];
          const val = p.value;
          const cat = getEnsoCategory(val);
          const color = getEnsoColor(val);

          return `<div class="font-semibold">${p.name}</div>
            <div class="text-xs mt-1">Anomali SST Niño 3.4: <span class="font-bold">${val >= 0 ? "+" : ""}${val.toFixed(2)}°C</span></div>
            <div class="text-xs mt-0.5 font-bold" style="color:${color}">${cat}</div>`;
        },
      },
      grid: { left: "3%", right: "4%", top: "12%", bottom: "10%", containLabel: true },
      xAxis: {
        type: "category",
        data: dates,
        axisLabel: { color: textColor },
      },
      yAxis: {
        type: "value",
        name: "Anomali SST (°C)",
        nameTextStyle: { color: textColor },
        axisLabel: { color: textColor },
        splitLine: { lineStyle: { color: gridColor } },
      },
      series: [
        {
          name: "Niño 3.4 Anomaly",
          type: "bar",
          data: values.map((val) => ({
            value: val,
            itemStyle: {
              color: getEnsoColor(val),
            },
          })),
        },
      ],
    };
  }, [data, textColor, gridColor]);

  // 3. SOI Option
  const soiOption = useMemo(() => {
    const dates = data.historicalSoi.map((d) => d.date);
    const values = data.historicalSoi.map((d) => d.value);

    return {
      tooltip: {
        trigger: "axis",
        formatter: (params: any) => {
          const p = params[0];
          const phase = p.value >= 7 ? "Fase positif (mendukung La Niña)" : p.value <= -7 ? "Fase negatif (mendukung El Niño)" : "Netral";
          const phaseColor = p.value >= 7 ? "#2563eb" : p.value <= -7 ? "#dc2626" : "#64748b";
          return `<div class="font-semibold">${p.name}</div>
            <div class="text-xs mt-1">SOI Index: <span class="font-bold">${p.value >= 0 ? "+" : ""}${p.value.toFixed(1)}</span></div>
            <div class="text-xs mt-0.5 font-bold" style="color:${phaseColor}">${phase}</div>`;
        },
      },
      grid: { left: "3%", right: "4%", top: "12%", bottom: "10%", containLabel: true },
      xAxis: {
        type: "category",
        data: dates,
        axisLabel: { color: textColor },
      },
      yAxis: {
        type: "value",
        name: "SOI Index",
        nameTextStyle: { color: textColor },
        axisLabel: { color: textColor },
        splitLine: { lineStyle: { color: gridColor } },
      },
      visualMap: {
        show: false,
        pieces: [
          { gte: 7, color: "#2563eb" },
          { gt: -7, lt: 7, color: "#94a3b8" },
          { lte: -7, color: "#dc2626" },
        ],
      },
      series: [
        {
          name: "SOI",
          type: "bar",
          data: values.map((val) => ({
            value: val,
            itemStyle: {
              color: val >= 7 ? "#2563eb" : val <= -7 ? "#dc2626" : "#94a3b8",
            },
          })),
          markLine: {
            silent: true,
            symbol: "none",
            data: [
              {
                yAxis: 7,
                lineStyle: { color: "#2563eb", type: "dashed", width: 1.5 },
                label: { formatter: "Positif +7", color: "#2563eb", position: "insideEndTop" },
              },
              {
                yAxis: -7,
                lineStyle: { color: "#dc2626", type: "dashed", width: 1.5 },
                label: { formatter: "Negatif -7", color: "#dc2626", position: "insideEndBottom" },
              },
              {
                yAxis: 0,
                lineStyle: { color: textColor, type: "dotted", width: 1 },
              },
            ],
          },
        },
      ],
    };
  }, [data, textColor, gridColor]);

  // 4. Perbandingan 4 Wilayah Niño Option (Niño 1+2, 3, 3.4, 4)
  const ninoRegionsOption = useMemo(() => {
    const dates = data.historicalNino34.map((d) => d.date);
    const map12 = new Map((data.historicalNino12 || []).map((d) => [d.date, d.value]));
    const map3 = new Map((data.historicalNino3 || []).map((d) => [d.date, d.value]));
    const map34 = new Map((data.historicalNino34 || []).map((d) => [d.date, d.value]));
    const map4 = new Map((data.historicalNino4 || []).map((d) => [d.date, d.value]));

    return {
      tooltip: {
        trigger: "axis",
        formatter: (params: any[]) => {
          let html = `<div class="font-semibold mb-1">${params[0]?.name || ""}</div>`;
          params.forEach((p) => {
            const val = p.value;
            const str = val !== null && val !== undefined ? `${val >= 0 ? "+" : ""}${val.toFixed(2)}°C` : "-";
            html += `<div class="text-xs flex items-center justify-between gap-3">
              <span><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${p.color};margin-right:4px;"></span>${p.seriesName}:</span>
              <span class="font-bold">${str}</span>
            </div>`;
          });
          return html;
        },
      },
      legend: {
        data: ["Niño 1+2", "Niño 3", "Niño 3.4", "Niño 4"],
        textStyle: { color: textColor },
        top: "0%",
      },
      grid: { left: "3%", right: "4%", top: "15%", bottom: "10%", containLabel: true },
      xAxis: {
        type: "category",
        data: dates,
        axisLabel: { color: textColor },
      },
      yAxis: {
        type: "value",
        name: "Anomali SST (°C)",
        nameTextStyle: { color: textColor },
        axisLabel: { color: textColor },
        splitLine: { lineStyle: { color: gridColor } },
      },
      series: [
        {
          name: "Niño 1+2",
          type: "line",
          smooth: true,
          showSymbol: true,
          lineStyle: { width: 2.5 },
          color: "#ef4444",
          data: dates.map((d) => map12.get(d) ?? null),
        },
        {
          name: "Niño 3",
          type: "line",
          smooth: true,
          showSymbol: true,
          lineStyle: { width: 2.5 },
          color: "#f97316",
          data: dates.map((d) => map3.get(d) ?? null),
        },
        {
          name: "Niño 3.4",
          type: "line",
          smooth: true,
          showSymbol: true,
          lineStyle: { width: 3 },
          color: "#6366f1",
          data: dates.map((d) => map34.get(d) ?? null),
        },
        {
          name: "Niño 4",
          type: "line",
          smooth: true,
          showSymbol: true,
          lineStyle: { width: 2.5 },
          color: "#06b6d4",
          data: dates.map((d) => map4.get(d) ?? null),
        },
      ],
    };
  }, [data, textColor, gridColor]);

  return (
    <div className="space-y-6">
      {/* 4 Regions Comparison Chart */}
      <Card className="border-none shadow-sm dark:bg-slate-900 bg-white">
        <CardHeader className="pb-3 border-b dark:border-slate-800">
          <CardTitle className="text-base sm:text-lg font-extrabold tracking-tight flex items-center gap-2 text-slate-900 dark:text-slate-100">
            <TrendingUp className="h-5 w-5 text-indigo-500 shrink-0" /> Perbandingan 4 Wilayah Pasifik Niño (Niño 1+2, 3, 3.4, 4)
          </CardTitle>
          <CardDescription className="text-xs text-slate-500 dark:text-slate-400 font-normal">
            Pemantauan anomali SST dari Pasifik Timur (Niño 1+2) hingga Pasifik Tengah-Barat (Niño 4)
          </CardDescription>
        </CardHeader>
        <CardContent className="h-[340px] p-2">
          <ResponsiveEChart
            chartKey={`nino-regions-${isDarkMode}`}
            option={ninoRegionsOption}
          />
        </CardContent>
      </Card>

      {/* ONI Time Series */}
      <Card className="border-none shadow-sm dark:bg-slate-900 bg-white">
        <CardHeader className="pb-3 border-b dark:border-slate-800">
          <CardTitle className="text-base sm:text-lg font-extrabold tracking-tight flex items-center gap-2 text-slate-900 dark:text-slate-100">
            <Waves className="h-5 w-5 text-blue-500 shrink-0" /> Deret Waktu Indeks ONI (Oceanic Niño Index)
          </CardTitle>
          <CardDescription className="text-xs text-slate-500 dark:text-slate-400 font-normal">
            Batas ambang El Niño (+0.5°C) dan La Niña (-0.5°C) berdasarkan rata-rata berjalan 3 bulanan suhu permukaan laut Pasifik 3.4
          </CardDescription>
        </CardHeader>
        <CardContent className="h-[320px] p-2">
          <ResponsiveEChart
            chartKey={`oni-${isDarkMode}`}
            option={oniOption}
          />
        </CardContent>
      </Card>

      {/* Grid for Niño 3.4 and SOI */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Card className="border-none shadow-sm dark:bg-slate-900 bg-white">
          <CardHeader className="pb-3 border-b dark:border-slate-800">
            <CardTitle className="text-base font-extrabold tracking-tight flex items-center gap-2 text-slate-900 dark:text-slate-100">
              <BarChart2 className="h-5 w-5 text-purple-500 shrink-0" /> Anomali Suhu Perairan Niño 3.4
            </CardTitle>
            <CardDescription className="text-xs text-slate-500 dark:text-slate-400 font-normal">
              Suhu permukaan laut kawasan Pasifik Tengah (5°N-5°S, 170°W-120°W)
            </CardDescription>
          </CardHeader>
          <CardContent className="h-[280px] p-2">
            <ResponsiveEChart
              chartKey={`nino34-${isDarkMode}`}
              option={nino34Option}
            />
          </CardContent>
        </Card>

        <Card className="border-none shadow-sm dark:bg-slate-900 bg-white">
          <CardHeader className="pb-3 border-b dark:border-slate-800">
            <CardTitle className="text-base font-extrabold tracking-tight flex items-center gap-2 text-slate-900 dark:text-slate-100">
              <BarChart2 className="h-5 w-5 text-emerald-500 shrink-0" /> Indeks SOI (Southern Oscillation Index)
            </CardTitle>
            <CardDescription className="text-xs text-slate-500 dark:text-slate-400 font-normal">
              Perbedaan tekanan udara permukaan laut antara Tahiti dan Darwin (Australia)
            </CardDescription>
          </CardHeader>
          <CardContent className="h-[280px] p-2">
            <ResponsiveEChart
              chartKey={`soi-${isDarkMode}`}
              option={soiOption}
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
};
