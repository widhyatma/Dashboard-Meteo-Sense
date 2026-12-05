import { fastFormatJakarta, type SensorDate } from "@/lib/FetchingSensorData";
import { computeCumulativeRainDeltaStep, type RainStepInput } from "@/lib/rainCounterUtils";
import type { AWSRawObservation } from "@/lib/bias-correction/types";

/**
 * Computes median positive step spacing in milliseconds to distinguish
 * sub-hourly cumulative counter streams from pre-aggregated hourly records.
 */
function medianPositiveDtMs(sorted: SensorDate[]): number {
  const diffs: number[] = [];
  for (let i = 1; i < sorted.length && diffs.length < 120; i++) {
    const dt = sorted[i].timestamp - sorted[i - 1].timestamp;
    if (dt > 0) diffs.push(dt);
  }
  if (diffs.length === 0) return 3600000;
  diffs.sort((a, b) => a - b);
  return diffs[Math.floor(diffs.length / 2)];
}

/**
 * Aggregates high-frequency sub-minute station sensor data into hourly bins.
 * Uses meteorological standards:
 * - Scalar means for temperature, humidity, pressure, dew point, voltage, lux, soil temp.
 * - Circular vector decomposition (sin/cos) for wind direction.
 * - Positive UTC-reset-aware counter increments for sub-hourly cumulative rainfall.
 * - Max value for rain rate.
 */
