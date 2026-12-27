// app/dashboard/perangkat/[id]/page.tsx
"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { useParams, useRouter } from "next/navigation";
import { fetchDevice, Device } from "@/lib/FetchingDevice";
import { fetchSensorMetadata, fetchSensorData } from "@/lib/apiClient";
import { setStoredActiveSensorId } from "@/lib/activeSensorStorage";
import { isReanalysisNode } from "@/lib/nodeRole";
import { useSmartRtdbPolling } from "@/hooks/useSmartRtdbPolling";
import type { SensorDate } from "@/lib/FetchingSensorData";
import { PageHeaderBanner } from "@/components/ui/PageHeaderBanner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import {
  ArrowLeft,
  MapPin,
  Thermometer,
  Droplets,
  Gauge,
  CloudRain,
  Wind,
  HardDrive,
  Sprout,
  Battery,
  Umbrella,
  Sun,
  ArrowUp,
  ArrowDown,
  Navigation,
  RefreshCw,
  Clock,
  ExternalLink,
} from "lucide-react";
import { fetchPublicPwsLinks } from "@/lib/pws-sync/clientAdapter";
import type { PwsPublicStationLink } from "@/lib/pws-sync/clientTypes";

interface DeviceDetail extends Device {
  status: "online" | "offline";
  lastUpdate?: number | null;
  latestData?: SensorDate;
  previousData?: SensorDate;
}

const WIB_TIME_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Jakarta",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

const toFiniteNumber = (val: unknown): number | null =>
  typeof val === "number" && Number.isFinite(val) ? val : null;

const getSunlightCategory = (intensity: number) => {
  if (intensity < 1000) return "Rendah";
  if (intensity < 20000) return "Sedang";
  if (intensity < 50000) return "Tinggi";
  return "Sangat Tinggi";
};

const getHourlyRainfallCategory = (amount: number) => {
  if (amount === 0) return "Kering";
  if (amount < 0.5) return "Ringan";
  if (amount < 4) return "Sedang";
  if (amount < 8) return "Lebat";
  if (amount < 16) return "Sangat Lebat";
  return "Ekstrem";
};

const getDailyRainfallCategory = (amount: number) => {
  if (amount === 0) return "Tidak Hujan";
  if (amount <= 20) return "Ringan";
  if (amount <= 50) return "Sedang";
  if (amount <= 100) return "Lebat";
  if (amount <= 150) return "Sangat Lebat";
  return "Ekstrem";
};

const getWindDescription = (speed: number) => {
  if (speed < 1) return "Tenang";
  if (speed < 6) return "Sepoi Ringan";
  if (speed < 12) return "Sepoi Lemah";
  if (speed < 20) return "Sepoi Lembut";
  if (speed < 29) return "Sepoi Sedang";
  if (speed < 39) return "Sepoi Segar";
  if (speed < 50) return "Sepoi Kuat";
  if (speed < 62) return "Kencang";
  if (speed < 75) return "Badai";
  return "Badai Kuat";
};

const getCardinalDirection = (deg: number) => {
  const dirs = ["U", "TL", "T", "TG", "S", "BD", "B", "BL"];
  const normalized = ((deg % 360) + 360) % 360;
  return dirs[Math.round(normalized / 45) % 8];
};

const formatLastUpdate = (tsMs?: number | null) => {
  if (!tsMs) return "Belum ada data";
  return `${WIB_TIME_FORMATTER.format(new Date(tsMs))} WIB`;
};

const TrendDelta = ({
  current,
  previous,
}: {
  current: number | null;
  previous: number | null;
}) => {
  if (current == null || previous == null) return null;
  const diff = current - previous;
  if (Math.abs(diff) < 0.1) return null;

  const isUp = diff > 0;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-semibold tabular-nums",
        isUp
          ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400"
          : "bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-400"
      )}
    >
      {isUp ? <ArrowUp className="h-2.5 w-2.5" /> : <ArrowDown className="h-2.5 w-2.5" />}
      {Math.abs(diff).toFixed(1)}
    </span>
  );
};

