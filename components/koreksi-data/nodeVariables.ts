import { Device } from "@/lib/FetchingDevice";
import { SensorDate } from "@/lib/FetchingSensorData";
import { WEATHER_VARIABLES, WeatherVarMeta, readFiniteField } from "./types";

/**
 * Normalisasi alias field sensor dari RTDB / metadata perangkat menuju key kanonik WEATHER_VARIABLES.
 */
const FIELD_ALIAS_MAP: Record<string, string> = {
  temperature: "temperature",
  temp: "temperature",
  ta: "temperature",
  air_temp: "temperature",
  humidity: "humidity",
  humi: "humidity",
  rh: "humidity",
  pressure: "pressure",
  press: "pressure",
  p: "pressure",
  barometer: "pressure",
  dew: "dew",
  dewpoint: "dew",
  dew_point: "dew",
  td: "dew",
  rainfall: "rainfall",
  rain: "rainfall",
  rain_mm: "rainfall",
  rainrate: "rainrate",
  rain_rate: "rainrate",
  rr: "rainrate",
  lux: "lux",
  light: "lux",
  solar_lux: "lux",
  soil_temp: "soil_temp",
  soiltemp: "soil_temp",
  soil_temperature: "soil_temp",
  volt: "volt",
  voltage: "volt",
  battery: "volt",
  vbat: "volt",
  windspeed: "windSpeed",
  wind_speed: "windSpeed",
  ws: "windSpeed",
};

/**
 * Field yang di-coalesce ke 0 oleh mapRawSensorSnapshot untuk kompatibilitas backward halaman lain.
 * Bila `presentFields` RTDB tersedia, field ini tidak dianggap aktif hanya karena nilai fallback 0.
 */
const ZERO_COALESCED_FIELDS = new Set(["rainfall", "rainrate", "lux", "soil_temp"]);

export const VARIABLE_SHORT_LABELS: Record<string, string> = {
  temperature: "Suhu",
  humidity: "RH",
  pressure: "Tekanan",
  dew: "Titik Embun",
  rainfall: "Curah Hujan",
  rainrate: "Laju Hujan",
  lux: "Lux",
  soil_temp: "Suhu Tanah",
  volt: "Tegangan",
  windSpeed: "Angin",
};

export function getVariableShortLabel(key: string): string {
  return VARIABLE_SHORT_LABELS[key] || WEATHER_VARIABLES.find((v) => v.key === key)?.label || key;
}

export function normalizeVariableKey(rawKey: string | null | undefined): string | null {
  if (!rawKey || typeof rawKey !== "string") return null;
  const cleaned = rawKey.trim().toLowerCase();
  if (!cleaned) return null;
  return FIELD_ALIAS_MAP[cleaned] ?? null;
}

export function isRainProtectedVar(varKey: string): boolean {
  return varKey === "rainfall" || varKey === "rainrate";
}

function extractDeviceDeclaredVarKeys(device?: Device | null): Set<string> {
  const out = new Set<string>();
  if (!device) return out;
  const rawDevice = device as unknown as Record<string, unknown>;
  const listCandidates = [
    rawDevice.sensors,
    rawDevice.capabilities,
    rawDevice.activeVariables,
    rawDevice.variables,
    rawDevice.fields,
  ];

  for (const cand of listCandidates) {
    if (Array.isArray(cand)) {
      for (const item of cand) {
        if (typeof item === "string") {
          const norm = normalizeVariableKey(item);
          if (norm) out.add(norm);
        } else if (item && typeof item === "object") {
          const obj = item as Record<string, unknown>;
          const key = normalizeVariableKey(String(obj.key ?? obj.name ?? obj.field ?? ""));
          const enabled = obj.enabled !== false;
          if (key && enabled) out.add(key);
        }
      }
    } else if (cand && typeof cand === "object") {
      for (const [k, v] of Object.entries(cand as Record<string, unknown>)) {
        if (!v) continue;
        const norm = normalizeVariableKey(k);
        if (norm) out.add(norm);
      }
    }
  }
  return out;
}

export interface DetectActiveVariablesParams {
  device?: Device | null;
  rawRecords: SensorDate[];
  presentFields?: string[] | null;
}

/**
 * Mendeteksi secara otomatis seluruh variabel sensor yang benar-benar aktif pada node terpilih.
 * Menggabungkan:
 * 1. Metadata perangkat (bila dokumen devices menyimpan daftar sensor/kapabilitas)
 * 2. Daftar field aktual dari RTDB (`X-Sensor-Present-Fields`) yang telah dinormalisasi aliasnya
 * 3. Pemindaian nilai finit aktual pada `rawRecords` (menghindari false-positive nilai fallback 0)
 */
