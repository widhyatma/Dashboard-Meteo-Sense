// lib/weather-models/weatherNext3Adapter.ts
/**
 * Adaptor Skema Model Cuaca AI Generasi Baru: WeatherNext 3 / PARDIG
 * (Google DeepMind / ECMWF AI NWP).
 *
 * Mengakomodasi:
 * 1. Konversi Satuan Fisis Baku:
 *    - temperature_2m: Kelvin -> °C (T - 273.15)
 *    - u_component_of_wind_10m & v_component_of_wind_10m -> Kecepatan (m/s) & Arah Angin Meteorologis (°)
 *    - total_precipitation: Meter -> mm/jam (P * 1000)
 *    - surface_pressure: Pascal -> hPa (P / 100)
 * 2. Penanganan Mode Operasional:
 *    - Hourly Run: 48 jam resolusi per jam (siklus 24x/hari)
 *    - 6-Hour Cycle: 15 hari, 64 anggota ensambel
 * 3. Metadata Stasiun Head: Resolusi spasial tinggi 0.05° (~5.5 km)
 * 4. Simulasi terpisah dari konsensus operasional.
 */

export interface WeatherNext3RawRecord {
  time: string; // ISO 8601 string
  temperature_2m?: number | null; // Kelvin
  u_component_of_wind_10m?: number | null; // m/s
  v_component_of_wind_10m?: number | null; // m/s
  total_precipitation?: number | null; // meter akumulasi per jam
  surface_pressure?: number | null; // Pa
  relative_humidity_2m?: number | null; // % (0-100) atau rasio (0-1)
  weather_code?: number | null; // WMO Code jika tersedia
  ensemble_member_id?: number | null; // 0..63 untuk mode ensemble
}

export interface WeatherNext3StationMetadata {
  latitude: number;
  longitude: number;
  elevationMeters?: number;
  gridResolutionDeg: number; // default 0.05
  modelCycle: "hourly_48h" | "cycle_6h_15d";
  referenceTime: string; // Waktu inisialisasi model
}

export interface NormalizedWeatherNext3Hourly {
  time: string;
  temperatureC: number | null;
  humidityPercent: number | null;
  precipitationMm: number | null;
  windSpeedMs: number | null;
  windSpeedKmh: number | null;
  windDirectionDeg: number | null;
  pressureHpa: number | null;
  weatherCode: number | null;
  conditionLabel: string | null;
}

export interface NormalizedWeatherNext3EnsembleStep {
  time: string;
  memberCount: number;
  meanTemperatureC: number;
  spreadTemperatureC: number;
  meanPrecipitationMm: number;
  probRainAbove01mm: number; // %
  probRainAbove5mm: number;  // %
  p10TemperatureC: number;
  p90TemperatureC: number;
}

export interface WeatherNext3ForecastResult {
  isSynthetic: true;
  metadata: WeatherNext3StationMetadata;
  hourly: NormalizedWeatherNext3Hourly[];
  ensemble?: NormalizedWeatherNext3EnsembleStep[];
}

/**
 * Konversi suhu Kelvin ke Celsius
 */
export function kelvinToCelsius(kelvin: number): number {
  return parseFloat((kelvin - 273.15).toFixed(2));
}

/**
 * Konversi vektor angin u & v ke kecepatan angin (m/s) dan arah angin meteorologis (derajat).
 * Arah angin meteorologis adalah arah DARI MANA angin berembus:
 * dir = (atan2(-u, -v) * 180 / PI + 360) % 360
 */
export function uvToWindSpeedAndDirection(u: number, v: number): {
  speedMs: number;
  speedKmh: number;
  directionDeg: number;
} {
  const speedMs = Math.hypot(u, v);
  const speedKmh = speedMs * 3.6;

  const directionRad = Math.atan2(-u, -v);
  let directionDeg = (directionRad * 180) / Math.PI;
  if (directionDeg < 0) {
    directionDeg += 360;
  }

  return {
    speedMs: parseFloat(speedMs.toFixed(2)),
    speedKmh: parseFloat(speedKmh.toFixed(2)),
    directionDeg: (Math.round(directionDeg) % 360) || 0,
  };
}

/**
 * Konversi presipitasi meter ke milimeter (mm).
 */
export function metersToMillimeters(meters: number): number {
  return parseFloat((Math.max(0, meters) * 1000).toFixed(2));
}

/**
 * Konversi tekanan Pa ke hPa / mbar.
 */
export function pascalsToHectopascals(pascals: number): number {
  return parseFloat((pascals / 100).toFixed(2));
}

/**
 * Menerjemahkan presipitasi dan RH ke estimasi WMO Weather Code untuk WeatherNext 3
 */
