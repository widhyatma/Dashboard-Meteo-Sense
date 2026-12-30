import { useMemo } from "react";
import { SensorDate } from "@/lib/FetchingSensorData";
import {
  WeatherVarMeta,
  AnomalyFlag,
  CorrectionMethod,
  InterpolationSubMethod,
  SolarRefSource,
  readFiniteField,
} from "@/components/koreksi-data/types";
import { getWibTimeComponents } from "@/lib/meteorologicalImputationEngine";
import {
  resolveVariableBounds,
  SPIKE_BASE_PER_MINUTE,
} from "@/lib/meteorologicalQcBounds";

export interface VariableAnomalyCounts {
  physical_boundary: number;
  spike_jump: number;
  flatline: number;
  solar_overheating: number;
  total: number;
}

export interface UseAnomalyQCParams {
  rawRecords: SensorDate[];
  activeVariables: WeatherVarMeta[];
  selectedVarKeySet: Set<string>;
  previewVar: WeatherVarMeta;
  enableSolarAnomalyCheck: boolean;
  correctionMethod: CorrectionMethod;
  interpolationSubMethod: InterpolationSubMethod;
  solarThreshold: number;
  getUnifiedRefValAtTimestamp: (ts: number, varKey: string) => number | null;
  baselineNightOffset: number;
  solarRefSource: SolarRefSource;
  nodeAdapterByVar: Record<string, any>;
  stationElevationM?: number;
}

const DAY_MS = 86400 * 1000;

/**
 * Membangun masker hujan aktif dan periode pendinginan basah (cooldown) setelah presipitasi.
 * Digunakan untuk:
 * 1. Melonggarkan ambang laju perubahan suhu/kelembaban (1.5x) saat cold-pool badai konvektif tropis.
 * 2. Menekan false-positive deteksi overheating radiasi surya selama sensor basah oleh hujan.
 */
function buildPrecipitationMasks(
  rawRecords: SensorDate[],
  cooldownMinutes: number = 30
): { activeRainMask: boolean[]; rainProtectedSolarMask: boolean[] } {
  const n = rawRecords.length;
  const activeRainMask = new Array<boolean>(n).fill(false);
  const rainProtectedSolarMask = new Array<boolean>(n).fill(false);
  const cooldownMs = Math.max(0, cooldownMinutes) * 60_000;

  let prevRainVal: number | null = null;
  let prevRainTs: number | null = null;
  let lastWetTs = -Infinity;

  for (let i = 0; i < n; i++) {
    const rec = rawRecords[i];
    const rr = readFiniteField(rec, "rainrate");
    const cumRain = readFiniteField(rec, "rainfall");

    const hasRate = rr !== null && rr > 0;
    const sameUtcDay =
      prevRainTs !== null &&
      Math.floor(rec.timestamp / DAY_MS) === Math.floor(prevRainTs / DAY_MS);
    const hasCumIncrement =
      sameUtcDay &&
      cumRain !== null &&
      prevRainVal !== null &&
      cumRain > prevRainVal + 1e-6;

    if (hasRate || hasCumIncrement) {
      activeRainMask[i] = true;
      lastWetTs = rec.timestamp;
    }

    if (activeRainMask[i] || rec.timestamp - lastWetTs <= cooldownMs) {
      rainProtectedSolarMask[i] = true;
    }

    if (cumRain !== null) {
      prevRainVal = cumRain;
      prevRainTs = rec.timestamp;
    }
  }

  return { activeRainMask, rainProtectedSolarMask };
}

function computeMedianVolt(rawRecords: SensorDate[]): number | null {
  const vals: number[] = [];
  for (let i = 0; i < rawRecords.length; i++) {
    const v = readFiniteField(rawRecords[i], "volt");
    if (v !== null && v > 0 && v <= 35) vals.push(v);
  }
  if (vals.length === 0) return null;
  vals.sort((a, b) => a - b);
  const mid = Math.floor(vals.length / 2);
  return vals.length % 2 === 1 ? vals[mid] : 0.5 * (vals[mid - 1] + vals[mid]);
}

