// app/dashboard/agromet/page.tsx
"use client";

import React, { useState, useEffect, useMemo, Suspense } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import useSWR from "swr";
import {
  RefreshCw,
  ThermometerSun,
  Droplets,
  Wind,
  Sprout,
  CloudRain,
  Sun,
  Thermometer,
  MapPin,
  AlertTriangle,
  Info,
  Gauge,
  Activity,
  Waves,
  Sparkles,
  Cloud,
  Layers,
  Calendar,
  CalendarDays,
  Loader2,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { PageHeaderBanner } from "@/components/ui/PageHeaderBanner";
import { fetchAllDevices } from "@/lib/FetchingDevice";
import { filterPhysicalDevices } from "@/lib/nodeRole";
import {
  getStoredActiveSensorId,
  setStoredActiveSensorId,
  resolveActiveSensor,
} from "@/lib/activeSensorStorage";
import ReactECharts from "echarts-for-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import Link from "next/link";
import { MonsoonAgrometSection } from "@/components/agromet/MonsoonAgrometSection";
import { EnsembleAgrometSection } from "@/components/agromet/EnsembleAgrometSection";
import dynamic from "next/dynamic";
import "leaflet/dist/leaflet.css";

// Dynamic imports for Leaflet to avoid SSR issues
const MapContainer = dynamic(() => import("react-leaflet").then((m) => m.MapContainer), { ssr: false });
const TileLayer = dynamic(() => import("react-leaflet").then((m) => m.TileLayer), { ssr: false });
const Marker = dynamic(() => import("react-leaflet").then((m) => m.Marker), { ssr: false });
const Popup = dynamic(() => import("react-leaflet").then((m) => m.Popup), { ssr: false });

// Setup Leaflet default icon
if (typeof window !== "undefined") {
  import("leaflet").then((L) => {
    delete (L.Icon.Default.prototype as any)._getIconUrl;
    L.Icon.Default.mergeOptions({
      iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
      iconRetinaUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",
      shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
    });
  });
}

const fetcher = (url: string) => fetch(url).then((res) => res.json());

interface SensorOption {
  label: string;
  value: string;
  lat: number;
  lng: number;
}

function AgrometSkeleton() {
  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-2">
            <Skeleton className="h-6 w-48" />
            <Skeleton className="h-4 w-80 max-w-full" />
          </div>
          <div className="flex gap-2">
            <Skeleton className="h-8 w-48" />
            <Skeleton className="h-8 w-24" />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 min-[380px]:grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5">
        {Array.from({ length: 10 }).map((_, idx) => (
          <div
            key={idx}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-6 w-6 rounded-md" />
            </div>
            <Skeleton className="h-7 w-20" />
            <Skeleton className="h-5 w-24 rounded-full" />
          </div>
        ))}
      </div>
    </div>
  );
}

