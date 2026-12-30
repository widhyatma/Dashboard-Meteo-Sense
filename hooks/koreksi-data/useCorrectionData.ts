import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { Device, fetchAllDevices } from "@/lib/FetchingDevice";
import { filterPhysicalDevices } from "@/lib/nodeRole";
import { resolveActiveSensorId } from "@/lib/activeSensorStorage";
import {
  SensorDate,
  SensorCorrectionAuditLog,
  fetchSensorCorrectionLogs,
} from "@/lib/FetchingSensorData";
import {
  fetchSensorDataByDateRange,
  fetchSensorDataByDateRangeWithMeta,
} from "@/lib/apiClient";
import {
  WeatherVarMeta,
  WEATHER_VARIABLES,
  LoadedDataContext,
  SolarRefSource,
  ReferenceModelType,
  parseWibEpochMs,
  shiftWibDateStr,
  getTodayWibDateStr,
  readFiniteField,
} from "@/components/koreksi-data/types";
import { detectActiveNodeVariables } from "@/components/koreksi-data/nodeVariables";
import {
  buildSelfHistoryDiurnalProfile,
  lookupSelfHistoryProfileAt,
  fitNodeSignatureTransferModel,
  getWibTimeComponents,
} from "@/lib/meteorologicalImputationEngine";
import {
  adjustReferenceForElevation,
  resolveDeviceElevationM,
  resolveVariableBounds,
} from "@/lib/meteorologicalQcBounds";
import { getCalibrationDocument } from "@/lib/calibration/calibrationCrud";
import type { ReferenceGuidePoint } from "@/app/api/weather/reference-guide/route";
import { useToast } from "@/hooks/use-toast";

export interface UseCorrectionDataParams {
  userId?: string;
}