function detectAnomaliesForVariable(
  rawRecords: SensorDate[],
  varMeta: WeatherVarMeta,
  isSolarActiveForVar: boolean,
  solarThreshold: number,
  getUnifiedRefValAtTimestamp: (ts: number, varKey: string) => number | null,
  baselineNightOffset: number,
  solarRefSource: SolarRefSource,
  nodeAdapter: any,
  activeRainMask: boolean[],
  rainProtectedSolarMask: boolean[],
  stationElevationM?: number,
  medianVolt?: number | null
): AnomalyFlag[] {
  if (rawRecords.length === 0) return [];
  const flags: AnomalyFlag[] = [];
  const varKey = varMeta.key;

  const bounds = resolveVariableBounds(varKey, {
    elevationM: stationElevationM,
    medianVolt,
  });
  const basePerMin = SPIKE_BASE_PER_MINUTE[varKey] ?? varMeta.spikeThreshold;

  let lastCleanVal: number | null = null;
  let lastCleanTs: number | null = null;
  const thetaHigh = Number.isFinite(solarThreshold) ? solarThreshold : 0.7;
  const thetaLow = Math.min(thetaHigh, Math.max(0.25, thetaHigh * 0.45));
  let inSolarHysteresis = false;

  // Pelacak persistensi / flatline berbasis durasi waktu nyata
  let flatStreakVal: number | null = null;
  let flatStreakCount = 0;
  let flatStreakStartTs = 0;

  for (let i = 0; i < rawRecords.length; i++) {
    const rec = rawRecords[i];
    const numVal = readFiniteField(rec, varKey);

    if (numVal === null) {
      inSolarHysteresis = false;
      flatStreakVal = null;
      flatStreakCount = 0;
      flags.push({
        index: i,
        timestamp: rec.timestamp,
        value: NaN,
        type: "physical_boundary",
        reason: "Data hilang / null",
      });
      continue;
    }

    // 1. Uji Batas Fisik Atmosfer Sadar-Elevasi
    if (numVal < bounds.physicalMin || numVal > bounds.physicalMax) {
      inSolarHysteresis = false;
      flatStreakVal = null;
      flatStreakCount = 0;
      flags.push({
        index: i,
        timestamp: rec.timestamp,
        value: numVal,
        type: "physical_boundary",
        reason: `Melebihi batas fisik atmosfer [${bounds.physicalMin} s/d ${bounds.physicalMax} ${varMeta.unit}]`,
      });
      continue;
    }

    //Masker malam hari pada intensitas radiasi / lux (19:00-04:59 WIB tidak boleh > 50 lux)
    const { hourFrac } = getWibTimeComponents(rec.timestamp);
    if (varKey === "lux" && (hourFrac >= 19.0 || hourFrac < 5.0) && numVal > 50) {
      flags.push({
        index: i,
        timestamp: rec.timestamp,
        value: numVal,
        type: "physical_boundary",
        reason: `Radiasi cahaya malam tidak wajar (${numVal} lux pada jam malam)`,
      });
      continue;
    }

    // 2. Deteksi Anomali Radiasi Surya dengan Dual-Threshold Hysteresis (07:00-18:00 WIB)
    // Hanya untuk Suhu Udara & dilindungi dari false-positive selama hujan aktif + 30 menit cooldown basah
    if (isSolarActiveForVar) {
      if (rainProtectedSolarMask[i]) {
        inSolarHysteresis = false;
      } else {
        const refTemp = getUnifiedRefValAtTimestamp(rec.timestamp, "temperature");
        if (refTemp !== null && Number.isFinite(refTemp) && hourFrac >= 7.0 && hourFrac <= 18.0) {
          const rawExcess = numVal - refTemp;
          const excessT = rawExcess - baselineNightOffset;
          const hasNodeScaleRef =
            solarRefSource === "self_history" || nodeAdapter !== null;
          const triggerHit = !inSolarHysteresis
            ? excessT >= thetaHigh
            : excessT >= thetaLow;
          if (triggerHit && (!hasNodeScaleRef || rawExcess > 0)) {
            inSolarHysteresis = true;
            flags.push({
              index: i,
              timestamp: rec.timestamp,
              value: numVal,
              type: "solar_overheating",
              reason: `Paparan radiasi surya siang (hysteresis θH=${thetaHigh.toFixed(2)}/θL=${thetaLow.toFixed(2)}): +${excessT.toFixed(2)}°C di atas acuan (${refTemp.toFixed(2)}°C, baseline malam: ${baselineNightOffset >= 0 ? "+" : ""}${baselineNightOffset.toFixed(2)}°C)`,
            });
            continue;
          } else {
            inSolarHysteresis = false;
          }
        } else {
          inSolarHysteresis = false;
        }
      }
    }

    // 3. Uji Lonjakan 1-Menit Dua-Arah (Two-Sided Reversal Spike) + Relaksasi Hujan Konvektif (1.5x)
    if (lastCleanVal !== null && lastCleanTs !== null) {
      const dtMinutes = Math.max(1, (rec.timestamp - lastCleanTs) / 60_000);

      // Pengecualian reset counter kumulatif harian Curah Hujan pada pergantian hari UTC (00:00Z / 07:00 WIB)
      const utcResetBoundary =
        varKey === "rainfall" &&
        numVal < lastCleanVal &&
        numVal >= 0 &&
        (Math.floor(rec.timestamp / DAY_MS) > Math.floor(lastCleanTs / DAY_MS) ||
          (new Date(rec.timestamp).getUTCHours() === 0 && numVal <= 5.0));

      if (utcResetBoundary) {
        lastCleanVal = numVal;
        lastCleanTs = rec.timestamp;
      } else if (dtMinutes <= 30) {
        const rainRelax =
          activeRainMask[i] &&
          (varKey === "temperature" || varKey === "dew" || varKey === "humidity")
            ? 1.5
            : 1.0;
        const scaledTol = basePerMin * rainRelax * Math.sqrt(Math.min(dtMinutes, 15));
        const dPrev = numVal - lastCleanVal;
        const absDelta = Math.abs(dPrev);

        if (absDelta > scaledTol) {
          // Cek titik sesudahnya (i + 1) bila tersedia untuk membedakan glitch sesaat (reversal) vs front cuaca nyata
          let isTwoSidedReversal = false;
          let hasNearNext = false;
          if (i + 1 < rawRecords.length) {
            const nextRec = rawRecords[i + 1];
            const nextVal = readFiniteField(nextRec, varKey);
            const dtNextMin = Math.max(1, (nextRec.timestamp - rec.timestamp) / 60_000);
            if (nextVal !== null && dtNextMin <= 15) {
              hasNearNext = true;
              const dNext = nextVal - numVal;
              const tolNext = basePerMin * rainRelax * Math.sqrt(Math.min(dtNextMin, 15));
              isTwoSidedReversal = dPrev * dNext < 0 && Math.abs(dNext) > tolNext * 0.7;
            }
          }

          // Glitch pembalikan arah langsung ditandai pada 1.0x ambang; lompatan searah hanya jika ekstrem (> 1.8x)
          const shouldFlagSpike = isTwoSidedReversal || (!hasNearNext ? absDelta > scaledTol * 1.35 : absDelta > scaledTol * 1.8);
          if (shouldFlagSpike) {
            flags.push({
              index: i,
              timestamp: rec.timestamp,
              value: numVal,
              type: "spike_jump",
              reason: `Lonjakan Δ=${absDelta.toFixed(2)} ${varMeta.unit} dalam ${dtMinutes.toFixed(0)} mnt (ambang: ${scaledTol.toFixed(1)})`,
            });
            continue;
          }
        }
      }
    }

    lastCleanVal = numVal;
    lastCleanTs = rec.timestamp;

    // 4. Uji Persistensi / Sensor Macet Kontekstual Berbasis Waktu Nyata
    // Pengecualian wajib:
    // - rainfall & rainrate (0 saat cerah adalah kondisi alami)
    // - volt (tegangan teregulasi float-charge stabil bukan kerusakan sensor)
    // - windSpeed = 0 (angin tenang)
    // - humidity >= 98.5% (saturasi uap air saat kabut malam / hujan berkepanjangan)
    // - lux = 0 HANYA pada malam/senja (< 08:00 atau > 16:00 WIB); lux = 0 siang hari justru wajib dideteksi jika macet!
    const isExemptVar =
      varKey === "rainfall" || varKey === "rainrate" || varKey === "volt";
    const isNaturalPhysicalFloorOrCeiling =
      (varKey === "windSpeed" && numVal === 0) ||
      (varKey === "humidity" && numVal >= 98.5) ||
      (varKey === "lux" && numVal === 0 && (hourFrac < 8.0 || hourFrac > 16.0));

    if (isExemptVar || isNaturalPhysicalFloorOrCeiling) {
      flatStreakVal = null;
      flatStreakCount = 0;
      continue;
    }

    const gapFromPrevMs =
      i > 0 ? rec.timestamp - rawRecords[i - 1].timestamp : 0;
    if (
      flatStreakVal !== null &&
      numVal === flatStreakVal &&
      gapFromPrevMs > 0 &&
      gapFromPrevMs <= 20 * 60_000
    ) {
      flatStreakCount++;
      const elapsedMin = (rec.timestamp - flatStreakStartTs) / 60_000;
      // Variabel berinersia termal/barometrik lambat (soil_temp, pressure) butuh >= 180 menit konstan
      const minFlatMinutes =
        varKey === "soil_temp" || varKey === "pressure" ? 180 : 60;
      const minFlatSamples =
        varKey === "soil_temp" || varKey === "pressure" ? 18 : 12;

      if (flatStreakCount >= minFlatSamples && elapsedMin >= minFlatMinutes) {
        const reasonLabel =
          varKey === "lux" && numVal === 0
            ? `Sensor cahaya 0 lux di siang hari selama ${Math.round(elapsedMin)} mnt`
            : `Sensor konstan/macet selama ${Math.round(elapsedMin)} mnt (${flatStreakCount} titik)`;
        flags.push({
          index: i,
          timestamp: rec.timestamp,
          value: numVal,
          type: "flatline",
          reason: reasonLabel,
        });
      }
    } else {
      flatStreakVal = numVal;
      flatStreakCount = 1;
      flatStreakStartTs = rec.timestamp;
    }
  }

  return flags;
}

