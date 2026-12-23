// lib/server/telegramDailyReportBuilder.ts
// Server-only builder for automated 07:05 WIB daily weather report (1080x1350 PNG + Telegram HTML caption).

import { fetchRtdbRangeRest } from "@/lib/server/rtdbRestReader";
import { listPhysicalStationsForTelegram } from "@/lib/server/telegramDailyConfigStore";
import { renderDailyWeatherInfographicPng } from "@/lib/server/telegramDailyReportImage";
import { isReanalysisNode } from "@/lib/nodeRole";
import { aggregateDaily, aggregateDailyUTC, type WeatherRecord } from "@/lib/weatherUtils";
import {
  buildBmkgForecastUrl,
  isValidBmkgAdm4Code,
  resolveBmkgWeatherDesc,
} from "@/lib/bmkgWeatherCodes";
import type {
  TelegramDailyReportStatsSummary,
  TelegramObservationMode,
} from "@/lib/telegramTypes";

const FORECAST_TIMEOUT_MS = 5000;
const WIB_OFFSET_MS = 7 * 3600_000;

function assertServerSide(): void {
  if (typeof window !== "undefined") {
    throw new Error("lib/server/telegramDailyReportBuilder hanya boleh dijalankan di server.");
  }
}

export function getDailyRainfallCategory(amount: number): string {
  if (amount <= 0) return "Tidak Ada Hujan";
  if (amount <= 5) return "Hujan Sangat Ringan";
  if (amount <= 20) return "Hujan Ringan";
  if (amount <= 50) return "Hujan Sedang";
  if (amount <= 100) return "Hujan Lebat";
  if (amount <= 150) return "Hujan Sangat Lebat";
  return "Hujan Ekstrem";
}