export function useCorrectionData({ userId }: UseCorrectionDataParams = {}) {
  const { toast } = useToast();

  // Station State
  const [devices, setDevices] = useState<Device[]>([]);
  const [sensorId, setSensorId] = useState<string>("");
  const [selectedStationName, setSelectedStationName] = useState<string>("Stasiun AWS");
  const [activeCalibrationVars, setActiveCalibrationVars] = useState<string[]>([]);
  const [stationResetVersion, setStationResetVersion] = useState<number>(0);

  // Multi-Variable State (auto-detected per node, all active selected by default)
  const [rawPresentFields, setRawPresentFields] = useState<string[]>([]);
  const [excludedVarKeys, setExcludedVarKeys] = useState<Set<string>>(() => new Set());
  const [previewVarKey, setPreviewVarKey] = useState<string>("temperature");

  // Date Range State (Jakarta UTC+7 deterministik)
  const todayStr = useMemo(() => getTodayWibDateStr(), []);
  const [startDateStr, setStartDateStr] = useState<string>(todayStr);
  const [startTimeStr, setStartTimeStr] = useState<string>("00:00");
  const [endDateStr, setEndDateStr] = useState<string>(todayStr);
  const [endTimeStr, setEndTimeStr] = useState<string>("23:59");
  const [loadedContext, setLoadedContext] = useState<LoadedDataContext | null>(null);

  // Unified Reference State (prioritize nearest valid AWS station, fallback to model)
  const [solarRefSource, setSolarRefSource] = useState<SolarRefSource>("station_aws");
  const [historyLookbackDays, setHistoryLookbackDays] = useState<1 | 3 | 7>(3);
  const [selfHistoryRecords, setSelfHistoryRecords] = useState<SensorDate[]>([]);
  const [loadingSelfHistory, setLoadingSelfHistory] = useState<boolean>(false);
  const [solarRefStationId, setSolarRefStationId] = useState<string>("");
  const [refStationRecords, setRefStationRecords] = useState<SensorDate[]>([]);
  const [loadingRefStation, setLoadingRefStation] = useState<boolean>(false);

  // Reference Model Guide State
  const [showReferenceGuide, setShowReferenceGuide] = useState<boolean>(true);
  const [referenceGuidePoints, setReferenceGuidePoints] = useState<ReferenceGuidePoint[]>([]);
  const [referenceModelName, setReferenceModelName] = useState<string>(
    "Model Prakiraan Atmosfer Global (9 km)"
  );
  const [referenceModelType, setReferenceModelType] =
    useState<ReferenceModelType>("global_nwp");
  const [modelGridElevationM, setModelGridElevationM] = useState<number | null>(null);
  const [loadingReference, setLoadingReference] = useState<boolean>(false);

  // Data Loading & Operation State
  const [rawRecords, setRawRecords] = useState<SensorDate[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [auditLogs, setAuditLogs] = useState<SensorCorrectionAuditLog[]>([]);
  const [loadingAudit, setLoadingAudit] = useState<boolean>(false);

  const currentDevice = useMemo<Device | null>(() => {
    if (!sensorId) return null;
    return devices.find((d) => (d.authToken || d.id) === sensorId) || null;
  }, [devices, sensorId]);

  const stationElevationM = useMemo<number>(
    () => resolveDeviceElevationM(currentDevice as any),
    [currentDevice]
  );

  const companionElevationM = useMemo<number>(() => {
    if (!solarRefStationId) return stationElevationM;
    const compDev = devices.find((d) => (d.authToken || d.id) === solarRefStationId) || null;
    return resolveDeviceElevationM(compDev as any);
  }, [devices, solarRefStationId, stationElevationM]);

  // Auto-detect all active variables on the current node (with elevation-adjusted physical/tropical bounds)
  const activeVariables = useMemo<WeatherVarMeta[]>(() => {
    const baseVars = detectActiveNodeVariables({
      device: currentDevice,
      rawRecords,
      presentFields: rawPresentFields,
    });
    return baseVars.map((v) => {
      const b = resolveVariableBounds(v.key, { elevationM: stationElevationM });
      return {
        ...v,
        physicalMin: b.physicalMin,
        physicalMax: b.physicalMax,
        tropicalMin: b.tropicalMin,
        tropicalMax: b.tropicalMax,
      };
    });
  }, [currentDevice, rawRecords, rawPresentFields, stationElevationM]);

  // All active variables are selected automatically unless explicitly excluded
  const selectedVariables = useMemo<WeatherVarMeta[]>(() => {
    return activeVariables.filter((v) => !excludedVarKeys.has(v.key));
  }, [activeVariables, excludedVarKeys]);

  const selectedVarKeySet = useMemo<Set<string>>(() => {
    return new Set(selectedVariables.map((v) => v.key));
  }, [selectedVariables]);

  // Keep previewVarKey valid whenever activeVariables change
  useEffect(() => {
    if (activeVariables.length === 0) return;
    const stillActive = activeVariables.some((v) => v.key === previewVarKey);
    if (!stillActive) {
      const nextDefault = selectedVariables[0]?.key || activeVariables[0].key;
      setPreviewVarKey(nextDefault);
    }
  }, [activeVariables, selectedVariables, previewVarKey]);

  const previewVar = useMemo<WeatherVarMeta>(() => {
    return (
      activeVariables.find((v) => v.key === previewVarKey) ||
      selectedVariables[0] ||
      activeVariables[0] ||
      WEATHER_VARIABLES[0]
    );
  }, [activeVariables, selectedVariables, previewVarKey]);

  const toggleVariableIncluded = useCallback(
    (varKey: string) => {
      setExcludedVarKeys((prev) => {
        const next = new Set(prev);
        if (next.has(varKey)) {
          next.delete(varKey);
        } else {
          // Pastikan minimal 1 variabel tetap terpilih agar aksi tidak kosong tak sengaja
          const remaining = activeVariables.filter((v) => v.key !== varKey && !next.has(v.key));
          if (remaining.length === 0) {
            toast({
              title: "Minimal 1 Variabel Aktif",
              description: "Pertahankan minimal satu variabel terpilih untuk koreksi atau imputasi.",
            });
            return prev;
          }
          next.add(varKey);
          if (previewVarKey === varKey && remaining.length > 0) {
            setPreviewVarKey(remaining[0].key);
          }
        }
        return next;
      });
    },
    [activeVariables, previewVarKey, toast]
  );

  const selectAllVariables = useCallback(() => {
    setExcludedVarKeys(new Set());
  }, []);

  // Clean state reset whenever station changes
  const resetStationWorkspaceState = useCallback(() => {
    setRawRecords([]);
    setRawPresentFields([]);
    setLoadedContext(null);
    setExcludedVarKeys(new Set());
    setRefStationRecords([]);
    setSelfHistoryRecords([]);
    setReferenceGuidePoints([]);
    setStationResetVersion((v) => v + 1);
  }, []);

  const handleStationChange = useCallback(
    (nextSensorId: string) => {
      if (nextSensorId === sensorId) return;
      resetStationWorkspaceState();
      setSensorId(nextSensorId);
      if (solarRefStationId === nextSensorId) {
        const alt =
          nextSensorId === "id-05" && devices.some((d) => (d.authToken || d.id) === "id-03")
            ? devices.find((d) => (d.authToken || d.id) === "id-03")
            : devices.find((d) => (d.authToken || d.id) !== nextSensorId);
        setSolarRefStationId(alt ? ((alt.authToken || alt.id) as string) : "");
      }
      const matched = devices.find((d) => (d.authToken || d.id) === nextSensorId);
      if (matched) {
        setSelectedStationName(`${matched.name} (${matched.location})`);
      }
    },
    [sensorId, solarRefStationId, devices, resetStationWorkspaceState]
  );

  const isFilterDirty = useMemo(() => {
    if (!loadedContext) return false;
    return (
      loadedContext.sensorId !== sensorId ||
      loadedContext.startDateStr !== startDateStr ||
      loadedContext.startTimeStr !== startTimeStr ||
      loadedContext.endDateStr !== endDateStr ||
      loadedContext.endTimeStr !== endTimeStr
    );
  }, [loadedContext, sensorId, startDateStr, startTimeStr, endDateStr, endTimeStr]);

  // Continuous lookup helper for reference model values at timestamp ts (bounded inside coverage, max gap 120m)
  const getModelValAtTimestamp = useCallback(
    (ts: number, varKey: string): number | null => {
      if (referenceGuidePoints.length === 0) return null;
      if (ts < referenceGuidePoints[0].timestamp || ts > referenceGuidePoints[referenceGuidePoints.length - 1].timestamp) {
        return null;
      }

      let low = 0;
      let high = referenceGuidePoints.length - 1;
      while (low <= high) {
        const mid = Math.floor((low + high) / 2);
        if (referenceGuidePoints[mid].timestamp < ts) {
          low = mid + 1;
        } else {
          high = mid - 1;
        }
      }
      const p0 = referenceGuidePoints[Math.max(0, low - 1)];
      const p1 = referenceGuidePoints[Math.min(referenceGuidePoints.length - 1, low)];
      if (!p0 || !p1) return null;

      const dt = p1.timestamp - p0.timestamp;
      if (dt > 120 * 60_000) return null;

      const v0 = Number((p0 as any)[varKey]);
      const v1 = Number((p1 as any)[varKey]);
      if (!Number.isFinite(v0) || !Number.isFinite(v1)) {
        return null;
      }

      if (dt === 0) return v0;
      const ratio = (ts - p0.timestamp) / dt;
      return v0 + ratio * (v1 - v0);
    },
    [referenceGuidePoints]
  );

  // Fetch Reference Guide
  const fetchReferenceGuide = useCallback(
    async (
      targetDevice?: Device,
      sDate = loadedContext?.startDateStr || startDateStr,
      eDate = loadedContext?.endDateStr || endDateStr,
      mType = referenceModelType,
      lookbackDays: number = historyLookbackDays
    ) => {
      const dev = targetDevice || devices.find((d) => (d.authToken || d.id) === sensorId);
      const hasValidCoords =
        dev?.coordinates &&
        Number.isFinite(dev.coordinates.lat) &&
        Number.isFinite(dev.coordinates.lng) &&
        (dev.coordinates.lat !== 0 || dev.coordinates.lng !== 0);
      const lat = hasValidCoords ? dev!.coordinates!.lat : -7.7121;
      const lng = hasValidCoords ? dev!.coordinates!.lng : 109.6892;
      const expandedStartDate = lookbackDays > 0 ? shiftWibDateStr(sDate, -lookbackDays) : sDate;

      setLoadingReference(true);
      try {
        const params = new URLSearchParams({
          latitude: lat.toString(),
          longitude: lng.toString(),
          start_date: expandedStartDate,
          end_date: eDate,
          model: mType,
        });

        const res = await fetch(`/api/weather/reference-guide?${params.toString()}`);
        if (!res.ok) {
          const errJson = await res.json().catch(() => ({}));
          console.warn("Peringatan pengambilan model penuntun:", errJson);
          return;
        }

        const data = await res.json();
        if (Array.isArray(data.points)) {
          setReferenceGuidePoints(data.points);
          if (data.modelName) setReferenceModelName(data.modelName);
          if (typeof data.gridElevationM === "number" && Number.isFinite(data.gridElevationM)) {
            setModelGridElevationM(data.gridElevationM);
          }
        }
      } catch (err) {
        console.error("Gagal mengambil data penuntun model cuaca:", err);
      } finally {
        setLoadingReference(false);
      }
    },
    [devices, sensorId, loadedContext, startDateStr, endDateStr, referenceModelType, historyLookbackDays]
  );

  // Fetch Self Historical Pattern (H-1..H-N)
  const fetchSelfHistoryData = useCallback(
    async (
      targetId = sensorId,
      targetStartMs = loadedContext?.startMs ?? parseWibEpochMs(startDateStr, startTimeStr, "00"),
      lookbackDays: number = historyLookbackDays
    ) => {
      if (!targetId) {
        setSelfHistoryRecords([]);
        return;
      }
      setLoadingSelfHistory(true);
      try {
        const histStartMs = targetStartMs - lookbackDays * 86400000;
        const histEndMs = targetStartMs - 60000;
        const data = await fetchSensorDataByDateRange(
          targetId,
          histStartMs,
          histEndMs,
          false,
          true,
          "raw"
        );
        const sorted = [...data].sort((a, b) => a.timestamp - b.timestamp);
        setSelfHistoryRecords(sorted);
      } catch (err) {
        console.warn("Gagal mengambil riwayat pola node:", err);
        setSelfHistoryRecords([]);
      } finally {
        setLoadingSelfHistory(false);
      }
    },
    [sensorId, loadedContext, startDateStr, startTimeStr, historyLookbackDays]
  );

  // Fetch Co-located AWS Reference Station Data from RTDB
  const fetchRefStationData = useCallback(
    async (
      targetRefId = solarRefStationId,
      sDate = loadedContext?.startDateStr || startDateStr,
      sTime = loadedContext?.startTimeStr || startTimeStr,
      eDate = loadedContext?.endDateStr || endDateStr,
      eTime = loadedContext?.endTimeStr || endTimeStr,
      lookbackDays: number = historyLookbackDays
    ) => {
      if (!targetRefId || targetRefId === sensorId) return;
      setLoadingRefStation(true);
      try {
        const startMs = parseWibEpochMs(sDate, sTime, "00") - lookbackDays * 86400000;
        const endMs = parseWibEpochMs(eDate, eTime, "59");
        const data = await fetchSensorDataByDateRange(
          targetRefId,
          startMs,
          endMs,
          false,
          true,
          "raw"
        );
        const sorted = [...data].sort((a, b) => a.timestamp - b.timestamp);
        setRefStationRecords(sorted);
      } catch (err) {
        console.warn("Gagal mengambil data stasiun acuan RTDB:", err);
      } finally {
        setLoadingRefStation(false);
      }
    },
    [solarRefStationId, sensorId, loadedContext, startDateStr, startTimeStr, endDateStr, endTimeStr, historyLookbackDays]
  );

  // Continuous lookup helper for reference AWS station values at timestamp ts (bounded inside coverage, max gap 90m)
  const getRefStationValAtTimestamp = useCallback(
    (ts: number, varKey: string): number | null => {
      if (refStationRecords.length === 0) return null;
      if (ts < refStationRecords[0].timestamp || ts > refStationRecords[refStationRecords.length - 1].timestamp) {
        return null;
      }

      let low = 0;
      let high = refStationRecords.length - 1;
      while (low <= high) {
        const mid = Math.floor((low + high) / 2);
        if (refStationRecords[mid].timestamp < ts) {
          low = mid + 1;
        } else {
          high = mid - 1;
        }
      }
      const p0 = refStationRecords[Math.max(0, low - 1)];
      const p1 = refStationRecords[Math.min(refStationRecords.length - 1, low)];
      if (!p0 || !p1) return null;

      const dt = p1.timestamp - p0.timestamp;
      if (dt > 90 * 60_000) return null;

      const v0 = readFiniteField(p0, varKey);
      const v1 = readFiniteField(p1, varKey);
      if (v0 === null || v1 === null) {
        return null;
      }

      if (dt === 0) return v0;
      const ratio = (ts - p0.timestamp) / dt;
      return v0 + ratio * (v1 - v0);
    },
    [refStationRecords]
  );

  // Memoize self-history profiles across ALL active variables
  const selfHistoryProfilesByVar = useMemo(() => {
    const map: Record<string, ReturnType<typeof buildSelfHistoryDiurnalProfile>> = {};
    const keys = new Set<string>(activeVariables.map((v) => v.key));
    keys.add("temperature");
    for (const k of keys) {
      map[k] = buildSelfHistoryDiurnalProfile(selfHistoryRecords, k);
    }
    return map;
  }, [selfHistoryRecords, activeVariables]);

  const selfHistorySelectedProfile = useMemo(
    () => selfHistoryProfilesByVar[previewVar.key] ?? null,
    [selfHistoryProfilesByVar, previewVar.key]
  );

  const buildNodeAdapterFor = useCallback(
    (varKey: string, sourceKind: "station_aws" | "model_global") => {
      const lookupFn =
        sourceKind === "station_aws" ? getRefStationValAtTimestamp : getModelValAtTimestamp;
      if (
        (sourceKind === "station_aws" && refStationRecords.length === 0) ||
        (sourceKind === "model_global" && referenceGuidePoints.length === 0)
      ) {
        return null;
      }

      const pairs: Array<{ targetVal: number; companionVal: number; timestamp: number }> = [];
      for (const rec of selfHistoryRecords) {
        const tVal = readFiniteField(rec, varKey);
        const rVal = lookupFn(rec.timestamp, varKey);
        if (tVal !== null && rVal !== null && Number.isFinite(rVal)) {
          pairs.push({ targetVal: tVal, companionVal: rVal, timestamp: rec.timestamp });
        }
      }
      for (const rec of rawRecords) {
        const hour = Math.floor(getWibTimeComponents(rec.timestamp).hourFrac);
        if (hour <= 5 || hour >= 20) {
          const tVal = readFiniteField(rec, varKey);
          const rVal = lookupFn(rec.timestamp, varKey);
          if (tVal !== null && rVal !== null && Number.isFinite(rVal)) {
            pairs.push({ targetVal: tVal, companionVal: rVal, timestamp: rec.timestamp });
          }
        }
      }
      return fitNodeSignatureTransferModel(pairs, varKey);
    },
    [
      selfHistoryRecords,
      rawRecords,
      refStationRecords.length,
      referenceGuidePoints.length,
      getRefStationValAtTimestamp,
      getModelValAtTimestamp,
    ]
  );

  // Memoize node signature transfer adapters across ALL active variables
  const nodeAdapterByVar = useMemo(() => {
    const map: Record<string, ReturnType<typeof fitNodeSignatureTransferModel>> = {};
    if (solarRefSource === "self_history") return map;
    const keys = new Set<string>(activeVariables.map((v) => v.key));
    keys.add("temperature");
    for (const k of keys) {
      map[k] = buildNodeAdapterFor(k, solarRefSource);
    }
    return map;
  }, [solarRefSource, activeVariables, buildNodeAdapterFor]);

  const activeNodeAdapter = useMemo(
    () => nodeAdapterByVar[previewVar.key] ?? null,
    [nodeAdapterByVar, previewVar.key]
  );

  // Unified Reference Value Lookup (supports every active variable + elevation lapse-rate fallback)
  const getUnifiedRefValAtTimestamp = useCallback(
    (ts: number, varKey: string): number | null => {
      if (solarRefSource === "self_history") {
        const profile = selfHistoryProfilesByVar[varKey] ?? null;
        const selfVal = lookupSelfHistoryProfileAt(profile, ts);
        if (selfVal !== null) return selfVal;
        if (refStationRecords.length > 0) {
          const awsVal = getRefStationValAtTimestamp(ts, varKey);
          if (awsVal !== null) {
            return adjustReferenceForElevation(
              awsVal,
              varKey,
              stationElevationM,
              companionElevationM
            );
          }
        }
        const mFallback = getModelValAtTimestamp(ts, varKey);
        return mFallback !== null
          ? adjustReferenceForElevation(
              mFallback,
              varKey,
              stationElevationM,
              modelGridElevationM
            )
          : null;
      }

      if (solarRefSource === "station_aws" && refStationRecords.length > 0) {
        const awsVal = getRefStationValAtTimestamp(ts, varKey);
        if (awsVal !== null) {
          const adapter = nodeAdapterByVar[varKey] ?? null;
          return adapter
            ? adapter.predict(awsVal, ts)
            : adjustReferenceForElevation(
                awsVal,
                varKey,
                stationElevationM,
                companionElevationM
              );
        }
      }

      const modelVal = getModelValAtTimestamp(ts, varKey);
      if (modelVal !== null) {
        const adapter = nodeAdapterByVar[varKey] ?? null;
        return adapter
          ? adapter.predict(modelVal, ts)
          : adjustReferenceForElevation(
              modelVal,
              varKey,
              stationElevationM,
              modelGridElevationM
            );
      }
      return null;
    },
    [
      solarRefSource,
      selfHistoryProfilesByVar,
      refStationRecords.length,
      getRefStationValAtTimestamp,
      getModelValAtTimestamp,
      nodeAdapterByVar,
      stationElevationM,
      companionElevationM,
      modelGridElevationM,
    ]
  );

  // Baseline Night Offset (per variable key, 22:00-05:00 WIB median with 3xIQR trim)
  const getBaselineNightOffset = useCallback(
    (varKey: string): number => {
      if (rawRecords.length === 0) return 0;
      const bounds = resolveVariableBounds(varKey, { elevationM: stationElevationM });
      const minB = bounds.physicalMin;
      const maxB = bounds.physicalMax;
      const nightDiffs: number[] = [];

      for (const rec of rawRecords) {
        const hour = Math.floor(getWibTimeComponents(rec.timestamp).hourFrac);
        if (hour >= 22 || hour <= 5) {
          const tVal = readFiniteField(rec, varKey);
          const rVal = getUnifiedRefValAtTimestamp(rec.timestamp, varKey);
          if (
            tVal !== null &&
            tVal >= minB &&
            tVal <= maxB &&
            rVal !== null &&
            Number.isFinite(rVal)
          ) {
            nightDiffs.push(tVal - rVal);
          }
        }
      }

      if (nightDiffs.length === 0) return 0;
      nightDiffs.sort((a, b) => a - b);
      let trimmed = nightDiffs;
      if (nightDiffs.length >= 12) {
        const q1 = nightDiffs[Math.floor(nightDiffs.length * 0.25)];
        const q3 = nightDiffs[Math.floor(nightDiffs.length * 0.75)];
        const iqr = q3 - q1;
        if (iqr > 1e-6) {
          const filtered = nightDiffs.filter((v) => v >= q1 - 3 * iqr && v <= q3 + 3 * iqr);
          if (filtered.length > 0) trimmed = filtered;
        }
      }
      const mid = Math.floor(trimmed.length / 2);
      return trimmed.length % 2 !== 0 ? trimmed[mid] : (trimmed[mid - 1] + trimmed[mid]) / 2;
    },
    [rawRecords, getUnifiedRefValAtTimestamp, stationElevationM]
  );

  const baselineNightOffset = useMemo(
    () => getBaselineNightOffset("temperature"),
    [getBaselineNightOffset]
  );

  // Load Devices on mount (filtered strictly for physical IoT devices — id-11 excluded)
  useEffect(() => {
    async function loadDevices() {
      try {
        const fetched = filterPhysicalDevices(await fetchAllDevices(userId || ""));
        setDevices(fetched);
        const options = fetched
          .filter((d) => d.authToken || d.id)
          .map((d) => ({
            label: `${d.name} (${d.location})`,
            value: (d.authToken || d.id) as string,
          }));

        if (options.length > 0) {
          let urlSensorId: string | null = null;
          let urlDateStr: string | null = null;
          if (typeof window !== "undefined") {
            const params = new URLSearchParams(window.location.search);
            const rawSensor = params.get("sensorId")?.trim() || null;
            if (rawSensor && options.some((o) => o.value === rawSensor)) {
              urlSensorId = rawSensor;
            }
            const rawDate = params.get("date")?.trim() || null;
            if (rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) && rawDate <= getTodayWibDateStr()) {
              urlDateStr = rawDate;
            }
          }

          if (urlDateStr) {
            setStartDateStr(urlDateStr);
            setEndDateStr(urlDateStr);
            setStartTimeStr("00:00");
            setEndTimeStr("23:59");
          }

          const resolved = urlSensorId || resolveActiveSensorId(options);
          setSensorId(resolved);
          const matched = fetched.find((d) => (d.authToken || d.id) === resolved);
          if (matched) setSelectedStationName(`${matched.name} (${matched.location})`);

          let autoRef = "";
          if (resolved === "id-05") {
            const has03 = fetched.some((d) => (d.authToken || d.id) === "id-03");
            if (has03) autoRef = "id-03";
          }
          if (!autoRef) {
            const other = fetched.find((d) => (d.authToken || d.id) !== resolved);
            if (other) autoRef = (other.authToken || other.id) as string;
          }
          if (autoRef) setSolarRefStationId(autoRef);
        }
      } catch (err) {
        console.error("Gagal memuat perangkat:", err);
      }
    }
    loadDevices();
  }, [userId]);

  // Load audit trail from Firestore
  const loadAuditTrail = useCallback(
    async (sid?: string, limitCount: number = 100) => {
      const targetId = sid !== undefined ? sid : "all";
      try {
        setLoadingAudit(true);
        const logs = await fetchSensorCorrectionLogs({
          sensorId: targetId,
          limitCount,
        });
        setAuditLogs(logs);
      } catch (e: any) {
        console.warn("Gagal memuat histori audit Firestore:", e);
        toast({
          title: "Gagal Memuat Riwayat Audit",
          description:
            e?.code === "permission-denied"
              ? "Akses baca koleksi correction_audit_logs ditolak oleh Firestore rules."
              : e?.message || "Terjadi kesalahan saat membaca riwayat audit dari Firestore.",
          variant: "destructive",
        });
      } finally {
        setLoadingAudit(false);
      }
    },
    [toast]
  );

  // Check calibration status
  const loadCalibrationStatus = useCallback(async (sid: string) => {
    if (!sid) {
      setActiveCalibrationVars([]);
      return;
    }
    try {
      const calDoc = await getCalibrationDocument(sid);
      if (!calDoc || !calDoc.variables) {
        setActiveCalibrationVars([]);
        return;
      }
      const activeKeys = Object.entries(calDoc.variables)
        .filter(([, cfg]) => cfg && cfg.enabled && cfg.method !== "none")
        .map(([varKey]) => varKey);
      setActiveCalibrationVars(activeKeys);
    } catch {
      setActiveCalibrationVars([]);
    }
  }, []);

  // Fetch data for target range (also captures actual present RTDB fields via X-Sensor-Present-Fields)
  const fetchDataForRange = useCallback(
    async (
      sDate = startDateStr,
      sTime = startTimeStr,
      eDate = endDateStr,
      eTime = endTimeStr,
      overrideSensorId?: string
    ) => {
      const activeSensorId = overrideSensorId || sensorId;
      if (!activeSensorId) {
        toast({
          title: "Pilih Sensor",
          description: "Harap pilih stasiun sensor terlebih dahulu.",
          variant: "destructive",
        });
        return;
      }

      try {
        setLoading(true);
        const startMs = parseWibEpochMs(sDate, sTime, "00");
        const endMs = parseWibEpochMs(eDate, eTime, "59");

        if (startMs >= endMs) {
          toast({
            title: "Rentang Waktu Salah",
            description: "Waktu mulai harus lebih awal daripada waktu selesai.",
            variant: "destructive",
          });
          setLoading(false);
          return;
        }

        const { data, presentFields } = await fetchSensorDataByDateRangeWithMeta(
          activeSensorId,
          startMs,
          endMs,
          false,
          true,
          "raw"
        );

        const sorted = [...data].sort((a, b) => a.timestamp - b.timestamp);
        setRawRecords(sorted);
        setRawPresentFields(presentFields);
        setLoadedContext({
          sensorId: activeSensorId,
          startDateStr: sDate,
          startTimeStr: sTime,
          endDateStr: eDate,
          endTimeStr: eTime,
          startMs,
          endMs,
        });

        fetchSelfHistoryData(activeSensorId, startMs, historyLookbackDays);
        fetchReferenceGuide(undefined, sDate, eDate, referenceModelType, historyLookbackDays);
        const effectiveRefId =
          solarRefStationId && solarRefStationId !== activeSensorId ? solarRefStationId : "";
        if (effectiveRefId) {
          fetchRefStationData(effectiveRefId, sDate, sTime, eDate, eTime, historyLookbackDays);
        } else {
          setRefStationRecords([]);
        }

        if (sorted.length === 0) {
          toast({
            title: "Data Kosong",
            description: `Tidak ditemukan data sensor pada rentang ${sDate} s/d ${eDate}.`,
          });
        } else {
          toast({
            title: "Data Berhasil Dimuat",
            description: `Berhasil mengambil ${sorted.length} titik observasi raw (${sDate}).`,
          });
        }
      } catch (err: any) {
        console.error("Gagal mengambil data observasi:", err);
        toast({
          title: "Gagal Mengambil Data",
          description: err.message || "Terjadi kesalahan saat menghubungi server.",
          variant: "destructive",
        });
      } finally {
        setLoading(false);
      }
    },
    [
      sensorId,
      startDateStr,
      startTimeStr,
      endDateStr,
      endTimeStr,
      toast,
      historyLookbackDays,
      fetchSelfHistoryData,
      fetchReferenceGuide,
      referenceModelType,
      solarRefStationId,
      fetchRefStationData,
    ]
  );

  const handleFetchData = useCallback(() => {
    return fetchDataForRange(startDateStr, startTimeStr, endDateStr, endTimeStr);
  }, [fetchDataForRange, startDateStr, startTimeStr, endDateStr, endTimeStr]);

  // Steppers
  const handlePrevDay = useCallback(() => {
    try {
      const newDateStr = shiftWibDateStr(startDateStr, -1);
      setStartDateStr(newDateStr);
      setEndDateStr(newDateStr);
      setStartTimeStr("00:00");
      setEndTimeStr("23:59");
      fetchDataForRange(newDateStr, "00:00", newDateStr, "23:59");
    } catch (e) {
      console.error("Gagal geser hari sebelumnya:", e);
    }
  }, [startDateStr, fetchDataForRange]);

  const handleNextDay = useCallback(() => {
    try {
      const nextDateStr = shiftWibDateStr(endDateStr, 1);
      const todayWib = getTodayWibDateStr();
      if (nextDateStr > todayWib) {
        toast({
          title: "Batas Waktu Maksimal",
          description: "Tidak dapat bergeser ke hari yang akan datang.",
        });
        return;
      }
      setStartDateStr(nextDateStr);
      setEndDateStr(nextDateStr);
      setStartTimeStr("00:00");
      setEndTimeStr("23:59");
      fetchDataForRange(nextDateStr, "00:00", nextDateStr, "23:59");
    } catch (e) {
      console.error("Gagal geser hari sesudahnya:", e);
    }
  }, [endDateStr, fetchDataForRange, toast]);

  const handleToday = useCallback(() => {
    const newDateStr = getTodayWibDateStr();
    setStartDateStr(newDateStr);
    setEndDateStr(newDateStr);
    setStartTimeStr("00:00");
    setEndTimeStr("23:59");
    fetchDataForRange(newDateStr, "00:00", newDateStr, "23:59");
  }, [fetchDataForRange]);

  const isNextDayDisabled = useMemo(() => {
    try {
      return endDateStr >= getTodayWibDateStr();
    } catch {
      return false;
    }
  }, [endDateStr]);

  const handleApplyPreset = useCallback(
    (preset: "today" | "yesterday" | "last3days" | "last7days") => {
      const todayWib = getTodayWibDateStr();
      let sDate = todayWib;
      let eDate = todayWib;

      if (preset === "yesterday") {
        const yest = shiftWibDateStr(todayWib, -1);
        sDate = yest;
        eDate = yest;
      } else if (preset === "last3days") {
        sDate = shiftWibDateStr(todayWib, -2);
        eDate = todayWib;
      } else if (preset === "last7days") {
        sDate = shiftWibDateStr(todayWib, -6);
        eDate = todayWib;
      }

      setStartDateStr(sDate);
      setStartTimeStr("00:00");
      setEndDateStr(eDate);
      setEndTimeStr("23:59");

      fetchDataForRange(sDate, "00:00", eDate, "23:59");
    },
    [fetchDataForRange]
  );

  // Active Preset Detection for aria-pressed visual state
  const activePreset = useMemo<"today" | "yesterday" | "last3days" | "last7days" | "custom">(() => {
    if (startTimeStr !== "00:00" || endTimeStr !== "23:59") return "custom";
    const todayWib = getTodayWibDateStr();
    if (startDateStr === todayWib && endDateStr === todayWib) return "today";
    const yest = shiftWibDateStr(todayWib, -1);
    if (startDateStr === yest && endDateStr === yest) return "yesterday";
    if (startDateStr === shiftWibDateStr(todayWib, -2) && endDateStr === todayWib) return "last3days";
    if (startDateStr === shiftWibDateStr(todayWib, -6) && endDateStr === todayWib) return "last7days";
    return "custom";
  }, [startDateStr, startTimeStr, endDateStr, endTimeStr]);

  const handleChangeHistoryLookback = useCallback(
    (nextDays: 1 | 3 | 7) => {
      setHistoryLookbackDays(nextDays);
      const targetId = loadedContext?.sensorId || sensorId;
      const sDate = loadedContext?.startDateStr || startDateStr;
      const sTime = loadedContext?.startTimeStr || startTimeStr;
      const eDate = loadedContext?.endDateStr || endDateStr;
      const eTime = loadedContext?.endTimeStr || endTimeStr;
      const baseStartMs = loadedContext?.startMs ?? parseWibEpochMs(sDate, sTime, "00");

      if (targetId) {
        fetchSelfHistoryData(targetId, baseStartMs, nextDays);
      }
      fetchReferenceGuide(undefined, sDate, eDate, referenceModelType, nextDays);
      const effectiveRefId =
        solarRefStationId && solarRefStationId !== targetId ? solarRefStationId : "";
      if (effectiveRefId) {
        fetchRefStationData(effectiveRefId, sDate, sTime, eDate, eTime, nextDays);
      }
    },
    [
      loadedContext,
      sensorId,
      startDateStr,
      startTimeStr,
      endDateStr,
      endTimeStr,
      fetchSelfHistoryData,
      fetchReferenceGuide,
      referenceModelType,
      solarRefStationId,
      fetchRefStationData,
    ]
  );

  const handleFetchDataRef = useRef(handleFetchData);
  const loadAuditTrailRef = useRef(loadAuditTrail);
  const loadCalibrationStatusRef = useRef(loadCalibrationStatus);
  const skipNextAutoFetchRef = useRef(false);

  const suppressNextAutoFetch = useCallback(() => {
    skipNextAutoFetchRef.current = true;
  }, []);

  useEffect(() => {
    handleFetchDataRef.current = handleFetchData;
    loadAuditTrailRef.current = loadAuditTrail;
    loadCalibrationStatusRef.current = loadCalibrationStatus;
  }, [handleFetchData, loadAuditTrail, loadCalibrationStatus]);

  // Auto load ONLY when sensorId changes
  useEffect(() => {
    if (sensorId) {
      if (skipNextAutoFetchRef.current) {
        skipNextAutoFetchRef.current = false;
      } else {
        handleFetchDataRef.current();
      }
      loadAuditTrailRef.current("all", 100);
      loadCalibrationStatusRef.current(sensorId);
    }
  }, [sensorId]);

  // Active Reference Label
  const activeRefLabel = useMemo(() => {
    if (solarRefSource === "self_history") {
      return `Pola Node (H-${historyLookbackDays}..H-1)`;
    }
    if (solarRefSource === "station_aws" && solarRefStationId) {
      const match = devices.find((d) => (d.authToken || d.id) === solarRefStationId);
      return match ? `${match.name} (AWS)` : `AWS ${solarRefStationId}`;
    }
    return referenceModelName;
  }, [solarRefSource, historyLookbackDays, solarRefStationId, devices, referenceModelName]);

  // Reference Series across ALL active variables (memoized once, zero recompute on preview switch)
  const refSeriesByVar = useMemo<Record<string, (number | null)[]>>(() => {
    if (!showReferenceGuide || rawRecords.length === 0) return {};
    const out: Record<string, (number | null)[]> = {};
    for (const v of activeVariables) {
      out[v.key] = rawRecords.map((r) => {
        const val = getUnifiedRefValAtTimestamp(r.timestamp, v.key);
        return val != null ? Number(val.toFixed(v.decimals)) : null;
      });
    }
    return out;
  }, [showReferenceGuide, rawRecords, activeVariables, getUnifiedRefValAtTimestamp]);

  const refSeries = useMemo(
    () => refSeriesByVar[previewVar.key] || [],
    [refSeriesByVar, previewVar.key]
  );

  return {
    devices,
    currentDevice,
    stationElevationM,
    companionElevationM,
    modelGridElevationM,
    sensorId,
    setSensorId,
    handleStationChange,
    resetStationWorkspaceState,
    stationResetVersion,
    selectedStationName,
    setSelectedStationName,
    activeCalibrationVars,
    rawPresentFields,
    activeVariables,
    selectedVariables,
    selectedVarKeySet,
    excludedVarKeys,
    toggleVariableIncluded,
    selectAllVariables,
    previewVarKey,
    setPreviewVarKey,
    previewVar,
    selectedVarKey: previewVarKey,
    setSelectedVarKey: setPreviewVarKey,
    selectedVar: previewVar,
    startDateStr,
    setStartDateStr,
    startTimeStr,
    setStartTimeStr,
    endDateStr,
    setEndDateStr,
    endTimeStr,
    setEndTimeStr,
    activePreset,
    loadedContext,
    setLoadedContext,
    isFilterDirty,
    solarRefSource,
    setSolarRefSource,
    historyLookbackDays,
    setHistoryLookbackDays,
    handleChangeHistoryLookback,
    selfHistoryRecords,
    loadingSelfHistory,
    solarRefStationId,
    setSolarRefStationId,
    refStationRecords,
    setRefStationRecords,
    loadingRefStation,
    showReferenceGuide,
    setShowReferenceGuide,
    referenceGuidePoints,
    referenceModelName,
    referenceModelType,
    setReferenceModelType,
    loadingReference,
    rawRecords,
    setRawRecords,
    loading,
    auditLogs,
    loadingAudit,
    loadAuditTrail,
    fetchDataForRange,
    handleFetchData,
    suppressNextAutoFetch,
    handlePrevDay,
    handleNextDay,
    handleToday,
    isNextDayDisabled,
    handleApplyPreset,
    getUnifiedRefValAtTimestamp,
    getModelValAtTimestamp,
    getRefStationValAtTimestamp,
    baselineNightOffset,
    getBaselineNightOffset,
    nodeAdapterByVar,
    activeNodeAdapter,
    activeRefLabel,
    refSeriesByVar,
    refSeries,
    fetchRefStationData,
    fetchReferenceGuide,
    fetchSelfHistoryData,
    selfHistorySelectedProfile,
  };
}
