// app/api/telegram/daily-report/route.ts
// Dual-auth endpoint for 07:05 WIB automated Telegram daily weather infographic report (cron-job.org & Admin UI).

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminAuth } from "@/lib/server/requireAdminAuth";
import { isReanalysisNode } from "@/lib/nodeRole";
import {
  getTelegramEnvConfig,
  parsePositiveInt,
  sendTelegramPhoto,
  verifyTelegramCronSecret,
} from "@/lib/server/telegramBot";
import {
  getDailyReportState,
  recordDailyReportRun,
} from "@/lib/server/telegramDailyConfigStore";
import {
  buildDailyTelegramReport,
  getTodayWibDateStr,
} from "@/lib/server/telegramDailyReportBuilder";
import type { TelegramDailyReportRunResponse } from "@/lib/telegramTypes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const CHAT_ID_PATTERN = /^(-?\d+|@[A-Za-z0-9_]{5,})$/;

const runBodySchema = z.object({
  dryRun: z.boolean().optional().default(false),
  force: z.boolean().optional().default(false),
  date: z
    .string()
    .trim()
    .refine((v) => v === "" || DATE_PATTERN.test(v), {
      message: "Format tanggal harus YYYY-MM-DD.",
    })
    .optional(),
  sensorId: z.string().trim().max(64).optional(),
  observationMode: z.enum(["utc", "calendar"]).optional(),
  includeForecast: z.boolean().optional(),
  useCalibration: z.boolean().optional(),
  targetChatId: z
    .string()
    .trim()
    .max(128)
    .refine((v) => v === "" || CHAT_ID_PATTERN.test(v), {
      message: "Format Override Chat ID tidak valid.",
    })
    .optional(),
  targetThreadId: z.union([z.number(), z.string(), z.null()]).optional(),
});

