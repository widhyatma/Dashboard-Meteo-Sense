// lib/server/telegramCommandHandler.ts
// Server-only slash-command parser and handler for on-request Telegram webhook commands.

import { isReanalysisNode } from "@/lib/nodeRole";
import {
  fetchRtdbLatestSnapshotRest,
  type LatestSensorSnapshot,
} from "@/lib/server/rtdbRestReader";
import {
  getTelegramEnvConfig,
  isTelegramChatAllowed,
  redactTelegramToken,
  sendTelegramChatAction,
  sendTelegramPhoto,
  sendTelegramTextMessage,
} from "@/lib/server/telegramBot";
import {
  getDailyReportState,
  listPhysicalStationsForTelegram,
} from "@/lib/server/telegramDailyConfigStore";
import {
  buildDailyTelegramReport,
  escapeTelegramHtml,
  getTodayWibDateStr,
} from "@/lib/server/telegramDailyReportBuilder";
import type { TelegramDailyStationOption } from "@/lib/telegramTypes";

const SLASH_TOKEN_REGEX = /^\/([A-Za-z0-9_]+)(?:@[A-Za-z0-9_]+)?$/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const DATE_LIKE_REGEX = /^\d{1,4}[-/]\d{1,2}[-/]\d{1,4}$/;

export interface ParsedSlashCommand {
  command: string;
  args: string[];
}

export interface TelegramCommandContext {
  chatId: string;
  messageId?: number | null;
  threadId?: number | null;
  command: string;
  args: string[];
}

function assertServerSide(): void {
  if (typeof window !== "undefined") {
    throw new Error("lib/server/telegramCommandHandler hanya boleh dijalankan di server.");
  }
}

export function parseTelegramSlashCommand(text: string): ParsedSlashCommand | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("/")) return null;

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return null;

  const match = SLASH_TOKEN_REGEX.exec(tokens[0]);
  if (!match) return null;

  return {
    command: match[1].toLowerCase(),
    args: tokens.slice(1),
  };
}

export function isValidCalendarDate(dateStr: string): boolean {
  if (!ISO_DATE_REGEX.test(dateStr)) return false;
  const [y, m, d] = dateStr.split("-").map(Number);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export type LaporanArgsParseResult =
  | { ok: true; dateStr?: string; sensorId?: string }
  | { ok: false; error: string };

export function parseLaporanArgs(args: string[]): LaporanArgsParseResult {
  let dateStr: string | undefined;
  let sensorId: string | undefined;

  for (const rawArg of args.slice(0, 3)) {
    const arg = rawArg.trim();
    if (!arg) continue;

    if (ISO_DATE_REGEX.test(arg)) {
      if (!isValidCalendarDate(arg)) {
        return {
          ok: false,
          error: `Tanggal <code>${escapeTelegramHtml(arg)}</code> tidak valid pada kalender. Gunakan format <code>YYYY-MM-DD</code> (contoh: <code>/laporan 2026-12-22</code>).`,
        };
      }
      if (dateStr) {
        return {
          ok: false,
          error: "Cukup sertakan satu tanggal saja. Contoh: <code>/laporan 2026-12-22 id-05</code>.",
        };
      }
      dateStr = arg;
      continue;
    }

    if (DATE_LIKE_REGEX.test(arg)) {
      return {
        ok: false,
        error: `Format tanggal <code>${escapeTelegramHtml(arg)}</code> tidak dikenali. Gunakan format <code>YYYY-MM-DD</code> (contoh: <code>/laporan 2026-12-22</code>).`,
      };
    }

    if (!sensorId) {
      sensorId = arg;
    }
  }

  return { ok: true, dateStr, sensorId };
}

function formatWibDateTime(input: Date | number): string {
  const d = typeof input === "number" ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) return "-";
  return `${new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZone: "Asia/Jakarta",
  }).format(d)} WIB`;
}

function formatWibShort(tsMs: number | null): string {
  if (tsMs === null || !Number.isFinite(tsMs)) return "Belum ada data";
  const d = new Date(tsMs);
  if (Number.isNaN(d.getTime())) return "Belum ada data";
  return `${new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Jakarta",
  }).format(d)} WIB`;
}

function fmtOpt(val: number | null | undefined, digits = 1, unit = ""): string {
  if (typeof val !== "number" || !Number.isFinite(val)) return "—";
  return `${val.toFixed(digits)}${unit}`;
}

