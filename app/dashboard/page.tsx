"use client"

import { useState, useEffect, useCallback, useRef } from "react"
import { useRouter } from "next/navigation"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  ThermometerIcon,
  CloudRainIcon,
  WindIcon,
  GaugeIcon,
  RadioIcon,
  WifiIcon,
  WifiOffIcon,
  RefreshCwIcon,
  AlertTriangleIcon,
  CheckCircleIcon,
  CalendarIcon,
  ClockIcon,
  ChevronRight, // Import icon baru
  ExternalLink, // Import icon baru
  BatteryWarning,
  BatteryCharging,
  Zap,
  Flame,
  TrendingUp,
  Thermometer,
  LayoutDashboard,
} from "lucide-react"
import { EmptyState } from "@/components/empty-state"
import { PageHeaderBanner } from "@/components/ui/PageHeaderBanner"
import { useAuth } from "@/hooks/useAuth"
import { useNodeHealth } from "@/context/NodeHealthContext"
import Loading from "@/app/loading"
import { fetchAllDevices, Device } from "@/lib/FetchingDevice"
import { filterPhysicalDevices } from "@/lib/nodeRole"
import { fetchDashboardLatestBatch } from "@/lib/apiClient"
import { useSmartRtdbPolling } from "@/hooks/useSmartRtdbPolling"
import type { SensorDate } from "@/lib/FetchingSensorData"
import { fetchRecentAlerts, LogEvent } from "@/lib/FetchingLogs"
import { Skeleton } from "@/components/ui/skeleton"

interface DeviceWithStatus extends Device {
  status: "online" | "offline"
  latestData?: SensorDate
  lastUpdate?: number | null
}

interface DeviceStats {
  totalDevices: number
  onlineDevices: number
}

const JAKARTA_TIME_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Jakarta",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
})

const UTC_TIME_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
})

const JAKARTA_DATE_FORMATTER = new Intl.DateTimeFormat("id-ID", {
  timeZone: "Asia/Jakarta",
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
})

const UTC_DATE_FORMATTER = new Intl.DateTimeFormat("id-ID", {
  timeZone: "UTC",
  day: "numeric",
  month: "short",
  year: "numeric",
})

