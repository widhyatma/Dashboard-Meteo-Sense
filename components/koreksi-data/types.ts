import type React from "react";
import { format } from "date-fns";
import { id as localeId } from "date-fns/locale";
import {
  Flame,
  Droplets,
  Gauge,
  CloudRain,
  Sun,
  Activity,
  Zap,
  Wind,
} from "lucide-react";
import { SensorDate } from "@/lib/FetchingSensorData";

export type SolarRefSource = "self_history" | "station_aws" | "model_global";
export type ReferenceModelType =
  | "global_nwp"
  | "global_reanalysis"
  | "reanalysis_firestore";

export interface WeatherVarMeta {
  key: string;
  label: string;
  unit: string;
  icon: React.ElementType;
  physicalMin: number;
  physicalMax: number;
  tropicalMin: number;
  tropicalMax: number;
  step: number;
  spikeThreshold: number; // Max realistic change per 1-minute base step
  decimals: number;
}

export const WEATHER_VARIABLES: WeatherVarMeta[] = [
  {
    key: "temperature",
    label: "Suhu Udara",
    unit: "°C",
    icon: Flame,
    physicalMin: -10.0,
    physicalMax: 55.0,
    tropicalMin: 13.8,
    tropicalMax: 41.9,
    step: 0.1,
    spikeThreshold: 2.0,
    decimals: 2,
  },
  {
    key: "humidity",
    label: "Kelembapan Relatif (RH)",
    unit: "%",
    icon: Droplets,
    physicalMin: 0.0,
    physicalMax: 100.0,
    tropicalMin: 0.0,
    tropicalMax: 100.0,
    step: 0.5,
    spikeThreshold: 15.0,
    decimals: 1,
  },
  {
    key: "pressure",
    label: "Tekanan Udara",
    unit: "hPa",
    icon: Gauge,
    physicalMin: 965.24,
    physicalMax: 1055.24,
    tropicalMin: 985.24,
    tropicalMax: 1035.24,
    step: 0.5,
    spikeThreshold: 1.5,
    decimals: 2,
  },
  {
    key: "dew",
    label: "Titik Embun",
    unit: "°C",
    icon: Droplets,
    physicalMin: -15.0,
    physicalMax: 45.0,
    tropicalMin: 7.8,
    tropicalMax: 34.9,
    step: 0.1,
    spikeThreshold: 2.0,
    decimals: 2,
  },
  {
    key: "rainfall",
    label: "Curah Hujan",
    unit: "mm",
    icon: CloudRain,
    physicalMin: 0.0,
    physicalMax: 1000.0,
    tropicalMin: 0.0,
    tropicalMax: 500.0,
    step: 0.2,
    spikeThreshold: 25.0,
    decimals: 2,
  },
  {
    key: "rainrate",
    label: "Laju Hujan",
    unit: "mm/jam",
    icon: CloudRain,
    physicalMin: 0.0,
    physicalMax: 500.0,
    tropicalMin: 0.0,
    tropicalMax: 300.0,
    step: 1.0,
    spikeThreshold: 120.0,
    decimals: 2,
  },
  {
    key: "lux",
    label: "Intensitas Radiasi / Lux",
    unit: "lux",
    icon: Sun,
    physicalMin: 0.0,
    physicalMax: 200000.0,
    tropicalMin: 0.0,
    tropicalMax: 160000.0,
    step: 50.0,
    spikeThreshold: 65000.0,
    decimals: 0,
  },
  {
    key: "soil_temp",
    label: "Suhu Tanah",
    unit: "°C",
    icon: Activity,
    physicalMin: -5.0,
    physicalMax: 65.0,
    tropicalMin: 11.9,
    tropicalMax: 50.0,
    step: 0.1,
    spikeThreshold: 1.2,
    decimals: 2,
  },
  {
    key: "volt",
    label: "Tegangan Baterai / Catu Daya",
    unit: "V",
    icon: Zap,
    physicalMin: 2.4,
    physicalMax: 28.0,
    tropicalMin: 2.8,
    tropicalMax: 16.0,
    step: 0.05,
    spikeThreshold: 1.5,
    decimals: 2,
  },
  {
    key: "windSpeed",
    label: "Kecepatan Angin",
    unit: "m/s",
    icon: Wind,
    physicalMin: 0.0,
    physicalMax: 75.0,
    tropicalMin: 0.0,
    tropicalMax: 45.0,
    step: 0.2,
    spikeThreshold: 12.0,
    decimals: 2,
  },
];