function buildEffectiveAnomalySet(
  anomalies: AnomalyFlag[],
  varKey: string,
  rawRecords: SensorDate[],
  getUnifiedRefValAtTimestamp: (ts: number, varKey: string) => number | null,
  baselineNightOffset: number,
  rainProtectedSolarMask: boolean[]
): Set<number> {
  const set = new Set(anomalies.map((a) => a.index));
  if (varKey !== "temperature" || rawRecords.length === 0) return set;

  const solarIndices = anomalies
    .filter((a) => a.type === "solar_overheating")
    .map((a) => a.index);
  if (solarIndices.length === 0) return set;

  const shoulderRelaxationThreshold = 0.25;
  for (const sIdx of solarIndices) {
    let left = sIdx - 1;
    while (left >= 0 && !set.has(left) && !rainProtectedSolarMask[left]) {
      const rec = rawRecords[left];
      const { hourFrac } = getWibTimeComponents(rec.timestamp);
      if (hourFrac < 7.0 || hourFrac > 18.0) break;
      const val = readFiniteField(rec, "temperature");
      const ref = getUnifiedRefValAtTimestamp(rec.timestamp, "temperature");
      if (val === null || ref === null) break;
      const excess = val - ref - baselineNightOffset;
      if (excess > shoulderRelaxationThreshold) {
        set.add(left);
        left--;
      } else {
        break;
      }
    }

    let right = sIdx + 1;
    while (
      right < rawRecords.length &&
      !set.has(right) &&
      !rainProtectedSolarMask[right]
    ) {
      const rec = rawRecords[right];
      const { hourFrac } = getWibTimeComponents(rec.timestamp);
      if (hourFrac < 7.0 || hourFrac > 18.0) break;
      const val = readFiniteField(rec, "temperature");
      const ref = getUnifiedRefValAtTimestamp(rec.timestamp, "temperature");
      if (val === null || ref === null) break;
      const excess = val - ref - baselineNightOffset;
      if (excess > shoulderRelaxationThreshold) {
        set.add(right);
        right++;
      } else {
        break;
      }
    }
  }

  return set;
}