function AgrometPageContent() {
  const { user } = useAuth();
  const searchParams = useSearchParams();
  const router = useRouter();
  const tabParam = searchParams.get("tab");

  // Jika terdapat query tab=musim, arahkan langsung ke Sistem Informasi Geografis (SIG)
  useEffect(() => {
    if (tabParam === "musim") {
      router.replace("/dashboard/peta?tab=musim");
    }
  }, [tabParam, router]);

  const [sensorOptions, setSensorOptions] = useState<SensorOption[]>([]);
  const [selectedSensor, setSelectedSensor] = useState<SensorOption | null>(null);
  const [isDarkMode, setIsDarkMode] = useState(false);

  useEffect(() => {
    const checkDarkMode = () => {
      setIsDarkMode(document.documentElement.classList.contains("dark"));
    };
    checkDarkMode();
    window.addEventListener("resize", checkDarkMode);
    const observer = new MutationObserver(checkDarkMode);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => {
      window.removeEventListener("resize", checkDarkMode);
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    if (user?.uid) {
      const loadUserDevices = async () => {
        try {
          const devices = filterPhysicalDevices(await fetchAllDevices(user.uid));
          const options = devices
            .filter((device) => device.authToken && device.coordinates)
            .map((device) => ({
              label: device.name,
              value: device.authToken!,
              lat: device.coordinates?.lat || -6.2,
              lng: device.coordinates?.lng || 106.8,
            }));
          setSensorOptions(options);
          if (options.length > 0) {
            const chosen = resolveActiveSensor(options);
            setSelectedSensor(chosen);
            if (chosen) {
              setStoredActiveSensorId(chosen.value, { label: chosen.label });
            }
          }
        } catch (err) {
          console.error("Gagal memuat daftar perangkat.", err);
        }
      };
      loadUserDevices();
    }
  }, [user]);

  const [refreshKey, setRefreshKey] = useState<number>(0);

  const apiUrl = selectedSensor
    ? `/api/weather/agromet?lat=${selectedSensor.lat}&lon=${selectedSensor.lng}${refreshKey ? `&_t=${refreshKey}` : ""}`
    : null;
  const { data, error, isLoading, mutate } = useSWR(apiUrl, fetcher, {
    refreshInterval: 300000,
    dedupingInterval: 0,
  });

  const handleRefresh = () => {
    setRefreshKey(Date.now());
    mutate();
  };

  const getCardinalDirection = (deg: number) => {
    const directions = ["U", "TL", "T", "TG", "S", "BD", "B", "BL"];
    return directions[Math.round(deg / 45) % 8];
  };

  const formatNum = (val: unknown, digits = 1): string => {
    const n = Number(val);
    return Number.isFinite(n) ? n.toFixed(digits) : "-";
  };

  const current = data?.current || {};
  const daily = data?.daily || {};
  const hourly = data?.hourly || {};

  // Meteorological & Agrometeorological Parameters
  const temp = current.temperature_2m ?? 0;
  const tempMin = daily.temperature_2m_min?.[0] ?? "-";
  const tempMax = daily.temperature_2m_max?.[0] ?? "-";
  const apparentTemp = current.apparent_temperature ?? temp;

  const rh = current.relative_humidity_2m ?? 0;
  const dewPoint = current.dew_point_2m ?? (temp - (100 - rh) / 5);
  const dewPointDepression = Math.max(0, Number((temp - dewPoint).toFixed(1)));
  const dewPointCondition = dewPointDepression <= 1.5
    ? { label: "Embun Pekat", className: "bg-teal-100 text-teal-800 border-teal-300 dark:bg-teal-950/60 dark:text-teal-200 dark:border-teal-800" }
    : dewPointDepression <= 3
      ? { label: "Sangat Lembap", className: "bg-cyan-100 text-cyan-800 border-cyan-300 dark:bg-cyan-950/60 dark:text-cyan-200 dark:border-cyan-800" }
      : dewPointDepression <= 6
        ? { label: "Lembap", className: "bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-950/60 dark:text-sky-200 dark:border-sky-800" }
        : dewPointDepression <= 10
          ? { label: "Sedang", className: "bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700" }
          : { label: "Kering", className: "bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-800" };

  const surfacePressure = current.surface_pressure ?? 1012;
  const vpd = current.vapour_pressure_deficit ?? Number((0.61078 * Math.exp((17.27 * temp) / (temp + 237.3)) * (1 - rh / 100)).toFixed(2));

  const rainToday = daily.precipitation_sum?.[0] || 0;
  const rain7d = daily.precipitation_sum?.slice(0, 7).reduce((a: number, b: number) => a + b, 0) || 0;

  const solarCurrent = current.shortwave_radiation ?? 0;
  const solarDaily = daily.shortwave_radiation_sum?.[0] ?? 0;
  const cloudCover = current.cloud_cover ?? 0;
  const uvIndex = daily.uv_index_max?.[0] ?? "-";

  const windSpeed = current.wind_speed_10m ? (current.wind_speed_10m / 3.6).toFixed(1) : "0.0";
  const windDir = current.wind_direction_10m ?? 0;

  // Soil & Water Balance Data
  const soilMoistureSurface = hourly.soil_moisture_0_to_1cm?.[0] ? hourly.soil_moisture_0_to_1cm[0] * 100 : 0;
  const soilMoistureRoot = hourly.soil_moisture_9_to_27cm?.[0] ? hourly.soil_moisture_9_to_27cm[0] * 100 : 0;
  const soilTempSurface = hourly.soil_temperature_0cm?.[0] || 0;
  const soilTempRoot = hourly.soil_temperature_18cm?.[0] || 0;

  const et0Today = daily.et0_fao_evapotranspiration_sum?.[0] || 0;
  const waterDeficit = rainToday - et0Today;

  // Agricultural Stress Indicators
  const isHeatStress = temp > 35 && rh < 40;
  const isDroughtRisk = soilMoistureRoot < 15 && rain7d < 10;
  const isDiseaseRisk = rh > 85 && temp > 20 && temp < 30 && (rainToday > 0 || dewPointDepression <= 1.5);
  const isVpdStress = vpd > 2.0;

  // Chart Colors
  const textColor = isDarkMode ? "#cbd5e1" : "#475569";
  const gridColor = isDarkMode ? "rgba(71, 85, 105, 0.2)" : "rgba(203, 213, 225, 0.2)";

  // Water Balance Option (Dynamic scale)
  const waterBalanceOption = useMemo(
    () => ({
      backgroundColor: "transparent",
      tooltip: {
        trigger: "axis",
        valueFormatter: (val: any) => (val !== undefined && val !== null ? `${Number(val).toFixed(1)} mm` : "-"),
      },
      legend: { data: ["Curah Hujan", "Evapotranspirasi (ET0)"], textStyle: { color: textColor } },
      grid: { left: "4%", right: "4%", bottom: "10%", containLabel: true },
      xAxis: { type: "category", data: daily.time?.slice(0, 7), axisLabel: { color: textColor } },
      yAxis: {
        type: "value",
        name: "mm",
        scale: true,
        axisLabel: { color: textColor },
        splitLine: { lineStyle: { color: gridColor } },
      },
      series: [
        { name: "Curah Hujan", type: "bar", data: daily.precipitation_sum?.slice(0, 7), itemStyle: { color: "#3b82f6" } },
        { name: "Evapotranspirasi (ET0)", type: "line", data: daily.et0_fao_evapotranspiration_sum?.slice(0, 7), itemStyle: { color: "#f59e0b" }, smooth: true },
      ],
    }),
    [daily, textColor, gridColor]
  );

  // Soil Moisture Option (Dynamic scale, not starting at 0)
  const soilMoistureOption = useMemo(
    () => ({
      backgroundColor: "transparent",
      tooltip: { trigger: "axis" },
      legend: { data: ["Permukaan (0-1cm)", "Zona Akar (9-27cm)"], textStyle: { color: textColor } },
      grid: { left: "4%", right: "4%", bottom: "10%", containLabel: true },
      xAxis: { type: "category", data: hourly.time?.slice(0, 24).map((t: string) => t.substring(11, 16)), axisLabel: { color: textColor } },
      yAxis: {
        type: "value",
        name: "%",
        scale: true,
        axisLabel: { color: textColor },
        splitLine: { lineStyle: { color: gridColor } },
      },
      series: [
        { name: "Permukaan (0-1cm)", type: "line", data: hourly.soil_moisture_0_to_1cm?.slice(0, 24).map((v: number) => Number((v * 100).toFixed(1))), itemStyle: { color: "#8b5cf6" }, smooth: true },
        { name: "Zona Akar (9-27cm)", type: "line", data: hourly.soil_moisture_9_to_27cm?.slice(0, 24).map((v: number) => Number((v * 100).toFixed(1))), itemStyle: { color: "#10b981" }, smooth: true },
      ],
    }),
    [hourly, textColor, gridColor]
  );

  // Solar Radiation Option (Dynamic scale)
  const solarOption = useMemo(
    () => ({
      backgroundColor: "transparent",
      tooltip: { trigger: "axis" },
      grid: { left: "4%", right: "4%", bottom: "10%", containLabel: true },
      xAxis: { type: "category", data: hourly.time?.slice(0, 24).map((t: string) => t.substring(11, 16)), axisLabel: { color: textColor } },
      yAxis: {
        type: "value",
        name: "W/m²",
        scale: true,
        axisLabel: { color: textColor },
        splitLine: { lineStyle: { color: gridColor } },
      },
      series: [
        { name: "Radiasi Surya", type: "line", areaStyle: { opacity: 0.3 }, data: hourly.shortwave_radiation?.slice(0, 24), itemStyle: { color: "#fcd34d" }, smooth: true },
      ],
    }),
    [hourly, textColor, gridColor]
  );

  return (
    <div className="space-y-5 pb-16">
      {/* Main Agromet Content */}
      <div className="space-y-6">
          {sensorOptions.length === 0 ? (
            <AgrometSkeleton />
          ) : (
            <>
              {/* 1. Unified Header Banner & Location Selector */}
              <PageHeaderBanner
                gradient="emerald"
                icon={Sprout}
                title="Agrometeorologi"
                subtitle="Pemantauan cuaca mikro pertanian, profil tanah, neraca air, dan prediksi ansambel lahan."
                actions={
                  <div className="flex flex-wrap items-center gap-2">
                    <Select
                      value={selectedSensor?.value}
                      onValueChange={(val) => {
                        const sensor = sensorOptions.find((s) => s.value === val);
                        if (sensor) {
                          setSelectedSensor(sensor);
                          setStoredActiveSensorId(sensor.value, { label: sensor.label });
                        }
                      }}
                    >
                      <SelectTrigger className="w-[200px] sm:w-[220px] bg-slate-900/80 border-slate-700 text-white text-xs h-8">
                        <MapPin className="w-3.5 h-3.5 mr-1 text-emerald-400 shrink-0" />
                        <SelectValue placeholder="Pilih Lokasi Lahan" />
                      </SelectTrigger>
                      <SelectContent>
                        {sensorOptions.map((option) => (
                          <SelectItem key={option.value} value={option.value} className="text-xs">
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>

                    {selectedSensor && (
                      <div className="hidden sm:flex items-center px-2.5 h-8 rounded-lg bg-slate-800/80 border border-slate-700/80 text-[11px] font-mono text-emerald-200">
                        {selectedSensor.lat.toFixed(3)}°, {selectedSensor.lng.toFixed(3)}°
                      </div>
                    )}

                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8 gap-1.5 text-xs font-semibold text-white bg-slate-800/90 hover:bg-slate-700 border-slate-700 shadow-sm"
                      onClick={handleRefresh}
                      disabled={isLoading}
                    >
                      <RefreshCw className={`h-3.5 w-3.5 text-emerald-400 ${isLoading ? "animate-spin" : ""}`} />
                      <span>Perbarui</span>
                    </Button>
                  </div>
                }
              />

      {isLoading && !data ? (
        <div className="grid grid-cols-1 min-[380px]:grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5">
          {Array.from({ length: 10 }).map((_, idx) => (
            <div
              key={idx}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <Skeleton className="h-3.5 w-24" />
                <Skeleton className="h-6 w-6 rounded-md" />
              </div>
              <Skeleton className="h-7 w-20" />
              <Skeleton className="h-5 w-24 rounded-full" />
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="p-4 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 rounded-xl border border-rose-200 dark:border-rose-900 text-sm">
          Gagal memuat data agrometeorologi. Silakan periksa koneksi atau klik tombol perbarui.
        </div>
      ) : (
        <>
          {/* 2. Structured 10-Variable Agrometeorology Metrics Grid */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="p-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400">
                  <Activity className="h-4 w-4" />
                </span>
                <h2 className="text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100">
                  Parameter Cuaca Mikro &amp; Dinamika Tanaman
                </h2>
              </div>
              <span className="text-xs text-slate-500 dark:text-slate-400">Pembaruan: Real-Time</span>
            </div>

            <div className="grid grid-cols-1 min-[380px]:grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5">
              {/* 1. Suhu Udara */}
              <Card className="rounded-xl border border-slate-200 border-t-2 border-t-rose-500 dark:border-slate-800 dark:border-t-rose-500 bg-gradient-to-b from-rose-50/35 to-white dark:from-rose-950/15 dark:to-slate-900 shadow-2xs">
                <CardContent className="p-4 flex flex-col justify-between h-full space-y-2.5">
                  <div className="flex justify-between items-start gap-2">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Suhu Udara (2m)</span>
                    <span className="p-1.5 rounded-lg bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400 shrink-0">
                      <ThermometerSun className="h-4 w-4" />
                    </span>
                  </div>
                  <div>
                    <span className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums">
                      {formatNum(temp, 1)}°C
                    </span>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                      Min {formatNum(tempMin, 1)}° · Maks {formatNum(tempMax, 1)}°
                    </div>
                  </div>
                  <Badge variant="outline" className="text-[11px] w-fit font-normal text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 bg-white/70 dark:bg-slate-900/60">
                    Terasa {formatNum(apparentTemp, 1)}°C
                  </Badge>
                </CardContent>
              </Card>

              {/* 2. Titik Embun (Dew Point) */}
              <Card className="rounded-xl border border-slate-200 border-t-2 border-t-teal-500 dark:border-slate-800 dark:border-t-teal-500 bg-gradient-to-b from-teal-50/35 to-white dark:from-teal-950/15 dark:to-slate-900 shadow-2xs">
                <CardContent className="p-4 flex flex-col justify-between h-full space-y-2.5">
                  <div className="flex justify-between items-start gap-2">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Titik Embun (Td)</span>
                    <span className="p-1.5 rounded-lg bg-teal-50 text-teal-600 dark:bg-teal-950/60 dark:text-teal-400 shrink-0">
                      <Droplets className="h-4 w-4" />
                    </span>
                  </div>
                  <div>
                    <span className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums">
                      {dewPoint.toFixed(1)}°C
                    </span>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                      Depresi T-Td: {dewPointDepression}°C
                    </div>
                  </div>
                  <Badge
                    variant="outline"
                    className={`text-[11px] w-fit font-medium ${dewPointCondition.className}`}
                  >
                    {dewPointCondition.label}
                  </Badge>
                </CardContent>
              </Card>

              {/* 3. Tekanan Udara Permukaan */}
              <Card className="rounded-xl border border-slate-200 border-t-2 border-t-indigo-500 dark:border-slate-800 dark:border-t-indigo-500 bg-gradient-to-b from-indigo-50/35 to-white dark:from-indigo-950/15 dark:to-slate-900 shadow-2xs">
                <CardContent className="p-4 flex flex-col justify-between h-full space-y-2.5">
                  <div className="flex justify-between items-start gap-2">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Tekanan Barometrik</span>
                    <span className="p-1.5 rounded-lg bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400 shrink-0">
                      <Gauge className="h-4 w-4" />
                    </span>
                  </div>
                  <div>
                    <span className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums">
                      {surfacePressure.toFixed(0)} <span className="text-xs font-normal text-slate-500 dark:text-slate-400">hPa</span>
                    </span>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      Tingkat Permukaan Lahan
                    </div>
                  </div>
                  <Badge
                    variant="outline"
                    className={`text-[11px] w-fit font-medium ${
                      surfacePressure < 1008
                        ? "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800"
                        : "text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 bg-white/70 dark:bg-slate-900/60"
                    }`}
                  >
                    {surfacePressure < 1008 ? "Sistem Rendah" : "Stabil Normal"}
                  </Badge>
                </CardContent>
              </Card>

              {/* 4. Kelembapan Relatif (RH) */}
              <Card className="rounded-xl border border-slate-200 border-t-2 border-t-blue-500 dark:border-slate-800 dark:border-t-blue-500 bg-gradient-to-b from-blue-50/35 to-white dark:from-blue-950/15 dark:to-slate-900 shadow-2xs">
                <CardContent className="p-4 flex flex-col justify-between h-full space-y-2.5">
                  <div className="flex justify-between items-start gap-2">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Kelembapan Udara</span>
                    <span className="p-1.5 rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400 shrink-0">
                      <Waves className="h-4 w-4" />
                    </span>
                  </div>
                  <div>
                    <span className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums">
                      {Math.round(rh)}%
                    </span>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      Kondisi Kanopi Lahan
                    </div>
                  </div>
                  <Badge variant="outline" className="text-[11px] w-fit font-normal text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 bg-white/70 dark:bg-slate-900/60">
                    {rh > 85 ? "Sangat Lembap" : rh < 50 ? "Kering" : "Optimal"}
                  </Badge>
                </CardContent>
              </Card>

              {/* 5. Defisit Tekanan Uap (VPD) */}
              <Card className="rounded-xl border border-slate-200 border-t-2 border-t-emerald-500 dark:border-slate-800 dark:border-t-emerald-500 bg-gradient-to-b from-emerald-50/35 to-white dark:from-emerald-950/15 dark:to-slate-900 shadow-2xs">
                <CardContent className="p-4 flex flex-col justify-between h-full space-y-2.5">
                  <div className="flex justify-between items-start gap-2">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Defisit Uap (VPD)</span>
                    <span className="p-1.5 rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400 shrink-0">
                      <Sprout className="h-4 w-4" />
                    </span>
                  </div>
                  <div>
                    <span className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums">
                      {formatNum(vpd, 2)} <span className="text-xs font-normal text-slate-500 dark:text-slate-400">kPa</span>
                    </span>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      Transpirasi Stomata
                    </div>
                  </div>
                  <Badge
                    variant="outline"
                    className={`text-[11px] w-fit font-medium ${
                      vpd >= 0.8 && vpd <= 1.5
                        ? "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800"
                        : vpd > 1.5
                        ? "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800"
                        : "bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800"
                    }`}
                  >
                    {vpd >= 0.8 && vpd <= 1.5 ? "Transpirasi Ideal" : vpd > 1.5 ? "Stres Transpirasi" : "Transpirasi Rendah"}
                  </Badge>
                </CardContent>
              </Card>

              {/* 6. Curah Hujan */}
              <Card className="rounded-xl border border-slate-200 border-t-2 border-t-cyan-500 dark:border-slate-800 dark:border-t-cyan-500 bg-gradient-to-b from-cyan-50/35 to-white dark:from-cyan-950/15 dark:to-slate-900 shadow-2xs">
                <CardContent className="p-4 flex flex-col justify-between h-full space-y-2.5">
                  <div className="flex justify-between items-start gap-2">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Curah Hujan Hari Ini</span>
                    <span className="p-1.5 rounded-lg bg-cyan-50 text-cyan-600 dark:bg-cyan-950/60 dark:text-cyan-400 shrink-0">
                      <CloudRain className="h-4 w-4" />
                    </span>
                  </div>
                  <div>
                    <span className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums">
                      {formatNum(rainToday, 1)} <span className="text-xs font-normal text-slate-500 dark:text-slate-400">mm</span>
                    </span>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                      Akumulasi 7 Hari: {rain7d.toFixed(1)} mm
                    </div>
                  </div>
                  <Badge variant="outline" className="text-[11px] w-fit font-normal text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 bg-white/70 dark:bg-slate-900/60">
                    {rainToday > 20 ? "Hujan Lebat" : rainToday > 5 ? "Hujan Sedang" : "Nihil / Ringan"}
                  </Badge>
                </CardContent>
              </Card>

              {/* 7. Evapotranspirasi (ET0) */}
              <Card className="rounded-xl border border-slate-200 border-t-2 border-t-orange-500 dark:border-slate-800 dark:border-t-orange-500 bg-gradient-to-b from-orange-50/35 to-white dark:from-orange-950/15 dark:to-slate-900 shadow-2xs">
                <CardContent className="p-4 flex flex-col justify-between h-full space-y-2.5">
                  <div className="flex justify-between items-start gap-2">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Evapotranspirasi (ET0)</span>
                    <span className="p-1.5 rounded-lg bg-orange-50 text-orange-600 dark:bg-orange-950/60 dark:text-orange-400 shrink-0">
                      <Sun className="h-4 w-4" />
                    </span>
                  </div>
                  <div>
                    <span className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums">
                      {et0Today.toFixed(1)} <span className="text-xs font-normal text-slate-500 dark:text-slate-400">mm</span>
                    </span>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      FAO Penman-Monteith
                    </div>
                  </div>
                  <Badge
                    variant="outline"
                    className={`text-[11px] w-fit font-medium tabular-nums ${
                      waterDeficit >= 0
                        ? "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800"
                        : "bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800"
                    }`}
                  >
                    {waterDeficit >= 0 ? `Surplus +${waterDeficit.toFixed(1)} mm` : `Defisit ${waterDeficit.toFixed(1)} mm`}
                  </Badge>
                </CardContent>
              </Card>

              {/* 8. Radiasi Matahari */}
              <Card className="rounded-xl border border-slate-200 border-t-2 border-t-amber-500 dark:border-slate-800 dark:border-t-amber-500 bg-gradient-to-b from-amber-50/35 to-white dark:from-amber-950/15 dark:to-slate-900 shadow-2xs">
                <CardContent className="p-4 flex flex-col justify-between h-full space-y-2.5">
                  <div className="flex justify-between items-start gap-2">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Radiasi Surya</span>
                    <span className="p-1.5 rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400 shrink-0">
                      <Sun className="h-4 w-4" />
                    </span>
                  </div>
                  <div>
                    <span className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums">
                      {Math.round(solarCurrent)} <span className="text-xs font-normal text-slate-500 dark:text-slate-400">W/m²</span>
                    </span>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                      Total Harian: {formatNum(solarDaily, 1)} MJ/m²
                    </div>
                  </div>
                  <Badge variant="outline" className="text-[11px] w-fit font-normal text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 bg-white/70 dark:bg-slate-900/60">
                    Fotosintesis Aktif
                  </Badge>
                </CardContent>
              </Card>

              {/* 9. Angin Permukaan (10m) */}
              <Card className="rounded-xl border border-slate-200 border-t-2 border-t-violet-500 dark:border-slate-800 dark:border-t-violet-500 bg-gradient-to-b from-violet-50/35 to-white dark:from-violet-950/15 dark:to-slate-900 shadow-2xs">
                <CardContent className="p-4 flex flex-col justify-between h-full space-y-2.5">
                  <div className="flex justify-between items-start gap-2">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Angin (10m)</span>
                    <span className="p-1.5 rounded-lg bg-violet-50 text-violet-600 dark:bg-violet-950/60 dark:text-violet-400 shrink-0">
                      <Wind className="h-4 w-4" />
                    </span>
                  </div>
                  <div>
                    <span className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums">
                      {windSpeed} <span className="text-xs font-normal text-slate-500 dark:text-slate-400">m/s</span>
                    </span>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                      Arah: {Math.round(windDir)}° ({getCardinalDirection(windDir)})
                    </div>
                  </div>
                  <Badge variant="outline" className="text-[11px] w-fit font-normal text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 bg-white/70 dark:bg-slate-900/60">
                    {Number(windSpeed) > 5 ? "Angin Kencang" : "Angin Tenang"}
                  </Badge>
                </CardContent>
              </Card>

              {/* 10. Tutupan Awan & UV */}
              <Card className="rounded-xl border border-slate-200 border-t-2 border-t-sky-500 dark:border-slate-800 dark:border-t-sky-500 bg-gradient-to-b from-sky-50/35 to-white dark:from-sky-950/15 dark:to-slate-900 shadow-2xs">
                <CardContent className="p-4 flex flex-col justify-between h-full space-y-2.5">
                  <div className="flex justify-between items-start gap-2">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Tutupan Awan &amp; UV</span>
                    <span className="p-1.5 rounded-lg bg-sky-50 text-sky-600 dark:bg-sky-950/60 dark:text-sky-400 shrink-0">
                      <Cloud className="h-4 w-4" />
                    </span>
                  </div>
                  <div>
                    <span className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums">
                      {Math.round(cloudCover)}%
                    </span>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                      Indeks UV Maks: {formatNum(uvIndex, 1)}
                    </div>
                  </div>
                  <Badge variant="outline" className="text-[11px] w-fit font-normal text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 bg-white/70 dark:bg-slate-900/60">
                    {cloudCover > 75 ? "Mendung Tebal" : cloudCover > 30 ? "Sebagian Berawan" : "Cerah Terbuka"}
                  </Badge>
                </CardContent>
              </Card>
            </div>
          </div>

          {/* 3. 50-Member Ensemble Prediction Suite (Temperature, Dew Point, Surface Pressure) */}
          {selectedSensor && (
            <EnsembleAgrometSection
              lat={selectedSensor.lat}
              lon={selectedSensor.lng}
              isDarkMode={isDarkMode}
            />
          )}

          {/* 4. Soil Profile & Water Balance Analysis */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* 4A. Soil & Agricultural Risk Status (Left Column) */}
            <div className="lg:col-span-1 space-y-6">
              <Card className="rounded-xl border border-slate-200 border-t-2 border-t-emerald-500 dark:border-slate-800 dark:border-t-emerald-500 bg-white dark:bg-slate-900 shadow-2xs overflow-hidden">
                <CardHeader className="pb-3 bg-emerald-50/35 dark:bg-emerald-950/15 border-b border-slate-100 dark:border-slate-800">
                  <CardTitle className="text-base font-semibold flex items-center gap-2 text-slate-900 dark:text-slate-100">
                    <span className="p-1.5 rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400">
                      <Sprout className="h-4 w-4" />
                    </span>
                    Profil Lapisan Tanah
                  </CardTitle>
                  <CardDescription className="text-xs text-slate-500 dark:text-slate-400">
                    Monitoring kelembapan &amp; suhu perakaran tanah
                  </CardDescription>
                </CardHeader>
                <CardContent className="p-4 space-y-4">
                  {/* Lapisan Permukaan 0-1cm */}
                  <div className="space-y-2.5 p-3 rounded-lg bg-sky-50/40 dark:bg-sky-950/15 border border-sky-200/70 dark:border-sky-900/40">
                    <span className="text-xs font-semibold text-sky-900 dark:text-sky-200 block">
                      Lapisan Permukaan (0–1 cm)
                    </span>
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1">
                          <Droplets className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" /> Kelembapan
                        </span>
                        <span className="font-semibold tabular-nums text-slate-900 dark:text-slate-100">{soilMoistureSurface.toFixed(1)}%</span>
                      </div>
                      <Progress value={soilMoistureSurface} className="h-2 bg-slate-200 dark:bg-slate-700 [&>div]:bg-sky-500" />
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1">
                          <Thermometer className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400" /> Suhu Tanah
                        </span>
                        <span className="font-semibold tabular-nums text-slate-900 dark:text-slate-100">{soilTempSurface.toFixed(1)}°C</span>
                      </div>
                      <Progress
                        value={Math.min(Math.max((soilTempSurface / 50) * 100, 0), 100)}
                        className="h-2 bg-slate-200 dark:bg-slate-700 [&>div]:bg-rose-500"
                      />
                    </div>
                  </div>

                  {/* Lapisan Zona Akar 9-27cm */}
                  <div className="space-y-2.5 p-3 rounded-lg bg-emerald-50/40 dark:bg-emerald-950/15 border border-emerald-200/70 dark:border-emerald-900/40">
                    <span className="text-xs font-semibold text-emerald-900 dark:text-emerald-200 block">
                      Zona Perakaran Aktif (9–27 cm)
                    </span>
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1">
                          <Droplets className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" /> Kelembapan Akar
                        </span>
                        <span className="font-semibold tabular-nums text-slate-900 dark:text-slate-100">{soilMoistureRoot.toFixed(1)}%</span>
                      </div>
                      <Progress value={soilMoistureRoot} className="h-2 bg-slate-200 dark:bg-slate-700 [&>div]:bg-emerald-500" />
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1">
                          <Thermometer className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" /> Suhu Zona Akar
                        </span>
                        <span className="font-semibold tabular-nums text-slate-900 dark:text-slate-100">{soilTempRoot.toFixed(1)}°C</span>
                      </div>
                      <Progress
                        value={Math.min(Math.max((soilTempRoot / 50) * 100, 0), 100)}
                        className="h-2 bg-slate-200 dark:bg-slate-700 [&>div]:bg-amber-500"
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Indikator Risiko Pertanian */}
              <Card className="rounded-xl border border-slate-200 border-t-2 border-t-amber-500 dark:border-slate-800 dark:border-t-amber-500 bg-white dark:bg-slate-900 shadow-2xs overflow-hidden">
                <CardHeader className="pb-3 bg-amber-50/35 dark:bg-amber-950/15 border-b border-slate-100 dark:border-slate-800">
                  <CardTitle className="text-base font-semibold flex items-center gap-2 text-slate-900 dark:text-slate-100">
                    <span className="p-1.5 rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400">
                      <AlertTriangle className="h-4 w-4" />
                    </span>
                    Deteksi Risiko Iklim Mikro
                  </CardTitle>
                </CardHeader>
                <CardContent className="p-4 space-y-2.5">
                  <div className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50/80 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Stres Panas (Heat Stress)</span>
                    <Badge
                      variant="outline"
                      className={`text-[11px] font-medium ${
                        isHeatStress
                          ? "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800"
                          : "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800"
                      }`}
                    >
                      {isHeatStress ? "Risiko Tinggi" : "Aman"}
                    </Badge>
                  </div>

                  <div className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50/80 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Risiko Kekeringan Perakaran</span>
                    <Badge
                      variant="outline"
                      className={`text-[11px] font-medium ${
                        isDroughtRisk
                          ? "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800"
                          : "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800"
                      }`}
                    >
                      {isDroughtRisk ? "Kering" : "Kecukupan Baik"}
                    </Badge>
                  </div>

                  <div className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50/80 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Risiko Jamur &amp; Penyakit Daun</span>
                    <Badge
                      variant="outline"
                      className={`text-[11px] font-medium ${
                        isDiseaseRisk
                          ? "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800"
                          : "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800"
                      }`}
                    >
                      {isDiseaseRisk ? "Waspada Spora" : "Rendah"}
                    </Badge>
                  </div>

                  <div className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50/80 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Stres Transpirasi (VPD)</span>
                    <Badge
                      variant="outline"
                      className={`text-[11px] font-medium ${
                        isVpdStress
                          ? "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800"
                          : "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800"
                      }`}
                    >
                      {isVpdStress ? "Stomata Tertutup" : "Optimal"}
                    </Badge>
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* 4B. Visualisasi Neraca Air & Kelembapan Tanah (Right Column) */}
            <div className="lg:col-span-2 space-y-6">
              <Card className="rounded-xl border border-slate-200 border-t-2 border-t-blue-500 dark:border-slate-800 dark:border-t-blue-500 bg-white dark:bg-slate-900 shadow-2xs overflow-hidden">
                <CardHeader className="pb-2 bg-blue-50/30 dark:bg-blue-950/15 border-b border-slate-100 dark:border-slate-800">
                  <div className="flex items-center justify-between">
                    <div>
                      <CardTitle className="text-base font-semibold text-slate-900 dark:text-slate-100">Neraca Air Lahan: Hujan vs Evapotranspirasi (7 Hari)</CardTitle>
                      <CardDescription className="text-xs text-slate-500 dark:text-slate-400">
                        Perbandingan input air hujan dengan output evapotranspirasi potensial Penman-Monteith
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="p-3 h-[290px]">
                  <ReactECharts option={waterBalanceOption} style={{ height: "100%", width: "100%" }} notMerge={true} lazyUpdate={true} />
                </CardContent>
              </Card>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <Card className="rounded-xl border border-slate-200 border-t-2 border-t-violet-500 dark:border-slate-800 dark:border-t-violet-500 bg-white dark:bg-slate-900 shadow-2xs flex flex-col overflow-hidden">
                  <CardHeader className="pb-2 bg-violet-50/30 dark:bg-violet-950/15 border-b border-slate-100 dark:border-slate-800">
                    <CardTitle className="text-sm font-semibold flex items-center gap-2 text-slate-900 dark:text-slate-100">
                      <span className="p-1 rounded-md bg-violet-50 text-violet-600 dark:bg-violet-950/60 dark:text-violet-400">
                        <Droplets className="h-3.5 w-3.5" />
                      </span>
                      Dinamika Kelembapan Tanah (24 Jam)
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="p-3 flex-grow h-[260px]">
                    <ReactECharts option={soilMoistureOption} style={{ height: "100%", width: "100%" }} notMerge={true} lazyUpdate={true} />
                  </CardContent>
                </Card>

                <Card className="rounded-xl border border-slate-200 border-t-2 border-t-amber-500 dark:border-slate-800 dark:border-t-amber-500 bg-white dark:bg-slate-900 shadow-2xs flex flex-col overflow-hidden">
                  <CardHeader className="pb-2 bg-amber-50/30 dark:bg-amber-950/15 border-b border-slate-100 dark:border-slate-800">
                    <CardTitle className="text-sm font-semibold flex items-center gap-2 text-slate-900 dark:text-slate-100">
                      <span className="p-1 rounded-md bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400">
                        <Sun className="h-3.5 w-3.5" />
                      </span>
                      Fluks Radiasi Surya Aktif (24 Jam)
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="p-3 flex-grow h-[260px]">
                    <ReactECharts option={solarOption} style={{ height: "100%", width: "100%" }} notMerge={true} lazyUpdate={true} />
                  </CardContent>
                </Card>
              </div>
            </div>
          </div>

          {/* 5. Map & Detailed Tables Section */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <Card className="rounded-xl border border-slate-200 border-t-2 border-t-emerald-500 dark:border-slate-800 dark:border-t-emerald-500 bg-white dark:bg-slate-900 shadow-2xs lg:col-span-1 flex flex-col h-full overflow-hidden">
              <CardHeader className="pb-2 bg-emerald-50/30 dark:bg-emerald-950/15 border-b border-slate-100 dark:border-slate-800">
                <CardTitle className="text-base font-semibold flex items-center gap-2 text-slate-900 dark:text-slate-100">
                  <span className="p-1.5 rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400">
                    <MapPin className="h-4 w-4" />
                  </span>
                  Peta Koordinat Lahan Pertanian
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0 flex-grow h-[380px] relative z-0">
                {selectedSensor && (
                  <MapContainer
                    center={[selectedSensor.lat, selectedSensor.lng]}
                    zoom={13}
                    style={{ height: "100%", width: "100%", zIndex: 0 }}
                  >
                    <TileLayer
                      attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
                      url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                    />
                    <Marker position={[selectedSensor.lat, selectedSensor.lng]}>
                      <Popup>
                        <strong>{selectedSensor.label}</strong> <br />
                        Lat: {selectedSensor.lat.toFixed(4)}, Lon: {selectedSensor.lng.toFixed(4)}
                      </Popup>
                    </Marker>
                  </MapContainer>
                )}
              </CardContent>
            </Card>

            <div className="lg:col-span-2 grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Tabel Prakiraan 24 Jam */}
              <Card className="rounded-xl border border-slate-200 border-t-2 border-t-teal-500 dark:border-slate-800 dark:border-t-teal-500 bg-white dark:bg-slate-900 shadow-2xs flex flex-col overflow-hidden">
                <CardHeader className="pb-2 bg-teal-50/30 dark:bg-teal-950/15 border-b border-slate-100 dark:border-slate-800">
                  <CardTitle className="text-sm font-semibold flex items-center gap-2 text-slate-900 dark:text-slate-100">
                    <span className="p-1 rounded-md bg-teal-50 text-teal-600 dark:bg-teal-950/60 dark:text-teal-400">
                      <Activity className="h-3.5 w-3.5" />
                    </span>
                    Prakiraan Per Jam (24 Jam)
                  </CardTitle>
                </CardHeader>
                <CardContent className="p-0 flex-grow h-[340px] overflow-y-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="text-[11px] text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/80 sticky top-0">
                      <tr>
                        <th className="px-3 py-2.5 font-medium">Jam</th>
                        <th className="px-3 py-2.5 font-medium">Suhu / Td</th>
                        <th className="px-3 py-2.5 font-medium">Hujan</th>
                        <th className="px-3 py-2.5 font-medium">Kel. Akar</th>
                      </tr>
                    </thead>
                    <tbody>
                      {hourly.time?.slice(0, 24).map((timeStr: string, idx: number) => (
                        <tr key={idx} className="border-b last:border-0 border-slate-100 dark:border-slate-800 hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                          <td className="px-3 py-2 font-medium tabular-nums text-slate-800 dark:text-slate-200">{timeStr.substring(11, 16)}</td>
                          <td className="px-3 py-2 font-mono tabular-nums text-slate-800 dark:text-slate-200">
                            {formatNum(hourly.temperature_2m?.[idx], 1)}° <span className="text-slate-500 dark:text-slate-400 text-[10px]">({formatNum(hourly.dew_point_2m?.[idx], 1)}°)</span>
                          </td>
                          <td className="px-3 py-2 tabular-nums text-sky-700 dark:text-sky-400 font-medium">{formatNum(hourly.precipitation?.[idx], 1)} mm</td>
                          <td className="px-3 py-2 tabular-nums text-emerald-700 dark:text-emerald-400 font-medium">
                            {formatNum((hourly.soil_moisture_9_to_27cm?.[idx] ?? 0) * 100, 1)}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </CardContent>
              </Card>

              {/* Tabel Prakiraan 7 Hari */}
              <Card className="rounded-xl border border-slate-200 border-t-2 border-t-cyan-500 dark:border-slate-800 dark:border-t-cyan-500 bg-white dark:bg-slate-900 shadow-2xs flex flex-col overflow-hidden">
                <CardHeader className="pb-2 bg-cyan-50/30 dark:bg-cyan-950/15 border-b border-slate-100 dark:border-slate-800">
                  <CardTitle className="text-sm font-semibold flex items-center gap-2 text-slate-900 dark:text-slate-100">
                    <span className="p-1 rounded-md bg-cyan-50 text-cyan-600 dark:bg-cyan-950/60 dark:text-cyan-400">
                      <Calendar className="h-3.5 w-3.5" />
                    </span>
                    Ringkasan Harian (7 Hari)
                  </CardTitle>
                </CardHeader>
                <CardContent className="p-0 flex-grow h-[340px] overflow-y-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="text-[11px] text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/80 sticky top-0">
                      <tr>
                        <th className="px-3 py-2.5 font-medium">Tanggal</th>
                        <th className="px-3 py-2.5 font-medium">Min / Max</th>
                        <th className="px-3 py-2.5 font-medium">Hujan</th>
                        <th className="px-3 py-2.5 font-medium">ET0</th>
                      </tr>
                    </thead>
                    <tbody>
                      {daily.time?.slice(0, 7).map((timeStr: string, idx: number) => (
                        <tr key={idx} className="border-b last:border-0 border-slate-100 dark:border-slate-800 hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                          <td className="px-3 py-2 font-medium tabular-nums text-slate-800 dark:text-slate-200">{timeStr.substring(5, 10)}</td>
                          <td className="px-3 py-2 font-mono tabular-nums text-slate-800 dark:text-slate-200">
                            {formatNum(daily.temperature_2m_min?.[idx], 1)}° – {formatNum(daily.temperature_2m_max?.[idx], 1)}°
                          </td>
                          <td className="px-3 py-2 tabular-nums text-sky-700 dark:text-sky-400 font-medium">{formatNum(daily.precipitation_sum?.[idx], 1)} mm</td>
                          <td className="px-3 py-2 tabular-nums text-amber-700 dark:text-amber-400 font-medium">
                            {formatNum(daily.et0_fao_evapotranspiration_sum?.[idx], 1)} mm
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </CardContent>
              </Card>
            </div>
          </div>

          {/* 6. Dedicated Indonesian Monsoon & Crop Calendar Section */}
          <MonsoonAgrometSection isDarkMode={isDarkMode} />
        </>
      )}
    </>
  )}
      </div>
    </div>
  );
}

export default function AgrometPage() {
  return (
    <Suspense
      fallback={
        <div className="flex flex-col items-center justify-center h-[60vh] space-y-3">
          <Loader2 className="h-8 w-8 animate-spin text-emerald-500" />
          <p className="text-xs text-slate-500">Memuat modul agrometeorologi...</p>
        </div>
      }
    >
      <AgrometPageContent />
    </Suspense>
  );
}
