// dashboard/data/page.tsx
"use client";

import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  CloudRainIcon,
  GaugeIcon,
  RefreshCwIcon,
  Download,
  Plus,
  Trash2,
  ThermometerSun,
  Droplets,
  Sprout,
  CloudRainWind,
  EditIcon,
  Sun,
  Thermometer,
  Zap,
  ChevronLeft,
  ChevronRight,
  Clock,
  RotateCcw,
  CalendarDays,
  Search,
} from "lucide-react";
import { format, isSameDay, subDays, addDays, startOfDay, endOfDay, isFuture } from "date-fns";
import { id as idLocale } from "date-fns/locale";
import { Badge } from "@/components/ui/badge";
import { useAuth } from "@/hooks/useAuth";
import { cn } from "@/lib/utils";
import { Device, fetchAllDevices } from "@/lib/FetchingDevice";
import { filterPhysicalDevices } from "@/lib/nodeRole";
import { PageHeaderBanner } from "@/components/ui/PageHeaderBanner";
import { DataCompletenessHeatmap } from "@/components/shared/DataCompletenessHeatmap";
import { detectActiveNodeVariables } from "@/components/koreksi-data/nodeVariables";
import {
  getStoredActiveSensorId,
  setStoredActiveSensorId,
  resolveActiveSensorId,
} from "@/lib/activeSensorStorage";
import {
  SensorDate,
  deleteSensorData,
  editSensorDataByTimestamp,
  deleteSensorDataByTimestamp,
} from "@/lib/FetchingSensorData";
import {
  fetchSensorDataByDateRangeWithMeta,
  fetchSensorDataByValue,
  fetchSensorDataDelta,
} from "@/lib/apiClient";
import { mergeDeltaReadings } from "@/lib/smartPollingUtils";
import { useSmartRtdbPolling } from "@/hooks/useSmartRtdbPolling";
import { filterByTimeRange, getPlotlyTimeJakarta } from "@/lib/timeUtils";
import { alignLiveRangeWindow } from "@/lib/sensorRangeNormalization";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { DateRangePicker } from "@/components/ui/date-range-picker";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Tabs,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Label } from "@/components/ui/label";
import { DateRange } from "react-day-picker";
import dynamic from "next/dynamic";

const ChartComponent = dynamic(() => import("@/components/ChartComponent"), {
  ssr: false,
  loading: () => <Skeleton className="h-[300px] w-full" />,
});

// Define the structure for selectable periods
interface Period {
  label: string;
  valueInMinutes: number;
}

// Define the structure for table data
interface WeatherData {
  timestamp: number;
  date: string;
  temperature: number;
  humidity: number;
  pressure: number;
  dew: number;
  rainfall: number;
  rainrate: number;
  lux: number;
  soil_temp: number;
  volt: number;
}

type NumericSensorKey = Exclude<keyof WeatherData, "timestamp" | "date">;

interface SensorFieldConfig {
  key: NumericSensorKey;
  label: string;
  unit: string;
  step: string;
  min?: string;
}

interface SensorOption {
  label: string;
  value: string;
}

interface SensorFormState {
  timestamp: number;
  date: string;
  values: Record<NumericSensorKey, string>;
}

// Daftar periode yang bisa dipilih
const periods: Period[] = [
  { label: "15 Menit", valueInMinutes: 15 },
  { label: "30 Menit", valueInMinutes: 30 },
  { label: "1 Jam", valueInMinutes: 60 },
  { label: "3 Jam", valueInMinutes: 3 * 60 },
  { label: "6 Jam", valueInMinutes: 6 * 60 },
  { label: "12 Jam", valueInMinutes: 12 * 60 },
  { label: "24 Jam", valueInMinutes: 24 * 60 },
];

// Preset skala waktu lebih pendek (Button Select)
const shortPeriods: { label: string; shortLabel: string; valueInMinutes: number }[] = [
  { label: "1 Jam", shortLabel: "1J", valueInMinutes: 60 },
  { label: "3 Jam", shortLabel: "3J", valueInMinutes: 3 * 60 },
  { label: "6 Jam", shortLabel: "6J", valueInMinutes: 6 * 60 },
  { label: "12 Jam", shortLabel: "12J", valueInMinutes: 12 * 60 },
  { label: "24 Jam", shortLabel: "24J", valueInMinutes: 24 * 60 },
];

// Konfigurasi field sensor untuk input fields
const sensorFields: SensorFieldConfig[] = [
  { key: "temperature", label: "Suhu (°C)", unit: "°C", step: "0.01" },
  { key: "humidity", label: "Kelembapan (%)", unit: "%", step: "0.01", min: "0" },
  { key: "pressure", label: "Tekanan (hPa)", unit: "hPa", step: "0.01" },
  { key: "dew", label: "Titik Embun (°C)", unit: "°C", step: "0.01" },
  { key: "rainfall", label: "Curah Hujan (mm)", unit: "mm", step: "0.01", min: "0" },
  { key: "rainrate", label: "Laju Hujan (mm/jam)", unit: "mm/jam", step: "0.01", min: "0" },
  { key: "lux", label: "Intensitas Cahaya (lux)", unit: "lux", step: "0.01", min: "0" },
  { key: "soil_temp", label: "Suhu Tanah (°C)", unit: "°C", step: "0.01" },
  { key: "volt", label: "Tegangan (V)", unit: "V", step: "0.01", min: "0" },
];

const COMMON_LAYOUT = {
  autosize: true,
  margin: { l: 60, r: 40, t: 40, b: 60 },
  paper_bgcolor: "transparent",
  plot_bgcolor: "transparent",
  font: {
    family: "Inter, Roboto, sans-serif",
    color: "#64748b",
  },
  xaxis: {
    gridcolor: "rgba(203, 213, 225, 0.2)",
    title: {
      font: { size: 14, color: "#475569" },
    },
    nticks: 10,
  },
  yaxis: {
    gridcolor: "rgba(203, 213, 225, 0.2)",
    title: { font: { size: 14, color: "#475569" } },
    nticks: 10,
  },
  legend: {
    orientation: "h" as const,
    y: -0.3,
    yanchor: "top" as const,
    font: { size: 12 },
  },
  hovermode: "closest" as const,
};

// Helper format 2 desimal
const fmt2 = (n: number) => (Number.isFinite(n) ? n.toFixed(2) : "0.00");