export function aggregateSensorToHourly(records: SensorDate[]): SensorDate[] {
  if (!records || records.length === 0) return [];

  const validRecords = records
    .filter((r): r is SensorDate => Boolean(r && Number.isFinite(r.timestamp)))
    .slice()
    .sort((a, b) => a.timestamp - b.timestamp);
  if (validRecords.length === 0) return [];

  const isSubHourly = medianPositiveDtMs(validRecords) <= 1800 * 1000;
  const rainInputs: RainStepInput[] = validRecords.map(r => ({
    tsMs: r.timestamp,
    rainfall: r.rainfall,
    rainrate: r.rainrate,
  }));
  let prevValidRainfall: number | null = null;

  const buckets = new Map<number, {
    tempSum: number; tempCount: number;
    tempMax: number; tempMin: number;
    humSum: number; humCount: number;
    humMax: number; humMin: number;
    pressSum: number; pressCount: number;
    pressMax: number; pressMin: number;
    dewSum: number; dewCount: number;
    dewMax: number; dewMin: number;
    voltSum: number; voltCount: number;
    rainTotal: number;
    rainRateMax: number;
    luxSum: number; luxCount: number;
    luxMax: number; luxMin: number;
    soilTempSum: number; soilTempCount: number;
    windSpeedSum: number; windSpeedCount: number;
    windSpeedMax: number;
    windSinSum: number; windCosSum: number; windDirCount: number;
  }>();

  for (let i = 0; i < validRecords.length; i++) {
    const r = validRecords[i];
    // Floor to nearest hour (3600 * 1000 ms)
    const hourTs = Math.floor(r.timestamp / 3600000) * 3600000;
    let b = buckets.get(hourTs);
    if (!b) {
      b = {
        tempSum: 0, tempCount: 0,
        tempMax: -Infinity, tempMin: Infinity,
        humSum: 0, humCount: 0,
        humMax: -Infinity, humMin: Infinity,
        pressSum: 0, pressCount: 0,
        pressMax: -Infinity, pressMin: Infinity,
        dewSum: 0, dewCount: 0,
        dewMax: -Infinity, dewMin: Infinity,
        voltSum: 0, voltCount: 0,
        rainTotal: 0,
        rainRateMax: 0,
        luxSum: 0, luxCount: 0,
        luxMax: -Infinity, luxMin: Infinity,
        soilTempSum: 0, soilTempCount: 0,
        windSpeedSum: 0, windSpeedCount: 0,
        windSpeedMax: 0,
        windSinSum: 0, windCosSum: 0, windDirCount: 0,
      };
      buckets.set(hourTs, b);
    }

    if (r.temperature != null && Number.isFinite(Number(r.temperature))) {
      const t = Number(r.temperature);
      b.tempSum += t;
      b.tempCount++;
      if (t > b.tempMax) b.tempMax = t;
      if (t < b.tempMin) b.tempMin = t;
    }
    if (r.humidity != null && Number.isFinite(Number(r.humidity))) {
      const h = Number(r.humidity);
      b.humSum += h;
      b.humCount++;
      if (h > b.humMax) b.humMax = h;
      if (h < b.humMin) b.humMin = h;
    }
    if (r.pressure != null && Number.isFinite(Number(r.pressure))) {
      const p = Number(r.pressure);
      b.pressSum += p;
      b.pressCount++;
      if (p > b.pressMax) b.pressMax = p;
      if (p < b.pressMin) b.pressMin = p;
    }
    const dew = r.dew ?? (r.temperature != null && r.humidity != null ? r.temperature - ((100 - r.humidity) / 5) : null);
    if (dew != null && Number.isFinite(Number(dew))) {
      const d = Number(dew);
      b.dewSum += d;
      b.dewCount++;
      if (d > b.dewMax) b.dewMax = d;
      if (d < b.dewMin) b.dewMin = d;
    }
    if (r.volt != null && Number.isFinite(Number(r.volt))) {
      b.voltSum += Number(r.volt);
      b.voltCount++;
    }
    if (isSubHourly) {
      const deltaSec = i > 0 ? Math.max(0, (r.timestamp - validRecords[i - 1].timestamp) / 1000) : 60;
      const { delta, nextPrevValidRainfall } = computeCumulativeRainDeltaStep(
        rainInputs,
        i,
        prevValidRainfall,
        deltaSec
      );
      b.rainTotal += delta;
      prevValidRainfall = nextPrevValidRainfall;
    } else if (r.rainfall != null && Number.isFinite(Number(r.rainfall))) {
      b.rainTotal += Math.max(0, Number(r.rainfall));
    }
    if (r.rainrate != null && Number.isFinite(Number(r.rainrate))) {
      if (Number(r.rainrate) > b.rainRateMax) b.rainRateMax = Number(r.rainrate);
    }
    if (r.lux != null && Number.isFinite(Number(r.lux))) {
      const l = Number(r.lux);
      b.luxSum += l;
      b.luxCount++;
      if (l > b.luxMax) b.luxMax = l;
      if (l < b.luxMin) b.luxMin = l;
    }
    if (r.soil_temp != null && Number.isFinite(Number(r.soil_temp))) {
      b.soilTempSum += Number(r.soil_temp);
      b.soilTempCount++;
    }
    const ws = (r as any).wind_speed ?? (r as any).windSpeed;
    if (ws != null && Number.isFinite(Number(ws))) {
      const w = Number(ws);
      b.windSpeedSum += w;
      b.windSpeedCount++;
      if (w > b.windSpeedMax) b.windSpeedMax = w;
    }
    const wd = (r as any).wind_dir ?? (r as any).windDirection;
    if (wd != null && Number.isFinite(Number(wd))) {
      const rad = (Number(wd) * Math.PI) / 180;
      b.windSinSum += Math.sin(rad);
      b.windCosSum += Math.cos(rad);
      b.windDirCount++;
    }
  }

  const sortedHours = Array.from(buckets.keys()).sort((a, b) => a - b);
  return sortedHours.map(ts => {
    const b = buckets.get(ts)!;
    let windDir = 0;
    if (b.windDirCount > 0) {
      const avgSin = b.windSinSum / b.windDirCount;
      const avgCos = b.windCosSum / b.windDirCount;
      let deg = (Math.atan2(avgSin, avgCos) * 180) / Math.PI;
      if (deg < 0) deg += 360;
      windDir = Math.round(deg);
    }

    const { timeFormatted, dateFormatted } = fastFormatJakarta(ts);

    return {
      timestamp: ts,
      temperature: b.tempCount > 0 ? Number((b.tempSum / b.tempCount).toFixed(2)) : 0,
      tempMax: b.tempCount > 0 && b.tempMax !== -Infinity ? Number(b.tempMax.toFixed(2)) : undefined,
      tempMin: b.tempCount > 0 && b.tempMin !== Infinity ? Number(b.tempMin.toFixed(2)) : undefined,
      humidity: b.humCount > 0 ? Number((b.humSum / b.humCount).toFixed(1)) : 0,
      humMax: b.humCount > 0 && b.humMax !== -Infinity ? Number(b.humMax.toFixed(1)) : undefined,
      humMin: b.humCount > 0 && b.humMin !== Infinity ? Number(b.humMin.toFixed(1)) : undefined,
      pressure: b.pressCount > 0 ? Number((b.pressSum / b.pressCount).toFixed(2)) : 0,
      pressMax: b.pressCount > 0 && b.pressMax !== -Infinity ? Number(b.pressMax.toFixed(2)) : undefined,
      pressMin: b.pressCount > 0 && b.pressMin !== Infinity ? Number(b.pressMin.toFixed(2)) : undefined,
      dew: b.dewCount > 0 ? Number((b.dewSum / b.dewCount).toFixed(2)) : 0,
      dewMax: b.dewCount > 0 && b.dewMax !== -Infinity ? Number(b.dewMax.toFixed(2)) : undefined,
      dewMin: b.dewCount > 0 && b.dewMin !== Infinity ? Number(b.dewMin.toFixed(2)) : undefined,
      volt: b.voltCount > 0 ? Number((b.voltSum / b.voltCount).toFixed(2)) : 0,
      rainfall: Number(b.rainTotal.toFixed(2)),
      rainrate: Number(b.rainRateMax.toFixed(2)),
      lux: b.luxCount > 0 ? Number((b.luxSum / b.luxCount).toFixed(1)) : 0,
      luxMax: b.luxCount > 0 && b.luxMax !== -Infinity ? Number(b.luxMax.toFixed(1)) : undefined,
      luxMin: b.luxCount > 0 && b.luxMin !== Infinity ? Number(b.luxMin.toFixed(1)) : undefined,
      soil_temp: b.soilTempCount > 0 ? Number((b.soilTempSum / b.soilTempCount).toFixed(2)) : 0,
      windSpeed: b.windSpeedCount > 0 ? Number((b.windSpeedSum / b.windSpeedCount).toFixed(2)) : 0,
      windSpeedMax: Number(b.windSpeedMax.toFixed(2)),
      windDirection: windDir,
      dateFormatted,
      timeFormatted,
    };
  });
}

/**
 * Converts SensorDate[] directly to AWSRawObservation[] format used by the bias correction pipeline.
 */
export function mapSensorToAWSRawObservations(sensorRecords: SensorDate[]): AWSRawObservation[] {
  return sensorRecords.map(r => ({
    timestamp: r.timestamp,
    temperature_raw: r.temperature ?? null,
    humidity_raw: r.humidity ?? null,
    dew_point_raw: r.dew ?? (r.temperature != null && r.humidity != null ? r.temperature - ((100 - r.humidity) / 5) : null),
    pressure_raw: r.pressure ?? null,
    wind_speed_raw: (r as any).windSpeed ?? (r as any).wind_speed ?? 0,
    wind_direction_raw: (r as any).windDirection ?? (r as any).wind_dir ?? 0,
    precipitation_raw: r.rainfall ?? 0,
  }));
}
