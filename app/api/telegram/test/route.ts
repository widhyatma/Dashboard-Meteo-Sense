// app/api/telegram/test/route.ts
// Admin-protected endpoint to send a test message through Telegram Bot API.

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminAuth } from "@/lib/server/requireAdminAuth";
import {
  callTelegramBotApi,
  getTelegramEnvConfig,
  parsePositiveInt,
  type TelegramSendMessageResult,
} from "@/lib/server/telegramBot";
import type { TelegramTestSuccessResponse } from "@/lib/telegramTypes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CHAT_ID_PATTERN = /^(-?\d+|@[A-Za-z0-9_]{5,})$/;

const telegramTestSchema = z.object({
  message: z
    .string("Pesan uji wajib diisi.")
    .trim()
    .min(1, "Pesan uji tidak boleh kosong.")
    .max(4096, "Pesan uji maksimal 4096 karakter (batas Telegram)."),
  parseMode: z.enum(["plain", "HTML"]).optional().default("plain"),
  chatId: z.string().trim().max(128, "Format Chat ID terlalu panjang.").optional(),
  messageThreadId: z.union([z.number(), z.string(), z.null()]).optional(),
});

export async function POST(request: Request) {
  const authResult = await requireAdminAuth(request, {
    forbiddenMessage:
      "Akses ditolak: hanya Administrator yang dapat mengirim pesan uji Telegram.",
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

  const parsed = telegramTestSchema.safeParse(rawBody);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message || "Parameter uji kirim tidak valid.";
    return NextResponse.json(
      { ok: false, error: firstIssue, code: "validation_error" },
      { status: 400 }
    );
  }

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

  const requestedChatId = parsed.data.chatId?.trim() || "";
  if (requestedChatId && !CHAT_ID_PATTERN.test(requestedChatId)) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Format Override Chat ID tidak valid. Gunakan ID numerik (mis. 123456789 atau -1001234567890) atau @username channel.",
        code: "invalid_chat_id",
      },
      { status: 400 }
    );
  }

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

  let targetThreadId: number | null = envConfig.threadId;
  const rawThread = parsed.data.messageThreadId;
  const hasExplicitThread =
    rawThread !== undefined &&
    rawThread !== null &&
    !(typeof rawThread === "string" && rawThread.trim() === "");

  if (hasExplicitThread) {
    const parsedThread = parsePositiveInt(rawThread);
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

  const payload: Record<string, unknown> = {
    chat_id: targetChatId,
    text: parsed.data.message,
  };

  if (parsed.data.parseMode === "HTML") {
    payload.parse_mode = "HTML";
  }
  if (targetThreadId !== null) {
    payload.message_thread_id = targetThreadId;
  }

  const apiResult = await callTelegramBotApi<TelegramSendMessageResult>(
    "sendMessage",
    payload,
    8000
  );

  if (!apiResult.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: apiResult.error,
        code: apiResult.code,
        ...(apiResult.telegramErrorCode
          ? { telegramErrorCode: apiResult.telegramErrorCode }
          : {}),
      },
      { status: apiResult.status }
    );
  }

  const responsePayload: TelegramTestSuccessResponse = {
    ok: true,
    messageId: apiResult.result.message_id,
    chatIdUsed: String(apiResult.result.chat?.id ?? targetChatId),
    messageThreadIdUsed: apiResult.result.message_thread_id ?? targetThreadId,
    sentAt: new Date().toISOString(),
  };

  return NextResponse.json(responsePayload);
}