export function escapeTelegramHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function getTodayWibDateStr(now = new Date()): string {
  const shifted = new Date(now.getTime() + WIB_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getYesterdayWibDateStr(now = new Date()): string {
  return getTodayWibDateStr(new Date(now.getTime() - 24 * 3600_000));
}

function formatIndonesianDateLong(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map((n) => Number(n));
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(dt);
}

interface ForecastSlotSummary {
  label: string;
  desc: string;
  temp: number;
  humidity: number;
}

interface ConciseForecastResult {
  locationLabel: string;
  slots: ForecastSlotSummary[];
}

async function fetchConciseTodayForecast(
  adm4: string,
  todayWibStr: string
): Promise<ConciseForecastResult | null> {
  if (!isValidBmkgAdm4Code(adm4)) {
    return null;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FORECAST_TIMEOUT_MS);

  try {
    const url = buildBmkgForecastUrl(adm4);
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "MeteoSense-Dashboard/4.0",
      },
      cache: "no-store",
      signal: controller.signal,
    });
    if (!res.ok) return null;

    const raw = (await res.json()) as {
      data?: Array<{
        lokasi?: { desa?: string; kecamatan?: string; kotkab?: string };
        cuaca?: Array<
          Array<{
            local_datetime?: string;
            t?: number;
            hu?: number;
            weather?: number;
            weather_desc?: string;
            weather_desc_en?: string;
          }>
        >;
      }>;
    };

    const entry = raw?.data?.[0];
    if (!entry || !Array.isArray(entry.cuaca)) return null;

    const flatItems = entry.cuaca.flat().filter((item) => item && item.local_datetime);
    const todayItems = flatItems.filter((item) =>
      String(item.local_datetime).startsWith(todayWibStr)
    );
    const sourceItems = todayItems.length > 0 ? todayItems : flatItems.slice(0, 6);

    const pickSlot = (label: string, minH: number, maxH: number): ForecastSlotSummary | null => {
      const match = sourceItems.find((item) => {
        const hourStr = String(item.local_datetime).slice(11, 13);
        const h = Number(hourStr);
        return Number.isFinite(h) && h >= minH && h <= maxH;
      });
      if (!match) return null;
      const resolvedDesc = resolveBmkgWeatherDesc(
        match.weather,
        match.weather_desc,
        match.weather_desc_en
      );
      if (!resolvedDesc.id || resolvedDesc.id === "Tidak diketahui") return null;
      return {
        label,
        desc: resolvedDesc.id,
        temp: Number(match.t),
        humidity: Number(match.hu),
      };
    };

    const slots = [
      pickSlot("Pagi", 6, 11),
      pickSlot("Siang", 12, 17),
      pickSlot("Malam", 18, 23),
    ].filter((s): s is ForecastSlotSummary => s !== null);

    if (slots.length === 0) return null;

    const locParts = [entry.lokasi?.desa, entry.lokasi?.kecamatan].filter(Boolean);
    const locationLabel = locParts.length > 0 ? locParts.join(", ") : "Kebumen";

    return { locationLabel, slots };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export interface BuildDailyReportInput {
  sensorId: string;
  dateStr?: string; // YYYY-MM-DD (default: yesterday WIB)
  observationMode: TelegramObservationMode;
  useCalibration: boolean;
  includeForecast: boolean;
  forecastAdm4: string;
}

export interface BuiltDailyReportArtifact {
  hasData: boolean;
  reportDate: string;
  dateDisplay: string;
  sensorId: string;
  sensorName: string;
  observationMode: TelegramObservationMode;
  stats: TelegramDailyReportStatsSummary | null;
  caption: string;
  pngBuffer: Buffer | null;
  filename: string;
}

function toStatsSummary(record: WeatherRecord): TelegramDailyReportStatsSummary {
  const rainTot = Number.isFinite(record.rainfallTot) ? record.rainfallTot : 0;
  return {
    sampleCount: record.sampleCount,
    temperatureAvg: Number.isFinite(record.temperatureAvg) ? record.temperatureAvg : null,
    temperatureMin: Number.isFinite(record.temperatureMin) ? record.temperatureMin : null,
    temperatureMax: Number.isFinite(record.temperatureMax) ? record.temperatureMax : null,
    humidityAvg: Number.isFinite(record.humidityAvg) ? record.humidityAvg : null,
    humidityMin: Number.isFinite(record.humidityMin) ? record.humidityMin : null,
    humidityMax: Number.isFinite(record.humidityMax) ? record.humidityMax : null,
    pressureAvg: Number.isFinite(record.pressureAvg) ? record.pressureAvg : null,
    pressureMin: Number.isFinite(record.pressureMin) ? record.pressureMin : null,
    pressureMax: Number.isFinite(record.pressureMax) ? record.pressureMax : null,
    rainfallTot: rainTot,
    rainfallCategory: getDailyRainfallCategory(rainTot),
  };
}

function buildTelegramHtmlCaption(params: {
  dateDisplay: string;
  sensorId: string;
  sensorName: string;
  observationMode: TelegramObservationMode;
  stats: TelegramDailyReportStatsSummary;
  forecast: ConciseForecastResult | null;
}): string {
  const { dateDisplay, sensorId, sensorName, observationMode, stats, forecast } = params;
  const dateUpper = escapeTelegramHtml(dateDisplay.toUpperCase());
  const windowLabel =
    observationMode === "utc"
      ? "00:00 – 24:00 UTC / 07:00 – 07:00 WIB (+1)"
      : "00:00 – 23:59 WIB (Kalender Lokal)";

  const rainText = `${stats.rainfallTot.toFixed(1)} mm (${
    stats.rainfallTot <= 0 ? "Tidak ada hujan" : stats.rainfallCategory
  })`;
  const tempAvg = stats.temperatureAvg !== null ? `${stats.temperatureAvg.toFixed(1)}°C` : "—";
  const tempMin = stats.temperatureMin !== null ? `${stats.temperatureMin.toFixed(1)}°C` : "—";
  const tempMax = stats.temperatureMax !== null ? `${stats.temperatureMax.toFixed(1)}°C` : "—";
  const humAvg = stats.humidityAvg !== null ? `${Math.round(stats.humidityAvg)}%` : "—";
  const humMin = stats.humidityMin !== null ? `${Math.round(stats.humidityMin)}%` : "—";
  const humMax = stats.humidityMax !== null ? `${Math.round(stats.humidityMax)}%` : "—";
  const pressMin = stats.pressureMin !== null ? stats.pressureMin.toFixed(1) : "—";
  const pressMax = stats.pressureMax !== null ? stats.pressureMax.toFixed(1) : "—";

  const lines: string[] = [
    `<b>LAPORAN CUACA HARIAN (${dateUpper})</b>`,
    `Stasiun: <b>${escapeTelegramHtml(sensorName)}</b> (<code>${escapeTelegramHtml(sensorId)}</code>)`,
    `Periode: ${windowLabel}`,
    "",
    `Curah Hujan: <b>${escapeTelegramHtml(rainText)}</b>`,
    `Suhu Udara: <b>${tempAvg}</b> (Min ${tempMin} / Maks ${tempMax})`,
    `Kelembapan: <b>${humAvg}</b> (Min ${humMin} / Maks ${humMax})`,
    `Tekanan Udara: <b>${pressMin} – ${pressMax} hPa</b>`,
  ];

  if (forecast && forecast.slots.length > 0) {
    lines.push("");
    lines.push(`<b>Prakiraan Hari Ini (${escapeTelegramHtml(forecast.locationLabel)})</b>`);
    for (const slot of forecast.slots) {
      const t = Number.isFinite(slot.temp) ? `${Math.round(slot.temp)}°C` : "-";
      const rh = Number.isFinite(slot.humidity) ? `RH ${Math.round(slot.humidity)}%` : "";
      lines.push(
        `• ${slot.label}: ${escapeTelegramHtml(slot.desc)}, ${t}${rh ? ` · ${rh}` : ""}`
      );
    }
    lines.push("");
    lines.push("<i>Sumber: AWS Meteo Sense &amp; Data Prakiraan Publik BMKG</i>");
  } else {
    lines.push("");
    lines.push("<i>Sumber: Jaringan AWS Meteo Sense</i>");
  }

  let caption = lines.join("\n");
  if (caption.length > 1024) {
    caption = `${caption.slice(0, 1020).trimEnd()}...`;
  }
  return caption;
}

export async function buildDailyTelegramReport(
  input: BuildDailyReportInput
): Promise<BuiltDailyReportArtifact> {
  assertServerSide();

  const sensorId = input.sensorId.trim();
  if (!sensorId || isReanalysisNode(sensorId)) {
    throw new Error("Stasiun AWS fisik tidak valid (node reanalisis tidak diizinkan).");
  }

  const reportDate =
    input.dateStr && /^\d{4}-\d{2}-\d{2}$/.test(input.dateStr.trim())
      ? input.dateStr.trim()
      : getYesterdayWibDateStr();

  const [y, m, d] = reportDate.split("-").map((n) => Number(n));
  let startMs: number;
  let endMs: number;

  if (input.observationMode === "utc") {
    // 00:00:00Z – 23:59:59.999Z (07:00 WIB D to 07:00 WIB D+1)
    startMs = Date.UTC(y, m - 1, d, 0, 0, 0, 0);
    endMs = Date.UTC(y, m - 1, d, 23, 59, 59, 999);
  } else {
    // 00:00:00 WIB – 23:59:59.999 WIB
    startMs = Date.UTC(y, m - 1, d, 0, 0, 0, 0) - WIB_OFFSET_MS;
    endMs = startMs + 24 * 3600_000 - 1;
  }

  const dateDisplay = formatIndonesianDateLong(reportDate);
  const todayWibStr = getTodayWibDateStr();

  // Fetch station metadata, RTDB 24h sensor range, and optional forecast in parallel
  const [stations, rawPoints, forecast] = await Promise.all([
    listPhysicalStationsForTelegram().catch(() => []),
    fetchRtdbRangeRest(sensorId, startMs, endMs, input.useCalibration),
    input.includeForecast
      ? fetchConciseTodayForecast(input.forecastAdm4, todayWibStr)
      : Promise.resolve(null),
  ]);

  const matchedStation = stations.find((st) => st.id === sensorId);
  const sensorName = matchedStation?.name || sensorId.toUpperCase();
  const modeSuffix = input.observationMode === "utc" ? "UTC" : "WIB";
  const safeSlug = sensorId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const filename = `Infografis_Harian_${safeSlug}_${reportDate}_${modeSuffix}.png`;

  if (!rawPoints || rawPoints.length === 0) {
    return {
      hasData: false,
      reportDate,
      dateDisplay,
      sensorId,
      sensorName,
      observationMode: input.observationMode,
      stats: null,
      caption: "",
      pngBuffer: null,
      filename,
    };
  }

  const records =
    input.observationMode === "utc"
      ? aggregateDailyUTC(rawPoints)
      : aggregateDaily(rawPoints);

  const dayRecord = records.find((r) => r.date === reportDate) || records[0] || null;
  if (!dayRecord) {
    return {
      hasData: false,
      reportDate,
      dateDisplay,
      sensorId,
      sensorName,
      observationMode: input.observationMode,
      stats: null,
      caption: "",
      pngBuffer: null,
      filename,
    };
  }

  const stats = toStatsSummary(dayRecord);

  const pngBuffer = await renderDailyWeatherInfographicPng({
    sensorId,
    sensorName,
    dateDisplay,
    observationMode: input.observationMode,
    temperatureMin: stats.temperatureMin,
    temperatureAvg: stats.temperatureAvg,
    temperatureMax: stats.temperatureMax,
    humidityMin: stats.humidityMin,
    humidityAvg: stats.humidityAvg,
    humidityMax: stats.humidityMax,
    pressureMin: stats.pressureMin,
    pressureAvg: stats.pressureAvg,
    pressureMax: stats.pressureMax,
    rainfallTot: stats.rainfallTot,
    rainfallCategory: stats.rainfallCategory,
  });

  const caption = buildTelegramHtmlCaption({
    dateDisplay,
    sensorId,
    sensorName,
    observationMode: input.observationMode,
    stats,
    forecast,
  });

  return {
    hasData: true,
    reportDate,
    dateDisplay,
    sensorId,
    sensorName,
    observationMode: input.observationMode,
    stats,
    caption,
    pngBuffer,
    filename,
  };
}