export type CorrectionMethod = "offset" | "drift" | "clamp" | "scale" | "interpolate";
export type InterpolationSubMethod = "solar_cosine_hermite" | "model_guided" | "cubic_pchip" | "akima" | "time_linear";

export interface AnomalyFlag {
  index: number;
  timestamp: number;
  value: number;
  type: "physical_boundary" | "spike_jump" | "flatline" | "solar_overheating";
  reason: string;
}

export interface LoadedDataContext {
  sensorId: string;
  startDateStr: string;
  startTimeStr: string;
  endDateStr: string;
  endTimeStr: string;
  startMs: number;
  endMs: number;
}

export interface CorrectedRecord {
  record: SensorDate;
  timestamp: number;
  rawVal: number | null;
  correctedVal: number | null;
  diff: number | null;
  isModified: boolean;
  anomalyFlag?: AnomalyFlag;
  recoveredRhVal?: number | null;
  rawRhVal?: number | null;
  diffRh?: number | null;
  isRhModified?: boolean;
  recoveredDewVal?: number | null;
  rawDewVal?: number | null;
  diffDew?: number | null;
  isDewModified?: boolean;
  recoveredPressureVal?: number | null;
  rawPressureVal?: number | null;
  diffPressure?: number | null;
  isPressureModified?: boolean;
}

export const WIB_TZ_OFFSET_MS = 7 * 3600 * 1000;
export const MONTH_SHORT_ID = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

export function parseWibEpochMs(dateStr: string, timeStr: string, secondsStr: string = "00"): number {
  return new Date(`${dateStr}T${timeStr}:${secondsStr}+07:00`).getTime();
}

export function formatWibYmd(ms: number): string {
  const wib = new Date(ms + WIB_TZ_OFFSET_MS);
  const yyyy = wib.getUTCFullYear();
  const mm = String(wib.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(wib.getUTCDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export function getTodayWibDateStr(): string {
  return formatWibYmd(Date.now());
}

export function shiftWibDateStr(dateStr: string, deltaDays: number): string {
  const baseMs = new Date(`${dateStr}T00:00:00+07:00`).getTime();
  return formatWibYmd(baseMs + deltaDays * 86400000);
}

export function formatWibShortDateTime(ms: number): string {
  const wib = new Date(ms + WIB_TZ_OFFSET_MS);
  const dd = String(wib.getUTCDate()).padStart(2, "0");
  const mon = MONTH_SHORT_ID[wib.getUTCMonth()] || "";
  const hh = String(wib.getUTCHours()).padStart(2, "0");
  const mi = String(wib.getUTCMinutes()).padStart(2, "0");
  return `${dd} ${mon} ${hh}:${mi}`;
}

export function formatWibFullDisplayDate(dateStr: string): string {
  if (!dateStr) return "-";
  const d = new Date(`${dateStr}T12:00:00+07:00`);
  if (Number.isNaN(d.getTime())) return dateStr;
  return format(d, "EEEE, dd MMMM yyyy", { locale: localeId });
}

export function formatWibMediumDisplayDate(dateStr: string): string {
  if (!dateStr) return "-";
  const d = new Date(`${dateStr}T12:00:00+07:00`);
  if (Number.isNaN(d.getTime())) return dateStr;
  return format(d, "dd MMM yyyy", { locale: localeId });
}

export function readFiniteField(rec: Record<string, any> | null | undefined, varKey: string): number | null {
  if (!rec) return null;
  let raw = rec[varKey];
  if (raw === undefined || raw === null) {
    if (varKey === "temperature") raw = rec.temp;
    else if (varKey === "humidity") raw = rec.humi;
    else if (varKey === "pressure") raw = rec.press;
    else if (varKey === "dew" || varKey === "dewpoint") {
      raw = varKey === "dew" ? rec.dewpoint : rec.dew;
    } else if (varKey === "windSpeed" || varKey === "wind_speed") {
      raw = varKey === "windSpeed" ? rec.wind_speed : rec.windSpeed;
    }
  }
  if (raw === undefined || raw === null || raw === "") return null;
  const num = Number(raw);
  return Number.isFinite(num) ? num : null;
}

export { NumericInputField } from "./NumericInputField";
