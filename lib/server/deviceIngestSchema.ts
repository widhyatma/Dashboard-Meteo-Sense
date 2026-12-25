// lib/server/deviceIngestSchema.ts
// Strict Zod validation and tropical meteorological physical sanitization for ESP32 ingest.
// Mirrors firmware invariants: timestamp >= 1700000000, T 5..48C, RH 15..100% (clamp 100..102),
// P 900..1040 hPa, Td <= T, volt 2.5..5.5V.

import { z } from "zod";

export const MAX_INGEST_BATCH_SIZE = 25;
const MIN_VALID_UNIX_SECONDS = 1_700_000_000; // Nov 2023
const MAX_FUTURE_DRIFT_SECONDS = 86_400; // +24h tolerance

const optionalFiniteNumber = z
  .union([z.number(), z.string(), z.null(), z.undefined()])
  .transform((val): number | null => {
    if (val === null || val === undefined || val === "") return null;
    const n = typeof val === "number" ? val : Number(val);
    return Number.isFinite(n) ? n : null;
  });

export const rawTelemetryRecordSchema = z.object({
  deviceId: z.string().trim().min(1).max(64).optional(),
  timestamp: z.union([z.number(), z.string()]).transform((val) => {
    const n = typeof val === "number" ? val : Number(val);
    if (!Number.isFinite(n)) return NaN;
    // Auto-normalize milliseconds to Unix seconds
    return n >= 1e12 ? Math.floor(n / 1000) : Math.floor(n);
  }),
  temperature: optionalFiniteNumber.optional(),
  humidity: optionalFiniteNumber.optional(),
  pressure: optionalFiniteNumber.optional(),
  dew: optionalFiniteNumber.optional(),
  rainfall: optionalFiniteNumber.optional(),
  rainrate: optionalFiniteNumber.optional(),
  tips: optionalFiniteNumber.optional(),
  volt: optionalFiniteNumber.optional(),
  lux: optionalFiniteNumber.optional(),
  soil_temp: optionalFiniteNumber.optional(),
});

export const telemetryIngestRequestSchema = z.union([
  z.object({
    deviceId: z.string().trim().min(1).max(64).optional(),
    fwVersion: z.string().trim().max(48).optional(),
    records: z.array(rawTelemetryRecordSchema).min(1).max(MAX_INGEST_BATCH_SIZE),
  }),
  rawTelemetryRecordSchema.extend({
    fwVersion: z.string().trim().max(48).optional(),
  }),
]);

export type RawTelemetryRecord = z.infer<typeof rawTelemetryRecordSchema>;
export type TelemetryIngestRequest = z.infer<typeof telemetryIngestRequestSchema>;

export interface SanitizedRtdbTelemetryRecord {
  timestamp: number;
  temperature?: number;
  humidity?: number;
  pressure?: number;
  dew?: number;
  rainfall?: number;
  rainrate?: number;
  tips?: number;
  volt?: number;
  lux?: number;
  soil_temp?: number;
}

export interface SanitizedRecordResult {
  ok: true;
  deviceId: string | undefined;
  timestamp: number;
  payload: SanitizedRtdbTelemetryRecord;
  clampedFields: string[];
}

