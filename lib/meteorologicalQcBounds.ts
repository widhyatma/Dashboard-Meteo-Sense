// lib/meteorologicalQcBounds.ts
// Sumber tunggal batas fisik atmosfer, batas kewajaran klimatologis tropis sadar-elevasi,
// laju perubahan 1-menit, dan reduksi elevasi stasiun acuan.

import {
  elevationPressureBounds,
  standardBarometricPressureHpa,
} from "./aws-qc/thermodynamics";

export const DEFAULT_STATION_ELEVATION_M = 25;

export interface ResolvedVariableBounds {
  physicalMin: number;
  physicalMax: number;
  tropicalMin: number;
  tropicalMax: number;
}

export interface BoundsResolutionOptions {
  elevationM?: number | null;
  medianVolt?: number | null;
  pressureToleranceHpa?: number;
}

/**
 * Laju perubahan dasar maksimum per 1 menit pada pengamatan permukaan resolusi tinggi.
 * Untuk selang waktu dtMinutes > 1, diskalakan proporsional terhadap sqrt(min(dtMinutes, 15)).
 */
export const SPIKE_BASE_PER_MINUTE: Record<string, number> = {
  temperature: 2.0,
  dew: 2.0,
  dewpoint: 2.0,
  humidity: 15.0,
  pressure: 1.5,
  soil_temp: 1.2,
  windSpeed: 12.0,
  wind_speed: 12.0,
  volt: 1.5,
  lux: 65000.0,
  rainrate: 120.0,
  rainfall: 25.0,
};

/**
 * Mengekstrak elevasi stasiun (meter mdpl) dari metadata perangkat bila tersedia,
 * dengan fallback aman ke elevasi dataran rendah default (25 m).
 */
export function resolveDeviceElevationM(
  device?: {
    elevation?: number | null;
    elevationM?: number | null;
    altitude?: number | null;
    coordinates?: {
      lat?: number;
      lng?: number;
      elevation?: number | null;
      alt?: number | null;
    } | null;
  } | null
): number {
  if (!device) return DEFAULT_STATION_ELEVATION_M;
  const candidates = [
    device.elevationM,
    device.elevation,
    device.altitude,
    device.coordinates?.elevation,
    device.coordinates?.alt,
  ];
  for (const c of candidates) {
    if (typeof c === "number" && Number.isFinite(c) && c >= -100 && c <= 6000) {
      return c;
    }
  }
  return DEFAULT_STATION_ELEVATION_M;
}

/**
 * Menyesuaikan rentang tegangan catu daya secara otomatis berdasarkan arsitektur baterai node
 * (1S Li-Ion 3.7V, sistem surya 12V Lead-Acid/LiFePO4, atau bus 24V DC).
 */
export function inferVoltBounds(medianVolt?: number | null): ResolvedVariableBounds {
  if (typeof medianVolt === "number" && Number.isFinite(medianVolt) && medianVolt > 0) {
    if (medianVolt <= 5.8) {
      return {
        physicalMin: 2.4,
        physicalMax: 5.8,
        tropicalMin: 2.8,
        tropicalMax: 4.45,
      };
    }
    if (medianVolt >= 8.0 && medianVolt <= 17.5) {
      return {
        physicalMin: 8.0,
        physicalMax: 17.5,
        tropicalMin: 10.2,
        tropicalMax: 15.2,
      };
    }
    if (medianVolt > 17.5) {
      return {
        physicalMin: 16.0,
        physicalMax: 30.0,
        tropicalMin: 20.0,
        tropicalMax: 29.2,
      };
    }
  }
  return {
    physicalMin: 2.4,
    physicalMax: 28.0,
    tropicalMin: 2.8,
    tropicalMax: 16.0,
  };
}

/**
 * Menghitung batas fisik absolut dan batas kewajaran iklim tropis sadar-elevasi untuk suatu variabel.
 */