function resolvePhysicalStation(
  requestedId: string | undefined,
  defaultSensorId: string,
  stations: TelegramDailyStationOption[]
): { station: TelegramDailyStationOption | null; rejectedId: string | null } {
  const targetRaw = (requestedId || defaultSensorId || "id-05").trim();
  if (!targetRaw || isReanalysisNode(targetRaw)) {
    return { station: null, rejectedId: targetRaw || "unknown" };
  }

  const lower = targetRaw.toLowerCase();
  const matched = stations.find((st) => st.id.toLowerCase() === lower) ?? null;
  if (matched) {
    return { station: matched, rejectedId: null };
  }

  // Fallback if Firestore devices collection is temporarily empty but default sensor is requested
  if (!requestedId && stations.length === 0) {
    return {
      station: { id: targetRaw, name: targetRaw.toUpperCase(), location: "" },
      rejectedId: null,
    };
  }

  return { station: null, rejectedId: targetRaw };
}

function buildHelpHtml(defaultSensorId: string): string {
  const safeDefault = escapeTelegramHtml(defaultSensorId);
  return [
    "<b>Bot Informasi Cuaca Meteo Sense</b>",
    "Silakan gunakan perintah berikut untuk meminta data stasiun AWS secara langsung:",
    "",
    "• <code>/cuaca</code> atau <code>/cuaca [sensorId]</code>",
    `  Observasi cuaca terkini (default: <code>${safeDefault}</code>).`,
    "• <code>/laporan</code> atau <code>/laporan [YYYY-MM-DD] [sensorId]</code>",
    "  Kirim poster PNG Laporan Cuaca Harian (default: kemarin).",
    "• <code>/stasiun</code>",
    "  Daftar stasiun AWS aktif beserta waktu observasi terakhir.",
    "• <code>/ping</code>",
    "  Cek status aktif bot dan waktu server (WIB).",
    "• <code>/bantuan</code>",
    "  Tampilkan panduan perintah ini.",
    "",
    "<b>Contoh Penggunaan:</b>",
    `<code>/cuaca ${safeDefault}</code>`,
    "<code>/laporan</code>",
    `<code>/laporan 2026-12-22 ${safeDefault}</code>`,
  ].join("\n");
}

function buildConciseLaporanPhotoCaption(params: {
  dateDisplay: string;
  sensorName: string;
  sensorId: string;
  observationMode: "utc" | "calendar";
  temperatureAvg: number | null;
  temperatureMin: number | null;
  temperatureMax: number | null;
  rainfallTot: number;
  rainfallCategory: string;
}): string {
  const windowLabel =
    params.observationMode === "utc"
      ? "00:00 – 24:00 UTC (07:00 – 07:00 WIB +1)"
      : "00:00 – 23:59 WIB (Kalender Lokal)";
  const rainText = `${params.rainfallTot.toFixed(1)} mm (${
    params.rainfallTot <= 0 ? "Tidak ada hujan" : params.rainfallCategory
  })`;

  return [
    `<b>LAPORAN CUACA HARIAN (${escapeTelegramHtml(params.dateDisplay.toUpperCase())})</b>`,
    `Stasiun: <b>${escapeTelegramHtml(params.sensorName)}</b> (<code>${escapeTelegramHtml(params.sensorId)}</code>)`,
    `Periode: ${windowLabel}`,
    `Suhu Rata-Rata: <b>${fmtOpt(params.temperatureAvg, 1, "°C")}</b> (Min ${fmtOpt(params.temperatureMin, 1, "°C")} / Maks ${fmtOpt(params.temperatureMax, 1, "°C")})`,
    `Total Curah Hujan: <b>${escapeTelegramHtml(rainText)}</b>`,
    "",
    "<i>Sumber: Jaringan AWS Meteo Sense</i>",
  ].join("\n");
}

async function handlePingCommand(ctx: TelegramCommandContext): Promise<void> {
  await sendTelegramTextMessage({
    chatId: ctx.chatId,
    text: `<b>Pong!</b> Bot Meteo Sense aktif.\nWaktu server: <code>${escapeTelegramHtml(formatWibDateTime(new Date()))}</code>`,
    parseMode: "HTML",
    messageThreadId: ctx.threadId,
    replyToMessageId: ctx.messageId,
  });
}