// --- Sub-Component: Wind Compass ---
const SimpleWindCompass = ({ direction }: { direction: number | null }) => {
  const normalized = direction != null ? ((direction % 360) + 360) % 360 : null;

  return (
    <div className="flex flex-col items-center">
      <div className="relative flex items-center justify-center w-28 h-28 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/70 shadow-inner">
        <div className="absolute inset-1.5 rounded-full border border-dashed border-slate-200 dark:border-slate-700 pointer-events-none" />
        <div className="absolute inset-0 flex items-center justify-center text-[10px] font-semibold text-slate-400 dark:text-slate-500 pointer-events-none">
          <span className="absolute top-1.5 text-sky-600 dark:text-sky-400">U</span>
          <span className="absolute right-2">T</span>
          <span className="absolute bottom-1.5">S</span>
          <span className="absolute left-2">B</span>
        </div>
        <div
          className={cn(
            "transition-transform duration-700 ease-out",
            normalized == null && "opacity-25"
          )}
          style={{ transform: `rotate(${normalized ?? 0}deg)` }}
        >
          <Navigation className="h-7 w-7 text-sky-500 fill-sky-500/80" />
        </div>
      </div>
      <span className="mt-2 text-xs font-mono font-medium text-slate-600 dark:text-slate-300 tabular-nums">
        {normalized != null ? `${Math.round(normalized)}° · ${getCardinalDirection(normalized)}` : "—"}
      </span>
    </div>
  );
};