export function resolveVariableBounds(
  varKey: string,
  opts?: BoundsResolutionOptions
): ResolvedVariableBounds {
  const zRaw = opts?.elevationM;
  const z =
    typeof zRaw === "number" && Number.isFinite(zRaw)
      ? Math.max(-100, Math.min(5500, zRaw))
      : DEFAULT_STATION_ELEVATION_M;
  const lapseCool = Math.max(0, z) * 0.0065;

  switch (varKey) {
    case "temperature":
      return {
        physicalMin: -10.0,
        physicalMax: 55.0,
        tropicalMin: Number((14.0 - lapseCool).toFixed(1)),
        tropicalMax: Number(Math.max(24.0, 42.0 - lapseCool * 0.6).toFixed(1)),
      };
    case "humidity":
      return {
        physicalMin: 0.0,
        physicalMax: 100.0,
        tropicalMin: 0.0,
        tropicalMax: 100.0,
      };
    case "pressure": {
      const tol = opts?.pressureToleranceHpa ?? 45;
      const [pMin, pMax] = elevationPressureBounds(z, tol);
      const [tMin, tMax] = elevationPressureBounds(z, Math.min(tol, 25));
      return {
        physicalMin: pMin,
        physicalMax: pMax,
        tropicalMin: tMin,
        tropicalMax: tMax,
      };
    }
    case "dew":
    case "dewpoint":
      return {
        physicalMin: -15.0,
        physicalMax: 45.0,
        tropicalMin: Number((8.0 - lapseCool).toFixed(1)),
        tropicalMax: Number(Math.max(20.0, 35.0 - lapseCool * 0.6).toFixed(1)),
      };
    case "rainfall":
      return {
        physicalMin: 0.0,
        physicalMax: 1000.0,
        tropicalMin: 0.0,
        tropicalMax: 500.0,
      };
    case "rainrate":
      return {
        physicalMin: 0.0,
        physicalMax: 500.0,
        tropicalMin: 0.0,
        tropicalMax: 300.0,
      };
    case "lux":
      return {
        physicalMin: 0.0,
        physicalMax: 200000.0,
        tropicalMin: 0.0,
        tropicalMax: 160000.0,
      };
    case "soil_temp":
      return {
        physicalMin: -5.0,
        physicalMax: 65.0,
        tropicalMin: Number((12.0 - Math.max(0, z) * 0.005).toFixed(1)),
        tropicalMax: 50.0,
      };
    case "volt":
      return inferVoltBounds(opts?.medianVolt);
    case "windSpeed":
    case "wind_speed":
      return {
        physicalMin: 0.0,
        physicalMax: 75.0,
        tropicalMin: 0.0,
        tropicalMax: 45.0,
      };
    case "windDirection":
    case "wind_dir":
      return {
        physicalMin: 0.0,
        physicalMax: 360.0,
        tropicalMin: 0.0,
        tropicalMax: 360.0,
      };
    case "tips":
      return {
        physicalMin: 0,
        physicalMax: 100000,
        tropicalMin: 0,
        tropicalMax: 10000,
      };
    default:
      return {
        physicalMin: -1000.0,
        physicalMax: 250000.0,
        tropicalMin: -1000.0,
        tropicalMax: 250000.0,
      };
  }
}

/**
 * Menyesuaikan nilai referensi (stasiun pendamping atau grid model atmosfer) terhadap perbedaan
 * elevasi stasiun target saat pasangan data latih lokal belum mencukupi (< 12 pasangan).
 * - Suhu udara: gradien adiabatik troposfer standar -0.0065 °C/m
 * - Titik embun & suhu tanah: -0.0050 °C/m
 * - Tekanan permukaan: rasio barometrik standar terhadap ketinggian
 */
export function adjustReferenceForElevation(
  val: number,
  varKey: string,
  targetElevationM?: number | null,
  refElevationM?: number | null
): number {
  if (!Number.isFinite(val)) return val;
  if (
    typeof targetElevationM !== "number" ||
    !Number.isFinite(targetElevationM) ||
    typeof refElevationM !== "number" ||
    !Number.isFinite(refElevationM)
  ) {
    return val;
  }

  const deltaZ = targetElevationM - refElevationM;
  if (Math.abs(deltaZ) < 5.0) return val;

  if (varKey === "temperature") {
    return val - 0.0065 * deltaZ;
  }
  if (varKey === "dew" || varKey === "dewpoint" || varKey === "soil_temp") {
    return val - 0.005 * deltaZ;
  }
  if (varKey === "pressure") {
    const pTarget = standardBarometricPressureHpa(targetElevationM);
    const pRef = standardBarometricPressureHpa(refElevationM);
    if (pRef > 0 && Number.isFinite(pTarget)) {
      return val * (pTarget / pRef);
    }
  }
  return val;
}