export interface RejectedRecordResult {
  ok: false;
  index: number;
  reason: string;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * August-Roche-Magnus dew point (17.625 / 243.04), clamped so Td <= T.
 */
function computeDewPoint(tempC: number, rhPct: number): number {
  const safeRh = Math.min(100, Math.max(1, rhPct));
  const gamma = Math.log(safeRh / 100) + (17.625 * tempC) / (243.04 + tempC);
  const td = (243.04 * gamma) / (17.625 - gamma);
  return roundTo(Math.min(td, tempC), 2);
}

/**
 * Sanitizes a single telemetry record using tropical physical bounds.
 */
export function sanitizeTelemetryRecord(
  raw: RawTelemetryRecord,
  index: number,
  nowUnixSec: number = Math.floor(Date.now() / 1000)
): SanitizedRecordResult | RejectedRecordResult {
  const ts = raw.timestamp;
  if (
    !Number.isFinite(ts) ||
    ts < MIN_VALID_UNIX_SECONDS ||
    ts > nowUnixSec + MAX_FUTURE_DRIFT_SECONDS
  ) {
    return {
      ok: false,
      index,
      reason: `Timestamp tidak valid (${String(ts)}). Harus Unix detik >= ${MIN_VALID_UNIX_SECONDS}.`,
    };
  }

  const clampedFields: string[] = [];
  const payload: SanitizedRtdbTelemetryRecord = { timestamp: ts };

  // Temperature: 5.0 - 48.0 C
  if (raw.temperature !== null && raw.temperature !== undefined) {
    if (raw.temperature >= 5.0 && raw.temperature <= 48.0) {
      payload.temperature = roundTo(raw.temperature, 2);
    } else {
      clampedFields.push("temperature_dropped");
    }
  }

  // Humidity: 15.0 - 100.0 % (clamp 100.0 - 102.0 -> 100.0)
  if (raw.humidity !== null && raw.humidity !== undefined) {
    if (raw.humidity >= 15.0 && raw.humidity <= 100.0) {
      payload.humidity = roundTo(raw.humidity, 2);
    } else if (raw.humidity > 100.0 && raw.humidity <= 102.0) {
      payload.humidity = 100.0;
      clampedFields.push("humidity_clamped_100");
    } else {
      clampedFields.push("humidity_dropped");
    }
  }

  // Pressure: 900.0 - 1040.0 hPa
  if (raw.pressure !== null && raw.pressure !== undefined) {
    if (raw.pressure >= 900.0 && raw.pressure <= 1040.0) {
      payload.pressure = roundTo(raw.pressure, 2);
    } else {
      clampedFields.push("pressure_dropped");
    }
  }

  // Dew point: -5.0 - 45.0 C, auto-clamp Td <= T, or derive via August-Roche-Magnus
  if (raw.dew !== null && raw.dew !== undefined && raw.dew >= -5.0 && raw.dew <= 45.0) {
    let td = roundTo(raw.dew, 2);
    if (payload.temperature !== undefined && td > payload.temperature) {
      td = payload.temperature;
      clampedFields.push("dew_clamped_to_temp");
    }
    payload.dew = td;
  } else if (payload.temperature !== undefined && payload.humidity !== undefined) {
    payload.dew = computeDewPoint(payload.temperature, payload.humidity);
  }

  // Rainfall: 0 - 500 mm
  if (raw.rainfall !== null && raw.rainfall !== undefined) {
    if (raw.rainfall >= 0 && raw.rainfall <= 500) {
      payload.rainfall = roundTo(raw.rainfall, 4);
    } else {
      clampedFields.push("rainfall_dropped");
    }
  }

  // Rainrate: 0 - 500 mm/h
  if (raw.rainrate !== null && raw.rainrate !== undefined) {
    if (raw.rainrate >= 0 && raw.rainrate <= 500) {
      payload.rainrate = roundTo(raw.rainrate, 3);
    } else {
      clampedFields.push("rainrate_dropped");
    }
  }

  // Tips (Rainfall station): integer 0 - 10000
  if (raw.tips !== null && raw.tips !== undefined) {
    const tipsInt = Math.round(raw.tips);
    if (tipsInt >= 0 && tipsInt <= 10_000) {
      payload.tips = tipsInt;
    } else {
      clampedFields.push("tips_dropped");
    }
  }

  // Battery voltage: 2.5 - 5.5 V
  if (raw.volt !== null && raw.volt !== undefined) {
    if (raw.volt >= 2.5 && raw.volt <= 5.5) {
      payload.volt = roundTo(raw.volt, 3);
    } else {
      clampedFields.push("volt_dropped");
    }
  }

  // Agromet optional fields (NODE_AGRO)
  if (raw.lux !== null && raw.lux !== undefined) {
    if (raw.lux >= 0 && raw.lux <= 200_000) {
      payload.lux = roundTo(raw.lux, 1);
    } else {
      clampedFields.push("lux_dropped");
    }
  }

  if (raw.soil_temp !== null && raw.soil_temp !== undefined) {
    if (raw.soil_temp >= 0 && raw.soil_temp <= 70) {
      payload.soil_temp = roundTo(raw.soil_temp, 2);
    } else {
      clampedFields.push("soil_temp_dropped");
    }
  }

  // Reject completely empty atmospheric + rain reading (mirrors firmware guard)
  const hasCoreSensor =
    payload.temperature !== undefined ||
    payload.humidity !== undefined ||
    payload.pressure !== undefined ||
    payload.lux !== undefined ||
    payload.soil_temp !== undefined;
  const hasRainData =
    (payload.rainfall !== undefined && payload.rainfall > 0) ||
    (payload.rainrate !== undefined && payload.rainrate > 0) ||
    (payload.tips !== undefined && payload.tips > 0);

  if (!hasCoreSensor && !hasRainData) {
    return {
      ok: false,
      index,
      reason: "Seluruh pembacaan sensor di luar batas fisis dan tidak ada data curah hujan.",
    };
  }

  return {
    ok: true,
    deviceId: raw.deviceId,
    timestamp: ts,
    payload,
    clampedFields,
  };
}