async function executeDailyReport(
  request: Request,
  mode: "cron" | "admin",
  bodyOverrides: z.infer<typeof runBodySchema>
) {
  const { config, status } = await getDailyReportState();
  const todayWib = getTodayWibDateStr();
  const dryRun = mode === "admin" && bodyOverrides.dryRun === true;
  const force = mode === "admin" && bodyOverrides.force === true;

  const effectiveSensorId =
    (mode === "admin" && bodyOverrides.sensorId?.trim()) || config.sensorId || "id-05";

  if (isReanalysisNode(effectiveSensorId)) {
    return NextResponse.json(
      {
        ok: false,
        error: "Node reanalisis (id-11) tidak dapat digunakan untuk Laporan Harian AWS.",
        code: "invalid_sensor",
      },
      { status: 400 }
    );
  }

  const effectiveObservationMode =
    (mode === "admin" && bodyOverrides.observationMode) || config.observationMode;
  const effectiveIncludeForecast =
    mode === "admin" && bodyOverrides.includeForecast !== undefined
      ? bodyOverrides.includeForecast
      : config.includeForecast;
  const effectiveUseCalibration =
    mode === "admin" && bodyOverrides.useCalibration !== undefined
      ? bodyOverrides.useCalibration
      : config.useCalibration;
  const effectiveDateStr =
    mode === "admin" && bodyOverrides.date ? bodyOverrides.date : undefined;

  // Cron-only guards: enabled flag & daily idempotency guard
  if (mode === "cron" && !config.enabled) {
    await recordDailyReportRun({
      lastRunAt: new Date().toISOString(),
      lastStatus: "skipped",
      lastSensorId: effectiveSensorId,
      lastError: "Pengiriman otomatis sedang dinonaktifkan.",
    }).catch(() => undefined);

    return NextResponse.json(
      {
        ok: true,
        dryRun: false,
        skipped: true,
        reason: "disabled",
        reportDate: effectiveDateStr || todayWib,
        sensorId: effectiveSensorId,
        sensorName: effectiveSensorId.toUpperCase(),
        observationMode: effectiveObservationMode,
      } satisfies TelegramDailyReportRunResponse,
      { status: 200 }
    );
  }

  if (mode === "cron" && !force && status.lastSentDateWib === todayWib) {
    return NextResponse.json(
      {
        ok: true,
        dryRun: false,
        skipped: true,
        reason: "already_sent_today",
        reportDate: status.lastReportDate || todayWib,
        sensorId: effectiveSensorId,
        sensorName: effectiveSensorId.toUpperCase(),
        observationMode: effectiveObservationMode,
        messageId: status.lastMessageId,
      } satisfies TelegramDailyReportRunResponse,
      { status: 200 }
    );
  }

  // Build data + render 1080x1350 PNG infographic
  let artifact;
  try {
    artifact = await buildDailyTelegramReport({
      sensorId: effectiveSensorId,
      dateStr: effectiveDateStr,
      observationMode: effectiveObservationMode,
      useCalibration: effectiveUseCalibration,
      includeForecast: effectiveIncludeForecast,
      forecastAdm4: config.forecastAdm4,
    });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Gagal menyusun gambar infografis laporan harian.";
    console.error("[/api/telegram/daily-report] Build failed:", msg);
    if (!dryRun) {
      await recordDailyReportRun({
        lastRunAt: new Date().toISOString(),
        lastStatus: "failed",
        lastSensorId: effectiveSensorId,
        lastError: msg,
      }).catch(() => undefined);
    }
    return NextResponse.json(
      { ok: false, error: msg, code: "report_build_failed" },
      { status: 500 }
    );
  }

  if (!artifact.hasData || !artifact.pngBuffer) {
    if (!dryRun) {
      await recordDailyReportRun({
        lastRunAt: new Date().toISOString(),
        lastStatus: "skipped",
        lastReportDate: artifact.reportDate,
        lastSensorId: artifact.sensorId,
        lastError: `Tidak ada data sensor ${artifact.sensorId} untuk tanggal ${artifact.reportDate}.`,
      }).catch(() => undefined);
    }

    // Return HTTP 200 for cron so cron-job.org does not disable the job; 404 for manual admin preview/send
    if (mode === "cron") {
      return NextResponse.json(
        {
          ok: true,
          dryRun: false,
          skipped: true,
          reason: "no_data",
          reportDate: artifact.reportDate,
          sensorId: artifact.sensorId,
          sensorName: artifact.sensorName,
          observationMode: artifact.observationMode,
          stats: null,
        } satisfies TelegramDailyReportRunResponse,
        { status: 200 }
      );
    }

    return NextResponse.json(
      {
        ok: false,
        error: `Tidak ditemukan data observasi untuk stasiun ${artifact.sensorName} (${artifact.sensorId}) pada tanggal ${artifact.reportDate}.`,
        code: "no_data",
      },
      { status: 404 }
    );
  }

  // Dry-Run Preview Mode (Admin UI): return PNG Data URL + caption without sending to Telegram
  if (dryRun) {
    const imageDataUrl = `data:image/png;base64,${artifact.pngBuffer.toString("base64")}`;
    return NextResponse.json({
      ok: true,
      dryRun: true,
      reportDate: artifact.reportDate,
      sensorId: artifact.sensorId,
      sensorName: artifact.sensorName,
      observationMode: artifact.observationMode,
      caption: artifact.caption,
      imageDataUrl,
      imageByteLength: artifact.pngBuffer.byteLength,
      stats: artifact.stats,
    } satisfies TelegramDailyReportRunResponse);
  }

  // Resolve target chatId & threadId
  const envConfig = getTelegramEnvConfig();
  if (!envConfig.botToken) {
    return NextResponse.json(
      {
        ok: false,
        error: "TELEGRAM_BOT_TOKEN belum dikonfigurasi di server.",
        code: "missing_bot_token",
      },
      { status: 503 }
    );
  }

  const requestedChatId =
    (mode === "admin" && bodyOverrides.targetChatId?.trim()) || config.targetChatId || "";
  const targetChatId = requestedChatId || envConfig.chatId;

  if (!targetChatId) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Chat ID tujuan belum tersedia. Isi Override Chat ID atau konfigurasi TELEGRAM_CHAT_ID di server.",
        code: "missing_chat_id",
      },
      { status: 400 }
    );
  }

  let targetThreadId: number | null = config.targetThreadId ?? envConfig.threadId;
  if (mode === "admin" && bodyOverrides.targetThreadId !== undefined) {
    if (
      bodyOverrides.targetThreadId === null ||
      (typeof bodyOverrides.targetThreadId === "string" &&
        bodyOverrides.targetThreadId.trim() === "")
    ) {
      targetThreadId = envConfig.threadId;
    } else {
      const parsedThread = parsePositiveInt(bodyOverrides.targetThreadId);
      if (parsedThread === null) {
        return NextResponse.json(
          {
            ok: false,
            error: "Topic / Thread ID harus berupa angka bulat positif.",
            code: "invalid_thread_id",
          },
          { status: 400 }
        );
      }
      targetThreadId = parsedThread;
    }
  }

  const sendRes = await sendTelegramPhoto({
    chatId: targetChatId,
    photoBuffer: artifact.pngBuffer,
    filename: artifact.filename,
    caption: artifact.caption,
    parseMode: "HTML",
    messageThreadId: targetThreadId,
    timeoutMs: 15_000,
  });

  const nowIso = new Date().toISOString();

  if (!sendRes.ok) {
    await recordDailyReportRun({
      lastRunAt: nowIso,
      lastStatus: "failed",
      lastReportDate: artifact.reportDate,
      lastSensorId: artifact.sensorId,
      lastError: sendRes.error,
    }).catch(() => undefined);

    return NextResponse.json(
      {
        ok: false,
        error: sendRes.error,
        code: sendRes.code,
        ...(sendRes.telegramErrorCode
          ? { telegramErrorCode: sendRes.telegramErrorCode }
          : {}),
      },
      { status: sendRes.status }
    );
  }

  await recordDailyReportRun({
    lastSentDateWib: todayWib,
    lastReportDate: artifact.reportDate,
    lastRunAt: nowIso,
    lastStatus: "sent",
    lastMessageId: sendRes.result.message_id,
    lastSensorId: artifact.sensorId,
    lastError: null,
  }).catch(() => undefined);

  return NextResponse.json({
    ok: true,
    dryRun: false,
    reportDate: artifact.reportDate,
    sensorId: artifact.sensorId,
    sensorName: artifact.sensorName,
    observationMode: artifact.observationMode,
    caption: artifact.caption,
    imageByteLength: artifact.pngBuffer.byteLength,
    stats: artifact.stats,
    messageId: sendRes.result.message_id,
    chatIdUsed: String(sendRes.result.chat?.id ?? targetChatId),
    messageThreadIdUsed: sendRes.result.message_thread_id ?? targetThreadId,
    sentAt: nowIso,
  } satisfies TelegramDailyReportRunResponse);
}