function summarizeAnomalies(anomalies: AnomalyFlag[]): VariableAnomalyCounts {
  let physical_boundary = 0;
  let spike_jump = 0;
  let flatline = 0;
  let solar_overheating = 0;
  for (const a of anomalies) {
    if (a.type === "physical_boundary") physical_boundary++;
    else if (a.type === "spike_jump") spike_jump++;
    else if (a.type === "flatline") flatline++;
    else if (a.type === "solar_overheating") solar_overheating++;
  }
  return {
    physical_boundary,
    spike_jump,
    flatline,
    solar_overheating,
    total: anomalies.length,
  };
}

export function useAnomalyQC({
  rawRecords,
  activeVariables,
  selectedVarKeySet,
  previewVar,
  enableSolarAnomalyCheck,
  correctionMethod,
  interpolationSubMethod,
  solarThreshold,
  getUnifiedRefValAtTimestamp,
  baselineNightOffset,
  solarRefSource,
  nodeAdapterByVar,
  stationElevationM,
}: UseAnomalyQCParams) {
  const hasTemperatureVar = useMemo(
    () => activeVariables.some((v) => v.key === "temperature"),
    [activeVariables]
  );

  // Deteksi Overheating Surya HANYA berlaku khusus pada variabel Suhu Udara ketika aktif & dipilih
  const isSolarCheckEnabledForTemperature = useMemo(() => {
    if (!hasTemperatureVar || !selectedVarKeySet.has("temperature")) return false;
    return (
      enableSolarAnomalyCheck ||
      (correctionMethod === "interpolate" && interpolationSubMethod === "solar_cosine_hermite")
    );
  }, [
    hasTemperatureVar,
    selectedVarKeySet,
    enableSolarAnomalyCheck,
    correctionMethod,
    interpolationSubMethod,
  ]);

  const { anomaliesByVar, effectiveAnomalySetByVar, anomalyCountsByVar } = useMemo(() => {
    const byVar: Record<string, AnomalyFlag[]> = {};
    const effByVar: Record<string, Set<number>> = {};
    const countsByVar: Record<string, VariableAnomalyCounts> = {};

    const { activeRainMask, rainProtectedSolarMask } =
      buildPrecipitationMasks(rawRecords, 30);
    const medianVolt = computeMedianVolt(rawRecords);

    for (const varMeta of activeVariables) {
      const isSolarVar = varMeta.key === "temperature" && isSolarCheckEnabledForTemperature;
      const flags = detectAnomaliesForVariable(
        rawRecords,
        varMeta,
        isSolarVar,
        solarThreshold,
        getUnifiedRefValAtTimestamp,
        baselineNightOffset,
        solarRefSource,
        nodeAdapterByVar[varMeta.key] ?? null,
        activeRainMask,
        rainProtectedSolarMask,
        stationElevationM,
        medianVolt
      );
      byVar[varMeta.key] = flags;
      effByVar[varMeta.key] = buildEffectiveAnomalySet(
        flags,
        varMeta.key,
        rawRecords,
        getUnifiedRefValAtTimestamp,
        baselineNightOffset,
        rainProtectedSolarMask
      );
      countsByVar[varMeta.key] = summarizeAnomalies(flags);
    }

    return {
      anomaliesByVar: byVar,
      effectiveAnomalySetByVar: effByVar,
      anomalyCountsByVar: countsByVar,
    };
  }, [
    activeVariables,
    rawRecords,
    isSolarCheckEnabledForTemperature,
    solarThreshold,
    getUnifiedRefValAtTimestamp,
    baselineNightOffset,
    solarRefSource,
    nodeAdapterByVar,
    stationElevationM,
  ]);

  const totalSelectedAnomalies = useMemo(() => {
    let sum = 0;
    for (const v of activeVariables) {
      if (selectedVarKeySet.has(v.key)) {
        sum += anomalyCountsByVar[v.key]?.total || 0;
      }
    }
    return sum;
  }, [activeVariables, selectedVarKeySet, anomalyCountsByVar]);

  const anomalies = useMemo(
    () => anomaliesByVar[previewVar.key] || [],
    [anomaliesByVar, previewVar.key]
  );

  const anomalyIndexSet = useMemo(
    () => new Set(anomalies.map((a) => a.index)),
    [anomalies]
  );

  const effectiveAnomalyIndexSet = useMemo(
    () => effectiveAnomalySetByVar[previewVar.key] || new Set<number>(),
    [effectiveAnomalySetByVar, previewVar.key]
  );

  const anomalyCounts = useMemo(
    () =>
      anomalyCountsByVar[previewVar.key] || {
        physical_boundary: 0,
        spike_jump: 0,
        flatline: 0,
        solar_overheating: 0,
        total: 0,
      },
    [anomalyCountsByVar, previewVar.key]
  );

  return {
    hasTemperatureVar,
    isSolarCheckEnabledForTemperature,
    anomaliesByVar,
    effectiveAnomalySetByVar,
    anomalyCountsByVar,
    totalSelectedAnomalies,
    anomalies,
    anomalyIndexSet,
    effectiveAnomalyIndexSet,
    anomalyCounts,
  };
}