async function handleHelpCommand(ctx: TelegramCommandContext): Promise<void> {
  let defaultSensorId = "id-05";
  try {
    const { config } = await getDailyReportState();
    defaultSensorId = config.sensorId || "id-05";
  } catch {
    // Keep fallback id-05
  }

  await sendTelegramTextMessage({
    chatId: ctx.chatId,
    text: buildHelpHtml(defaultSensorId),
    parseMode: "HTML",
    messageThreadId: ctx.threadId,
    replyToMessageId: ctx.messageId,
  });
}

async function handleStasiunCommand(ctx: TelegramCommandContext): Promise<void> {
  await sendTelegramChatAction(ctx.chatId, "typing", ctx.threadId);

  const [stateRes, stations] = await Promise.all([
    getDailyReportState().catch(() => null),
    listPhysicalStationsForTelegram().catch(() => []),
  ]);

  if (stations.length === 0) {
    await sendTelegramTextMessage({
      chatId: ctx.chatId,
      text: "Daftar stasiun AWS belum tersedia saat ini. Silakan coba beberapa saat lagi.",
      parseMode: "plain",
      messageThreadId: ctx.threadId,
      replyToMessageId: ctx.messageId,
    });
    return;
  }

  const defaultSensorId = stateRes?.config.sensorId || "id-05";
  const snapshotResults = await Promise.allSettled(
    stations.map((st) => fetchRtdbLatestSnapshotRest(st.id, false))
  );

  const lines: string[] = ["<b>Daftar Stasiun AWS Meteo Sense</b>", ""];

  stations.forEach((st, idx) => {
    const settled = snapshotResults[idx];
    const snap: LatestSensorSnapshot | null =
      settled.status === "fulfilled" ? settled.value : null;
    const isOnline = snap?.TelemetryStatus === "online";
    const statusLabel = isOnline ? "Aktif" : "Offline";
    const lastSeen = formatWibShort(snap?.lastUpdate ?? null);
    const defaultTag = st.id.toLowerCase() === defaultSensorId.toLowerCase() ? " <i>(default)</i>" : "";
    const locLine = st.location ? ` · ${escapeTelegramHtml(st.location)}` : "";

    lines.push(
      `• <code>${escapeTelegramHtml(st.id)}</code> — <b>${escapeTelegramHtml(st.name)}</b>${defaultTag}`
    );
    lines.push(`  Status: ${statusLabel} · Update: ${escapeTelegramHtml(lastSeen)}${locLine}`);
  });

  lines.push("");
  lines.push("Gunakan <code>/cuaca [sensorId]</code> atau <code>/laporan [YYYY-MM-DD] [sensorId]</code>.");

  await sendTelegramTextMessage({
    chatId: ctx.chatId,
    text: lines.join("\n"),
    parseMode: "HTML",
    messageThreadId: ctx.threadId,
    replyToMessageId: ctx.messageId,
  });
}

