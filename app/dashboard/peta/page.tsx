// app/dashboard/peta/page.tsx
"use client";

import { useMemo, useState, useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import { useAuth } from "@/hooks/useAuth";
import { fetchAllDevices } from "@/lib/FetchingDevice";
import { filterPhysicalDevices } from "@/lib/nodeRole";
import { fetchSensorData } from "@/lib/apiClient";
import { StationData } from "@/components/peta/StationMarkerPopup";
import { SensorDataPoint } from "@/components/peta/OneHourTrendChart";
import {
  RefreshCw,
  Search,
  Globe,
  Maximize2,
  Minimize2,
  Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  KEBUMEN_DEFAULT_STATIONS,
  generateRealistic1HourHistory,
} from "@/lib/data/kebumenStations";
import {
  seedBenchmarkDevicesIfEmpty,
  fetchLiveERA5WeatherForStations,
} from "@/lib/FetchingBenchmarkDevice";
import { PageHeaderBanner } from "@/components/ui/PageHeaderBanner";
import "leaflet/dist/leaflet.css";

function PetaPageContent() {
  const { user } = useAuth();
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab");
  const layerParam = searchParams.get("layer");

  const [deviceData, setDeviceData] = useState<StationData[]>(KEBUMEN_DEFAULT_STATIONS);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [lastRefreshed, setLastRefreshed] = useState<Date>(new Date());
  const [isFullscreen, setIsFullscreen] = useState(false);

  const loadData = async () => {
    setLoading(true);
    try {
      // 1. Fetch benchmark devices from Firestore benchmarkdevices collection
      let benchmarkStations: StationData[] = [];
      try {
        const firestoreDevices = await seedBenchmarkDevicesIfEmpty();
        if (firestoreDevices && firestoreDevices.length > 0) {
          // Live fetch real-time atmospheric readings from ECMWF / ERA5
          const liveWeatherMap = await fetchLiveERA5WeatherForStations(firestoreDevices);

          benchmarkStations = firestoreDevices.map((b) => {
            const live = liveWeatherMap[b.id];
            const temp = live ? live.temp : 29.0;
            const hum = live ? live.hum : 75;
            const pressure = live ? live.pressure : 1012;
            const rainfall = live ? live.rainfall : 0.0;
            const windSpeed = live ? live.windSpeed : 6.0;
            const windDirection = live ? live.windDirection : 135;
            const history1h =
              live && live.history1h && live.history1h.length > 0
                ? live.history1h
                : generateRealistic1HourHistory(temp, hum, pressure, rainfall, windSpeed, windDirection);

            return {
              id: b.id,
              name: b.name,
              location: b.location || "Kabupaten Kebumen",
              lat: b.lat,
              lng: b.lng,
              temp,
              hum,
              pressure,
              rainfall,
              rainrate: live?.rainrate ?? 0.0,
              windSpeed,
              windDirection,
              status: b.status,
              batteryVolt: live?.batteryVolt ?? 4.15,
              lastUpdate: live ? "Live ERA5 / ECMWF" : "Standby",
              history1h,
            };
          });
        } else {
          benchmarkStations = [...KEBUMEN_DEFAULT_STATIONS];
        }
      } catch (fErr) {
        console.warn("Firestore benchmark fetch error, using fallback stations:", fErr);
        benchmarkStations = [...KEBUMEN_DEFAULT_STATIONS];
      }

      let mergedStations: StationData[] = [...benchmarkStations];

      // 2. Fetch authenticated user's physical hardware IoT devices (exclude reanalysis validator nodes)
      if (user) {
        const devices = filterPhysicalDevices(await fetchAllDevices(user.uid));

        if (devices && devices.length > 0) {
          const userDevicePromises = devices.map(async (device) => {
            let temp = 29.0;
            let hum = 75;
            let pressure = 1012;
            let rainfall = 0;
            let lastUpdate = "Terhubung";
            let history1h: SensorDataPoint[] = [];

            if (device.authToken) {
              try {
                // Fetch last 24 points to construct rich 1-hour time series
                const sensorData = await fetchSensorData(device.authToken, 24);
                if (sensorData && sensorData.length > 0) {
                  // Latest reading
                  const latest = sensorData[sensorData.length - 1];
                  temp = latest.temperature;
                  hum = latest.humidity;
                  pressure = latest.pressure || 1012;
                  rainfall = latest.rainfall || 0;
                  lastUpdate = latest.timeFormatted || "Baru saja";

                  history1h = sensorData.map((s) => ({
                    time: s.timeFormatted ? s.timeFormatted.substring(0, 5) : "--:--",
                    timestamp: s.timestamp,
                    temperature: s.temperature,
                    humidity: s.humidity,
                    pressure: s.pressure,
                    rainfall: s.rainfall,
                    rainrate: s.rainrate,
                    windSpeed: 0,
                  }));
                }
              } catch (e) {
                console.error("Error fetching sensor data for", device.name, e);
              }
            }

            if (history1h.length === 0) {
              history1h = generateRealistic1HourHistory(temp, hum, pressure, rainfall);
            }

            // If coordinates are missing, position relative to Kebumen area
            const lat = device.coordinates?.lat && device.coordinates.lat !== 0 ? device.coordinates.lat : -7.685;
            const lng = device.coordinates?.lng && device.coordinates.lng !== 0 ? device.coordinates.lng : 109.655;

            return {
              id: device.id,
              name: device.name,
              location: device.location || "Perangkat Lapangan Meteo-Sense",
              lat,
              lng,
              temp,
              hum,
              pressure,
              rainfall,
              status: "online" as const,
              lastUpdate,
              batteryVolt: 4.10,
              history1h,
            };
          });

          const userResults = await Promise.all(userDevicePromises);
          mergedStations = [...userResults, ...benchmarkStations];
        }
      }

      setDeviceData(mergedStations);
      setLastRefreshed(new Date());
    } catch (err) {
      console.error("Error loading map data", err);
      setDeviceData(KEBUMEN_DEFAULT_STATIONS);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [user]);

  // Filtered devices based on search query
  const filteredDevices = useMemo(() => {
    if (!searchQuery.trim()) return deviceData;
    const q = searchQuery.toLowerCase();
    return deviceData.filter(
      (d) =>
        d.name.toLowerCase().includes(q) ||
        (d.location && d.location.toLowerCase().includes(q))
    );
  }, [deviceData, searchQuery]);

  // Aggregate Metrics Summary
  const stats = useMemo(() => {
    if (deviceData.length === 0) {
      return { avgTemp: 0, avgHum: 0, activeCount: 0 };
    }
    const temps = deviceData.map((d) => d.temp || 29);
    const hums = deviceData.map((d) => d.hum || 75);
    const avgTemp = temps.reduce((a, b) => a + b, 0) / temps.length;
    const avgHum = hums.reduce((a, b) => a + b, 0) / hums.length;
    const activeCount = deviceData.filter((d) => d.status !== "offline").length;

    return {
      avgTemp: Number(avgTemp.toFixed(1)),
      avgHum: Math.round(avgHum),
      activeCount,
    };
  }, [deviceData]);

  // Dynamic import for SeasonalPredictionMap component (SSR disabled)
  const SeasonalPredictionMap = useMemo(
    () =>
      dynamic(() => import("@/components/prediksi-musim/SeasonalPredictionMap"), {
        loading: () => (
          <div className="h-full w-full flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-900">
            <Loader2 className="h-8 w-8 animate-spin text-indigo-600 mb-3" />
            <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">
              Memuat Peta Geospasial &amp; Prakiraan Musim...
            </p>
          </div>
        ),
        ssr: false,
      }),
    []
  );

  return (
    <div className="h-full w-full space-y-4">
      {/* Unified Single Header Banner */}
      <PageHeaderBanner
        gradient="indigo"
        icon={Globe}
        title="Sistem Informasi Geografis"
        subtitle="Pemantauan spasial stasiun cuaca otomatis (AWS) dan observasi wilayah secara real-time"
        actions={
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:flex-initial">
              <Search className="absolute left-3 top-2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                placeholder="Cari stasiun/lokasi..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-8 pr-3 py-1 text-xs rounded-xl bg-slate-900/80 text-white border border-slate-700 w-full sm:w-48 focus:outline-hidden focus:ring-1 focus:ring-indigo-400 placeholder:text-slate-400 h-8"
              />
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={loadData}
              disabled={loading}
              className="gap-1.5 text-xs font-semibold text-white bg-slate-800/90 hover:bg-slate-700 border-slate-700 shadow-sm h-8 shrink-0 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 text-indigo-400 ${loading ? "animate-spin" : ""}`} />
              <span className="hidden sm:inline">Segarkan</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsFullscreen(!isFullscreen)}
              className="gap-1.5 text-xs font-semibold text-white bg-indigo-600/90 hover:bg-indigo-600 border-indigo-500 shadow-sm h-8 shrink-0 cursor-pointer"
              title="Buka Peta Mode Layar Penuh"
            >
              {isFullscreen ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">{isFullscreen ? "Keluar" : "Layar Penuh"}</span>
            </Button>
          </div>
        }
      />

      {/* Main Single Map Container */}
      <div className="h-[calc(100dvh-150px)] min-h-[640px] w-full rounded-2xl sm:rounded-3xl border border-slate-200/80 dark:border-slate-800 shadow-md overflow-hidden relative bg-slate-100 dark:bg-slate-950">
        {loading && (
          <div className="absolute inset-0 z-[1000] flex items-center justify-center bg-white/70 dark:bg-slate-950/70 backdrop-blur-sm">
            <div className="flex flex-col items-center gap-2">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-indigo-600"></div>
              <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                Memperbarui Data Telemetri Geografis...
              </p>
            </div>
          </div>
        )}

        <SeasonalPredictionMap
          stations={filteredDevices}
          isFullscreen={isFullscreen}
          onToggleFullscreen={() => setIsFullscreen((prev) => !prev)}
          stats={stats}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
        />
      </div>
    </div>
  );
}

export default function PetaPage() {
  return (
    <Suspense
      fallback={
        <div className="flex flex-col items-center justify-center h-[60vh] space-y-3">
          <Loader2 className="h-8 w-8 animate-spin text-indigo-500" />
          <p className="text-xs text-slate-500">Memuat Sistem Informasi Geografis...</p>
        </div>
      }
    >
      <PetaPageContent />
    </Suspense>
  );
}