// --- Sub-Component: Rain Measuring Cup ---
const RainMeasuringCup = ({
  value,
  maxValue = 150,
}: {
  value: number | null;
  maxValue: number;
}) => {
  const safeVal = value ?? 0;
  const percentage = Math.max(0, Math.min((safeVal / maxValue) * 100, 100));
  const ticks = maxValue <= 50 ? [50, 40, 30, 20, 10, 0] : [150, 125, 100, 75, 50, 25, 0];

  return (
    <div className="flex items-end gap-2.5 py-1">
      <div className="flex flex-col justify-between h-36 text-[10px] text-slate-400 dark:text-slate-500 font-mono py-0.5 text-right tabular-nums">
        {ticks.map((tick) => (
          <span key={tick} className="leading-none">
            {tick}
          </span>
        ))}
      </div>

      <div className="relative w-14 h-36">
        <div className="absolute inset-0 z-0 bg-slate-100/60 dark:bg-slate-800/50 rounded-b-2xl border-x border-b border-slate-200/70 dark:border-slate-700/70" />

        <div className="absolute inset-[2px] z-10 rounded-b-[14px] overflow-hidden flex items-end">
          {percentage > 0 && (
            <div
              className="w-full relative transition-all duration-700 ease-out bg-gradient-to-t from-blue-600 via-sky-500 to-cyan-300"
              style={{ height: `${percentage}%` }}
            >
              <div className="absolute top-0 left-0 right-0 h-[2px] bg-white/90 shadow-[0_0_8px_white]" />
              {percentage > 12 && (
                <>
                  <div className="absolute bottom-3 left-2.5 w-1 h-1 bg-white/60 rounded-full animate-bounce" />
                  <div className="absolute bottom-7 right-3 w-1.5 h-1.5 bg-white/40 rounded-full animate-pulse" />
                </>
              )}
            </div>
          )}
        </div>

        <div className="absolute inset-0 z-20 pointer-events-none rounded-b-2xl border-x-2 border-b-2 border-t-0 border-slate-300/80 dark:border-slate-600/80 shadow-[inset_0_-4px_8px_rgba(0,0,0,0.08)]">
          <div className="absolute inset-0 rounded-b-2xl bg-gradient-to-r from-white/30 via-transparent to-transparent opacity-60" />
          <div className="absolute inset-0 flex flex-col justify-between py-1 px-1.5">
            {ticks.map((tick, index) => (
              <div
                key={tick}
                className={cn(
                  "border-t dark:border-slate-400/50",
                  index % 2 === 0
                    ? "border-slate-400/60 w-full"
                    : "border-slate-400/35 w-1/2 self-end"
                )}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

// --- Skeleton ---
const DeviceDetailSkeleton = () => (
  <div className="flex flex-col gap-6 pb-10">
    <Skeleton className="h-[88px] w-full rounded-2xl mb-2" />
    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
      {[...Array(5)].map((_, i) => (
        <Skeleton key={i} className="h-28 rounded-xl" />
      ))}
    </div>
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      {[...Array(4)].map((_, i) => (
        <Skeleton key={i} className="h-68 rounded-xl" />
      ))}
    </div>
  </div>
);

// --- Main Page Component ---
export default function DeviceDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = params.id as string;

  const [device, setDevice] = useState<DeviceDetail | null>(null);
  const [wuLink, setWuLink] = useState<PwsPublicStationLink | null>(null);
  const [loading, setLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const baseDeviceRef = useRef<Device | null>(null);
  const sensorTokenRef = useRef<string | null>(null);

  const fetchTelemetryOnly = useCallback(async () => {
    const baseDevice = baseDeviceRef.current;
    const sensorToken = sensorTokenRef.current;
    if (!baseDevice || !sensorToken) return;

    const [metadata, latestDataArr] = await Promise.all([
      fetchSensorMetadata(sensorToken),
      fetchSensorData(sensorToken, 2),
    ]);

    setDevice({
      ...baseDevice,
      status: metadata.TelemetryStatus,
      lastUpdate: metadata.lastUpdate,
      latestData: latestDataArr[0],
      previousData: latestDataArr[1],
    });
  }, []);

  useEffect(() => {
    let isMounted = true;

    const initLoad = async () => {
      if (!id) return;
      setLoading(true);
      setError(null);

      try {
        const deviceData = await fetchDevice(id);
        if (!deviceData) {
          if (isMounted) setError("Perangkat tidak ditemukan.");
          return;
        }

        if (isReanalysisNode(deviceData)) {
          if (isMounted) {
            setError("Node ini bertipe Data Reanalisis (validator), bukan perangkat IoT.");
          }
          return;
        }

        const sensorToken = deviceData.authToken || deviceData.id;
        baseDeviceRef.current = deviceData;
        sensorTokenRef.current = sensorToken;
        setStoredActiveSensorId(sensorToken, { label: deviceData.name });

        const [metadata, latestDataArr] = await Promise.all([
          fetchSensorMetadata(sensorToken),
          fetchSensorData(sensorToken, 2),
        ]);

        if (isMounted) {
          setDevice({
            ...deviceData,
            status: metadata.TelemetryStatus,
            lastUpdate: metadata.lastUpdate,
            latestData: latestDataArr[0],
            previousData: latestDataArr[1],
          });
        }
      } catch (err) {
        console.error("Error loading device detail:", err);
        if (isMounted) setError("Gagal memuat data perangkat.");
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    initLoad();
    return () => {
      isMounted = false;
    };
  }, [id]);

  const {
    isLive: livePollingEnabled,
    toggleLive: toggleLivePolling,
    isPausedVisibility,
    isPausedIdle,
    isSyncing: pollingSyncing,
    lastSyncedAt,
    resumeNow: resumePollingNow,
  } = useSmartRtdbPolling({
    enabled: Boolean(device) && !loading && !error,
    defaultLive: true,
    intervalMs: 15_000,
    idleTimeoutMs: 30 * 60 * 1000,
    onPoll: fetchTelemetryOnly,
  });

  useEffect(() => {
    if (!id) return;
    fetchPublicPwsLinks()
      .then((links) => {
        const match = links.find((l) => l.deviceId === id && l.provider === "wunderground") ?? null;
        setWuLink(match);
      })
      .catch(() => setWuLink(null));
  }, [id]);

  const handleManualRefresh = async () => {
    setIsRefreshing(true);
    try {
      await fetchTelemetryOnly();
    } catch (err) {
      console.error("Manual refresh failed:", err);
    } finally {
      setIsRefreshing(false);
    }
  };

  if (loading) return <DeviceDetailSkeleton />;

  if (error || !device) {
    return (
      <div className="flex flex-col items-center justify-center gap-4 py-16 text-center">
        <p className="text-sm text-rose-600 dark:text-rose-400 max-w-md">
          {error || "Data perangkat tidak tersedia."}
        </p>
        <Button variant="outline" size="sm" onClick={() => router.back()} className="gap-1.5">
          <ArrowLeft className="h-4 w-4" />
          Kembali
        </Button>
      </div>
    );
  }

  const isOnline = device.status === "online";
  const data = device.latestData ?? ({} as SensorDate);
  const prevData = device.previousData ?? ({} as SensorDate);

  const values = {
    temp: toFiniteNumber(data.temperature),
    hum: toFiniteNumber(data.humidity),
    press: toFiniteNumber(data.pressure),
    dew: toFiniteNumber(data.dew),
    volt: toFiniteNumber(data.volt),
    rainRate: toFiniteNumber(data.rainrate),
    rainTotal: toFiniteNumber(data.rainfall),
    windSpeed: toFiniteNumber((data as any).windspeed),
    windDir: toFiniteNumber((data as any).winddir),
    sunlight: toFiniteNumber((data as any).lux),
  };

  const prevValues = {
    temp: toFiniteNumber(prevData.temperature),
    hum: toFiniteNumber(prevData.humidity),
    press: toFiniteNumber(prevData.pressure),
    dew: toFiniteNumber(prevData.dew),
  };

  const windPct = values.windSpeed != null ? Math.min((values.windSpeed / 50) * 100, 100) : 0;
  const sunlightPct =
    values.sunlight != null ? Math.min(Math.round((values.sunlight / 120000) * 100), 100) : 0;

  const liveTooltip = lastSyncedAt
    ? `Sinkron terakhir ${WIB_TIME_FORMATTER.format(lastSyncedAt)} WIB (jeda otomatis saat tab disembunyikan atau idle)`
    : "Polling RTDB (jeda otomatis saat tab disembunyikan atau idle)";

  const basicCards = [
    {
      title: "Suhu",
      value: values.temp != null ? values.temp.toFixed(1) : "—",
      unit: values.temp != null ? "°C" : "",
      icon: Thermometer,
      accentTop: "border-t-orange-500 dark:border-t-orange-500",
      iconWrap: "bg-orange-50 text-orange-600 dark:bg-orange-950/60 dark:text-orange-400",
      trend: <TrendDelta current={values.temp} previous={prevValues.temp} />,
    },
    {
      title: "Kelembapan",
      value: values.hum != null ? values.hum.toFixed(1) : "—",
      unit: values.hum != null ? "%" : "",
      icon: Droplets,
      accentTop: "border-t-sky-500 dark:border-t-sky-500",
      iconWrap: "bg-sky-50 text-sky-600 dark:bg-sky-950/60 dark:text-sky-400",
      trend: <TrendDelta current={values.hum} previous={prevValues.hum} />,
    },
    {
      title: "Tekanan",
      value: values.press != null ? values.press.toFixed(1) : "—",
      unit: values.press != null ? "hPa" : "",
      icon: Gauge,
      accentTop: "border-t-amber-500 dark:border-t-amber-500",
      iconWrap: "bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400",
      trend: <TrendDelta current={values.press} previous={prevValues.press} />,
    },
    {
      title: "Titik Embun",
      value: values.dew != null ? values.dew.toFixed(1) : "—",
      unit: values.dew != null ? "°C" : "",
      icon: Sprout,
      accentTop: "border-t-emerald-500 dark:border-t-emerald-500",
      iconWrap: "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400",
      trend: <TrendDelta current={values.dew} previous={prevValues.dew} />,
    },
    {
      title: "Tegangan",
      value: values.volt != null ? values.volt.toFixed(2) : "—",
      unit: values.volt != null ? "V" : "",
      icon: Battery,
      accentTop: "border-t-violet-500 dark:border-t-violet-500",
      iconWrap: "bg-violet-50 text-violet-600 dark:bg-violet-950/60 dark:text-violet-400",
      trend: null,
    },
  ];

  return (
    <div className="flex flex-col gap-6 pb-10">
      {/* Unified Header Banner with Integrated Left Back Button */}
      <PageHeaderBanner
        className="mb-2"
        gradient="blue"
        onBack={() => router.back()}
        title={device.name}
        subtitle={
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-300/90 tabular-nums">
            <Badge
              variant="outline"
              className={
                isOnline
                  ? "h-5 gap-1 border-emerald-400/40 bg-emerald-500/20 text-emerald-200 text-[10px] font-semibold px-1.5"
                  : "h-5 gap-1 border-rose-400/40 bg-rose-500/20 text-rose-200 text-[10px] font-semibold px-1.5"
              }
            >
              <span
                className={cn(
                  "h-1.5 w-1.5 rounded-full",
                  isOnline ? "bg-emerald-400" : "bg-rose-400"
                )}
              />
              {isOnline ? "Online" : "Offline"}
            </Badge>
            <span className="inline-flex items-center gap-1 font-mono text-blue-200/90">
              <HardDrive className="h-3 w-3 opacity-75" />
              {device.id}
            </span>
            {device.location && (
              <span className="inline-flex items-center gap-1">
                <MapPin className="h-3 w-3 opacity-75" />
                {device.location}
              </span>
            )}
            <span className="inline-flex items-center gap-1 font-mono text-slate-300">
              <Clock className="h-3 w-3 opacity-75" />
              {formatLastUpdate(device.lastUpdate)}
            </span>
            {wuLink && (
              <a
                href={wuLink.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded border border-indigo-400/40 bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-indigo-100 hover:bg-indigo-500/30 transition-colors"
              >
                WU: {wuLink.stationId}
                <ExternalLink className="h-2.5 w-2.5" />
              </a>
            )}
          </div>
        }
        actions={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={isPausedIdle ? resumePollingNow : toggleLivePolling}
              title={liveTooltip}
              className={
                livePollingEnabled && !isPausedIdle
                  ? "h-8 text-xs font-semibold gap-1.5 bg-emerald-600/90 hover:bg-emerald-600 text-white border-emerald-400/40 shadow-sm"
                  : "h-8 text-xs font-semibold gap-1.5 bg-slate-800/90 hover:bg-slate-700 text-slate-200 border-slate-700 shadow-sm"
              }
            >
              <span
                className={cn(
                  "inline-block h-2 w-2 rounded-full",
                  !livePollingEnabled || isPausedIdle
                    ? "bg-slate-400"
                    : isPausedVisibility
                      ? "bg-amber-300"
                      : pollingSyncing
                        ? "bg-white animate-ping"
                        : "bg-emerald-200 animate-pulse"
                )}
              />
              {isPausedIdle
                ? "Jeda Idle • Lanjutkan"
                : !livePollingEnabled
                  ? "Manual"
                  : isPausedVisibility
                    ? "Live (Dijeda)"
                    : "Live"}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleManualRefresh}
              disabled={isRefreshing}
              className="h-8 gap-1.5 text-xs font-semibold text-white bg-slate-800/90 hover:bg-slate-700 border-slate-700 shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <RefreshCw
                className={cn("h-3.5 w-3.5 text-blue-400", isRefreshing && "animate-spin")}
              />
              {isRefreshing ? "Memuat..." : "Refresh"}
            </Button>
          </>
        }
      />

      {/* 1. Primary Metrics Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
        {basicCards.map((card) => (
          <Card
            key={card.title}
            className={cn(
              "rounded-xl border border-slate-200 border-t-2 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs",
              card.accentTop
            )}
          >
            <CardContent className="p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2 mb-4">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
                  {card.title}
                </span>
                <span className={cn("p-1.5 rounded-lg shrink-0", card.iconWrap)}>
                  <card.icon className="h-4 w-4" />
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2 tabular-nums">
                <div className="flex items-baseline gap-1 min-w-0">
                  <span className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                    {card.value}
                  </span>
                  {card.unit && (
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      {card.unit}
                    </span>
                  )}
                </div>
                {card.trend}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* 2. Instruments Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Angin */}
        <Card className="rounded-xl border border-slate-200 border-t-2 border-t-sky-500 dark:border-slate-800 dark:border-t-sky-500 bg-white dark:bg-slate-900 shadow-2xs flex flex-col">
          <CardHeader className="pb-3 border-b border-slate-100 dark:border-slate-800 flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
              Angin
            </CardTitle>
            <span className="p-1.5 rounded-lg bg-sky-50 text-sky-600 dark:bg-sky-950/60 dark:text-sky-400">
              <Wind className="h-4 w-4" />
            </span>
          </CardHeader>
          <CardContent className="flex-1 flex flex-col items-center justify-between gap-4 pt-5">
            <div className="flex flex-col items-center tabular-nums">
              <div className="flex items-baseline gap-1">
                <span className="text-3xl font-bold text-slate-900 dark:text-slate-100">
                  {values.windSpeed != null ? values.windSpeed.toFixed(1) : "—"}
                </span>
                {values.windSpeed != null && (
                  <span className="text-sm font-medium text-slate-500 dark:text-slate-400">
                    km/j
                  </span>
                )}
              </div>
              <Badge
                variant="secondary"
                className="mt-1.5 text-[11px] bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300"
              >
                {values.windSpeed != null ? getWindDescription(values.windSpeed) : "Tidak tersedia"}
              </Badge>
            </div>

            <SimpleWindCompass direction={values.windDir} />

            <div className="w-full space-y-1">
              <div className="flex justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                <span>0</span>
                <span>{values.windSpeed != null ? `${windPct.toFixed(0)}%` : "—"}</span>
                <span>50 km/j</span>
              </div>
              <Progress value={windPct} className="h-1.5" />
            </div>
          </CardContent>
        </Card>

        {/* Laju Hujan */}
        <Card className="rounded-xl border border-slate-200 border-t-2 border-t-cyan-500 dark:border-slate-800 dark:border-t-cyan-500 bg-white dark:bg-slate-900 shadow-2xs flex flex-col">
          <CardHeader className="pb-3 border-b border-slate-100 dark:border-slate-800 flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
              Laju Hujan
            </CardTitle>
            <span className="p-1.5 rounded-lg bg-cyan-50 text-cyan-600 dark:bg-cyan-950/60 dark:text-cyan-400">
              <CloudRain className="h-4 w-4" />
            </span>
          </CardHeader>
          <CardContent className="flex-1 flex flex-col items-center justify-between gap-4 pt-5">
            <div className="flex flex-col items-center tabular-nums">
              <div className="flex items-baseline gap-1">
                <span className="text-3xl font-bold text-slate-900 dark:text-slate-100">
                  {values.rainRate != null ? values.rainRate.toFixed(1) : "—"}
                </span>
                {values.rainRate != null && (
                  <span className="text-sm font-medium text-slate-500 dark:text-slate-400">
                    mm/j
                  </span>
                )}
              </div>
              <Badge
                variant="outline"
                className="mt-1.5 text-[11px] border-cyan-200 bg-cyan-50/60 text-cyan-700 dark:border-cyan-800 dark:bg-cyan-950/40 dark:text-cyan-300"
              >
                {values.rainRate != null
                  ? getHourlyRainfallCategory(values.rainRate)
                  : "Tidak tersedia"}
              </Badge>
            </div>

            <RainMeasuringCup value={values.rainRate} maxValue={50} />

            <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
              Skala 0–50 mm/j
            </span>
          </CardContent>
        </Card>

        {/* Hujan Harian */}
        <Card className="rounded-xl border border-slate-200 border-t-2 border-t-indigo-500 dark:border-slate-800 dark:border-t-indigo-500 bg-white dark:bg-slate-900 shadow-2xs flex flex-col">
          <CardHeader className="pb-3 border-b border-slate-100 dark:border-slate-800 flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
              Hujan Harian
            </CardTitle>
            <span className="p-1.5 rounded-lg bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400">
              <Umbrella className="h-4 w-4" />
            </span>
          </CardHeader>
          <CardContent className="flex-1 flex flex-col items-center justify-between gap-4 pt-5">
            <div className="flex flex-col items-center tabular-nums">
              <div className="flex items-baseline gap-1">
                <span className="text-3xl font-bold text-slate-900 dark:text-slate-100">
                  {values.rainTotal != null ? values.rainTotal.toFixed(2) : "—"}
                </span>
                {values.rainTotal != null && (
                  <span className="text-sm font-medium text-slate-500 dark:text-slate-400">
                    mm
                  </span>
                )}
              </div>
              <Badge
                variant="outline"
                className="mt-1.5 text-[11px] border-indigo-200 bg-indigo-50/60 text-indigo-700 dark:border-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-300"
              >
                {values.rainTotal != null
                  ? getDailyRainfallCategory(values.rainTotal)
                  : "Tidak tersedia"}
              </Badge>
            </div>

            <RainMeasuringCup value={values.rainTotal} maxValue={150} />

            <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
              Reset 07:00 WIB (00 UTC)
            </span>
          </CardContent>
        </Card>

        {/* Cahaya */}
        <Card className="rounded-xl border border-slate-200 border-t-2 border-t-amber-400 dark:border-slate-800 dark:border-t-amber-400 bg-white dark:bg-slate-900 shadow-2xs flex flex-col">
          <CardHeader className="pb-3 border-b border-slate-100 dark:border-slate-800 flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
              Cahaya
            </CardTitle>
            <span className="p-1.5 rounded-lg bg-amber-50 text-amber-500 dark:bg-amber-950/60 dark:text-amber-400">
              <Sun className="h-4 w-4" />
            </span>
          </CardHeader>
          <CardContent className="flex-1 flex flex-col justify-between gap-6 pt-5">
            <div className="flex flex-col items-center tabular-nums">
              <div className="flex items-baseline gap-1">
                <span className="text-3xl font-bold text-slate-900 dark:text-slate-100">
                  {values.sunlight != null ? values.sunlight.toLocaleString("id-ID") : "—"}
                </span>
                {values.sunlight != null && (
                  <span className="text-sm font-medium text-slate-500 dark:text-slate-400">
                    lux
                  </span>
                )}
              </div>
              <Badge
                variant="outline"
                className="mt-1.5 text-[11px] border-amber-200 bg-amber-50/60 text-amber-700 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
              >
                {values.sunlight != null
                  ? getSunlightCategory(values.sunlight)
                  : "Tidak tersedia"}
              </Badge>
            </div>

            <div className="space-y-2 my-auto">
              <div className="flex justify-between text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                <span>0</span>
                <span>{values.sunlight != null ? `${sunlightPct}%` : "—"}</span>
                <span>120k</span>
              </div>
              <Progress value={sunlightPct} className="h-2" />
              <div className="flex justify-between text-[10px] font-medium uppercase tracking-wider text-slate-400 dark:text-slate-500">
                <span>Redup</span>
                <span>Terang</span>
                <span>Terik</span>
              </div>
            </div>

            <span className="text-[11px] font-mono text-center text-slate-400 dark:text-slate-500">
              BH1750 · Lux
            </span>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}