async function handleCuacaCommand(ctx: TelegramCommandContext): Promise<void> {
  await sendTelegramChatAction(ctx.chatId, "typing", ctx.threadId);

  const [stateRes, stations] = await Promise.all([
    getDailyReportState().catch(() => null),
    listPhysicalStationsForTelegram().catch(() => []),
  ]);

  const defaultSensorId = stateRes?.config.sensorId || "id-05";
  const useCalibration = stateRes?.config.useCalibration ?? true;
  const requestedId = ctx.args[0]?.trim();

  const { station, rejectedId } = resolvePhysicalStation(
    requestedId,
    defaultSensorId,
    stations
  );

  if (!station) {
    await sendTelegramTextMessage({
      chatId: ctx.chatId,
      text: [
        `Stasiun <code>${escapeTelegramHtml(rejectedId || "-")}</code> tidak ditemukan atau tidak tersedia untuk observasi AWS.`,
        "Ketik <code>/stasiun</code> untuk melihat daftar ID stasiun yang tersedia.",
      ].join("\n"),
      parseMode: "HTML",
      messageThreadId: ctx.threadId,
      replyToMessageId: ctx.messageId,
    });
    return;
  }

  const snapshot = await fetchRtdbLatestSnapshotRest(station.id, useCalibration);
  if (!snapshot.latest || snapshot.lastUpdate === null) {
    await sendTelegramTextMessage({
      chatId: ctx.chatId,
      text: `Data observasi terbaru untuk stasiun <b>${escapeTelegramHtml(station.name)}</b> (<code>${escapeTelegramHtml(station.id)}</code>) belum tersedia saat ini.`,
      parseMode: "HTML",
      messageThreadId: ctx.threadId,
      replyToMessageId: ctx.messageId,
    });
    return;
  }

  const d = snapshot.latest;
  const statusText = snapshot.TelemetryStatus === "online" ? "Aktif" : "Offline (> 3 menit)";
  const rainRateText =
    typeof d.rainrate === "number" && Number.isFinite(d.rainrate)
      ? ` (laju ${d.rainrate.toFixed(1)} mm/jam)`
      : "";

  const lines: string[] = [
    `<b>OBSERVASI CUACA TERKINI</b>`,
    `Stasiun: <b>${escapeTelegramHtml(station.name)}</b> (<code>${escapeTelegramHtml(station.id)}</code>)`,
    ...(station.location ? [`Lokasi: ${escapeTelegramHtml(station.location)}`] : []),
    `Waktu: <code>${escapeTelegramHtml(formatWibDateTime(snapshot.lastUpdate))}</code>`,
    `Status Sensor: ${statusText}`,
    "",
    `Suhu Udara: <b>${fmtOpt(d.temperature, 1, "°C")}</b>`,
    `Kelembapan: <b>${fmtOpt(d.humidity, 0, "%")}</b>`,
    `Tekanan Udara: <b>${fmtOpt(d.pressure, 1, " hPa")}</b>`,
    `Curah Hujan: <b>${fmtOpt(d.rainfall, 1, " mm")}</b>${rainRateText}`,
  ];

  if (typeof d.dew === "number" && Number.isFinite(d.dew)) {
    lines.push(`Titik Embun: <b>${d.dew.toFixed(1)}°C</b>`);
  }
  if (typeof d.windSpeed === "number" && Number.isFinite(d.windSpeed)) {
    const dirPart =
      typeof d.windDirection === "number" && Number.isFinite(d.windDirection)
        ? ` (${Math.round(d.windDirection)}°)`
        : "";
    lines.push(`Kecepatan Angin: <b>${d.windSpeed.toFixed(1)} m/s</b>${dirPart}`);
  }

  lines.push("");
  lines.push("<i>Sumber: Jaringan AWS Meteo Sense</i>");

  await sendTelegramTextMessage({
    chatId: ctx.chatId,
    text: lines.join("\n"),
    parseMode: "HTML",
    messageThreadId: ctx.threadId,
    replyToMessageId: ctx.messageId,
  });
}