export function detectActiveNodeVariables({
  device,
  rawRecords,
  presentFields,
}: DetectActiveVariablesParams): WeatherVarMeta[] {
  const detectedKeys = new Set<string>();

  // 1. Metadata perangkat (opsional)
  const declared = extractDeviceDeclaredVarKeys(device);
  declared.forEach((k) => detectedKeys.add(k));

  // 2. Field aktual dari RTDB (X-Sensor-Present-Fields)
  const hasExplicitPresence = Array.isArray(presentFields) && presentFields.length > 0;
  const rtdbPresentSet = new Set<string>();
  let hasTipsInRtdb = false;

  if (hasExplicitPresence) {
    for (const rawKey of presentFields!) {
      if (rawKey.trim().toLowerCase() === "tips") {
        hasTipsInRtdb = true;
      }
      const norm = normalizeVariableKey(rawKey);
      if (norm) {
        rtdbPresentSet.add(norm);
      }
    }
  }

  // 3. Pemindaian data observasi aktual
  if (rawRecords.length > 0) {
    for (const meta of WEATHER_VARIABLES) {
      let finiteCount = 0;
      let nonZeroCount = 0;
      for (let i = 0; i < rawRecords.length; i++) {
        const val = readFiniteField(rawRecords[i], meta.key);
        if (val !== null) {
          finiteCount++;
          if (Math.abs(val) > 1e-6) {
            nonZeroCount++;
          }
        }
      }

      if (finiteCount === 0) continue;

      if (hasExplicitPresence) {
        // Bila server melaporkan daftar field mentah RTDB, prioritaskan kehadiran nyata di RTDB
        if (rtdbPresentSet.has(meta.key)) {
          // Kasus khusus: LoRa Gateway menyisipkan dummy rainfall:0/rainrate:0 untuk node tanpa penakar hujan.
          // Jika nilainya konstan 0 sepanjang rentang dan tidak ada field `tips` maupun deklarasi rainfall di metadata,
          // kita tetap jaga agar hanya node yang memang punya penakar hujan (atau mencatat hujan > 0) yang tidak memicu noise.
          if (
            isRainProtectedVar(meta.key) &&
            nonZeroCount === 0 &&
            !hasTipsInRtdb &&
            !declared.has(meta.key)
          ) {
            const nameLower = `${device?.name ?? ""} ${device?.location ?? ""}`.toLowerCase();
            const isLikelyRainStation =
              nameLower.includes("hujan") ||
              nameLower.includes("rain") ||
              nameLower.includes("klimatologi") ||
              (device?.authToken || device?.id) === "id-05";
            if (!isLikelyRainStation) {
              continue;
            }
          }
          detectedKeys.add(meta.key);
        } else if (nonZeroCount > 0) {
          detectedKeys.add(meta.key);
        }
      } else {
        // Fallback jika header presentFields tidak tersedia (misal data lokal/test)
        if (!ZERO_COALESCED_FIELDS.has(meta.key)) {
          detectedKeys.add(meta.key);
        } else if (nonZeroCount > 0) {
          detectedKeys.add(meta.key);
        } else if (isRainProtectedVar(meta.key)) {
          const nameLower = `${device?.name ?? ""} ${device?.location ?? ""}`.toLowerCase();
          if (
            nameLower.includes("hujan") ||
            nameLower.includes("rain") ||
            nameLower.includes("klimatologi") ||
            (device?.authToken || device?.id) === "id-05"
          ) {
            detectedKeys.add(meta.key);
          }
        }
      }
    }
  } else if (hasExplicitPresence) {
    rtdbPresentSet.forEach((k) => detectedKeys.add(k));
  }

  // Fallback aman bila data belum termuat (belum ada record sama sekali):
  // tampilkan 3 variabel dasar meteorologi agar UI tetap fungsional sampai data masuk.
  if (detectedKeys.size === 0 && rawRecords.length === 0) {
    return WEATHER_VARIABLES.filter((v) =>
      ["temperature", "humidity", "pressure"].includes(v.key)
    );
  }

  // Kembalikan sesuai urutan kanonik WEATHER_VARIABLES
  return WEATHER_VARIABLES.filter((v) => detectedKeys.has(v.key));
}