// Helper escape nilai CSV agar koma di tanggal tidak memecah kolom di Excel
const escapeCsvField = (value: string | number) => {
  const str = String(value);
  if (str.includes(",") || str.includes('"') || str.includes("\n")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
};

// Fungsi untuk mendapatkan domain sumbu Y berbasis data aktual (BUKAN 0!)
function getYAxisDomain(data: number[], unit: string = "") {
  const valid = data.filter((v) => typeof v === "number" && Number.isFinite(v) && !Number.isNaN(v));
  if (valid.length === 0) return [-1, 1];

  if (unit === "mm" || unit === "mm/jam") {
    const max = Math.max(...valid);
    return [0, max > 0 ? Number((max * 1.1).toFixed(2)) : 10];
  }

  let min = Math.min(...valid);
  let max = Math.max(...valid);

  if (min === max) {
    min -= 1;
    max += 1;
  } else {
    const padding = (max - min) * 0.05;
    min -= padding;
    max += padding;
  }

  if (unit === "%") {
    min = Math.max(0, min);
    max = Math.min(100, max);
  }

  return [Number(min.toFixed(2)), Number(max.toFixed(2))];
}

function toFormState(row: WeatherData): SensorFormState {
  return {
    timestamp: row.timestamp,
    date: row.date,
    values: {
      temperature: String(row.temperature ?? 0),
      humidity: String(row.humidity ?? 0),
      pressure: String(row.pressure ?? 0),
      dew: String(row.dew ?? 0),
      rainfall: String(row.rainfall ?? 0),
      rainrate: String(row.rainrate ?? 0),
      lux: String(row.lux ?? 0),
      soil_temp: String(row.soil_temp ?? 0),
      volt: String(row.volt ?? 0),
    },
  };
}

function parseFormPayload(values: Record<NumericSensorKey, string>) {
  const toNum = (raw: string) => {
    const parsed = Number.parseFloat(raw);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  return {
    temperature: toNum(values.temperature),
    humidity: toNum(values.humidity),
    pressure: toNum(values.pressure),
    dew: toNum(values.dew),
    rainfall: toNum(values.rainfall),
    rainrate: toNum(values.rainrate),
    lux: toNum(values.lux),
    soil_temp: toNum(values.soil_temp),
    volt: toNum(values.volt),
  };
}

const ChartSkeleton = () => (
  <Card>
    <CardHeader className="flex flex-row items-center gap-3 bg-gray-50 dark:bg-gray-800 border-b py-3 px-6">
      <Skeleton className="h-5 w-5 rounded-full" />
      <Skeleton className="h-6 w-1/3" />
    </CardHeader>
    <CardContent className="pt-6">
      <Skeleton className="h-[300px] w-full" />
    </CardContent>
  </Card>
);

// Komponen Card untuk setiap grafik (di luar DataPage agar tidak remount saat state lain berubah)
const ChartCard = React.memo(function ChartCard({
  title,
  timestamps,
  data,
  color,
  Icon,
  unit = "",
  isDarkMode,
}: {
  title: string;
  timestamps: string[];
  data: number[];
  color: string;
  Icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
  unit?: string;
  isDarkMode: boolean;
}) {
  const yDomain = useMemo(() => getYAxisDomain(data, unit), [data, unit]);

  const chartData = useMemo(
    () => [
      {
        x: timestamps,
        y: data,
        type: "scatter" as const,
        mode: "lines+markers" as const,
        marker: { color, size: 4 },
        name: title,
        line: { color, width: 2.5 },
      },
    ],
    [timestamps, data, color, title]
  );

  const layout = useMemo(
    () => ({
      ...COMMON_LAYOUT,
      paper_bgcolor: isDarkMode ? "#1e293b" : "transparent",
      plot_bgcolor: isDarkMode ? "#1e293b" : "transparent",
      font: {
        family: "Inter, Roboto, sans-serif",
        color: isDarkMode ? "#cbd5e1" : "#64748b",
      },
      xaxis: {
        ...COMMON_LAYOUT.xaxis,
        gridcolor: isDarkMode ? "rgba(71, 85, 105, 0.2)" : "rgba(203, 213, 225, 0.2)",
        title: {
          font: { size: 14, color: isDarkMode ? "#cbd5e1" : "#475569" },
        },
      },
      yaxis: {
        ...COMMON_LAYOUT.yaxis,
        title: { text: unit, font: { size: 14, color: isDarkMode ? "#cbd5e1" : "#475569" } },
        gridcolor: isDarkMode ? "rgba(71, 85, 105, 0.2)" : "rgba(203, 213, 225, 0.2)",
        range: yDomain,
      },
    }),
    [isDarkMode, unit, yDomain]
  );

  return (
    <Card>
      <CardHeader
        className={`flex flex-row items-center gap-3 ${isDarkMode ? "bg-gray-800" : "bg-gray-50"
          } border-b py-3 px-6`}
      >
        <Icon className="h-5 w-5" style={{ color }} />
        <CardTitle className="text-lg">{title}</CardTitle>
      </CardHeader>
      <CardContent className="pt-6">
        <ChartComponent data={chartData} layout={layout} />
      </CardContent>
    </Card>
  );
});

// Komponen input field di luar DataPage agar tidak kehilangan fokus saat mengetik
function SensorInput({
  field,
  value,
  onChange,
}: {
  field: SensorFieldConfig;
  value: string;
  onChange: (val: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
        {field.label}
      </Label>
      <Input
        type="number"
        step={field.step}
        min={field.min}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-9"
        required
      />
    </div>
  );
}

export default function DataPage() {
  const { user } = useAuth();
  const router = useRouter();

  // State untuk data grafik (array terpisah untuk Plotly)
  const [timestamps, setTimestamps] = useState<string[]>([]);
  const [temperatures, setTemperatures] = useState<number[]>([]);
  const [humidity, setHumidity] = useState<number[]>([]);
  const [pressure, setPressure] = useState<number[]>([]);
  const [dew, setDew] = useState<number[]>([]);
  const [rainfall, setRainfall] = useState<number[]>([]);
  const [rainrate, setRainrate] = useState<number[]>([]);
  const [lights, setLights] = useState<number[]>([]);
  const [soilTemps, setSoilTemps] = useState<number[]>([]);
  const [volts, setVolts] = useState<number[]>([]);

  // State untuk data tabel
  const [weatherData, setWeatherData] = useState<WeatherData[]>([]);

  // UI state
  const [loading, setLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"table" | "grafik">("table");

  // State untuk pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(15);

  // State untuk sensor dan periode
  const [devices, setDevices] = useState<Device[]>([]);
  const [sensorOptions, setSensorOptions] = useState<SensorOption[]>([]);
  const [sensorId, setSensorId] = useState<string>("");
  const [selectedPeriod, setSelectedPeriod] = useState<Period>(periods[1]);
  const [dateRange, setDateRange] = useState<DateRange | undefined>();

  // State ringan untuk Heatmap Kelengkapan Data (menggunakan data yang sama, 0 extra fetch)
  const [rangeRecords, setRangeRecords] = useState<SensorDate[]>([]);
  const [presentFields, setPresentFields] = useState<string[]>([]);
  const [activeWindow, setActiveWindow] = useState<{
    startMs: number;
    endMs: number;
    resolution: "raw" | "hourly";
  } | null>(null);

  const liveRecordsRef = useRef<SensorDate[]>([]);
  const hasLoadedOnceRef = useRef(false);

  // State untuk mode dark
  const [isDarkMode, setIsDarkMode] = useState(false);

  // Modal states
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editForm, setEditForm] = useState<SensorFormState | null>(null);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<WeatherData | null>(null);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addForm, setAddForm] = useState<SensorFormState | null>(null);

  // State untuk pencarian
  const [searchField, setSearchField] = useState<NumericSensorKey>("temperature");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [isSearchActive, setIsSearchActive] = useState(false);

  useEffect(() => {
    const stored = getStoredActiveSensorId();
    if (stored) {
      setSensorId((prev) => prev || stored);
    }
  }, []);

  // Fetch user's devices from Firestore
  useEffect(() => {
    if (!user?.uid) return;
    const loadUserDevices = async () => {
      try {
        const fetchedDevices = filterPhysicalDevices(await fetchAllDevices(user.uid));
        setDevices(fetchedDevices);
        if (fetchedDevices.length > 0) {
          const options = fetchedDevices
            .filter((device) => device.authToken)
            .map((device) => ({
              label: device.name,
              value: device.authToken!,
            }));

          if (options.length > 0) {
            setSensorOptions(options);
            const activeId = resolveActiveSensorId(options);
            setSensorId(activeId);
            const matched = options.find((o) => o.value === activeId);
            setStoredActiveSensorId(activeId, { label: matched?.label });
          } else {
            setError("Tidak ada sensor yang dapat ditampilkan. Pastikan perangkat Anda memiliki authToken.");
            setSensorOptions([]);
            setSensorId("");
            setLoading(false);
          }
        } else {
          setError("Tidak ada perangkat yang terhubung dengan akun Anda.");
          setSensorOptions([]);
          setSensorId("");
          setLoading(false);
        }
      } catch (err) {
        setError("Gagal memuat daftar perangkat.");
        setLoading(false);
        console.error(err);
      }
    };
    loadUserDevices();
  }, [user]);

  // Reset halaman saat item per halaman berubah
  useEffect(() => {
    setCurrentPage(1);
  }, [itemsPerPage]);

  // Helper function to reset chart states
  const resetChartStates = useCallback(() => {
    setTimestamps([]);
    setTemperatures([]);
    setHumidity([]);
    setPressure([]);
    setDew([]);
    setRainfall([]);
    setRainrate([]);
    setLights([]);
    setSoilTemps([]);
    setVolts([]);
  }, []);

  // Fungsi untuk memproses dan mengatur state data tabel
  const processTableData = useCallback((data: SensorDate[], resetPage: boolean = true) => {
    if (data.length > 0) {
      const dataArray: WeatherData[] = data.map((entry) => ({
        timestamp: entry.timestamp,
        date:
          entry.dateFormatted ||
          new Date(entry.timestamp).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }),
        temperature: entry.temperature,
        humidity: entry.humidity,
        pressure: entry.pressure,
        dew: entry.dew,
        rainfall: entry.rainfall,
        rainrate: entry.rainrate,
        lux: entry.lux ?? 0,
        soil_temp: entry.soil_temp ?? 0,
        volt: entry.volt ?? 0,
      }));
      setWeatherData(dataArray.reverse());
      setError(null);
      if (resetPage) setCurrentPage(1);
    } else {
      setWeatherData([]);
      setError("Tidak ada data yang cocok dengan pencarian Anda.");
      if (resetPage) setCurrentPage(1);
    }
  }, []);

  // Fungsi untuk memproses dan mengatur state data grafik dan tabel
  const processAndSetData = useCallback(
    (data: SensorDate[], options: { resetPage?: boolean } = {}) => {
      const { resetPage = true } = options;
      liveRecordsRef.current = data;
      setRangeRecords(data);

      if (data.length > 0) {
        setTimestamps(data.map((d) => getPlotlyTimeJakarta(d.timestamp)));
        setTemperatures(data.map((d) => d.temperature));
        setHumidity(data.map((d) => d.humidity));
        setPressure(data.map((d) => d.pressure));
        setDew(data.map((d) => d.dew));
        setRainfall(data.map((d) => d.rainfall));
        setRainrate(data.map((d) => d.rainrate));
        setLights(data.map((d) => d.lux ?? 0));
        setSoilTemps(data.map((d) => d.soil_temp ?? 0));
        setVolts(data.map((d) => d.volt ?? 0));

        processTableData(data, resetPage);
      } else {
        resetChartStates();
        setWeatherData([]);
        setError("Tidak ada data yang tersedia untuk periode ini.");
        if (resetPage) setCurrentPage(1);
      }
    },
    [processTableData, resetChartStates]
  );

  // Incremental delta polling 15 detik (tidak mereset halaman pagination)
  const updateData = useCallback(async () => {
    if (!sensorId) return;
    const rangeMs = selectedPeriod.valueInMinutes * 60000;
    const now = Date.now();
    const existing = liveRecordsRef.current;

    if (existing.length === 0) {
      const { startMs, endMs } = alignLiveRangeWindow(rangeMs, now);
      const { data: rawData, presentFields: fetchedFields } =
        await fetchSensorDataByDateRangeWithMeta(sensorId, startMs, endMs, false, false);
      const data = filterByTimeRange(rawData, rangeMs);
      setPresentFields(fetchedFields);
      setActiveWindow({ startMs: now - rangeMs, endMs: now, resolution: "raw" });
      processAndSetData(data, { resetPage: false });
      return;
    }

    const lastTs = existing[existing.length - 1].timestamp;
    const delta = await fetchSensorDataDelta(sensorId, lastTs, false);
    const merged = mergeDeltaReadings(existing, delta, now - rangeMs);
    setActiveWindow({ startMs: now - rangeMs, endMs: now, resolution: "raw" });
    if (delta.length > 0 || merged.length !== existing.length) {
      processAndSetData(merged, { resetPage: false });
    }
  }, [sensorId, selectedPeriod, processAndSetData]);

  const fetchData = useCallback(
    async (forceRefresh: boolean = false) => {
      if (!sensorId) {
        setLoading(false);
        return;
      }

      const isManualRefresh = forceRefresh && hasLoadedOnceRef.current;
      if (isManualRefresh) {
        setIsRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);
      setIsSearchActive(false);

      try {
        let data: SensorDate[];
        let fetchedFields: string[] = [];
        let windowStartMs: number;
        let windowEndMs: number;
        let effectiveResolution: "raw" | "hourly" = "raw";

        if (dateRange?.from) {
          const fromDate = startOfDay(dateRange.from);
          const toDate = dateRange.to ? endOfDay(dateRange.to) : endOfDay(dateRange.from);
          windowStartMs = fromDate.getTime();
          windowEndMs = toDate.getTime();
          const durationHours = (windowEndMs - windowStartMs) / (1000 * 3600);
          effectiveResolution = durationHours > 72 ? "hourly" : "raw";
          const res = await fetchSensorDataByDateRangeWithMeta(
            sensorId,
            windowStartMs,
            windowEndMs,
            false,
            forceRefresh,
            effectiveResolution
          );
          data = res.data;
          fetchedFields = res.presentFields;
        } else {
          const rangeMs = selectedPeriod.valueInMinutes * 60000;
          const now = Date.now();
          const aligned = alignLiveRangeWindow(rangeMs, now);
          windowEndMs = now;
          windowStartMs = now - rangeMs;
          const res = await fetchSensorDataByDateRangeWithMeta(
            sensorId,
            aligned.startMs,
            aligned.endMs,
            false,
            forceRefresh
          );
          data = filterByTimeRange(res.data, rangeMs);
          fetchedFields = res.presentFields;
        }
        setPresentFields(fetchedFields);
        setActiveWindow({
          startMs: windowStartMs,
          endMs: windowEndMs,
          resolution: effectiveResolution,
        });
        processAndSetData(data, { resetPage: !isManualRefresh });
        hasLoadedOnceRef.current = true;
      } catch (err: any) {
        console.error("Error fetching data: ", err);
        setError(
          "Gagal mengambil data: " +
          (err.message || "Terjadi kesalahan tidak diketahui.")
        );
        resetChartStates();
        setRangeRecords([]);
        setWeatherData([]);
      } finally {
        setLoading(false);
        setIsRefreshing(false);
      }
    },
    [sensorId, selectedPeriod, dateRange, processAndSetData, resetChartStates]
  );

  const handleManualRefresh = useCallback(() => {
    fetchData(true);
  }, [fetchData]);

  // Fungsi untuk menangani pencarian
  const handleSearch = useCallback(
    async (e?: React.FormEvent) => {
      e?.preventDefault();
      if (!sensorId || !searchQuery.trim()) {
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const value = parseFloat(searchQuery);
        if (isNaN(value)) {
          setError("Nilai pencarian harus berupa angka.");
          setLoading(false);
          return;
        }
        const data = await fetchSensorDataByValue(sensorId, searchField, value, false);
        setIsSearchActive(true);
        processTableData(data, true);
        setActiveTab("table");
      } catch (err: any) {
        console.error("Error searching data: ", err);
        setError("Gagal melakukan pencarian: " + (err.message || "Terjadi kesalahan."));
        setWeatherData([]);
      } finally {
        setLoading(false);
      }
    },
    [sensorId, searchField, searchQuery, processTableData]
  );

  // Smart 15-second delta polling (pause otomatis saat tab tersembunyi atau idle >30m)
  const isLiveRangeEligible =
    Boolean(sensorId) &&
    selectedPeriod.valueInMinutes <= 60 &&
    !dateRange &&
    !isSearchActive;

  const {
    isLive: livePollingEnabled,
    toggleLive: toggleLivePolling,
    isPausedVisibility,
    isPausedIdle,
    isSyncing: pollingSyncing,
    resumeNow: resumePollingNow,
  } = useSmartRtdbPolling({
    enabled: isLiveRangeEligible && !loading,
    defaultLive: true,
    intervalMs: 15_000,
    idleTimeoutMs: 30 * 60 * 1000,
    onPoll: updateData,
  });

  // Inisialisasi komponen dan muat ulang saat filter berubah
  useEffect(() => {
    if (sensorId) {
      liveRecordsRef.current = [];
      fetchData(false);
    }
  }, [fetchData, sensorId]);

  // Deteksi mode dark dari Tailwind
  useEffect(() => {
    const checkDarkMode = () => {
      setIsDarkMode(document.documentElement.classList.contains("dark"));
    };
    checkDarkMode();
    const observer = new MutationObserver(checkDarkMode);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);

  // Warna dinamis untuk dark/light mode
  const chartColors = useMemo(
    () => ({
      temperature: isDarkMode ? "#f87171" : "#ef4444",
      humidity: isDarkMode ? "#60a5fa" : "#3b82f6",
      pressure: isDarkMode ? "#fbbf24" : "#f59e0b",
      dew: isDarkMode ? "#34d399" : "#10b981",
      rainfall: isDarkMode ? "#22d3ee" : "#06b6d4",
      rainrate: isDarkMode ? "#c4b5fd" : "#a78bfa",
      lux: isDarkMode ? "#fcd34d" : "#f59e0b",
      soil_temp: isDarkMode ? "#fb7185" : "#ef4444",
      volt: isDarkMode ? "#4ade80" : "#22c55e",
    }),
    [isDarkMode]
  );

  // Fungsi untuk menghapus semua data sensor
  const handleDeleteSensorData = async () => {
    if (
      window.confirm(
        "Apakah Anda yakin ingin menghapus semua riwayat data untuk sensor ini? Tindakan ini tidak dapat diurungkan."
      )
    ) {
      setIsDeleting(true);
      setError(null);
      try {
        await deleteSensorData(sensorId);
        liveRecordsRef.current = [];
        setRangeRecords([]);
        resetChartStates();
        setWeatherData([]);
        setCurrentPage(1);
      } catch (err: any) {
        console.error(err);
        setError("Gagal menghapus data sensor: " + err.message);
      } finally {
        setIsDeleting(false);
      }
    }
  };

  // Helper function to close modals
  const closeEditModal = () => {
    setEditModalOpen(false);
    setEditForm(null);
  };

  const closeAddModal = () => {
    setAddModalOpen(false);
    setAddForm(null);
  };

  const closeDeleteModal = () => {
    setDeleteModalOpen(false);
    setDeleteTarget(null);
  };

  // Fungsi untuk membuka modal edit
  const openEditModal = (row: WeatherData) => {
    setEditForm(toFormState(row));
    setEditModalOpen(true);
  };

  // Fungsi untuk membuka modal tambah data (terisi waktu lokal sekarang)
  const openAddModal = () => {
    const now = new Date();
    const localISO = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 16);
    setAddForm({
      timestamp: now.getTime(),
      date: localISO,
      values: {
        temperature: "0",
        humidity: "0",
        pressure: "0",
        dew: "0",
        rainfall: "0",
        rainrate: "0",
        lux: "0",
        soil_temp: "0",
        volt: "0",
      },
    });
    setAddModalOpen(true);
  };

  // Fungsi untuk menyimpan perubahan edit (sinkron tabel + grafik)
  const handleEditSave = async () => {
    if (!editForm) return;
    try {
      const payload = parseFormPayload(editForm.values);
      await editSensorDataByTimestamp(sensorId, editForm.timestamp, payload);

      if (isSearchActive) {
        await handleSearch();
      } else {
        const updatedRecords = liveRecordsRef.current.map((rec) =>
          rec.timestamp === editForm.timestamp ? { ...rec, ...payload } : rec
        );
        processAndSetData(updatedRecords, { resetPage: false });
      }

      closeEditModal();
    } catch (err: any) {
      alert("Gagal mengedit data: " + (err.message || "Terjadi kesalahan."));
    }
  };

  // Fungsi untuk simpan data baru
  const handleAddSave = async () => {
    if (!addForm) return;
    const ts = new Date(addForm.date).getTime();
    if (Number.isNaN(ts)) {
      alert("Tanggal/Waktu tidak valid.");
      return;
    }
    try {
      const payload = parseFormPayload(addForm.values);
      await editSensorDataByTimestamp(sensorId, ts, payload);
      closeAddModal();
      await fetchData(true);
    } catch (err: any) {
      alert("Gagal menambahkan data: " + (err.message || "Terjadi kesalahan."));
    }
  };

  // Fungsi untuk membuka modal konfirmasi hapus
  const openDeleteModal = (row: WeatherData) => {
    setDeleteTarget(row);
    setDeleteModalOpen(true);
  };

  // Fungsi untuk menghapus data sensor pada baris tertentu (sinkron tabel + grafik)
  const handleDeleteRowConfirmed = async () => {
    if (!deleteTarget) return;
    const targetTs = deleteTarget.timestamp;
    try {
      await deleteSensorDataByTimestamp(sensorId, targetTs);
      if (isSearchActive) {
        setWeatherData((prev) => prev.filter((item) => item.timestamp !== targetTs));
      } else {
        const updatedRecords = liveRecordsRef.current.filter((rec) => rec.timestamp !== targetTs);
        processAndSetData(updatedRecords, { resetPage: false });
      }
      closeDeleteModal();
    } catch (err: any) {
      alert("Gagal menghapus data: " + (err.message || "Terjadi kesalahan."));
    }
  };

  // Pagination logic
  const totalPages = Math.max(1, Math.ceil(weatherData.length / itemsPerPage));
  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  const indexOfLastItem = currentPage * itemsPerPage;
  const indexOfFirstItem = indexOfLastItem - itemsPerPage;
  const currentTableData = weatherData.slice(indexOfFirstItem, indexOfLastItem);

  const handleNextPage = () => {
    if (currentPage < totalPages) {
      setCurrentPage(currentPage + 1);
    }
  };

  const handlePreviousPage = () => {
    if (currentPage > 1) {
      setCurrentPage(currentPage - 1);
    }
  };

  // Fungsi untuk menangani reset pencarian
  const handleResetSearch = () => {
    setSearchQuery("");
    setIsSearchActive(false);
    fetchData(false);
  };

  // Helper mendapatkan tanggal aktif saat ini
  const getActiveDay = useCallback(() => {
    if (dateRange?.from) {
      return new Date(dateRange.from);
    }
    return new Date();
  }, [dateRange]);

  // Geser 1 hari ke belakang
  const handlePrevDay = useCallback(() => {
    const current = getActiveDay();
    const prev = subDays(current, 1);
    setDateRange({ from: startOfDay(prev), to: endOfDay(prev) });
    if (searchQuery) setSearchQuery("");
  }, [getActiveDay, searchQuery]);

  // Geser 1 hari ke depan
  const handleNextDay = useCallback(() => {
    const current = getActiveDay();
    const next = addDays(current, 1);
    const now = new Date();
    if (startOfDay(next) > startOfDay(now)) return;
    setDateRange({
      from: startOfDay(next),
      to: isSameDay(next, now) ? endOfDay(now) : endOfDay(next),
    });
    if (searchQuery) setSearchQuery("");
  }, [getActiveDay, searchQuery]);

  // Reset kembali ke mode live streaming
  const handleResetToLive = useCallback(() => {
    setDateRange(undefined);
    if (searchQuery) setSearchQuery("");
  }, [searchQuery]);

  // Cek apakah tombol hari selanjutnya dinonaktifkan
  const isNextDayDisabled = useMemo(() => {
    const current = getActiveDay();
    return isSameDay(current, new Date()) || isFuture(current);
  }, [getActiveDay]);

  const isCustomDateActive = Boolean(dateRange?.from);

  // Cek apakah preset rentang luar aktif
  const isPresetActive = useCallback(
    (days: number) => {
      if (!dateRange?.from || !dateRange?.to) return false;
      const now = new Date();
      const expectedFrom = startOfDay(subDays(now, days - 1));
      const expectedTo = endOfDay(now);
      return isSameDay(dateRange.from, expectedFrom) && isSameDay(dateRange.to, expectedTo);
    },
    [dateRange]
  );

  // Handler memilih preset rentang luar (Mingguan, Dasarian, Bulanan)
  const handleApplyExternalPreset = useCallback(
    (type: "weekly" | "dasarian" | "monthly") => {
      const now = new Date();
      const days = type === "weekly" ? 7 : type === "dasarian" ? 10 : 30;
      setDateRange({ from: startOfDay(subDays(now, days - 1)), to: endOfDay(now) });
      if (searchQuery) setSearchQuery("");
    },
    [searchQuery]
  );

  // Handler memilih preset skala waktu pendek (Button Select)
  const handleSelectShortPeriod = useCallback(
    (periodMinutes: number) => {
      const match = periods.find((p) => p.valueInMinutes === periodMinutes) || {
        label: `${periodMinutes / 60} Jam`,
        valueInMinutes: periodMinutes,
      };
      setSelectedPeriod(match);
      setDateRange(undefined);
      if (searchQuery) setSearchQuery("");
    },
    [searchQuery]
  );

  // Nilai preset rentang panjang aktif (untuk Dropdown)
  const activeLongPreset = useMemo(() => {
    if (isPresetActive(7)) return "weekly";
    if (isPresetActive(10)) return "dasarian";
    if (isPresetActive(30)) return "monthly";
    return "";
  }, [isPresetActive]);

  // Label tampilan periode aktif
  const dateIndicatorLabel = useMemo(() => {
    if (!dateRange?.from) {
      return `${selectedPeriod.label} Terakhir`;
    }
    const fromStr = format(dateRange.from, "dd MMM yyyy", { locale: idLocale });
    if (dateRange.to && !isSameDay(dateRange.from, dateRange.to)) {
      const toStr = format(dateRange.to, "dd MMM yyyy", { locale: idLocale });
      if (isPresetActive(7)) return `Mingguan: ${fromStr} – ${toStr}`;
      if (isPresetActive(10)) return `Dasarian: ${fromStr} – ${toStr}`;
      if (isPresetActive(30)) return `Bulanan: ${fromStr} – ${toStr}`;
      return `${fromStr} – ${toStr}`;
    }
    return format(dateRange.from, "EEEE, dd MMMM yyyy", { locale: idLocale });
  }, [dateRange, selectedPeriod, isPresetActive]);

  // Badge status periode aktif
  const dateIndicatorBadge = useMemo(() => {
    if (!dateRange?.from) return selectedPeriod.label;
    if (isPresetActive(7)) return "7 Hari";
    if (isPresetActive(10)) return "10 Hari";
    if (isPresetActive(30)) return "30 Hari";
    if (dateRange.to && !isSameDay(dateRange.from, dateRange.to)) return "Multi-Hari";
    return "1 Hari";
  }, [dateRange, selectedPeriod, isPresetActive]);

  // Fungsi untuk mengunduh data (CSV escaped untuk Excel)
  const handleDownloadData = () => {
    if (weatherData.length === 0) {
      alert("Tidak ada data untuk diunduh.");
      return;
    }
    const headers = [
      "Waktu",
      "Suhu (°C)",
      "Kelembapan (%)",
      "Tekanan (hPa)",
      "Titik Embun (°C)",
      "Curah Hujan (mm)",
      "Laju Hujan (mm/jam)",
      "Cahaya (lux)",
      "Suhu Tanah (°C)",
      "Tegangan (V)",
    ];
    const rows = weatherData.map((entry) =>
      [
        escapeCsvField(entry.date),
        fmt2(entry.temperature),
        fmt2(entry.humidity),
        fmt2(entry.pressure),
        fmt2(entry.dew),
        fmt2(entry.rainfall),
        fmt2(entry.rainrate),
        fmt2(entry.lux),
        fmt2(entry.soil_temp),
        fmt2(entry.volt),
      ].join(",")
    );
    const csvContent = "\uFEFF" + [headers.map(escapeCsvField).join(","), ...rows].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `data_sensor_${sensorId}_${new Date().toISOString()}.csv`);
    link.click();
    URL.revokeObjectURL(url);
  };

  const currentDevice = useMemo<Device | null>(() => {
    if (!sensorId) return null;
    return devices.find((d) => (d.authToken || d.id) === sensorId) || null;
  }, [devices, sensorId]);

  const activeSensorLabel = useMemo(() => {
    return sensorOptions.find((o) => o.value === sensorId)?.label || currentDevice?.name || sensorId;
  }, [sensorOptions, sensorId, currentDevice]);

  const activeVariables = useMemo(
    () =>
      detectActiveNodeVariables({
        device: currentDevice,
        rawRecords: rangeRecords,
        presentFields,
      }),
    [currentDevice, rangeRecords, presentFields]
  );

  const handleOpenInCorrection = useCallback(
    (dateStr: string) => {
      if (!sensorId) return;
      setStoredActiveSensorId(sensorId, { label: activeSensorLabel });
      const params = new URLSearchParams({
        sensorId,
        date: dateStr,
        mode: "gap_imputation",
      });
      router.push(`/dashboard/koreksi-data?${params.toString()}`);
    },
    [sensorId, activeSensorLabel, router]
  );

  return (
    <div className="space-y-6">
      {/* Unified Single Header Banner */}
      <PageHeaderBanner
        gradient="slate"
        icon={EditIcon}
        title="Data Editor & Telemetri"
        subtitle="Pengelolaan, inspeksi, filtering, koreksi, dan ekspor dataset deret waktu sensor cuaca terhubung"
      />

      {/* Global Controls Card */}
      <Card className="mb-6">
        <CardHeader className={`p-3 sm:p-4 ${isDarkMode ? "bg-slate-800/80" : "bg-slate-50"} border-b`}>
          <div className="flex flex-col xl:flex-row items-stretch xl:items-center justify-between gap-3">
            {/* Sisi Kiri: Filter Dataset */}
            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={sensorId}
                onValueChange={(val) => {
                  setSensorId(val);
                  const matched = sensorOptions.find((o) => o.value === val);
                  setStoredActiveSensorId(val, { label: matched?.label });
                }}
                disabled={!sensorId}
              >
                <SelectTrigger className="h-8 text-xs font-medium w-full sm:w-[170px] bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700">
                  <SelectValue placeholder="Pilih Sensor" />
                </SelectTrigger>
                <SelectContent>
                  {sensorOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value} className="text-xs">
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                value={String(itemsPerPage)}
                onValueChange={(value) => setItemsPerPage(Number(value))}
              >
                <SelectTrigger className="h-8 text-xs font-medium w-full sm:w-[130px] bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700">
                  <SelectValue placeholder="Item per Halaman" />
                </SelectTrigger>
                <SelectContent>
                  {[15, 20, 50, 70, 100].map((size) => (
                    <SelectItem key={size} value={String(size)} className="text-xs">
                      {size} / Halaman
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <form onSubmit={handleSearch} className="flex items-center gap-1.5 flex-wrap sm:flex-nowrap">
                <Select
                  value={searchField}
                  onValueChange={(v) => setSearchField(v as NumericSensorKey)}
                >
                  <SelectTrigger className="h-8 text-xs font-medium w-[130px] sm:w-[140px] bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700">
                    <SelectValue placeholder="Cari berdasarkan..." />
                  </SelectTrigger>
                  <SelectContent>
                    {sensorFields.map((field) => (
                      <SelectItem key={field.key} value={field.key} className="text-xs">
                        {field.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  type="number"
                  step="any"
                  placeholder="Nilai angka..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="h-8 text-xs w-[110px] sm:w-[130px] bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700"
                />
                <Button
                  type="submit"
                  size="sm"
                  disabled={loading || !searchQuery.trim()}
                  className="h-8 text-xs font-semibold px-2.5 shadow-2xs cursor-pointer"
                >
                  <Search className="h-3.5 w-3.5 sm:mr-1" />
                  <span className="hidden sm:inline">Cari</span>
                </Button>
                {(searchQuery || isSearchActive) && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={handleResetSearch}
                    disabled={loading}
                    title="Reset Pencarian"
                    className="h-8 w-8 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </Button>
                )}
              </form>
            </div>

            {/* Sisi Kanan: Aksi Terjustifikasi */}
            <div className="flex flex-wrap items-center justify-start xl:justify-end gap-2">
              <Button
                variant="outline"
                size="sm"
                className={`h-8 text-xs font-semibold px-2.5 shadow-2xs cursor-pointer ${isDarkMode
                    ? "text-gray-200 border-slate-700 bg-slate-900/60 hover:bg-slate-800"
                    : "text-gray-700 border-slate-200 bg-white hover:bg-slate-100"
                  }`}
                onClick={handleDownloadData}
              >
                <Download className="h-3.5 w-3.5 mr-1 text-slate-500" /> Unduh Data
              </Button>

              <Button
                variant="outline"
                size="sm"
                className={`h-8 text-xs font-semibold px-2.5 shadow-2xs cursor-pointer ${isDarkMode
                    ? "text-gray-200 border-slate-700 bg-slate-900/60 hover:bg-slate-800"
                    : "text-gray-700 border-slate-200 bg-white hover:bg-slate-100"
                  }`}
                onClick={openAddModal}
              >
                <Plus className="h-3.5 w-3.5 mr-1 text-slate-500" /> Tambah Data
              </Button>

              <Button
                variant="destructive"
                size="sm"
                className="h-8 text-xs font-semibold px-2.5 shadow-2xs cursor-pointer"
                onClick={handleDeleteSensorData}
                disabled={isDeleting || loading}
              >
                <Trash2 className="h-3.5 w-3.5 mr-1" /> {isDeleting ? "Menghapus..." : "Hapus Data"}
              </Button>

              <div className="h-4 w-px bg-slate-300 dark:bg-slate-700 mx-0.5 hidden sm:block" />

              {isLiveRangeEligible && (
                <Button
                  type="button"
                  variant={livePollingEnabled && !isPausedIdle ? "default" : "outline"}
                  size="sm"
                  onClick={isPausedIdle ? resumePollingNow : toggleLivePolling}
                  title="Polling delta RTDB tiap 15 detik (otomatis jeda saat tab disembunyikan atau idle >30 menit agar hemat kuota Firebase Free Tier)"
                  className={`h-8 text-xs font-semibold px-2.5 gap-1.5 cursor-pointer ${livePollingEnabled && !isPausedIdle
                      ? "bg-emerald-600 hover:bg-emerald-700 text-white"
                      : "bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700"
                    }`}
                >
                  <span
                    className={`inline-block h-2 w-2 rounded-full ${!livePollingEnabled || isPausedIdle
                        ? "bg-slate-400"
                        : isPausedVisibility
                          ? "bg-amber-300"
                          : pollingSyncing
                            ? "bg-white animate-ping"
                            : "bg-emerald-200 animate-pulse"
                      }`}
                  />
                  {isPausedIdle ? "Jeda Idle" : !livePollingEnabled ? "Live 15d: OFF" : "Live 15d"}
                </Button>
              )}

              <Button
                variant="outline"
                size="icon"
                onClick={handleManualRefresh}
                disabled={loading || isRefreshing}
                title="Segarkan Data"
                className="h-8 w-8 shadow-2xs cursor-pointer bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700"
              >
                <RefreshCwIcon
                  className={`h-3.5 w-3.5 ${loading || isRefreshing ? "animate-spin" : ""} ${isDarkMode ? "text-gray-200" : "text-gray-700"
                    }`}
                />
                <span className="sr-only">Refresh data</span>
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-3 sm:px-4 sm:py-2.5 bg-slate-50/70 dark:bg-slate-900/50">
          <div className="flex flex-col xl:flex-row items-stretch xl:items-center justify-between gap-3">
            {/* Sisi Kiri: Stepper Hari & Indikator Tanggal Aktif */}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={handlePrevDay}
                title="Geser Mundur 1 Hari (Hari Kemarin)"
                className="h-8 text-xs font-bold text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-blue-50 hover:text-blue-600 dark:hover:bg-slate-800 dark:hover:text-blue-400 gap-1 shadow-2xs cursor-pointer"
              >
                <ChevronLeft className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                Hari Kemarin
              </Button>

              <div className="flex items-center gap-2 px-3 py-1 bg-white dark:bg-slate-950/80 rounded-lg border border-slate-200 dark:border-slate-800 shadow-2xs h-8">
                <CalendarDays className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                <span className="text-xs font-extrabold text-slate-900 dark:text-slate-100 font-mono">
                  {dateIndicatorLabel}
                </span>
                {dateIndicatorBadge && (
                  <Badge
                    variant="outline"
                    className="text-[10px] py-0 px-1.5 h-4 font-mono font-semibold text-blue-600 dark:text-blue-400 border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/40"
                  >
                    {dateIndicatorBadge}
                  </Badge>
                )}
              </div>

              <Button
                variant="outline"
                size="sm"
                onClick={handleNextDay}
                disabled={isNextDayDisabled}
                title="Geser Maju 1 Hari (Hari Selanjutnya)"
                className="h-8 text-xs font-bold text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-blue-50 hover:text-blue-600 dark:hover:bg-slate-800 dark:hover:text-blue-400 gap-1 shadow-2xs disabled:opacity-40 cursor-pointer"
              >
                Hari Selanjutnya
                <ChevronRight className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              </Button>

              {isCustomDateActive && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleResetToLive}
                  title="Kembali ke tampilan periode berjalan"
                  className="h-8 text-xs font-bold text-emerald-600 dark:text-emerald-400 border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/30 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 gap-1 shadow-2xs cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" />
                  Hari Ini
                </Button>
              )}
            </div>

            {/* Sisi Kanan: Preset Skala Pendek + Preset Rentang Panjang + DateRangePicker */}
            <div className="flex flex-wrap items-center gap-2 justify-start xl:justify-end">
              <div className="flex items-center gap-0.5 bg-slate-200/70 dark:bg-slate-800/80 p-0.5 rounded-lg border border-slate-200 dark:border-slate-700">
                {shortPeriods.map((p) => {
                  const isActive = !dateRange && selectedPeriod.valueInMinutes === p.valueInMinutes;
                  return (
                    <Button
                      key={p.valueInMinutes}
                      type="button"
                      variant={isActive ? "default" : "ghost"}
                      size="sm"
                      onClick={() => handleSelectShortPeriod(p.valueInMinutes)}
                      className={cn(
                        "h-7 text-xs font-bold px-2 sm:px-2.5 rounded-md transition-all cursor-pointer",
                        isActive
                          ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs hover:bg-white dark:hover:bg-slate-900"
                          : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100/60 dark:hover:bg-slate-800/60"
                      )}
                    >
                      <span className="hidden sm:inline">{p.label}</span>
                      <span className="sm:hidden">{p.shortLabel}</span>
                    </Button>
                  );
                })}
              </div>

              <div className="h-4 w-px bg-slate-300 dark:bg-slate-700 mx-0.5 hidden sm:block" />

              <Select
                value={activeLongPreset}
                onValueChange={(val) => {
                  if (val === "weekly" || val === "dasarian" || val === "monthly") {
                    handleApplyExternalPreset(val);
                  }
                }}
              >
                <SelectTrigger className="h-8 text-xs font-semibold px-2.5 w-[145px] sm:w-[160px] bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 shadow-2xs">
                  <Clock className="h-3.5 w-3.5 mr-1 text-slate-500 shrink-0" />
                  <SelectValue placeholder="Rentang Panjang" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="weekly" className="text-xs">
                    Mingguan (7 Hari)
                  </SelectItem>
                  <SelectItem value="dasarian" className="text-xs">
                    Dasarian (10 Hari)
                  </SelectItem>
                  <SelectItem value="monthly" className="text-xs">
                    Bulanan (30 Hari)
                  </SelectItem>
                </SelectContent>
              </Select>

              <DateRangePicker
                id="date"
                value={dateRange}
                onChange={(range) => {
                  setDateRange(range);
                  if (searchQuery) setSearchQuery("");
                }}
                onReset={handleResetToLive}
                align="end"
                disabled={(date) => isFuture(date)}
                triggerClassName="h-8 text-xs font-semibold px-2.5"
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Heatmap Kelengkapan Data (Collapsible, menggunakan dataset yang sudah dimuat tanpa fetch tambahan) */}
      <DataCompletenessHeatmap
        records={rangeRecords}
        activeVariables={activeVariables}
        sensorId={sensorId}
        sensorLabel={activeSensorLabel}
        windowStartMs={activeWindow?.startMs ?? 0}
        windowEndMs={activeWindow?.endMs ?? 0}
        resolution={activeWindow?.resolution ?? "raw"}
        loading={loading}
        isDarkMode={isDarkMode}
        isSearchActive={isSearchActive}
        onOpenCorrection={handleOpenInCorrection}
      />

      {/* Tab Navigation */}
      <Tabs value={activeTab} onValueChange={(val) => setActiveTab(val as "table" | "grafik")} className="mb-6">
        <TabsList className="bg-slate-100 dark:bg-slate-800/80 p-1 rounded-xl">
          <TabsTrigger
            value="table"
            className="text-xs sm:text-sm font-semibold rounded-lg px-4 py-1.5 data-[state=active]:bg-background data-[state=active]:text-primary data-[state=active]:shadow-xs"
          >
            Data Tabel
          </TabsTrigger>
          <TabsTrigger
            value="grafik"
            className="text-xs sm:text-sm font-semibold rounded-lg px-4 py-1.5 data-[state=active]:bg-background data-[state=active]:text-primary data-[state=active]:shadow-xs"
          >
            Grafik
          </TabsTrigger>
        </TabsList>
      </Tabs>

      {/* Tab Content */}
      {error ? (
        <div
          className={`border p-4 rounded-md mb-6 ${isDarkMode ? "bg-red-950 border-red-900 text-red-300" : "bg-red-50 border-red-200 text-red-700"
            }`}
        >
          {error}
        </div>
      ) : (
        <>
          {/* Data Table Content */}
          {activeTab === "table" &&
            (loading ? (
              <Card>
                <CardContent className="p-0">
                  <Table className="w-full">
                    <TableHeader>
                      <TableRow>
                        {[...Array(11)].map((_, i) => (
                          <TableHead key={i}>
                            <Skeleton className="h-4 w-20" />
                          </TableHead>
                        ))}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {[...Array(itemsPerPage)].map((_, i) => (
                        <TableRow key={i}>
                          {[...Array(11)].map((_, j) => (
                            <TableCell key={j}>
                              <Skeleton className="h-4 w-full" />
                            </TableCell>
                          ))}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            ) : (
              <Card>
                <CardContent className="p-0">
                  <Table className="w-full text-sm">
                    <TableHeader>
                      <TableRow>
                        <TableHead className="font-bold">Waktu</TableHead>
                        <TableHead className="font-bold">Suhu (°C)</TableHead>
                        <TableHead className="font-bold">Kelembapan (%)</TableHead>
                        <TableHead className="font-bold">Tekanan (hPa)</TableHead>
                        <TableHead className="font-bold">Titik Embun (°C)</TableHead>
                        <TableHead className="font-bold">Curah Hujan (mm)</TableHead>
                        <TableHead className="font-bold">Laju Hujan (mm/j)</TableHead>
                        <TableHead className="font-bold">Cahaya (lux)</TableHead>
                        <TableHead className="font-bold">Suhu Tanah (°C)</TableHead>
                        <TableHead className="font-bold">Tegangan (V)</TableHead>
                        <TableHead className="font-bold text-center">Aksi</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody id="datalogger">
                      {currentTableData.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={11} className="p-8 text-center text-muted-foreground">
                            Tidak ada data yang tersedia.
                          </TableCell>
                        </TableRow>
                      ) : (
                        currentTableData.map((entry) => (
                          <TableRow key={entry.timestamp} className="hover:bg-muted/50 transition-colors tabular-nums">
                            <TableCell className="font-mono text-xs">{entry.date}</TableCell>
                            <TableCell>{fmt2(entry.temperature)}</TableCell>
                            <TableCell>{fmt2(entry.humidity)}</TableCell>
                            <TableCell>{fmt2(entry.pressure)}</TableCell>
                            <TableCell>{fmt2(entry.dew)}</TableCell>
                            <TableCell>{fmt2(entry.rainfall)}</TableCell>
                            <TableCell>{fmt2(entry.rainrate)}</TableCell>
                            <TableCell>{fmt2(entry.lux)}</TableCell>
                            <TableCell>{fmt2(entry.soil_temp)}</TableCell>
                            <TableCell>{fmt2(entry.volt)}</TableCell>
                            <TableCell>
                              <div className="flex items-center justify-center gap-1">
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-7 w-7 text-primary hover:text-primary hover:bg-primary/10 cursor-pointer"
                                  title="Edit"
                                  onClick={() => openEditModal(entry)}
                                >
                                  <EditIcon className="h-3.5 w-3.5" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-7 w-7 text-destructive hover:text-destructive hover:bg-destructive/10 cursor-pointer"
                                  title="Hapus"
                                  onClick={() => openDeleteModal(entry)}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                  {weatherData.length > itemsPerPage && (
                    <div className="flex items-center justify-between p-4 border-t bg-slate-200 dark:bg-slate-700">
                      <Button onClick={handlePreviousPage} disabled={currentPage === 1} variant="outline">
                        Sebelumnya
                      </Button>
                      <span className="text-sm text-gray-800 dark:text-gray-200 tabular-nums">
                        Halaman {currentPage} dari {totalPages}
                      </span>
                      <Button onClick={handleNextPage} disabled={currentPage === totalPages} variant="outline">
                        Berikutnya
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>
            ))}

          {/* Grafik Content (1 Kolom Penuh seperti semula) */}
          {activeTab === "grafik" &&
            (loading ? (
              <div className="space-y-6">
                {[...Array(9)].map((_, i) => (
                  <ChartSkeleton key={i} />
                ))}
              </div>
            ) : (
              <div className="space-y-6">
                <ChartCard title="Suhu Lingkungan" timestamps={timestamps} data={temperatures} color={chartColors.temperature} Icon={ThermometerSun} unit="°C" isDarkMode={isDarkMode} />
                <ChartCard title="Kelembapan Relatif" timestamps={timestamps} data={humidity} color={chartColors.humidity} Icon={Droplets} unit="%" isDarkMode={isDarkMode} />
                <ChartCard title="Tekanan Udara" timestamps={timestamps} data={pressure} color={chartColors.pressure} Icon={GaugeIcon} unit="hPa" isDarkMode={isDarkMode} />
                <ChartCard title="Titik Embun" timestamps={timestamps} data={dew} color={chartColors.dew} Icon={Sprout} unit="°C" isDarkMode={isDarkMode} />
                <ChartCard title="Curah Hujan Kumulatif" timestamps={timestamps} data={rainfall} color={chartColors.rainfall} Icon={CloudRainIcon} unit="mm" isDarkMode={isDarkMode} />
                <ChartCard title="Laju Hujan Per Jam" timestamps={timestamps} data={rainrate} color={chartColors.rainrate} Icon={CloudRainWind} unit="mm/jam" isDarkMode={isDarkMode} />
                <ChartCard title="Intensitas Cahaya" timestamps={timestamps} data={lights} color={chartColors.lux} Icon={Sun} unit="lux" isDarkMode={isDarkMode} />
                <ChartCard title="Suhu Tanah" timestamps={timestamps} data={soilTemps} color={chartColors.soil_temp} Icon={Thermometer} unit="°C" isDarkMode={isDarkMode} />
                <ChartCard title="Tegangan Listrik" timestamps={timestamps} data={volts} color={chartColors.volt} Icon={Zap} unit="V" isDarkMode={isDarkMode} />
              </div>
            ))}
        </>
      )}

      {/* Modal Edit Data */}
      <Dialog open={editModalOpen} onOpenChange={(open) => !open && closeEditModal()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Edit Data Sensor</DialogTitle>
          </DialogHeader>
          {editForm && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleEditSave();
              }}
              className="space-y-4"
            >
              <div className="space-y-3 max-h-[60vh] overflow-y-auto pr-1">
                {sensorFields.map((field) => (
                  <SensorInput
                    key={field.key}
                    field={field}
                    value={editForm.values[field.key]}
                    onChange={(val) =>
                      setEditForm((prev) =>
                        prev ? { ...prev, values: { ...prev.values, [field.key]: val } } : prev
                      )
                    }
                  />
                ))}
              </div>
              <DialogFooter className="gap-2 sm:gap-0 pt-2">
                <Button type="button" variant="outline" onClick={closeEditModal}>
                  Batal
                </Button>
                <Button type="submit" variant="default">
                  Simpan
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* Modal Tambah Data */}
      <Dialog open={addModalOpen} onOpenChange={(open) => !open && closeAddModal()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Tambah Data Sensor</DialogTitle>
          </DialogHeader>
          {addForm && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleAddSave();
              }}
              className="space-y-4"
            >
              <div className="space-y-3 max-h-[60vh] overflow-y-auto pr-1">
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Tanggal &amp; Waktu
                  </Label>
                  <Input
                    type="datetime-local"
                    value={addForm.date}
                    onChange={(e) =>
                      setAddForm((prev) => (prev ? { ...prev, date: e.target.value } : prev))
                    }
                    className="h-9"
                    required
                  />
                </div>
                {sensorFields.map((field) => (
                  <SensorInput
                    key={field.key}
                    field={field}
                    value={addForm.values[field.key]}
                    onChange={(val) =>
                      setAddForm((prev) =>
                        prev ? { ...prev, values: { ...prev.values, [field.key]: val } } : prev
                      )
                    }
                  />
                ))}
              </div>
              <DialogFooter className="gap-2 sm:gap-0 pt-2">
                <Button type="button" variant="outline" onClick={closeAddModal}>
                  Batal
                </Button>
                <Button type="submit" variant="default">
                  Simpan
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* Modal Konfirmasi Hapus */}
      <AlertDialog open={deleteModalOpen} onOpenChange={(open) => !open && closeDeleteModal()}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Konfirmasi Hapus Data</AlertDialogTitle>
            <AlertDialogDescription>
              Apakah Anda yakin ingin menghapus data ini? Tindakan ini tidak dapat diurungkan.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={closeDeleteModal}>Tidak</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteRowConfirmed}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Ya, Hapus
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}