/**
 * GET /api/telegram/daily-report — Cron trigger endpoint (cron-job.org GET + Bearer TELEGRAM_CRON_SECRET).
 */
export async function GET(request: Request) {
  const cronCheck = verifyTelegramCronSecret(request.headers.get("authorization"));
  if (!cronCheck.ok) {
    return NextResponse.json(
      { ok: false, error: cronCheck.error, code: cronCheck.code },
      { status: cronCheck.status }
    );
  }

  return executeDailyReport(request, "cron", { dryRun: false, force: false });
}

/**
 * POST /api/telegram/daily-report — Supports both Cron (Bearer TELEGRAM_CRON_SECRET)
 * and Admin UI manual preview/send (Bearer Firebase ID Token).
 */
export async function POST(request: Request) {
  const cronCheck = verifyTelegramCronSecret(request.headers.get("authorization"));
  const mode: "cron" | "admin" = cronCheck.ok ? "cron" : "admin";

  if (mode === "admin") {
    const authResult = await requireAdminAuth(request, {
      forbiddenMessage:
        "Akses ditolak: hanya Administrator yang dapat mempratinjau atau mengirim laporan harian Telegram.",
    });
    if (!authResult.ok) return authResult.response;
  }

  let parsedBody: z.infer<typeof runBodySchema> = { dryRun: false, force: false };
  const contentType = request.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    try {
      const raw = await request.json();
      if (raw && typeof raw === "object") {
        const parsed = runBodySchema.safeParse(raw);
        if (!parsed.success) {
          return NextResponse.json(
            {
              ok: false,
              error: parsed.error.issues[0]?.message || "Parameter permintaan tidak valid.",
              code: "validation_error",
            },
            { status: 400 }
          );
        }
        parsedBody = parsed.data;
      }
    } catch {
      if (mode === "admin") {
        return NextResponse.json(
          { ok: false, error: "Payload JSON tidak valid.", code: "invalid_json" },
          { status: 400 }
        );
      }
    }
  }

  return executeDailyReport(request, mode, parsedBody);
}
