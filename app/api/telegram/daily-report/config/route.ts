// app/api/telegram/daily-report/config/route.ts
// Admin-protected GET/PUT configuration endpoint for automated 07:05 WIB Telegram daily weather report.

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminAuth } from "@/lib/server/requireAdminAuth";
import { isReanalysisNode } from "@/lib/nodeRole";
import { getTelegramConfigPresence, parsePositiveInt } from "@/lib/server/telegramBot";
import {
  getDailyReportState,
  listPhysicalStationsForTelegram,
  saveDailyReportConfig,
} from "@/lib/server/telegramDailyConfigStore";
import type { TelegramDailyReportConfigResponse } from "@/lib/telegramTypes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CHAT_ID_PATTERN = /^(-?\d+|@[A-Za-z0-9_]{5,})$/;
const ADM4_PATTERN = /^\d{2}(?:\.\d{2}){2}\.\d{4}$/;

const updateConfigSchema = z.object({
  enabled: z.boolean().optional(),
  sensorId: z.string().trim().min(1, "ID stasiun wajib dipilih.").max(64).optional(),
  observationMode: z.enum(["utc", "calendar"]).optional(),
  includeForecast: z.boolean().optional(),
  forecastAdm4: z
    .string()
    .trim()
    .refine((v) => v === "" || ADM4_PATTERN.test(v), {
      message: "Format kode ADM4 tidak valid (contoh: 33.05.05.2009).",
    })
    .optional(),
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

export async function GET(request: Request) {
  const authResult = await requireAdminAuth(request, {
    forbiddenMessage:
      "Akses ditolak: hanya Administrator yang dapat melihat pengaturan laporan harian Telegram.",
  });
  if (!authResult.ok) return authResult.response;

  try {
    const [state, stations] = await Promise.all([
      getDailyReportState(),
      listPhysicalStationsForTelegram(),
    ]);
    const presence = getTelegramConfigPresence();

    const payload: TelegramDailyReportConfigResponse = {
      ok: true,
      config: state.config,
      status: state.status,
      cronSecretConfigured: Boolean(presence.cronSecret),
      stations,
    };
    return NextResponse.json(payload);
  } catch (err) {
    console.error("[GET /api/telegram/daily-report/config] Error:", err);
    return NextResponse.json(
      {
        ok: false,
        error: "Gagal memuat konfigurasi laporan harian Telegram.",
        code: "config_load_failed",
      },
      { status: 500 }
    );
  }
}

export async function PUT(request: Request) {
  const authResult = await requireAdminAuth(request, {
    forbiddenMessage:
      "Akses ditolak: hanya Administrator yang dapat mengubah pengaturan laporan harian Telegram.",
  });
  if (!authResult.ok) return authResult.response;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Payload JSON tidak valid.", code: "invalid_json" },
      { status: 400 }
    );
  }

  const parsed = updateConfigSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        error: parsed.error.issues[0]?.message || "Konfigurasi tidak valid.",
        code: "validation_error",
      },
      { status: 400 }
    );
  }

  if (parsed.data.sensorId && isReanalysisNode(parsed.data.sensorId)) {
    return NextResponse.json(
      {
        ok: false,
        error: "Node reanalisis (id-11) tidak dapat digunakan untuk Laporan Harian AWS.",
        code: "invalid_sensor",
      },
      { status: 400 }
    );
  }

  let parsedThreadId: number | null | undefined = undefined;
  if (parsed.data.targetThreadId !== undefined) {
    if (
      parsed.data.targetThreadId === null ||
      (typeof parsed.data.targetThreadId === "string" &&
        parsed.data.targetThreadId.trim() === "")
    ) {
      parsedThreadId = null;
    } else {
      const n = parsePositiveInt(parsed.data.targetThreadId);
      if (n === null) {
        return NextResponse.json(
          {
            ok: false,
            error: "Topic / Thread ID harus berupa angka bulat positif.",
            code: "invalid_thread_id",
          },
          { status: 400 }
        );
      }
      parsedThreadId = n;
    }
  }

  try {
    const updated = await saveDailyReportConfig(
      {
        ...(parsed.data.enabled !== undefined ? { enabled: parsed.data.enabled } : {}),
        ...(parsed.data.sensorId !== undefined ? { sensorId: parsed.data.sensorId } : {}),
        ...(parsed.data.observationMode !== undefined
          ? { observationMode: parsed.data.observationMode }
          : {}),
        ...(parsed.data.includeForecast !== undefined
          ? { includeForecast: parsed.data.includeForecast }
          : {}),
        ...(parsed.data.forecastAdm4 !== undefined && parsed.data.forecastAdm4 !== ""
          ? { forecastAdm4: parsed.data.forecastAdm4 }
          : {}),
        ...(parsed.data.useCalibration !== undefined
          ? { useCalibration: parsed.data.useCalibration }
          : {}),
        ...(parsed.data.targetChatId !== undefined
          ? { targetChatId: parsed.data.targetChatId }
          : {}),
        ...(parsedThreadId !== undefined ? { targetThreadId: parsedThreadId } : {}),
      },
      authResult.admin.email || authResult.admin.uid
    );

    const stations = await listPhysicalStationsForTelegram();
    const presence = getTelegramConfigPresence();

    const payload: TelegramDailyReportConfigResponse = {
      ok: true,
      config: updated.config,
      status: updated.status,
      cronSecretConfigured: Boolean(presence.cronSecret),
      stations,
    };

    return NextResponse.json(payload);
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Gagal menyimpan konfigurasi laporan harian.";
    return NextResponse.json(
      { ok: false, error: msg, code: "config_save_failed" },
      { status: 500 }
    );
  }
}
