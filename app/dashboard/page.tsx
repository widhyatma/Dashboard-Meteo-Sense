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

function formatRelativeAge(tsMs?: number | null, nowMs: number = Date.now()): string {
  if (!tsMs) return "Belum ada data"
  const diffSec = Math.max(0, Math.floor((nowMs - tsMs) / 1000))
  if (diffSec < 60) return "Baru saja"
  const mins = Math.floor(diffSec / 60)
  if (mins < 60) return `${mins}m lalu`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}j lalu`
  const days = Math.floor(hours / 24)
  return `${days}h lalu`
}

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

  const offlineDevicesCount = Math.max(0, deviceStats.totalDevices - deviceStats.onlineDevices)
  const activeWarningsCount = lowBatteryNodes.length + abnormalTempNodes.length + offlineDevicesCount
  const nowMs = currentTime ? currentTime.getTime() : Date.now()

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
        <Card className="rounded-xl border border-slate-200 border-t-2 border-t-blue-500 dark:border-slate-800 dark:border-t-blue-500 bg-gradient-to-b from-blue-50/40 to-white dark:from-blue-950/15 dark:to-slate-900 shadow-2xs">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
              Total Perangkat
            </CardTitle>
            <span className="p-1.5 rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
              <RadioIcon className="h-4 w-4" />
            </span>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
              {deviceStats.totalDevices}
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              <span className="font-medium text-emerald-700 dark:text-emerald-400">{deviceStats.onlineDevices} online</span>
              {" · "}
              <span className={offlineDevicesCount > 0 ? "font-medium text-rose-600 dark:text-rose-400" : ""}>
                {offlineDevicesCount} offline
              </span>
            </p>
          </CardContent>
        </Card>

        <Card className={`rounded-xl border border-slate-200 border-t-2 dark:border-slate-800 bg-gradient-to-b shadow-2xs ${
          activeWarningsCount === 0
            ? "border-t-emerald-500 dark:border-t-emerald-500 from-emerald-50/40 to-white dark:from-emerald-950/15 dark:to-slate-900"
            : "border-t-amber-500 dark:border-t-amber-500 from-amber-50/40 to-white dark:from-amber-950/15 dark:to-slate-900"
        }`}>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
              Kesehatan Jaringan
            </CardTitle>
            <span className={`p-1.5 rounded-lg ${
              activeWarningsCount === 0
                ? "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400"
                : "bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400"
            }`}>
              <WifiIcon className="h-4 w-4" />
            </span>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
              {deviceStats.onlineDevices}
              <span className="text-sm font-normal text-slate-400">/{deviceStats.totalDevices}</span>
            </div>
            <p className="mt-1 text-xs tabular-nums">
              {activeWarningsCount === 0 ? (
                <span className="text-emerald-700 dark:text-emerald-400 font-medium">Semua node &amp; daya normal</span>
              ) : (
                <span className="text-amber-700 dark:text-amber-400 font-medium">
                  {activeWarningsCount} perhatian aktif
                </span>
              )}
            </p>
          </CardContent>
        </Card>

        <Card
          className="rounded-xl border border-slate-200 border-t-2 border-t-indigo-500 dark:border-slate-800 dark:border-t-indigo-500 bg-gradient-to-b from-indigo-50/40 to-white dark:from-indigo-950/15 dark:to-slate-900 shadow-2xs"
          aria-label={currentTime ? `Waktu sistem ${activeTimeStr} ${timeZoneMode}` : "Waktu sistem"}
        >
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
              Waktu Sistem
            </CardTitle>
            <div className="flex items-center gap-2">
              <div
                role="group"
                aria-label="Pilih zona waktu"
                className="inline-flex items-center rounded-md bg-slate-100 p-0.5 text-[10px] font-semibold dark:bg-slate-800"
              >
                <button
                  type="button"
                  onClick={() => setTimeZoneMode("WIB")}
                  title="Waktu Indonesia Barat (UTC+7)"
                  className={`rounded px-1.5 py-0.5 transition-colors ${
                    timeZoneMode === "WIB"
                      ? "bg-white text-blue-700 shadow-2xs dark:bg-slate-900 dark:text-blue-400"
                      : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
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
                      ? "bg-white text-blue-700 shadow-2xs dark:bg-slate-900 dark:text-blue-400"
                      : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
                  }`}
                >
                  UTC
                </button>
              </div>
              <span className="p-1.5 rounded-lg bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400 shrink-0" aria-hidden="true">
                <ClockIcon className="h-4 w-4" />
              </span>
            </div>
          </CardHeader>
          <CardContent>
            <div className="font-mono text-2xl font-bold tabular-nums tracking-tight text-slate-900 dark:text-slate-100">
              {activeTimeStr}
              <span className="ml-1.5 text-xs font-sans font-semibold tracking-normal text-blue-600 dark:text-blue-400">
                {timeZoneMode}
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate" title={activeDateStr}>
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
        <Card className="rounded-xl border border-slate-200 border-t-2 border-t-emerald-500 dark:border-slate-800 dark:border-t-emerald-500 bg-white dark:bg-slate-900 shadow-2xs overflow-hidden">
          <CardHeader className="pb-3 bg-emerald-50/35 dark:bg-emerald-950/15 border-b border-slate-100 dark:border-slate-800">
            <CardTitle className="flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-slate-100">
              <span className="p-1.5 rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400">
                <WifiIcon className="h-4 w-4" />
              </span>
              Perangkat Aktif
            </CardTitle>
            <CardDescription className="text-xs text-slate-500 dark:text-slate-400">
              Monitoring real-time
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-4 space-y-2.5">
            {devices.filter((d) => d.status === "online").length === 0 ? (
              <div className="text-center py-6 text-sm text-muted-foreground">Tidak ada perangkat aktif</div>
            ) : (
              devices
                .filter((d) => d.status === "online")
                .slice(0, 3)
                .map((device) => (
                  <div
                    key={device.id}
                    onClick={() => router.push(`/dashboard/perangkat/${device.id}`)}
                    className="flex items-center justify-between gap-3 p-3 rounded-lg border border-emerald-200/70 dark:border-emerald-900/40 bg-emerald-50/30 dark:bg-emerald-950/15 cursor-pointer hover:border-emerald-300 dark:hover:border-emerald-800 transition-colors group"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full bg-emerald-500 shrink-0" />
                        <h4 className="font-semibold text-sm text-slate-900 dark:text-slate-100 truncate group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
                          {device.name}
                        </h4>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5 pl-4">
                        {device.location} · {formatRelativeAge(device.lastUpdate, nowMs)}
                      </p>
                    </div>
                    <div className="flex items-center gap-4 shrink-0 tabular-nums">
                      <div className="text-right hidden sm:block">
                        <div className="text-sm font-semibold text-orange-700 dark:text-orange-300">
                          {device.latestData?.temperature != null ? `${device.latestData.temperature.toFixed(1)}°C` : "—"}
                        </div>
                        <div className="text-[11px] text-sky-600 dark:text-sky-400">
                          RH {device.latestData?.humidity != null ? `${device.latestData.humidity.toFixed(0)}%` : "—"}
                        </div>
                      </div>
                      <div className="text-right hidden md:block">
                        <div className="text-sm font-semibold text-cyan-700 dark:text-cyan-300">
                          {device.latestData?.rainfall != null ? `${device.latestData.rainfall.toFixed(1)} mm` : "—"}
                        </div>
                        <div className="text-[11px] text-emerald-600 dark:text-emerald-400">
                          {device.latestData?.volt != null ? `${device.latestData.volt.toFixed(2)} V` : "—"}
                        </div>
                      </div>
                      <ChevronRight className="h-4 w-4 text-slate-400 group-hover:text-blue-500 group-hover:translate-x-0.5 transition-all" />
                    </div>
                  </div>
                ))
            )}
          </CardContent>
        </Card>

        {/* Recent Alerts */}
        <Card className="rounded-xl border border-slate-200 border-t-2 border-t-rose-500 dark:border-slate-800 dark:border-t-rose-500 bg-white dark:bg-slate-900 shadow-2xs overflow-hidden">
          <CardHeader className="pb-3 bg-rose-50/30 dark:bg-rose-950/15 border-b border-slate-100 dark:border-slate-800">
            <CardTitle className="flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-slate-100">
              <span className="p-1.5 rounded-lg bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400">
                <AlertTriangleIcon className="h-4 w-4" />
              </span>
              Peringatan Terbaru
            </CardTitle>
            <CardDescription className="text-xs text-slate-500 dark:text-slate-400">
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
                    "bg-rose-50/70 dark:bg-rose-950/25 border-rose-200 dark:border-rose-900/50";
                  let badgeColor = "bg-rose-600 text-white";
                  let badgeText = "PANAS EKSTREM";
                  let IconComponent = Flame;
                  let iconClass = "text-rose-600 dark:text-rose-400";

                  if (isRapidRise) {
                    bgGradient =
                      "bg-orange-50/70 dark:bg-orange-950/25 border-orange-200 dark:border-orange-900/50";
                    badgeColor = "bg-orange-600 text-white";
                    badgeText = "SUHU NAIK CEPAT";
                    IconComponent = TrendingUp;
                    iconClass = "text-orange-600 dark:text-orange-400";
                  } else if (isHeatWarning) {
                    bgGradient =
                      "bg-amber-50/70 dark:bg-amber-950/25 border-amber-200 dark:border-amber-900/50";
                    badgeColor = "bg-amber-600 text-white";
                    badgeText = "WASPADA PANAS";
                    IconComponent = Flame;
                    iconClass = "text-amber-600 dark:text-amber-400";
                  } else if (isSensorError) {
                    bgGradient =
                      "bg-purple-50/70 dark:bg-purple-950/25 border-purple-200 dark:border-purple-900/50";
                    badgeColor = "bg-purple-600 text-white";
                    badgeText = "SENSOR ERROR";
                    IconComponent = AlertTriangleIcon;
                    iconClass = "text-purple-600 dark:text-purple-400";
                  } else if (isCold) {
                    bgGradient =
                      "bg-sky-50/70 dark:bg-sky-950/25 border-sky-200 dark:border-sky-900/50";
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
                        className="flex items-start space-x-3 p-3 bg-orange-50/70 rounded-lg dark:bg-orange-950/25 border border-orange-200 dark:border-orange-900/50"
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
                          ? "bg-rose-50/70 dark:bg-rose-950/25 border-rose-200 dark:border-rose-900/50"
                          : "bg-amber-50/70 dark:bg-amber-950/25 border-amber-200 dark:border-amber-900/50"
                      }`}
                    >
                      <BatteryWarning
                        className={`h-4 w-4 mt-1 shrink-0 ${
                          isCrit
                            ? "text-rose-600 dark:text-rose-400"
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
                    className="flex items-start space-x-3 p-3 bg-slate-50 rounded-lg dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700"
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
      <Card className="rounded-xl border border-slate-200 border-t-2 border-t-blue-500 dark:border-slate-800 dark:border-t-blue-500 bg-white dark:bg-slate-900 shadow-2xs overflow-hidden">
        <CardHeader className="pb-3 bg-blue-50/35 dark:bg-blue-950/15 border-b border-slate-100 dark:border-slate-800">
          <CardTitle className="flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-slate-100">
            <span className="p-1.5 rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
              <GaugeIcon className="h-4 w-4" />
            </span>
            Status Perangkat
          </CardTitle>
          <CardDescription className="text-xs text-slate-500 dark:text-slate-400">
            Kesehatan dan data setiap stasiun
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {devices.map((device) => {
              const isOnline = device.status === "online"
              const volt = device.latestData?.volt
              const isLowVolt = volt != null && volt < 11.8

              return (
                <div
                  key={device.id}
                  onClick={() => router.push(`/dashboard/perangkat/${device.id}`)}
                  className={`rounded-xl border border-slate-200 border-t-2 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-4 cursor-pointer hover:border-slate-300 dark:hover:border-slate-700 transition-colors group ${
                    isOnline
                      ? "border-t-emerald-500 dark:border-t-emerald-500"
                      : "border-t-rose-500 dark:border-t-rose-500"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 mb-3">
                    <div className="min-w-0">
                      <h4 className="font-semibold text-sm text-slate-900 dark:text-slate-100 truncate flex items-center gap-1 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
                        <span className="truncate">{device.name}</span>
                        <ChevronRight className="h-3.5 w-3.5 text-slate-400 group-hover:text-blue-500 group-hover:translate-x-0.5 transition-all shrink-0" />
                      </h4>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {device.location}
                      </p>
                    </div>
                    <Badge
                      variant="outline"
                      className={
                        isOnline
                          ? "shrink-0 gap-1 border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300 text-[10px] font-medium"
                          : "shrink-0 gap-1 border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300 text-[10px] font-medium"
                      }
                    >
                      <span className={`h-1.5 w-1.5 rounded-full ${isOnline ? "bg-emerald-500" : "bg-rose-500"}`} />
                      {isOnline ? "Online" : "Offline"}
                    </Badge>
                  </div>

                  {/* Primary Meteorological Readings */}
                  <div className="grid grid-cols-3 gap-2 py-2 border-y border-slate-100 dark:border-slate-800 tabular-nums">
                    <div className="rounded-lg bg-orange-50/70 dark:bg-orange-950/20 px-2 py-1.5">
                      <div className="text-[10px] font-medium text-orange-700/80 dark:text-orange-300/80">Suhu</div>
                      <div className="text-sm font-bold text-orange-700 dark:text-orange-300 mt-0.5">
                        {device.latestData?.temperature != null ? `${device.latestData.temperature.toFixed(1)}°C` : "—"}
                      </div>
                    </div>
                    <div className="rounded-lg bg-sky-50/70 dark:bg-sky-950/20 px-2 py-1.5">
                      <div className="text-[10px] font-medium text-sky-700/80 dark:text-sky-300/80">Kelembapan</div>
                      <div className="text-sm font-bold text-sky-700 dark:text-sky-300 mt-0.5">
                        {device.latestData?.humidity != null ? `${device.latestData.humidity.toFixed(1)}%` : "—"}
                      </div>
                    </div>
                    <div className="rounded-lg bg-cyan-50/70 dark:bg-cyan-950/20 px-2 py-1.5">
                      <div className="text-[10px] font-medium text-cyan-700/80 dark:text-cyan-300/80">Hujan</div>
                      <div className="text-sm font-bold text-cyan-700 dark:text-cyan-300 mt-0.5">
                        {device.latestData?.rainfall != null ? `${device.latestData.rainfall.toFixed(1)} mm` : "—"}
                      </div>
                    </div>
                  </div>

                  {/* Secondary Diagnostics */}
                  <div className="grid grid-cols-3 gap-2 pt-2.5 text-xs tabular-nums">
                    <div>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400 block">Tekanan</span>
                      <span className="font-medium text-slate-800 dark:text-slate-200">
                        {device.latestData?.pressure != null ? `${device.latestData.pressure.toFixed(1)} hPa` : "—"}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400 block">Laju</span>
                      <span className="font-medium text-slate-800 dark:text-slate-200">
                        {device.latestData?.rainrate != null ? `${device.latestData.rainrate.toFixed(1)} mm/j` : "—"}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400 block">Tegangan</span>
                      <span
                        className={`font-medium ${
                          isLowVolt
                            ? "text-amber-700 dark:text-amber-400"
                            : "text-slate-800 dark:text-slate-200"
                        }`}
                      >
                        {volt != null ? `${volt.toFixed(2)} V` : "—"}
                      </span>
                    </div>
                  </div>

                  <div className="flex justify-between items-center text-[11px] text-slate-500 dark:text-slate-400 pt-2.5 mt-2.5 border-t border-slate-200/70 dark:border-slate-800 tabular-nums">
                    <span>Update terakhir</span>
                    <span>
                      {device.lastUpdate
                        ? `${formatRelativeAge(device.lastUpdate, nowMs)} · ${new Date(device.lastUpdate).toLocaleTimeString("en-GB", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit", hour12: false })}`
                        : "Belum ada"}
                    </span>
                  </div>
                </div>
              )
            })}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}