async function handleLaporanCommand(ctx: TelegramCommandContext): Promise<void> {
  const parsedArgs = parseLaporanArgs(ctx.args);
  if (!parsedArgs.ok) {
    await sendTelegramTextMessage({
      chatId: ctx.chatId,
      text: parsedArgs.error,
      parseMode: "HTML",
      messageThreadId: ctx.threadId,
      replyToMessageId: ctx.messageId,
    });
    return;
  }

  if (parsedArgs.dateStr) {
    const todayWib = getTodayWibDateStr();
    if (parsedArgs.dateStr > todayWib) {
      await sendTelegramTextMessage({
        chatId: ctx.chatId,
        text: `Tanggal <code>${escapeTelegramHtml(parsedArgs.dateStr)}</code> berada di masa depan. Pilih tanggal maksimal hari ini (<code>${escapeTelegramHtml(todayWib)}</code>) atau sebelumnya.`,
        parseMode: "HTML",
        messageThreadId: ctx.threadId,
        replyToMessageId: ctx.messageId,
      });
      return;
    }
  }

  await sendTelegramChatAction(ctx.chatId, "upload_photo", ctx.threadId);

  const [stateRes, stations] = await Promise.all([
    getDailyReportState().catch(() => null),
    listPhysicalStationsForTelegram().catch(() => []),
  ]);

  const config = stateRes?.config;
  const defaultSensorId = config?.sensorId || "id-05";
  const observationMode = config?.observationMode || "utc";
  const useCalibration = config?.useCalibration ?? true;

  const { station, rejectedId } = resolvePhysicalStation(
    parsedArgs.sensorId,
    defaultSensorId,
    stations
  );

  if (!station) {
    await sendTelegramTextMessage({
      chatId: ctx.chatId,
      text: [
        `Stasiun <code>${escapeTelegramHtml(rejectedId || "-")}</code> tidak ditemukan atau tidak tersedia untuk Laporan Harian AWS.`,
        "Ketik <code>/stasiun</code> untuk melihat daftar ID stasiun yang tersedia.",
      ].join("\n"),
      parseMode: "HTML",
      messageThreadId: ctx.threadId,
      replyToMessageId: ctx.messageId,
    });
    return;
  }

  const artifact = await buildDailyTelegramReport({
    sensorId: station.id,
    dateStr: parsedArgs.dateStr,
    observationMode,
    useCalibration,
    includeForecast: false,
    forecastAdm4: config?.forecastAdm4 || "33.05.05.2009",
  });

  if (!artifact.hasData || !artifact.pngBuffer || !artifact.stats) {
    await sendTelegramTextMessage({
      chatId: ctx.chatId,
      text: `Data observasi untuk stasiun <b>${escapeTelegramHtml(artifact.sensorName)}</b> (<code>${escapeTelegramHtml(artifact.sensorId)}</code>) pada tanggal <b>${escapeTelegramHtml(artifact.dateDisplay)}</b> belum tersedia atau kosong.`,
      parseMode: "HTML",
      messageThreadId: ctx.threadId,
      replyToMessageId: ctx.messageId,
    });
    return;
  }

  const caption = buildConciseLaporanPhotoCaption({
    dateDisplay: artifact.dateDisplay,
    sensorName: artifact.sensorName,
    sensorId: artifact.sensorId,
    observationMode: artifact.observationMode,
    temperatureAvg: artifact.stats.temperatureAvg,
    temperatureMin: artifact.stats.temperatureMin,
    temperatureMax: artifact.stats.temperatureMax,
    rainfallTot: artifact.stats.rainfallTot,
    rainfallCategory: artifact.stats.rainfallCategory,
  });

  const sendRes = await sendTelegramPhoto({
    chatId: ctx.chatId,
    photoBuffer: artifact.pngBuffer,
    filename: artifact.filename,
    caption,
    parseMode: "HTML",
    messageThreadId: ctx.threadId,
    replyToMessageId: ctx.messageId,
    timeoutMs: 18_000,
  });

  if (!sendRes.ok) {
    console.error("[telegramCommandHandler] sendPhoto failed:", sendRes.code);
    await sendTelegramTextMessage({
      chatId: ctx.chatId,
      text: "Poster laporan harian berhasil disusun, namun gagal dikirim ke Telegram. Silakan coba beberapa saat lagi.",
      parseMode: "plain",
      messageThreadId: ctx.threadId,
      replyToMessageId: ctx.messageId,
    });
  }
}

export async function handleTelegramWebhookCommand(
  ctx: TelegramCommandContext
): Promise<void> {
  assertServerSide();

  const { botToken } = getTelegramEnvConfig();
  if (!botToken) {
    console.warn("[telegramCommandHandler] Command received but TELEGRAM_BOT_TOKEN is unset.");
    return;
  }

  if (!isTelegramChatAllowed(ctx.chatId)) {
    await sendTelegramTextMessage({
      chatId: ctx.chatId,
      text: "Akses dibatasi. Chat ini tidak terdaftar untuk menggunakan perintah bot Meteo Sense.",
      parseMode: "plain",
      messageThreadId: ctx.threadId,
      replyToMessageId: ctx.messageId,
    });
    return;
  }

  try {
    switch (ctx.command) {
      case "start":
      case "bantuan":
      case "help":
        await handleHelpCommand(ctx);
        return;
      case "ping":
        await handlePingCommand(ctx);
        return;
      case "stasiun":
        await handleStasiunCommand(ctx);
        return;
      case "cuaca":
        await handleCuacaCommand(ctx);
        return;
      case "laporan":
        await handleLaporanCommand(ctx);
        return;
      default:
        // Ignore unknown slash commands quietly so other bots in shared groups are not disturbed
        return;
    }
  } catch (err) {
    const safeMsg = redactTelegramToken(
      err instanceof Error ? err.message : String(err),
      botToken
    );
    console.error(`[telegramCommandHandler] Error handling /${ctx.command}:`, safeMsg);

    await sendTelegramTextMessage({
      chatId: ctx.chatId,
      text: "Maaf, terjadi kendala saat memproses permintaan Anda. Silakan coba kembali beberapa saat lagi.",
      parseMode: "plain",
      messageThreadId: ctx.threadId,
      replyToMessageId: ctx.messageId,
    }).catch(() => undefined);
  }
}
