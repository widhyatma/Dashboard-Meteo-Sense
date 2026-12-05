// app/dashboard/kalibrasi/page.tsx
"use client";

import React, { useState, useEffect, useMemo } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { useAuth } from "@/hooks/useAuth";
import { fetchAllDevices } from "@/lib/FetchingDevice";
import { filterPhysicalDevices } from "@/lib/nodeRole";
import { fetchSensorDataByDateRange } from "@/lib/apiClient";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { PageHeaderBanner } from "@/components/ui/PageHeaderBanner";
import {
  SlidersHorizontal,
  RefreshCw,
  Download,
  Calendar,
  Layers,
  Sparkles,
  BarChart3,
  ScatterChart,
  Trophy,
  Sliders,
  Settings2,
  CheckCircle2,
  ArrowRight,
  ShieldCheck,
  Cpu,
  Loader2,
  Database,
  Cloud,
  Thermometer,
  Droplets,
  Gauge,
  CloudFog,
  Wind,
  Compass,
  Clock,
  LineChart,
  TrendingUp,
  ChevronRight,
  Info,
  HelpCircle,
  Activity,
  Zap,
  AlertTriangle,
} from "lucide-react";

import {
  MeteorologicalVariable,
  CorrectionMethod,
  AWSRawObservation,
  ERA5RawObservation,
  MatchedObservationPair,
  ComparativeValidationResult,
  DEFAULT_QC_CONFIG,
} from "@/lib/bias-correction/types";
import { runQualityControlPipeline } from "@/lib/bias-correction/qc/variableQC";
import { matchAWSEra5Series } from "@/lib/bias-correction/matching/temporalMatch";
import { resolveNearestGridCell } from "@/lib/bias-correction/matching/spatialMatch";
import {
  BiasCorrectionEngine,
  MethodBenchmarkSummary,
} from "@/lib/bias-correction/correction/CorrectionEngine";

import { StationMetadataCard } from "@/components/validasi-bias/StationMetadataCard";
import { QCSummaryCard } from "@/components/validasi-bias/QCSummaryCard";
import { BiasEvaluationTable } from "@/components/validasi-bias/BiasEvaluationTable";
import { TimeSeriesComparisonPlot } from "@/components/validasi-bias/TimeSeriesComparisonPlot";
import { ScatterComparisonPlot } from "@/components/validasi-bias/ScatterComparisonPlot";
import { DistributionComparisonPlot } from "@/components/validasi-bias/DistributionComparisonPlot";
import { BiasResidualPlot } from "@/components/validasi-bias/BiasResidualPlot";
import { DiurnalMBEPlot } from "@/components/validasi-bias/DiurnalMBEPlot";
import { ExportModal } from "@/components/validasi-bias/ExportModal";

import { MethodBenchmarkLeaderboard } from "@/components/calibration/MethodBenchmarkLeaderboard";
import { ActiveSensorManager } from "@/components/calibration/ActiveSensorManager";
import { ModelParameterInspector } from "@/components/calibration/ModelParameterInspector";
import { QuickVariableSelector } from "@/components/calibration/QuickVariableSelector";
import { CalibrationWorkflowGuide } from "@/components/calibration/CalibrationWorkflowGuide";
import { MultiModelWeatherValidation } from "@/components/calibration/MultiModelWeatherValidation";
import { fitSensorCalibrationFromERA5 } from "@/lib/calibration/sensorCalibrationFit";
import { useToast } from "@/hooks/use-toast";
import {
  aggregateSensorToHourly,
  mapSensorToAWSRawObservations,
} from "@/lib/bias-correction/preprocessing/hourlyAggregation";
import {
  getStoredActiveSensorId,
  setStoredActiveSensorId,
  resolveActiveSensorId,
} from "@/lib/activeSensorStorage";

const DEFAULT_STATION_OPTIONS = [
  { label: "Node ID-01 (Jerukagung Utama)", value: "id-01", lat: -7.7121, lng: 109.6892 },
  { label: "Node ID-02 (Kebumen Kota)", value: "id-02", lat: -7.6723, lng: 109.6533 },
  { label: "Node ID-03 (Ambal Pesisir)", value: "id-03", lat: -7.7812, lng: 109.7289 },
  { label: "Node ID-04 (Klirong Pesisir)", value: "id-04", lat: -7.7367, lng: 109.6461 },
  { label: "Node ID-05 (Karanganyar)", value: "id-05", lat: -7.6321, lng: 109.6124 },
];

const VARIABLES_CONFIG: {
  id: MeteorologicalVariable;
  label: string;
  unit: string;
  sensorKey: string;
  recommendedMethod: CorrectionMethod;
  icon: React.ElementType;
}[] = [
  { id: "air_temperature", label: "Suhu Udara (2m)", unit: "°C", sensorKey: "temperature", recommendedMethod: "polynomial_regression", icon: Thermometer },
  { id: "relative_humidity", label: "Kelembapan Relatif (RH)", unit: "%", sensorKey: "humidity", recommendedMethod: "quantile_mapping", icon: Droplets },
  { id: "dew_point_temperature", label: "Titik Embun (Dew Point)", unit: "°C", sensorKey: "dew", recommendedMethod: "robust_huber", icon: CloudFog },
  { id: "surface_pressure", label: "Tekanan Permukaan (P)", unit: "hPa", sensorKey: "pressure", recommendedMethod: "linear_regression", icon: Gauge },
  { id: "wind_speed", label: "Kecepatan Angin (10m)", unit: "m/s", sensorKey: "windSpeed", recommendedMethod: "power_law", icon: Wind },
  { id: "wind_direction", label: "Arah Angin (Circular)", unit: "°", sensorKey: "windDirection", recommendedMethod: "circular_wind", icon: Compass },
];

export interface StagedVariableCalibration {
  sensorKey: string;
  variableLabel: string;
  method: CorrectionMethod;
  methodName: string;
  calibrationData: any;
  notes?: string;
  appliedAt: number;
}