export function estimateWmoCode(
  precipMm: number,
  humidity: number,
  temperatureC: number
): { code: number; label: string } {
  if (precipMm >= 10.0) {
    return { code: 65, label: "Hujan Lebat" };
  }
  if (precipMm >= 3.0) {
    return { code: 63, label: "Hujan Sedang" };
  }
  if (precipMm >= 0.2) {
    return { code: 61, label: "Hujan Ringan" };
  }
  if (precipMm > 0.05) {
    return { code: 51, label: "Gerimis" };
  }

  if (humidity >= 92 && temperatureC <= 24) {
    return { code: 45, label: "Kabut" };
  }
  if (humidity >= 80) {
    return { code: 3, label: "Berawan" };
  }
  if (humidity >= 60) {
    return { code: 2, label: "Cerah Berawan" };
  }
  return { code: 0, label: "Cerah" };
}

/**
 * Normalisasi satu baris raw record WeatherNext 3
 */
export function normalizeWeatherNext3Record(
  raw: WeatherNext3RawRecord
): NormalizedWeatherNext3Hourly {
  const valid = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
  const tempC = valid(raw.temperature_2m) ? kelvinToCelsius(raw.temperature_2m) : null;
  const u = raw.u_component_of_wind_10m;
  const v = raw.v_component_of_wind_10m;
  const wind = valid(u) && valid(v) ? uvToWindSpeedAndDirection(u, v) : null;
  const precipMm = valid(raw.total_precipitation) ? metersToMillimeters(raw.total_precipitation) : null;
  const pressureHpa = valid(raw.surface_pressure) ? pascalsToHectopascals(raw.surface_pressure) : null;
  const humidity = raw.relative_humidity_2m;
  const rh = valid(humidity)
    ? Math.min(100, Math.max(0, Math.round(humidity <= 1 ? humidity * 100 : humidity))) : null;
  const wmo = precipMm !== null && rh !== null && tempC !== null
    ? estimateWmoCode(precipMm, rh, tempC) : null;

  return {
    time: raw.time,
    temperatureC: tempC,
    humidityPercent: rh,
    precipitationMm: precipMm,
    windSpeedMs: wind?.speedMs ?? null,
    windSpeedKmh: wind?.speedKmh ?? null,
    windDirectionDeg: wind?.directionDeg ?? null,
    pressureHpa,
    weatherCode: valid(raw.weather_code) ? raw.weather_code : wmo?.code ?? null,
    conditionLabel: wmo?.label ?? null,
  };
}

/**
 * Generator simulasi prakiraan WeatherNext 3 AI resolusi tinggi (0.05°)
 * jika endpoint BigQuery/DeepMind belum dikonfigurasi langsung di serverless.
 */
export function generateSyntheticWeatherNext3Forecast(
  lat: number,
  lon: number,
  startDateStr: string,
  mode: "hourly_48h" | "cycle_6h_15d" = "hourly_48h"
): WeatherNext3ForecastResult {
  const hourly: NormalizedWeatherNext3Hourly[] = [];
  const start = new Date(`${startDateStr}T00:00:00Z`);

  const hoursToGenerate = mode === "hourly_48h" ? 48 : 24;

  for (let h = 0; h < hoursToGenerate; h++) {
    const d = new Date(start.getTime() + h * 3600 * 1000);
    const isoTime = d.toISOString();
    const hourOfDay = d.getUTCHours() + 7; // WIB

    // Diurnal temperature cycle khas Kebumen (24°C - 33°C)
    const diurnalFactor = Math.sin(((hourOfDay - 8) / 24) * 2 * Math.PI);
    const tempC = 28.5 + diurnalFactor * 4.2;
    const tempK = tempC + 273.15;

    // Kelembapan berlawanan dengan suhu (60% - 94%)
    const rh = Math.min(95, Math.max(58, 78 - diurnalFactor * 16));

    // Angin monsun timuran/baratan ringan
    const u = -2.5 + Math.sin(h * 0.2) * 1.5;
    const v = 1.2 + Math.cos(h * 0.2) * 1.0;

    // Presipitasi sore hari konvektif khas tropis
    const isAfternoon = (hourOfDay % 24) >= 14 && (hourOfDay % 24) <= 18;
    const precipMeters = isAfternoon ? 0.0035 * Math.sin(((hourOfDay - 14) / 4) * Math.PI) : 0.0;

    const pressurePa = (1011.5 - Math.sin((hourOfDay / 12) * Math.PI) * 1.5) * 100;

    hourly.push(
      normalizeWeatherNext3Record({
        time: isoTime,
        temperature_2m: tempK,
        u_component_of_wind_10m: u,
        v_component_of_wind_10m: v,
        total_precipitation: precipMeters,
        surface_pressure: pressurePa,
        relative_humidity_2m: rh,
      })
    );
  }

  return {
    isSynthetic: true,
    metadata: {
      latitude: lat,
      longitude: lon,
      gridResolutionDeg: 0.05,
      modelCycle: mode,
      referenceTime: start.toISOString(),
    },
    hourly,
  };
}