const DashboardSkeleton = () => (
  <div className="space-y-6">
    {/* Header Banner Skeleton */}
    <Skeleton className="h-[88px] w-full rounded-2xl" />

    {/* Stats Overview Skeleton */}
    <div className="grid gap-4 md:grid-cols-3">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
          <Skeleton className="h-4 w-2/4" />
          <Skeleton className="h-4 w-4" />
        </CardHeader>
        <CardContent>
          <Skeleton className="h-8 w-1/4 mb-2" />
          <Skeleton className="h-3 w-3/4" />
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
          <Skeleton className="h-4 w-2/4" />
          <Skeleton className="h-4 w-4" />
        </CardHeader>
        <CardContent>
          <Skeleton className="h-8 w-1/4 mb-2" />
          <Skeleton className="h-3 w-3/4" />
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
          <Skeleton className="h-4 w-2/4" />
          <Skeleton className="h-4 w-16" />
        </CardHeader>
        <CardContent>
          <Skeleton className="h-8 w-2/4 mb-2" />
          <Skeleton className="h-3 w-3/4" />
        </CardContent>
      </Card>
    </div>

    {/* Device Status Grid Skeleton */}
    <div className="grid gap-6 md:grid-cols-2">
      <Card>
        <CardHeader>
          <Skeleton className="h-6 w-1/2 mb-2" />
          <Skeleton className="h-4 w-3/4" />
        </CardHeader>
        <CardContent className="pt-4 space-y-4">
          {[...Array(2)].map((_, i) => (
            <div key={i} className="flex items-center justify-between p-3 rounded-lg">
              <div className="flex-1">
                <Skeleton className="h-5 w-2/4 mb-2" />
                <Skeleton className="h-4 w-1/4" />
              </div>
              <Skeleton className="h-8 w-8 rounded-full" />
            </div>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <Skeleton className="h-6 w-1/2 mb-2" />
          <Skeleton className="h-4 w-3/4" />
        </CardHeader>
        <CardContent className="pt-4 space-y-4">
          {[...Array(2)].map((_, i) => (
            <div key={i} className="flex items-start space-x-3 p-3">
              <Skeleton className="h-4 w-4 mt-1" />
              <div className="flex-1">
                <Skeleton className="h-4 w-full mb-2" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>

    {/* Device Performance Summary Skeleton */}
    <Card>
      <CardHeader>
        <Skeleton className="h-6 w-1/3 mb-2" />
        <Skeleton className="h-4 w-2/3" />
      </CardHeader>
      <CardContent className="pt-4">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[...Array(3)].map((_, i) => (
            <div key={i} className="p-4 rounded-lg border bg-background">
              <div className="flex items-center justify-between mb-3">
                <Skeleton className="h-5 w-3/4" />
                <Skeleton className="h-4 w-4" />
              </div>
              <div className="space-y-3">
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-full" />
              </div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  </div>
)

export default function DashboardPage() {
  const { user, loading: authLoading } = useAuth()
  const router = useRouter()

  const [devices, setDevices] = useState<DeviceWithStatus[]>([])
  const [deviceStats, setDeviceStats] = useState<DeviceStats>({
    totalDevices: 0,
    onlineDevices: 0,
  })
  const [recentAlerts, setRecentAlerts] = useState<LogEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [currentTime, setCurrentTime] = useState<Date | null>(null)
  const [timeZoneMode, setTimeZoneMode] = useState<"WIB" | "UTC">("WIB")
  const devicesCacheRef = useRef<Device[]>([])

  useEffect(() => {
    const updateTime = () => setCurrentTime(new Date())
    updateTime()
    const intervalId = window.setInterval(updateTime, 1000)

    return () => window.clearInterval(intervalId)
  }, [])

  // Background Periodic Node Health Supervisor Context
  const {
    reports: healthReports,
    lowBatteryNodes,
    criticalBatteryNodes,
    abnormalTempNodes,
    rapidRiseNodes,
    extremeTempNodes,
    lastChecked: healthLastChecked,
    isChecking: healthChecking,
  } = useNodeHealth()

  // Real-time synchronization when background supervisor finishes a periodic heartbeat check
  useEffect(() => {
    if (healthReports.length > 0) {
      setDevices((prevDevices) => {
        if (prevDevices.length === 0) return prevDevices;
        const updated = prevDevices.map((dev) => {
          const match = healthReports.find((h) => h.deviceId === dev.id);
          if (!match) return dev;
          return {
            ...dev,
            status: match.status,
            lastUpdate: match.lastUpdate ?? dev.lastUpdate,
            latestData:
              match.volt != null || match.temperature != null
                ? {
                    ...(dev.latestData as any),
                    ...(match.volt != null ? { volt: match.volt } : {}),
                    ...(match.temperature != null ? { temperature: match.temperature } : {}),
                  }
                : dev.latestData,
          };
        });
        const onlineCount = updated.filter((d) => d.status === "online").length;
        setDeviceStats({
          totalDevices: updated.length,
          onlineDevices: onlineCount,
        });
        return updated;
      });
    }
  }, [healthReports])

  const applyTelemetryBatch = useCallback(async (targetDevices: Device[], forceRefresh: boolean = false) => {
    const tokens = targetDevices.map((d) => d.authToken || d.id).filter(Boolean);
    const batch = await fetchDashboardLatestBatch(tokens, true, forceRefresh);
    const snapMap = new Map(batch.items.map((item) => [item.sensorId, item]));

    const devicesWithDetails: DeviceWithStatus[] = targetDevices.map((device) => {
      const sensorToken = device.authToken || device.id;
      const snap = snapMap.get(sensorToken);
      return {
        ...device,
        status: snap?.TelemetryStatus || "offline",
        lastUpdate: snap?.lastUpdate ?? null,
        latestData: snap?.latest ?? undefined,
      };
    });

    setDevices(devicesWithDetails);
    const onlineCount = devicesWithDetails.filter((d) => d.status === "online").length;
    setDeviceStats({
      totalDevices: targetDevices.length,
      onlineDevices: onlineCount,
    });
  }, []);

  const pollRtdbTelemetryOnly = useCallback(async () => {
    if (!user?.uid || devicesCacheRef.current.length === 0) return;
    await applyTelemetryBatch(devicesCacheRef.current, false);
  }, [user?.uid, applyTelemetryBatch]);

  const {
    isLive: livePollingEnabled,
    toggleLive: toggleLivePolling,
    isPausedVisibility,
    isPausedIdle,
    isSyncing: pollingSyncing,
    lastSyncedAt,
    resumeNow: resumePollingNow,
  } = useSmartRtdbPolling({
    enabled: Boolean(user?.uid) && !loading && devices.length > 0,
    defaultLive: true,
    intervalMs: 15_000,
    idleTimeoutMs: 30 * 60 * 1000,
    onPoll: pollRtdbTelemetryOnly,
  });

  const loadDashboardData = useCallback(async (forceRefresh: boolean = false) => {
    if (!user?.uid) return
    setLoading(true)

    try {
      // Ambil daftar perangkat fisik AWS dari Firestore (kecualikan node reanalisis validator)
      const allDevices = await fetchAllDevices(user.uid)
      const userDevices = filterPhysicalDevices(allDevices)
      devicesCacheRef.current = userDevices

      const [, alerts] = await Promise.all([
        applyTelemetryBatch(userDevices, forceRefresh),
        fetchRecentAlerts(user.uid, 5),
      ])
      setRecentAlerts(alerts)
    } catch (error) {
      console.error("Failed to load dashboard data:", error)
    } finally {
      setLoading(false)
    }
  }, [user?.uid, applyTelemetryBatch])

  useEffect(() => {
    if (!authLoading && !user) {
      router.replace("/login")
    } else if (user) {
      loadDashboardData()
    }
  }, [user, authLoading, router, loadDashboardData])

  useEffect(() => {
    // Set initial loading state based on auth
    if (authLoading) {
      setLoading(true)
    }
  }, [authLoading])

  const handleRefresh = () => {
    loadDashboardData(true)
  }

  const getStatusColor = (status: string) => {
    return status === "online" ? "text-green-500 dark:text-green-400" : "text-red-500 dark:text-red-400"
  }

  if (authLoading) {
    return <DashboardSkeleton />
  }

  if (!loading && devices.length === 0) {
    return <EmptyState type="dashboard" />
  }

  if (loading) {
    return <DashboardSkeleton />
  }

  const wibTimeStr = currentTime ? JAKARTA_TIME_FORMATTER.format(currentTime) : "--:--:--"
  const utcTimeStr = currentTime ? UTC_TIME_FORMATTER.format(currentTime) : "--:--:--"
  const activeTimeStr = timeZoneMode === "WIB" ? wibTimeStr : utcTimeStr
  const activeDateStr = currentTime
    ? timeZoneMode === "WIB"
      ? JAKARTA_DATE_FORMATTER.format(currentTime)
      : `${UTC_DATE_FORMATTER.format(currentTime)} (UTC)`
    : "Memuat kalender..."

  return (
    <div className="space-y-6">
      <PageHeaderBanner
        gradient="blue"
        icon={LayoutDashboard}
        title="Beranda"
        subtitle={
          <>
            Ringkasan sistem monitoring cuaca
            {currentTime && (
              <span className="capitalize text-blue-200/90">
                {" "}· {JAKARTA_DATE_FORMATTER.format(currentTime)}
              </span>
            )}
          </>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={isPausedIdle ? resumePollingNow : toggleLivePolling}
              title="Polling RTDB tiap 15 detik (otomatis jeda saat tab disembunyikan atau idle >30 menit agar hemat kuota Firebase Free Tier)"
              className={
                livePollingEnabled && !isPausedIdle
                  ? "h-8 text-xs font-semibold gap-1.5 bg-emerald-600/90 hover:bg-emerald-600 text-white border-emerald-400/40 shadow-sm"
                  : "h-8 text-xs font-semibold gap-1.5 bg-slate-800/90 hover:bg-slate-700 text-slate-200 border-slate-700 shadow-sm"
              }
            >
              <span
                className={`inline-block h-2 w-2 rounded-full ${
                  !livePollingEnabled || isPausedIdle
                    ? "bg-slate-400"
                    : isPausedVisibility
                    ? "bg-amber-300"
                    : pollingSyncing
                    ? "bg-white animate-ping"
                    : "bg-emerald-200 animate-pulse"
                }`}
              />
              {isPausedIdle
                ? "Jeda Idle • Lanjutkan"
                : !livePollingEnabled
                ? "Live 15d: OFF"
                : isPausedVisibility
                ? "Live 15d (Dijeda)"
                : "Live 15d"}
            </Button>
            {lastSyncedAt && (
              <Badge
                variant="outline"
                className="text-[11px] font-mono h-8 px-2.5 bg-slate-800/80 border-slate-700/80 text-slate-200"
              >
                Sinkron {lastSyncedAt.toLocaleTimeString("en-GB", { timeZone: "Asia/Jakarta", hour12: false })} WIB
              </Badge>
            )}
            <Button
              onClick={handleRefresh}
              disabled={loading}
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 text-xs font-semibold text-white bg-slate-800/90 hover:bg-slate-700 border-slate-700 shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <RefreshCwIcon className={`h-3.5 w-3.5 text-blue-400 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </Button>
          </div>
        }
      />

      {/* Stats Overview */}
      <div className="grid gap-4 md:grid-cols-3">
        <Card className="bg-gradient-to-br from-blue-50 to-cyan-50 border-l-4 border-l-blue-500 dark:bg-gradient-to-br dark:from-blue-900/50 dark:to-cyan-900/50 dark:border-l-blue-400">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-blue-800 dark:text-blue-300">Total Perangkat</CardTitle>
            <RadioIcon className="h-4 w-4 text-blue-600 dark:text-blue-400" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-blue-900 dark:text-blue-200">{deviceStats.totalDevices}</div>
            <p className="text-xs text-blue-600 dark:text-blue-400">Stasiun terhubung</p>
          </CardContent>
        </Card>

        <Card className="bg-gradient-to-br from-green-50 to-emerald-50 border-l-4 border-l-green-500 dark:bg-gradient-to-br dark:from-green-900/50 dark:to-emerald-900/50 dark:border-l-green-400">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-green-800 dark:text-green-300">Perangkat Online</CardTitle>
            <WifiIcon className="h-4 w-4 text-green-600 dark:text-green-400" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-green-900 dark:text-green-200">{deviceStats.onlineDevices}</div>
            <p className="text-xs text-green-600 dark:text-green-400">Aktif sekarang</p>
          </CardContent>
        </Card>

        <Card
          className="bg-gradient-to-br from-indigo-50 to-sky-50 border-l-4 border-l-indigo-500 dark:bg-gradient-to-br dark:from-indigo-900/50 dark:to-sky-900/50 dark:border-l-indigo-400"
          aria-label={currentTime ? `Waktu sistem ${activeTimeStr} ${timeZoneMode}` : "Waktu sistem"}
        >
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-indigo-800 dark:text-indigo-300">Waktu Sistem</CardTitle>
            <div className="flex items-center gap-2">
              <div
                role="group"
                aria-label="Pilih zona waktu"
                className="inline-flex items-center rounded-md bg-white/80 p-0.5 text-[10px] font-semibold ring-1 ring-indigo-200/80 dark:bg-slate-900/60 dark:ring-indigo-700/60"
              >
                <button
                  type="button"
                  onClick={() => setTimeZoneMode("WIB")}
                  title="Waktu Indonesia Barat (UTC+7)"
                  className={`rounded px-1.5 py-0.5 transition-colors ${
                    timeZoneMode === "WIB"
                      ? "bg-indigo-600 text-white shadow-xs dark:bg-indigo-500"
                      : "text-indigo-700 hover:bg-indigo-100/70 dark:text-indigo-300 dark:hover:bg-indigo-900/40"
                  }`}
                >
                  WIB
                </button>
                <button
                  type="button"
                  onClick={() => setTimeZoneMode("UTC")}
                  title="Coordinated Universal Time (Sinoptik WMO)"
                  className={`rounded px-1.5 py-0.5 transition-colors ${
                    timeZoneMode === "UTC"
                      ? "bg-indigo-600 text-white shadow-xs dark:bg-indigo-500"
                      : "text-indigo-700 hover:bg-indigo-100/70 dark:text-indigo-300 dark:hover:bg-indigo-900/40"
                  }`}
                >
                  UTC
                </button>
              </div>
              <ClockIcon className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="font-mono text-2xl font-bold tabular-nums tracking-tight text-indigo-900 dark:text-indigo-200">
              {activeTimeStr}
              <span className="ml-1.5 text-xs font-sans font-bold tracking-normal text-indigo-700 dark:text-indigo-300">
                {timeZoneMode}
              </span>
            </div>
            <p className="text-xs text-indigo-600 dark:text-indigo-400 font-mono tabular-nums truncate" title={activeDateStr}>
              {timeZoneMode === "WIB"
                ? `${utcTimeStr} UTC (WMO Sinoptik)`
                : `${wibTimeStr} WIB · ${activeDateStr}`}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Device Status Grid */}
      <div className="grid gap-6 md:grid-cols-2">
        {/* Active Devices */}
        <Card className="shadow-lg border-l-4 border-l-blue-500 dark:border-l-blue-400 dark:bg-gray-800/50">
          <CardHeader className="bg-gradient-to-r from-blue-50 to-cyan-50 dark:bg-none dark:bg-gray-800">
            <CardTitle className="flex items-center text-blue-800 dark:text-blue-300">
              <WifiIcon className="h-5 w-5 mr-2 text-blue-600 dark:text-blue-400" />
              Perangkat Aktif
            </CardTitle>
            <CardDescription className="text-blue-600 dark:text-blue-400">Monitoring real-time</CardDescription>
          </CardHeader>
          <CardContent className="pt-4 space-y-4">
            {devices.filter((d) => d.status === "online").length === 0 ? (
              <div className="text-center py-4 text-muted-foreground dark:text-gray-400">Tidak ada perangkat aktif</div>
            ) : (
              devices
                .filter((d) => d.status === "online")
                .slice(0, 3)
                .map((device) => (
                  <div
                    key={device.id}
                    onClick={() => router.push(`/dashboard/perangkat/${device.id}`)}
                    className="flex items-center justify-between p-3 bg-gradient-to-r from-blue-50 to-purple-50 rounded-lg dark:bg-gradient-to-r dark:from-gray-700/50 dark:to-gray-700 cursor-pointer hover:bg-blue-100 dark:hover:bg-gray-600 transition-colors group"
                  >
                    <div>
                      <h4 className="font-medium text-gray-800 dark:text-gray-200 group-hover:text-blue-700 dark:group-hover:text-blue-300 transition-colors">
                        {device.name}
                      </h4>
                      <p className="text-sm text-gray-600 dark:text-gray-400">{device.location}</p>
                    </div>
                    <div className="flex items-center space-x-3">
                      <Badge variant="default" className="bg-gradient-to-r from-green-500 to-emerald-500 text-white hidden sm:flex">
                        <WifiIcon className="h-3 w-3 mr-1" />
                        Online
                      </Badge>
                      <div className="text-right hidden sm:block">
                        <div className="text-sm font-medium text-gray-800 dark:text-gray-200">
                          {device.latestData?.temperature != null ? `${device.latestData.temperature.toFixed(1)}°C` : "N/A"}
                        </div>
                        <div className="flex items-center text-gray-600 dark:text-gray-400 justify-end">
                          <ThermometerIcon className="h-3 w-3" />
                          <span className="text-xs ml-1">Suhu</span>
                        </div>
                      </div>
                      <div className="text-right hidden md:block">
                        <div className="text-sm font-medium text-gray-800 dark:text-gray-200">
                          {device.latestData?.rainfall != null ? `${device.latestData.rainfall.toFixed(1)} mm` : "N/A"}
                        </div>
                        <div className="flex items-center text-gray-600 dark:text-gray-400 justify-end">
                          <CloudRainIcon className="h-3 w-3 text-cyan-500" />
                          <span className="text-xs ml-1">Hujan Hari Ini</span>
                        </div>
                      </div>
                      <Button size="icon" variant="ghost" className="h-8 w-8 text-gray-400 group-hover:text-blue-600 dark:group-hover:text-blue-400">
                        <ChevronRight className="h-5 w-5" />
                      </Button>
                    </div>
                  </div>
                ))
            )}
          </CardContent>
        </Card>

        {/* Recent Alerts */}
        <Card className="shadow-lg border-l-4 border-l-red-500 dark:border-l-red-400 dark:bg-gray-800/50">
          <CardHeader className="bg-gradient-to-r from-red-50 to-orange-50 dark:bg-none dark:bg-gray-800">
            <CardTitle className="flex items-center text-red-800 dark:text-red-300">
              <AlertTriangleIcon className="h-5 w-5 mr-2 text-red-600 dark:text-red-400" />
              Peringatan Terbaru
            </CardTitle>
            <CardDescription className="text-red-600 dark:text-red-400">
              Notifikasi sistem dan status perangkat
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-4 space-y-3">
            {devices.filter((d) => d.status === "offline").length === 0 &&
            lowBatteryNodes.length === 0 &&
            abnormalTempNodes.length === 0 &&
            recentAlerts.length === 0 ? (
              <div className="text-center py-4 text-muted-foreground dark:text-gray-400">
                <CheckCircleIcon className="h-8 w-8 mx-auto mb-2 text-green-500 dark:text-green-400" />
                <p className="font-medium text-sm text-gray-700 dark:text-gray-300">
                  Tidak ada peringatan terbaru
                </p>
              </div>
            ) : (
              <>
                {/* 1. Peringatan Suhu Naik Cepat & Anomali Suhu */}
                {abnormalTempNodes.map((node) => {
                  const isExtremeHeat = node.tempStatus === "extreme_high";
                  const isRapidRise = node.tempStatus === "rapid_rise";
                  const isSensorError = node.tempStatus === "sensor_error";
                  const isHeatWarning = node.tempStatus === "high_warning";
                  const isCold = node.tempStatus === "extreme_low";

                  let bgGradient =
                    "bg-gradient-to-r from-red-50 to-orange-50 dark:from-red-950/30 dark:to-orange-950/20 border-red-200/80 dark:border-red-900/50";
                  let badgeColor = "bg-red-600 text-white";
                  let badgeText = "PANAS EKSTREM";
                  let IconComponent = Flame;
                  let iconClass = "text-red-600 dark:text-red-400 animate-pulse";

                  if (isRapidRise) {
                    bgGradient =
                      "bg-gradient-to-r from-orange-50 to-amber-50 dark:from-orange-950/30 dark:to-amber-950/20 border-orange-200/80 dark:border-orange-900/50";
                    badgeColor = "bg-orange-500 text-white";
                    badgeText = "SUHU NAIK CEPAT";
                    IconComponent = TrendingUp;
                    iconClass = "text-orange-600 dark:text-orange-400";
                  } else if (isHeatWarning) {
                    bgGradient =
                      "bg-gradient-to-r from-amber-50 to-orange-50 dark:from-amber-950/30 dark:to-orange-950/20 border-amber-200/80 dark:border-amber-900/50";
                    badgeColor = "bg-amber-600 text-white";
                    badgeText = "WASPADA PANAS";
                    IconComponent = Flame;
                    iconClass = "text-amber-600 dark:text-amber-400";
                  } else if (isSensorError) {
                    bgGradient =
                      "bg-gradient-to-r from-purple-50 to-pink-50 dark:from-purple-950/30 dark:to-pink-950/20 border-purple-200/80 dark:border-purple-900/50";
                    badgeColor = "bg-purple-600 text-white";
                    badgeText = "SENSOR ERROR";
                    IconComponent = AlertTriangleIcon;
                    iconClass = "text-purple-600 dark:text-purple-400";
                  } else if (isCold) {
                    bgGradient =
                      "bg-gradient-to-r from-sky-50 to-blue-50 dark:from-sky-950/30 dark:to-blue-950/20 border-sky-200/80 dark:border-sky-900/50";
                    badgeColor = "bg-sky-600 text-white";
                    badgeText = "ANOMALI DINGIN";
                    IconComponent = Thermometer;
                    iconClass = "text-sky-600 dark:text-sky-400";
                  }

                  return (
                    <div
                      key={`temp-${node.deviceId}-${node.tempStatus}`}
                      className={`flex items-start space-x-3 p-3 rounded-lg border ${bgGradient}`}
                    >
                      <IconComponent className={`h-4 w-4 mt-1 shrink-0 ${iconClass}`} />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-medium text-gray-900 dark:text-gray-100">
                            Stasiun <span className="font-bold">{node.deviceName}</span>
                          </p>
                          <span className="font-mono text-xs font-bold text-slate-800 dark:text-slate-200">
                            {node.temperature !== null ? `${node.temperature.toFixed(1)}°C` : ""}
                          </span>
                        </div>
                        <p className="text-xs text-gray-600 dark:text-gray-400 mt-0.5">
                          {node.alert?.message ||
                            (isRapidRise
                              ? `Kenaikan drastis +${node.tempRiseDelta}°C dalam ${
                                  node.tempRiseIntervalMinutes || 5
                                } menit`
                              : "Anomali suhu terdeteksi di stasiun")}
                        </p>
                      </div>
                      <Badge className={`text-xs shrink-0 font-semibold ${badgeColor}`}>
                        {badgeText}
                      </Badge>
                    </div>
                  );
                })}
                {/* 1. Stasiun Offline */}
                {devices
                  .filter((d) => d.status === "offline")
                  .map((device) => {
                    const offlineDuration = device.lastUpdate ? Date.now() - device.lastUpdate : null
                    let offlineText = "beberapa waktu"
                    if (offlineDuration) {
                      const minutes = Math.floor(offlineDuration / 60000)
                      const hours = Math.floor(minutes / 60)
                      const days = Math.floor(hours / 24)
                      if (days > 0) offlineText = `${days} hari`
                      else if (hours > 0) offlineText = `${hours} jam`
                      else if (minutes > 0) offlineText = `${minutes} menit`
                    }
                    return (
                      <div
                        key={`offline-${device.id}`}
                        className="flex items-start space-x-3 p-3 bg-gradient-to-r from-orange-50 to-amber-50 rounded-lg dark:bg-gradient-to-r dark:from-orange-950/30 dark:to-amber-950/20 border border-orange-200/80 dark:border-orange-900/50"
                      >
                        <WifiOffIcon className="h-4 w-4 text-orange-600 dark:text-orange-400 mt-1 shrink-0" />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium text-gray-900 dark:text-gray-100">
                            Stasiun <span className="font-bold">{device.name}</span> Offline
                          </p>
                          <p className="text-xs text-gray-600 dark:text-gray-400 mt-0.5">
                            Hilang sinyal • Terakhir aktif sekitar {offlineText} yang lalu
                          </p>
                        </div>
                        <Badge variant="secondary" className="text-xs bg-orange-100 text-orange-800 dark:bg-orange-900/50 dark:text-orange-300 font-semibold shrink-0">
                          OFFLINE
                        </Badge>
                      </div>
                    )
                  })}

                {/* 2. Peringatan Baterai Rendah / Kritis */}
                {lowBatteryNodes.map((node) => {
                  const isCrit = node.batteryStatus === "critical"
                  return (
                    <div
                      key={`battery-${node.deviceId}`}
                      className={`flex items-start space-x-3 p-3 rounded-lg border ${
                        isCrit
                          ? "bg-gradient-to-r from-red-50 to-rose-50 dark:from-red-950/30 dark:to-rose-950/20 border-red-200/80 dark:border-red-900/50"
                          : "bg-gradient-to-r from-amber-50 to-yellow-50 dark:from-amber-950/30 dark:to-yellow-950/20 border-amber-200/80 dark:border-amber-900/50"
                      }`}
                    >
                      <BatteryWarning
                        className={`h-4 w-4 mt-1 shrink-0 ${
                          isCrit
                            ? "text-red-600 dark:text-red-400 animate-pulse"
                            : "text-amber-600 dark:text-amber-400"
                        }`}
                      />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-gray-900 dark:text-gray-100">
                          Stasiun <span className="font-bold">{node.deviceName}</span>: Baterai {isCrit ? "Kritis" : "Lemah"}
                        </p>
                        <p className="text-xs text-gray-600 dark:text-gray-400 mt-0.5">
                          Tegangan {node.volt ? `${node.volt.toFixed(2)} V` : "Rendah"} •{" "}
                          {isCrit
                            ? "Risiko padam segera, periksa pengisian daya!"
                            : "Pengisian solar cell rendah atau cuaca mendung"}
                        </p>
                      </div>
                      <Badge
                        variant={isCrit ? "destructive" : "secondary"}
                        className={`text-xs shrink-0 font-semibold ${
                          isCrit
                            ? "bg-red-600 text-white"
                            : "bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300"
                        }`}
                      >
                        {isCrit ? "DAYA KRITIS" : "BATERAI LEMAH"}
                      </Badge>
                    </div>
                  )
                })}

                {/* 3. Log Event Peringatan Terakhir */}
                {recentAlerts.map((alert) => (
                  <div
                    key={alert.id}
                    className="flex items-start space-x-3 p-3 bg-gradient-to-r from-red-50 to-pink-50 rounded-lg dark:bg-gradient-to-r dark:from-gray-700/50 dark:to-gray-700 border border-slate-200/60 dark:border-slate-700/60"
                  >
                    <AlertTriangleIcon className="h-4 w-4 text-red-600 dark:text-red-400 mt-1 shrink-0" />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-gray-800 dark:text-gray-200">{alert.message}</p>
                      <p className="text-xs text-gray-600 dark:text-gray-400 mt-0.5">
                        {new Date(alert.timestamp).toLocaleString("id-ID")} • {alert.device}
                      </p>
                    </div>
                    <Badge variant="destructive" className="text-xs shrink-0">
                      {alert.severity}
                    </Badge>
                  </div>
                ))}
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Device Performance Summary */}
      <Card className="shadow-lg border-l-4 border-l-indigo-500 dark:border-l-indigo-400 dark:bg-gray-800/50">
        <CardHeader className="bg-gradient-to-r from-indigo-50 to-purple-50 dark:bg-none dark:bg-gray-800">
          <CardTitle className="flex items-center text-indigo-800 dark:text-indigo-300">
            <GaugeIcon className="h-5 w-5 mr-2 text-indigo-600 dark:text-indigo-400" />
            Status Perangkat
          </CardTitle>
          <CardDescription className="text-indigo-600 dark:text-indigo-400">Kesehatan dan data setiap stasiun</CardDescription>
        </CardHeader>
        <CardContent className="pt-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {devices.map((device) => (
              <div 
                key={device.id} 
                onClick={() => router.push(`/dashboard/perangkat/${device.id}`)}
                className="p-4 bg-gradient-to-br from-gray-50 to-blue-50 rounded-lg dark:bg-gradient-to-br dark:from-gray-700/50 dark:to-gray-700 cursor-pointer hover:shadow-md hover:scale-[1.01] transition-all duration-200 border border-transparent hover:border-blue-200 dark:hover:border-blue-800"
              >
                <div className="flex items-center justify-between mb-2">
                  <h4 className="font-medium text-gray-800 dark:text-gray-200 truncate flex items-center gap-2">
                    {device.name}
                    <ExternalLink className="h-3 w-3 text-gray-400" />
                  </h4>
                  <div className={`flex items-center ${getStatusColor(device.status)}`}>
                    {device.status === "online" ? <WifiIcon className="h-4 w-4" /> : <WifiOffIcon className="h-4 w-4" />}
                  </div>
                </div>
                <div className="space-y-2 text-sm">
                  <div className="flex justify-between">
                    <span className="text-gray-600 dark:text-gray-400">Suhu:</span>
                    <span className="font-medium text-gray-800 dark:text-gray-200">
                      {device.latestData?.temperature?.toFixed(1) ?? "N/A"}°C
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-600 dark:text-gray-400">Kelembapan:</span>
                    <span className="font-medium text-gray-800 dark:text-gray-200">
                      {device.latestData?.humidity?.toFixed(1) ?? "N/A"}%
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-600 dark:text-gray-400">Tekanan Udara:</span>
                    <span className="font-medium text-gray-800 dark:text-gray-200">
                      {device.latestData?.pressure?.toFixed(1) ?? "N/A"} hPa
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-600 dark:text-gray-400">Hujan Hari Ini:</span>
                    <span className="font-medium text-gray-800 dark:text-gray-200">
                      {device.latestData?.rainfall != null ? `${device.latestData.rainfall.toFixed(1)} mm` : "N/A"}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-600 dark:text-gray-400">Laju Hujan:</span>
                    <span className="font-medium text-gray-800 dark:text-gray-200">
                      {device.latestData?.rainrate != null ? `${device.latestData.rainrate.toFixed(1)} mm/j` : "N/A"}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-600 dark:text-gray-400">Tegangan:</span>
                    <span className="font-medium text-gray-800 dark:text-gray-200">
                      {device.latestData?.volt?.toFixed(2) ?? "N/A"} V
                    </span>
                  </div>
                  <div className="flex justify-between items-center text-xs text-gray-500 dark:text-gray-400 pt-1 border-t border-gray-200 dark:border-gray-600 mt-2">
                    <span>Update terakhir:</span>
                    <span>{device.lastUpdate ? new Date(device.lastUpdate).toLocaleTimeString("id-ID") : "N/A"}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}