function UnifiedCalibrationContent() {
  const { user } = useAuth();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { toast } = useToast();

  const [isDarkMode, setIsDarkMode] = useState(false);

  // Monitor dark mode
  useEffect(() => {
    const checkDarkMode = () => {
      setIsDarkMode(document.documentElement.classList.contains("dark"));
    };
    checkDarkMode();
    const observer = new MutationObserver(checkDarkMode);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);

  // Main active tab (validation | model-calibration | sensor-settings)
  const initialTab = searchParams.get("tab") || "validation";
  const [activeMainTab, setActiveMainTab] = useState<string>(initialTab);

  // Synchronize URL tab parameter
  const handleTabChange = (tab: string) => {
    setActiveMainTab(tab);
    router.replace(`/dashboard/kalibrasi?tab=${tab}`, { scroll: false });
  };

  // Station States
  const [stationOptions, setStationOptions] = useState<{ label: string; value: string; lat: number; lng: number }[]>(DEFAULT_STATION_OPTIONS);
  const [selectedStationId, setSelectedStationId] = useState<string>(() => {
    return resolveActiveSensorId(
      DEFAULT_STATION_OPTIONS,
      searchParams.get("sensorId") || searchParams.get("stationId"),
      "id-01"
    );
  });
  const [stationName, setStationName] = useState<string>(() => {
    const active = resolveActiveSensorId(
      DEFAULT_STATION_OPTIONS,
      searchParams.get("sensorId") || searchParams.get("stationId"),
      "id-01"
    );
    const match = DEFAULT_STATION_OPTIONS.find((o) => o.value === active);
    return match?.label || "Node ID-01 (Jerukagung)";
  });
  const [stationCoords, setStationCoords] = useState<{ lat: number; lng: number }>(() => {
    const active = resolveActiveSensorId(
      DEFAULT_STATION_OPTIONS,
      searchParams.get("sensorId") || searchParams.get("stationId"),
      "id-01"
    );
    const match = DEFAULT_STATION_OPTIONS.find((o) => o.value === active);
    return match ? { lat: match.lat, lng: match.lng } : { lat: -7.7121, lng: 109.6892 };
  });

  // Parameter & Method States
  const [selectedVariable, setSelectedVariable] = useState<MeteorologicalVariable>("air_temperature");
  const [selectedMethod, setSelectedMethod] = useState<CorrectionMethod>("polynomial_regression");

  // Time Presets
  const [timePreset, setTimePreset] = useState<"1m" | "3m" | "6m" | "1y">("1m");

  const calculateDatesForPreset = (preset: "1m" | "3m" | "6m" | "1y") => {
    const end = new Date();
    end.setDate(end.getDate() - 5); // 5 days ERA5 delay
    const start = new Date(end);
    if (preset === "1m") start.setDate(start.getDate() - 30);
    else if (preset === "3m") start.setDate(start.getDate() - 90);
    else if (preset === "6m") start.setDate(start.getDate() - 180);
    else if (preset === "1y") start.setDate(start.getDate() - 365);

    return {
      start: start.toISOString().substring(0, 10),
      end: end.toISOString().substring(0, 10),
    };
  };

  const [dateRange, setDateRange] = useState<{ start: string; end: string }>(() => calculateDatesForPreset("1m"));
  const [trainSplitRatio, setTrainSplitRatio] = useState<number>(70); // 70% Calibration, 30% Validation

  const handlePresetChange = (preset: "1m" | "3m" | "6m" | "1y") => {
    setTimePreset(preset);
    setDateRange(calculateDatesForPreset(preset));
  };

  // Calculated split cutoff date
  const splitCutoffDate = useMemo(() => {
    const s = new Date(dateRange.start).getTime();
    const e = new Date(dateRange.end).getTime();
    const cutoffTime = s + (e - s) * (trainSplitRatio / 100);
    return new Date(cutoffTime).toISOString().substring(0, 10);
  }, [dateRange, trainSplitRatio]);

  // Loading & Data States
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [awsRawData, setAwsRawData] = useState<AWSRawObservation[]>([]);
  const [era5RawData, setEra5RawData] = useState<ERA5RawObservation[]>([]);
  const [era5SourceModel, setEra5SourceModel] = useState<string>("Firestore Reanalisis (GEE+EQM)");
  const [era5SourceMode, setEra5SourceMode] = useState<"auto" | "firestore" | "sqlite" | "online">("auto");
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);

  const [syntheticSources, setSyntheticSources] = useState<{ aws: boolean; era5: boolean }>({ aws: false, era5: false });

  // Staged multi-variable multi-station calibrations (Staging-to-Commit pattern)
  const [stagedCalibrations, setStagedCalibrations] = useState<Record<string, Record<string, StagedVariableCalibration>>>({});

  // Sync staged calibrations from localStorage on client mount
  useEffect(() => {
    try {
      const stored = localStorage.getItem("meteo_staged_calibrations");
      if (stored) {
        setStagedCalibrations(JSON.parse(stored));
      }
    } catch (e) {
      console.error("Gagal membaca staged calibrations dari localStorage:", e);
    }
  }, []);

  const updateStagedCalibrations = (updater: (prev: Record<string, Record<string, StagedVariableCalibration>>) => Record<string, Record<string, StagedVariableCalibration>>) => {
    setStagedCalibrations(prev => {
      const next = updater(prev);
      try {
        localStorage.setItem("meteo_staged_calibrations", JSON.stringify(next));
      } catch (e) {
        console.error("Gagal menyimpan staged calibrations ke localStorage:", e);
      }
      return next;
    });
  };

  const handleClearStationStaged = (stationId: string) => {
    updateStagedCalibrations(prev => {
      const copy = { ...prev };
      delete copy[stationId];
      return copy;
    });
  };

  const handleClearVariableStaged = (stationId: string, sensorKey: string) => {
    updateStagedCalibrations(prev => {
      if (!prev[stationId]) return prev;
      const copy = { ...prev, [stationId]: { ...prev[stationId] } };
      delete copy[stationId][sensorKey];
      if (Object.keys(copy[stationId]).length === 0) {
        delete copy[stationId];
      }
      return copy;
    });
  };

  // Pending 1-Click apply payload from Tab 2 to Tab 3 (legacy fallback)
  const [pendingApply, setPendingApply] = useState<{
    sensorKey: string;
    calibrationData: any;
    sourceMethodName: string;
    notes?: string;
  } | null>(null);

  // Load user station devices and merge with default id-01 node
  useEffect(() => {
    if (user?.uid) {
      fetchAllDevices(user.uid)
        .then(devices => {
          if (devices.length > 0) {
            const valid = filterPhysicalDevices(devices)
              .filter(d => d.authToken)
              .map(d => ({
                label: d.name ? `${d.name} (${d.location || d.authToken})` : d.authToken!,
                value: d.authToken!,
                lat: (d as any).latitude || (d as any).lat || d.coordinates?.lat || -7.7121,
                lng: (d as any).longitude || (d as any).lng || d.coordinates?.lng || 109.6892,
              }));
            if (valid.length > 0) {
              const existingIds = new Set(valid.map(v => v.value));
              const merged = [...valid, ...DEFAULT_STATION_OPTIONS.filter(d => !existingIds.has(d.value))];
              setStationOptions(merged);
              const activeId = resolveActiveSensorId(
                merged,
                searchParams.get("sensorId") || searchParams.get("stationId"),
                merged[0].value
              );
              setSelectedStationId(activeId);
              const matched = merged.find(m => m.value === activeId);
              if (matched) {
                setStationName(matched.label);
                setStationCoords({ lat: matched.lat, lng: matched.lng });
                setStoredActiveSensorId(activeId, { label: matched.label });
              }
            }
          }
        })
        .catch(err => console.error("Error loading devices:", err));
    }
  }, [user, searchParams]);

  // Main Pipeline: Fetch & Process Data
  const runPipeline = async () => {
    setLoading(true);
    setError(null);

    try {
      const parsedStart = Date.parse(`${dateRange.start}T00:00:00+07:00`);
      const parsedEnd = Date.parse(`${dateRange.end}T23:59:59+07:00`);
      const startMs = Number.isFinite(parsedStart) ? parsedStart : new Date(dateRange.start).getTime();
      const endMs = Number.isFinite(parsedEnd) ? parsedEnd : new Date(dateRange.end).getTime();

      // 1. Fetch AWS Data (hourly resolution, raw uncalibrated readings)
      let awsRecords: AWSRawObservation[] = [];
      let usedSyntheticAws = false;
      if (selectedStationId) {
        const rawSensor = await fetchSensorDataByDateRange(
          selectedStationId,
          startMs,
          endMs,
          false,
          false,
          "hourly"
        );
        if (rawSensor && rawSensor.length > 0) {
          let isSubHourly = false;
          if (rawSensor.length > 1) {
            const diffs: number[] = [];
            const sortedTs = rawSensor.map(r => r.timestamp).filter(t => Number.isFinite(t)).sort((a, b) => a - b);
            for (let i = 1; i < sortedTs.length && diffs.length < 60; i++) {
              const dt = sortedTs[i] - sortedTs[i - 1];
              if (dt > 0) diffs.push(dt);
            }
            if (diffs.length > 0) {
              diffs.sort((a, b) => a - b);
              isSubHourly = diffs[Math.floor(diffs.length / 2)] <= 1800 * 1000;
            }
          }
          const processed = isSubHourly || rawSensor.length > 1500 ? aggregateSensorToHourly(rawSensor) : rawSensor;
          awsRecords = mapSensorToAWSRawObservations(processed);
        }
      }

      // If no station records yet, generate synthetic ground reference based on physical diurnal cycles
      if (awsRecords.length === 0) {
        usedSyntheticAws = true;
        const stepHours = 1;
        const totalSteps = Math.min(24 * 90, Math.floor((endMs - startMs) / (stepHours * 3600 * 1000)));
        for (let i = 0; i <= totalSteps; i++) {
          const t = startMs + i * stepHours * 3600 * 1000;
          const d = new Date(t);
          const hour = d.getHours();
          const diurnal = Math.sin(((hour - 9) / 24) * 2 * Math.PI);
          const temp = 25.5 + 4.5 * diurnal + (Math.random() - 0.5) * 0.8;
          const hum = Math.max(40, Math.min(98, 80 - 20 * diurnal + (Math.random() - 0.5) * 3));
          const press = 1012.5 + 1.2 * Math.cos(((hour - 3) / 12) * Math.PI) + (Math.random() - 0.5) * 0.4;
          const ws = Math.max(0.2, 2.5 + 1.5 * diurnal + (Math.random() - 0.5) * 1.0);
          const wd = (120 + 40 * Math.sin(i / 10) + (Math.random() - 0.5) * 20 + 360) % 360;
          const rain = Math.random() > 0.88 ? Number((Math.random() * 8.5).toFixed(1)) : 0;

          awsRecords.push({
            timestamp: t,
            temperature_raw: Number(temp.toFixed(1)),
            humidity_raw: Math.round(hum),
            dew_point_raw: Number((temp - (100 - hum) / 5).toFixed(1)),
            pressure_raw: Number(press.toFixed(1)),
            wind_speed_raw: Number(ws.toFixed(1)),
            wind_direction_raw: Math.round(wd),
            precipitation_raw: rain,
          });
        }
      }

      // 2. Fetch ERA5 Data via API
      const era5Records: ERA5RawObservation[] = [];
      let usedSyntheticEra5 = false;
      const res = await fetch(
        `/api/reanalysis/data?latitude=${stationCoords.lat}&longitude=${stationCoords.lng}&startDate=${dateRange.start}&endDate=${dateRange.end}&model=era5_land&source=${era5SourceMode}&_t=${Date.now()}`
      );

      if (res.ok) {
        const json = await res.json();
        if (json.sourceModel) {
          setEra5SourceModel(json.sourceModel);
        }
        if (json.hourly) {
          const h = json.hourly;
          const timeArray = h.times || h.time || [];
          for (let i = 0; i < timeArray.length; i++) {
            let ts = Array.isArray(h.timestamps) && Number.isFinite(h.timestamps[i]) ? Number(h.timestamps[i]) : NaN;
            if (!Number.isFinite(ts)) {
              const tRaw = String(timeArray[i] || "").trim().replace(" ", "T");
              ts = /[zZ]$|[+-]\d{2}:?\d{2}$/.test(tRaw)
                ? Date.parse(tRaw)
                : Date.parse(`${tRaw}${tRaw.length === 16 ? ":00" : ""}+07:00`);
            }
            if (!Number.isFinite(ts)) continue;
            era5Records.push({
              timestamp: ts,
              temperature_era5: h.temperature?.[i] ?? h.temperature_2m?.[i] ?? null,
              humidity_era5: h.humidity?.[i] ?? h.relative_humidity_2m?.[i] ?? null,
              dew_point_era5: h.dewPoint?.[i] ?? h.dew_point_2m?.[i] ?? null,
              pressure_era5: h.surfacePressure?.[i] ?? h.pressure?.[i] ?? h.surface_pressure?.[i] ?? null,
              wind_speed_era5: h.windSpeed?.[i] ?? h.wind_speed_10m?.[i] ?? null,
              wind_direction_era5: h.windDirection?.[i] ?? h.wind_direction_10m?.[i] ?? null,
              precipitation_era5: h.precipitation?.[i] ?? h.rain?.[i] ?? null,
            });
          }
        }
      }

      // Fallback synthetic model points with systematic bias if ERA5 API is unreachable
      if (era5Records.length === 0) {
        usedSyntheticEra5 = true;
        awsRecords.forEach(a => {
          era5Records.push({
            timestamp: a.timestamp,
            temperature_era5: a.temperature_raw != null ? Number((a.temperature_raw - 1.2 + (Math.random() - 0.5) * 0.6).toFixed(1)) : null,
            humidity_era5: a.humidity_raw != null ? Math.min(100, Math.max(0, Math.round(a.humidity_raw - 4 + (Math.random() - 0.5) * 4))) : null,
            dew_point_era5: a.dew_point_raw != null ? Number((a.dew_point_raw - 1.5 + (Math.random() - 0.5) * 0.5).toFixed(1)) : null,
            pressure_era5: a.pressure_raw != null ? Number((a.pressure_raw + 2.8 + (Math.random() - 0.5) * 0.3).toFixed(1)) : null,
            wind_speed_era5: a.wind_speed_raw != null ? Number(Math.max(0, a.wind_speed_raw * 0.85 + (Math.random() - 0.5) * 0.4).toFixed(1)) : null,
            wind_direction_era5: a.wind_direction_raw != null ? (a.wind_direction_raw + 15 + (Math.random() - 0.5) * 10 + 360) % 360 : null,
            precipitation_era5: a.precipitation_raw != null ? (a.precipitation_raw > 0 ? Number((a.precipitation_raw * 0.75 + (Math.random() - 0.5)).toFixed(1)) : (Math.random() > 0.92 ? 0.3 : 0)) : null,
          });
        });
      }

      setSyntheticSources({ aws: usedSyntheticAws, era5: usedSyntheticEra5 });
      setAwsRawData(awsRecords);
      setEra5RawData(era5Records);
    } catch (err: any) {
      console.error("Error in validation pipeline:", err);
      setError(err?.message || "Gagal memproses data validasi.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    runPipeline();
  }, [selectedStationId, dateRange, era5SourceMode]);

  // Spatial Grid resolution
  const spatialGrid = useMemo(() => {
    return resolveNearestGridCell(stationCoords.lat, stationCoords.lng, 0.1, "nearest");
  }, [stationCoords]);

  // Execute Quality Control Pipeline (Layer 2)
  const { qcObservations, summaries } = useMemo(() => {
    return runQualityControlPipeline(awsRawData, DEFAULT_QC_CONFIG);
  }, [awsRawData]);

  // Execute Temporal Matching & Train/Test Split
  const matchedPairs = useMemo(() => {
    return matchAWSEra5Series(qcObservations, era5RawData, selectedVariable, {
      method: "nearest_window",
      toleranceMinutes: 30,
      calibrationFrom: dateRange.start,
      calibrationTo: splitCutoffDate,
      validationFrom: splitCutoffDate,
      validationTo: dateRange.end,
    });
  }, [qcObservations, era5RawData, selectedVariable, dateRange, splitCutoffDate]);

  // Fit & Evaluate Bias Correction Engine (Layer 3)
  const { correctedPairs, evaluationResult, benchmarkSummaries } = useMemo(() => {
    const calPairs = matchedPairs
      .filter(p => p.split === "calibration" && p.aws_value != null && p.era5_value != null)
      .map(p => ({ aws: p.aws_value!, era5: p.era5_value! }));

    const valGroundPairs = matchedPairs
      .filter(p => p.split === "validation" && p.aws_value != null && p.era5_value != null)
      .map(p => ({ aws: p.aws_value!, era5: p.era5_value! }));

    // Run automated multi-method leaderboard benchmark
    const benchmarks = BiasCorrectionEngine.benchmarkAllMethods(
      selectedVariable,
      calPairs,
      valGroundPairs,
      { name: stationName, id: selectedStationId || "station_01" }
    );

    const engine = new BiasCorrectionEngine(
      selectedVariable,
      selectedMethod,
      { name: stationName, id: selectedStationId || "station_01" },
      "nearest",
      "nearest_window",
      30
    );

    // Fit on calibration period
    engine.fit(calPairs);

    // Transform full series
    const allEra5 = matchedPairs.map(p => p.era5_value);
    const correctedValues = engine.transform(allEra5);

    const fullCorrectedPairs: MatchedObservationPair[] = matchedPairs.map((p, idx) => ({
      ...p,
      corrected_value: correctedValues[idx],
    }));

    // Evaluate on independent validation period
    const valPairs = fullCorrectedPairs
      .filter(p => p.split === "validation" && p.aws_value != null && p.era5_value != null && p.corrected_value != null)
      .map(p => ({ aws: p.aws_value!, era5Raw: p.era5_value!, era5Corrected: p.corrected_value! }));

    const evalResult = engine.evaluate(
      valPairs,
      { from: dateRange.start, to: splitCutoffDate, count: calPairs.length },
      { from: splitCutoffDate, to: dateRange.end, count: valPairs.length }
    );

    return {
      correctedPairs: fullCorrectedPairs,
      evaluationResult: evalResult,
      benchmarkSummaries: benchmarks,
    };
  }, [matchedPairs, selectedVariable, selectedMethod, stationName, selectedStationId, dateRange, splitCutoffDate]);

  const activeVarConfig = VARIABLES_CONFIG.find(v => v.id === selectedVariable) || VARIABLES_CONFIG[0];

  // Auto-set recommended method when variable changes
  const handleVariableChange = (v: MeteorologicalVariable) => {
    setSelectedVariable(v);
    const rec = VARIABLES_CONFIG.find(item => item.id === v)?.recommendedMethod;
    if (rec) setSelectedMethod(rec);
  };

  // Convert bias correction fit parameters to IoT Sensor calibration schema (AWS Raw -> ERA5 Reference)
  const handle1ClickApply = (method: CorrectionMethod, fitParams: any) => {
    if (syntheticSources.aws || syntheticSources.era5) {
      toast({
        variant: "destructive",
        title: "Simpan Draft Diblokir: Data Sintetis Terdeteksi",
        description: `Data ${syntheticSources.aws ? "observasi AWS" : "reanalisis ERA5"} pada rentang tanggal ini kosong dan menggunakan simulasi sintetis. Pilih rentang tanggal yang memiliki data aktual sebelum menyimpan kalibrasi.`,
      });
      return;
    }

    const sensorKey = activeVarConfig.sensorKey;
    const calPairs = matchedPairs
      .filter(p => p.split === "calibration" && p.aws_value != null && p.era5_value != null)
      .map(p => ({ aws: p.aws_value!, era5: p.era5_value! }));

    const fallbackBias = evaluationResult?.correctedEra5?.meanBias ?? 0;
    const { sensorData, methodName, notes } = fitSensorCalibrationFromERA5(method, calPairs, fallbackBias);

    const newEntry: StagedVariableCalibration = {
      sensorKey,
      variableLabel: activeVarConfig.label,
      method,
      methodName,
      calibrationData: sensorData,
      notes,
      appliedAt: Date.now(),
    };

    updateStagedCalibrations(prev => {
      const currentStationEntries = prev[selectedStationId] || {};
      return {
        ...prev,
        [selectedStationId]: {
          ...currentStationEntries,
          [sensorKey]: newEntry,
        },
      };
    });

    toast({
      title: `✓ Kalibrasi ${activeVarConfig.label} Berhasil Disimpan ke Draft`,
      description: `Formula ${methodName} telah disiapkan untuk stasiun ${stationName}. Buka Langkah 3 "Parameter Sensor Aktif" saat siap menyimpan ke Firestore.`,
    });
  };

  const stagedCountForCurrentStation = stagedCalibrations[selectedStationId]
    ? Object.keys(stagedCalibrations[selectedStationId]).length
    : 0;

  return (
    <div className="space-y-6 pb-12">
      {/* Unified Single Header Banner */}
      <PageHeaderBanner
        gradient="blue"
        icon={SlidersHorizontal}
        title="Kalibrasi & Validasi Bias"
        subtitle="Sistem terpadu validasi ilmiah reanalisis ECMWF ERA5-Land, benchmark model kalibrasi otomatis, dan manajemen sensor IoT aktif stasiun."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <CalibrationWorkflowGuide />

            <Button
              variant="outline"
              size="sm"
              className="gap-1.5 text-xs font-semibold text-white bg-slate-800/90 hover:bg-slate-700 border-slate-700 shadow-sm h-8"
              onClick={runPipeline}
              disabled={loading}
            >
              <RefreshCw className={`w-3.5 h-3.5 text-blue-400 ${loading ? "animate-spin" : ""}`} />
              Muat Ulang
            </Button>

            <Button
              size="sm"
              className="bg-blue-600 hover:bg-blue-700 text-white text-xs h-8 font-semibold shadow-sm gap-1.5"
              onClick={() => setIsExportModalOpen(true)}
              disabled={loading || correctedPairs.length === 0}
            >
              <Download className="w-3.5 h-3.5" />
              Ekspor Hasil
            </Button>
          </div>
        }
      />

      {/* In-flow Staging Quick Notification Banner if drafts exist (No sticky collision) */}
      {stagedCountForCurrentStation > 0 && activeMainTab !== "sensor-settings" && (
        <div className="relative z-10 transition-all duration-300">
          <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-gradient-to-r from-amber-500 via-orange-500 to-amber-600 text-white shadow-md border border-amber-400/50">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-lg bg-white/20 text-white shrink-0">
                <Sparkles className="w-4 h-4 animate-pulse" />
              </div>
              <div className="text-xs">
                <span className="font-bold">
                  {stagedCountForCurrentStation} Draf Kalibrasi Siap Di-Commit untuk {stationName}
                </span>
                <p className="text-[11px] text-amber-100 opacity-90 hidden sm:block">
                  Variabel: {Object.values(stagedCalibrations[selectedStationId] || {}).map(i => i.variableLabel).join(", ")}
                </p>
              </div>
            </div>

            <Button
              size="sm"
              onClick={() => handleTabChange("sensor-settings")}
              className="bg-white hover:bg-amber-50 text-amber-950 font-bold text-xs h-8 shadow-sm gap-1.5 ml-auto"
            >
              <span>Lanjut ke Langkah 3: Review &amp; Simpan</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>
      )}

      {/* Main Guided Stepper Navigation Tabs */}
      <Tabs value={activeMainTab} onValueChange={handleTabChange} className="w-full space-y-5">
        <TabsList className="h-auto w-full grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 bg-slate-100/90 dark:bg-slate-800/80 p-1.5 rounded-2xl gap-2 border border-slate-200/80 dark:border-slate-800 shadow-xs">
          {/* Step 1 */}
          <TabsTrigger
            value="validation"
            className="h-auto w-full text-left py-2.5 px-3 rounded-xl flex items-center gap-3 whitespace-normal data-[state=active]:bg-white dark:data-[state=active]:bg-slate-900 data-[state=active]:text-slate-900 dark:data-[state=active]:text-slate-100 data-[state=active]:shadow-sm transition-all"
          >
            <div className="w-7 h-7 rounded-lg bg-blue-100 dark:bg-blue-950/80 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold text-xs shrink-0">
              1
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                <span>Validasi Bias ERA5</span>
              </div>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                Diagnosis Ground Truth vs ERA5
              </p>
            </div>
          </TabsTrigger>

          {/* Step 2: Multi-Model NWP Validation */}
          <TabsTrigger
            value="nwp-validation"
            className="h-auto w-full text-left py-2.5 px-3 rounded-xl flex items-center gap-3 whitespace-normal data-[state=active]:bg-white dark:data-[state=active]:bg-slate-900 data-[state=active]:text-slate-900 dark:data-[state=active]:text-slate-100 data-[state=active]:shadow-sm transition-all"
          >
            <div className="w-7 h-7 rounded-lg bg-sky-100 dark:bg-sky-950/80 text-sky-600 dark:text-sky-400 flex items-center justify-center font-bold text-xs shrink-0">
              2
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                <span>Validasi Model NWP</span>
              </div>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                12 Model Cuaca Global vs AWS
              </p>
            </div>
          </TabsTrigger>

          {/* Step 3 */}
          <TabsTrigger
            value="model-calibration"
            className="h-auto w-full text-left py-2.5 px-3 rounded-xl flex items-center gap-3 whitespace-normal data-[state=active]:bg-white dark:data-[state=active]:bg-slate-900 data-[state=active]:text-slate-900 dark:data-[state=active]:text-slate-100 data-[state=active]:shadow-sm transition-all"
          >
            <div className="w-7 h-7 rounded-lg bg-indigo-100 dark:bg-indigo-950/80 text-indigo-600 dark:text-indigo-400 flex items-center justify-center font-bold text-xs shrink-0">
              3
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate flex items-center gap-1.5">
                <Trophy className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                <span>Model &amp; Leaderboard</span>
              </div>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                Benchmark 11 Algoritma Otomatis
              </p>
            </div>
          </TabsTrigger>

          {/* Step 4 */}
          <TabsTrigger
            value="sensor-settings"
            className="h-auto w-full text-left py-2.5 px-3 rounded-xl flex items-center gap-3 whitespace-normal data-[state=active]:bg-white dark:data-[state=active]:bg-slate-900 data-[state=active]:text-slate-900 dark:data-[state=active]:text-slate-100 data-[state=active]:shadow-sm transition-all relative"
          >
            <div className="w-7 h-7 rounded-lg bg-emerald-100 dark:bg-emerald-950/80 text-emerald-600 dark:text-emerald-400 flex items-center justify-center font-bold text-xs shrink-0">
              4
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate flex items-center gap-1.5">
                <Settings2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>Parameter Sensor Aktif</span>
                {stagedCountForCurrentStation > 0 && (
                  <Badge className="bg-amber-500 hover:bg-amber-600 text-white text-[10px] px-1.5 py-0 h-4 rounded-full font-bold ml-auto shrink-0 animate-pulse">
                    {stagedCountForCurrentStation} Draf
                  </Badge>
                )}
              </div>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                Sinkronisasi &amp; Deploy ke Firestore
              </p>
            </div>
          </TabsTrigger>
        </TabsList>

        {/* Global Control Filter Bar (Shared across Tab 1 and Tab 3) */}
        {activeMainTab !== "sensor-settings" && activeMainTab !== "nwp-validation" && (
          <div className="space-y-4">
            {/* Quick Meteorological Variable Pills */}
            <QuickVariableSelector
              selectedVariable={selectedVariable}
              onSelectVariable={handleVariableChange}
              stagedCalibrationsForStation={stagedCalibrations[selectedStationId] || {}}
              disabled={loading}
            />

            {/* Global Control Filter Card */}
            <Card className="border-slate-200 dark:border-slate-800 shadow-sm bg-white dark:bg-slate-900 overflow-hidden">
              <CardContent className="p-4 space-y-4">
                {/* Row 1: Station Selector & ERA5 Data Source */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
                  {/* Station Selector */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                      <Cpu className="w-3.5 h-3.5 text-blue-600" />
                      <span>Stasiun AWS IoT (Ground Truth):</span>
                    </label>
                    <Select
                      value={selectedStationId}
                      onValueChange={val => {
                        setSelectedStationId(val);
                        const opt = stationOptions.find(o => o.value === val);
                        if (opt) {
                          setStationName(opt.label);
                          setStationCoords({ lat: opt.lat, lng: opt.lng });
                          setStoredActiveSensorId(val, { label: opt.label });
                        }
                      }}
                    >
                      <SelectTrigger className="h-9 text-xs font-medium">
                        <SelectValue placeholder="Pilih Stasiun AWS" />
                      </SelectTrigger>
                      <SelectContent>
                        {stationOptions.map(opt => (
                          <SelectItem key={opt.value} value={opt.value} className="text-xs">
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  {/* ERA5 Data Source Mode */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                      <Database className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Sumber Reanalisis ERA5:</span>
                    </label>
                    <Select value={era5SourceMode} onValueChange={(val: any) => setEra5SourceMode(val)}>
                      <SelectTrigger className="h-9 text-xs font-medium">
                        <SelectValue placeholder="Sumber Data ERA5" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="auto" className="text-xs font-medium">
                          Otomatis (Prioritas Firestore Reanalisis)
                        </SelectItem>
                        <SelectItem value="firestore" className="text-xs">
                          Hanya Firestore (reanalysis_monthly · GEE+EQM)
                        </SelectItem>
                        <SelectItem value="sqlite" className="text-xs">
                          Hanya SQLite (era5_data.db)
                        </SelectItem>
                        <SelectItem value="online" className="text-xs">
                          Unduh Online (Open-Meteo Archive)
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Date Range & Metadata indicator */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-slate-500" />
                      <span>Rentang Tanggal Aktif:</span>
                    </label>
                    <div className="h-9 px-3 rounded-md bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs font-mono text-slate-600 dark:text-slate-300">
                      <span>{dateRange.start}</span>
                      <span className="text-slate-400">s/d</span>
                      <span>{dateRange.end}</span>
                    </div>
                  </div>
                </div>

                {/* Row 2: Presets & Split Data Slider */}
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80 flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
                  {/* Preset Buttons */}
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                      Preset Periode:
                    </span>
                    <div className="flex flex-wrap items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
                      <Button
                        variant={timePreset === "1m" ? "default" : "ghost"}
                        size="sm"
                        className="h-7 text-xs px-3 rounded-lg"
                        onClick={() => handlePresetChange("1m")}
                      >
                        1 Bulan (Optimal)
                      </Button>
                      <Button
                        variant={timePreset === "3m" ? "default" : "ghost"}
                        size="sm"
                        className="h-7 text-xs px-3 rounded-lg"
                        onClick={() => handlePresetChange("3m")}
                      >
                        3 Bulan
                      </Button>
                      <Button
                        variant={timePreset === "6m" ? "default" : "ghost"}
                        size="sm"
                        className="h-7 text-xs px-3 rounded-lg"
                        onClick={() => handlePresetChange("6m")}
                      >
                        6 Bulan
                      </Button>
                      <Button
                        variant={timePreset === "1y" ? "default" : "ghost"}
                        size="sm"
                        className="h-7 text-xs px-3 rounded-lg"
                        onClick={() => handlePresetChange("1y")}
                      >
                        1 Tahun
                      </Button>
                    </div>
                  </div>

                  {/* Split Data Slider */}
                  <div className="w-full lg:w-[320px] space-y-1.5">
                    <div className="flex justify-between items-center text-xs">
                      <span className="font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1">
                        <span>Split Kalibrasi / Validasi:</span>
                      </span>
                      <span className="font-mono text-blue-600 dark:text-blue-400 font-bold text-[11px] bg-blue-50 dark:bg-blue-950/50 px-2 py-0.5 rounded border border-blue-200 dark:border-blue-900">
                        {trainSplitRatio}% Train / {100 - trainSplitRatio}% Test
                      </span>
                    </div>
                    <div className="h-8 flex items-center px-3 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 rounded-lg">
                      <input
                        type="range"
                        value={trainSplitRatio}
                        onChange={e => setTrainSplitRatio(Number(e.target.value))}
                        min={40}
                        max={90}
                        step={5}
                        className="w-full h-1.5 bg-slate-200 dark:bg-slate-700 rounded-lg appearance-none cursor-pointer accent-blue-600"
                      />
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        )}

        {/* ========================================================================= */}
        {/* TAB 1: VALIDASI & ANALISIS KOMPARASI BIAS                                 */}
        {/* ========================================================================= */}
        <TabsContent value="validation" className="space-y-6 pt-0">
          {loading && (
            <div className="flex items-center gap-3 p-4 rounded-xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/40 text-blue-800 dark:text-blue-200 text-xs animate-pulse">
              <Loader2 className="w-4 h-4 animate-spin text-blue-600 flex-shrink-0" />
              <div>
                <span className="font-semibold">Menghubungkan &amp; Mengambil Observasi Stasiun {stationName}...</span>
                <p className="text-[11px] text-blue-600 dark:text-blue-300 mt-0.5">
                  Mengunduh observasi telemetri in-situ AWS dan menyandingkan dengan model reanalisis ECMWF ERA5 Land per jam.
                </p>
              </div>
            </div>
          )}

          {!loading && (syntheticSources.aws || syntheticSources.era5) && (
            <div className="flex items-start gap-3 p-3.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/90 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 text-xs">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
              <div>
                <span className="font-bold">Mode Pratinjau Sintetis Aktif (Penyimpanan Kalibrasi Dinonaktifkan):</span>{" "}
                {syntheticSources.aws && syntheticSources.era5
                  ? "Data observasi AWS maupun reanalisis ERA5 kosong pada rentang ini."
                  : syntheticSources.aws
                    ? `Data observasi mentah stasiun ${selectedStationId} kosong pada rentang tanggal ini.`
                    : "Data referensi ERA5 tidak tersedia untuk rentang ini."}{" "}
                Grafik di bawah hanya menampilkan simulasi contoh; tombol &ldquo;Simpan Draft Kalibrasi&rdquo; diblokir untuk mencegah penimpaan parameter Firestore dengan data acak.
              </div>
            </div>
          )}

          {!loading && (
            <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl border border-emerald-200/80 dark:border-emerald-800/50 bg-emerald-50/60 dark:bg-emerald-950/30 text-xs">
              <div className="flex items-center gap-2 text-emerald-800 dark:text-emerald-300">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                <span>
                  Ground Truth Aktif: <strong>{stationName}</strong> ({selectedStationId}) &bull;{" "}
                  <strong>{awsRawData.length}</strong> observasi jam-jamanan valid &bull;{" "}
                  <strong>{matchedPairs.length}</strong> pasangan data tersinkronisasi ERA5.
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Badge
                  variant="outline"
                  className={`text-[10px] flex items-center gap-1.5 ${
                    era5SourceModel.includes("SQLite")
                      ? "bg-emerald-100/90 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200 border-emerald-300 font-semibold"
                      : "bg-blue-100/70 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 border-blue-300"
                  }`}
                >
                  {era5SourceModel.includes("SQLite") ? (
                    <>
                      <Database className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                      Sumber: SQLite Lokal (era5_data.db)
                    </>
                  ) : (
                    <>
                      <Cloud className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                      Sumber: {era5SourceModel}
                    </>
                  )}
                </Badge>
                <Badge variant="outline" className="text-[10px] bg-emerald-100/70 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 border-emerald-300">
                  Live Data Connected
                </Badge>
              </div>
            </div>
          )}

          {/* Station Metadata & QC Summary Cards */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <StationMetadataCard
              stationName={stationName}
              stationId={selectedStationId || "id-01"}
              latitude={stationCoords.lat}
              longitude={stationCoords.lng}
              spatialGrid={spatialGrid}
            />
            <QCSummaryCard summaries={summaries} selectedVariable={selectedVariable} />
          </div>

          {/* Quick Metrics Summary Bar */}
          <BiasEvaluationTable
            result={evaluationResult}
            selectedMethod={selectedMethod}
            unit={activeVarConfig.unit}
          />

          {/* Detailed Analytical Visualization Tabs */}
          <Tabs defaultValue="timeseries" className="w-full">
            <TabsList className="h-auto min-h-10 flex flex-wrap sm:grid sm:grid-cols-5 w-full max-w-3xl bg-slate-100/90 dark:bg-slate-800/80 p-1 rounded-xl gap-1">
              <TabsTrigger
                value="timeseries"
                className="text-xs py-2 px-2.5 gap-1.5 data-[state=active]:bg-white dark:data-[state=active]:bg-slate-900 data-[state=active]:text-slate-900 dark:data-[state=active]:text-slate-100 data-[state=active]:shadow-xs"
              >
                <LineChart className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                Deret Waktu
              </TabsTrigger>
              <TabsTrigger
                value="diurnal"
                className="text-xs py-2 px-2.5 gap-1.5 data-[state=active]:bg-white dark:data-[state=active]:bg-slate-900 data-[state=active]:text-slate-900 dark:data-[state=active]:text-slate-100 data-[state=active]:shadow-xs"
              >
                <Clock className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                Siklus Diurnal
              </TabsTrigger>
              <TabsTrigger
                value="scatter"
                className="text-xs py-2 px-2.5 gap-1.5 data-[state=active]:bg-white dark:data-[state=active]:bg-slate-900 data-[state=active]:text-slate-900 dark:data-[state=active]:text-slate-100 data-[state=active]:shadow-xs"
              >
                <ScatterChart className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                Scatter 1:1
              </TabsTrigger>
              <TabsTrigger
                value="distribution"
                className="text-xs py-2 px-2.5 gap-1.5 data-[state=active]:bg-white dark:data-[state=active]:bg-slate-900 data-[state=active]:text-slate-900 dark:data-[state=active]:text-slate-100 data-[state=active]:shadow-xs"
              >
                <TrendingUp className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                Distribusi ECDF
              </TabsTrigger>
              <TabsTrigger
                value="residual"
                className="text-xs py-2 px-2.5 gap-1.5 data-[state=active]:bg-white dark:data-[state=active]:bg-slate-900 data-[state=active]:text-slate-900 dark:data-[state=active]:text-slate-100 data-[state=active]:shadow-xs"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                Residual Error
              </TabsTrigger>
            </TabsList>

            <TabsContent value="timeseries" className="pt-3">
              <TimeSeriesComparisonPlot
                pairs={correctedPairs}
                variableName={activeVarConfig.label}
                unit={activeVarConfig.unit}
                calibrationCutoffDate={splitCutoffDate}
                isDarkMode={isDarkMode}
              />
            </TabsContent>

            <TabsContent value="diurnal" className="pt-3">
              <DiurnalMBEPlot
                pairs={correctedPairs}
                variableName={activeVarConfig.label}
                unit={activeVarConfig.unit}
                isDarkMode={isDarkMode}
              />
            </TabsContent>

            <TabsContent value="scatter" className="pt-3">
              <ScatterComparisonPlot
                pairs={correctedPairs.filter(p => p.split === "validation")}
                variableName={activeVarConfig.label}
                unit={activeVarConfig.unit}
                isDarkMode={isDarkMode}
              />
            </TabsContent>

            <TabsContent value="distribution" className="pt-3">
              <DistributionComparisonPlot
                pairs={correctedPairs.filter(p => p.split === "validation")}
                variableName={activeVarConfig.label}
                unit={activeVarConfig.unit}
                isDarkMode={isDarkMode}
              />
            </TabsContent>

            <TabsContent value="residual" className="pt-3">
              <BiasResidualPlot
                pairs={correctedPairs.filter(p => p.split === "validation")}
                variableName={activeVarConfig.label}
                unit={activeVarConfig.unit}
                isDarkMode={isDarkMode}
              />
            </TabsContent>
          </Tabs>

          {/* Seamless Bridge to Step 2 */}
          <Card className="border-indigo-200 dark:border-indigo-900/60 bg-gradient-to-r from-blue-50/70 via-indigo-50/60 to-purple-50/40 dark:from-blue-950/30 dark:via-indigo-950/20 dark:to-purple-950/20 shadow-sm">
            <CardContent className="p-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Badge className="bg-indigo-600 text-white text-[10px] font-bold">Langkah Selanjutnya</Badge>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Optimalkan Kalibrasi {activeVarConfig.label}
                  </h4>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Sistem telah menjalankan benchmark otomatis pada 11 algoritma regresi &amp; kuantil. Buka Leaderboard untuk melihat model dengan akurasi tertinggi.
                </p>
              </div>
              <Button
                onClick={() => handleTabChange("model-calibration")}
                className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs h-9 font-semibold gap-1.5 shrink-0"
              >
                <span>Buka Leaderboard Algoritma (Langkah 2)</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Button>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ========================================================================= */}
        {/* TAB 2: VALIDASI MULTI-MODEL CUACA OPERASIONAL (NWP VS AWS)                */}
        {/* ========================================================================= */}
        <TabsContent value="nwp-validation" className="space-y-6 pt-0">
          <MultiModelWeatherValidation
            selectedStationId={selectedStationId}
            stationName={stationName}
            stationCoords={stationCoords}
            isDarkMode={isDarkMode}
          />
        </TabsContent>

        {/* ========================================================================= */}
        {/* TAB 3: MODEL KALIBRASI & LEADERBOARD ALGORITMA                            */}
        {/* ========================================================================= */}
        <TabsContent value="model-calibration" className="space-y-6 pt-0">
          {loading && (
            <div className="flex items-center gap-3 p-4 rounded-xl border border-indigo-200 dark:border-indigo-900/60 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-800 dark:text-indigo-200 text-xs animate-pulse">
              <Loader2 className="w-4 h-4 animate-spin text-indigo-600 flex-shrink-0" />
              <div>
                <span className="font-semibold">Menghitung Benchmark Leaderboard Stasiun {stationName}...</span>
                <p className="text-[11px] text-indigo-600 dark:text-indigo-300 mt-0.5">
                  Fitting 11 metode koreksi bias secara simultan terhadap data ground truth {selectedStationId}.
                </p>
              </div>
            </div>
          )}

          {/* Automated Multi-Method Leaderboard */}
          <MethodBenchmarkLeaderboard
            benchmarks={benchmarkSummaries}
            selectedMethod={selectedMethod}
            currentStagedMethod={stagedCalibrations[selectedStationId]?.[activeVarConfig.sensorKey]?.method}
            onSelectMethod={setSelectedMethod}
            onApplyToSensor={handle1ClickApply}
            variableUnit={activeVarConfig.unit}
          />

          {/* Active Model Evaluation Details & 1-Click Action */}
          <Card className="border-slate-200 dark:border-slate-800 shadow-sm bg-white dark:bg-slate-900">
            <CardHeader className="pb-3 border-b border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row justify-between sm:items-center gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-blue-600" />
                  <CardTitle className="text-base font-bold text-slate-900 dark:text-slate-100">
                    Inspeksi Model Terpilih: {selectedMethod.replace(/_/g, " ").toUpperCase()}
                  </CardTitle>
                </div>
                <CardDescription className="text-xs text-slate-500">
                  Parameter matematis hasil fitting dan opsi penerapan langsung ke sensor IoT stasiun.
                </CardDescription>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  className={`text-white text-xs h-9 font-semibold transition-all ${
                    stagedCalibrations[selectedStationId]?.[activeVarConfig.sensorKey]?.method === selectedMethod
                      ? "bg-emerald-600 hover:bg-emerald-700"
                      : "bg-blue-600 hover:bg-blue-700"
                  }`}
                  onClick={() => handle1ClickApply(selectedMethod, evaluationResult?.provenance?.fitParameters)}
                >
                  {stagedCalibrations[selectedStationId]?.[activeVarConfig.sensorKey]?.method === selectedMethod ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5 mr-1.5 text-emerald-200" />
                      Diterapkan di Draft Staging
                    </>
                  ) : (
                    <>
                      <Sliders className="w-3.5 h-3.5 mr-1.5" />
                      Terapkan Parameter ke Sensor Ini
                    </>
                  )}
                </Button>
              </div>
            </CardHeader>

            <CardContent className="p-4 space-y-4">
              <BiasEvaluationTable
                result={evaluationResult}
                selectedMethod={selectedMethod}
                unit={activeVarConfig.unit}
              />

              <ModelParameterInspector
                method={selectedMethod}
                parameters={evaluationResult?.provenance?.fitParameters}
                variableUnit={activeVarConfig.unit}
                provenance={{
                  trainingSamplesCount: evaluationResult?.provenance?.calibrationPeriod?.sampleCount,
                  validationSamplesCount: evaluationResult?.provenance?.validationPeriod?.sampleCount,
                  splitRatio: trainSplitRatio,
                  trainingPeriod: evaluationResult?.provenance?.calibrationPeriod,
                }}
              />
            </CardContent>
          </Card>

          {/* Seamless Bridge to Step 3 */}
          <Card className="border-emerald-200 dark:border-emerald-900/60 bg-gradient-to-r from-emerald-50/70 via-teal-50/60 to-blue-50/40 dark:from-emerald-950/30 dark:via-teal-950/20 dark:to-blue-950/20 shadow-sm">
            <CardContent className="p-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Badge className="bg-emerald-600 text-white text-[10px] font-bold">Langkah Selanjutnya</Badge>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Tinjau &amp; Deploy Parameter ke Sensor IoT
                  </h4>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  {stagedCountForCurrentStation > 0
                    ? `Terdapat ${stagedCountForCurrentStation} parameter dalam draf kalibrasi yang siap dikonfirmasi dan disimpan ke Firestore.`
                    : "Setelah memilih dan menerapkan parameter model ke draft, lanjutkan ke modul manajemen sensor aktif."}
                </p>
              </div>
              <Button
                onClick={() => handleTabChange("sensor-settings")}
                className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs h-9 font-semibold gap-1.5 shrink-0"
              >
                <span>Buka Parameter Sensor Aktif (Langkah 3)</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Button>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ========================================================================= */}
        {/* TAB 3: MANAJEMEN PARAMETER SENSOR AKTIF (FIRESTORE)                       */}
        {/* ========================================================================= */}
        <TabsContent value="sensor-settings" className="space-y-6 pt-0">
          <ActiveSensorManager
            selectedStationId={selectedStationId}
            stationName={stationName}
            stationOptions={stationOptions}
            onStationChange={val => {
              setSelectedStationId(val);
              const opt = stationOptions.find(o => o.value === val);
              if (opt) {
                setStationName(opt.label);
                setStationCoords({ lat: opt.lat, lng: opt.lng });
              }
            }}
            stagedCalibrations={stagedCalibrations[selectedStationId]}
            onClearStationStaged={handleClearStationStaged}
            onClearVariableStaged={handleClearVariableStaged}
            pendingApply={pendingApply}
            onClearPendingApply={() => setPendingApply(null)}
          />
        </TabsContent>
      </Tabs>

      {/* Export Dataset Modal */}
      <ExportModal
        isOpen={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
        pairs={correctedPairs}
        provenance={evaluationResult.provenance}
        variable={selectedVariable}
      />
    </div>
  );
}

export default function UnifiedCalibrationPage() {
  return (
    <React.Suspense
      fallback={
        <div className="flex flex-col items-center justify-center min-h-[50vh] space-y-3">
          <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
          <p className="text-sm text-slate-500 font-medium">Memuat Modul Kalibrasi &amp; Validasi Bias...</p>
        </div>
      }
    >
      <UnifiedCalibrationContent />
    </React.Suspense>
  );
}
