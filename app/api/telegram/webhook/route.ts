// app/api/telegram/webhook/route.ts
// Production-ready Telegram Webhook handler verified with x-telegram-bot-api-secret-token.

import { NextResponse } from "next/server";
import {
  callTelegramBotApi,
  getTelegramEnvConfig,
  parsePositiveInt,
  verifyTelegramWebhookSecret,
  type TelegramSendMessageResult,
} from "@/lib/server/telegramBot";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface TelegramWebhookMessage {
  message_id?: number;
  text?: string;
  message_thread_id?: number;
  chat?: {
    id?: number | string;
    type?: string;
  };
}

interface TelegramWebhookUpdate {
  update_id?: number;
  message?: TelegramWebhookMessage;
}

const PING_COMMAND_REGEX = /^\/ping(?:@[A-Za-z0-9_]+)?(?:\s|$)/i;

function formatWibNow(): string {
  return new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZone: "Asia/Jakarta",
  }).format(new Date());
}

export async function POST(request: Request) {
  const secretCheck = verifyTelegramWebhookSecret(
    request.headers.get("x-telegram-bot-api-secret-token")
  );
  if (!secretCheck.ok) {
    return NextResponse.json(
      { ok: false, error: secretCheck.error, code: secretCheck.code },
      { status: secretCheck.status }
    );
  }

  let update: TelegramWebhookUpdate | null = null;
  try {
    const parsed = await request.json();
    if (parsed && typeof parsed === "object") {
      update = parsed as TelegramWebhookUpdate;
    }
  } catch {
    return NextResponse.json(
      { ok: false, error: "Payload update Telegram tidak valid.", code: "invalid_json" },
      { status: 400 }
    );
  }

  const incomingText = update?.message?.text?.trim() || "";
  const chatId = update?.message?.chat?.id;

  if (!incomingText || chatId === undefined || chatId === null) {
    return NextResponse.json({ ok: true, handled: false });
  }

  if (PING_COMMAND_REGEX.test(incomingText)) {
    const { botToken } = getTelegramEnvConfig();
    if (!botToken) {
      // Return 200 OK so Telegram does not storm retries when token is temporarily absent
      console.warn("[POST /api/telegram/webhook] /ping received but TELEGRAM_BOT_TOKEN is unset.");
      return NextResponse.json({ ok: true, handled: false, reason: "bot_token_missing" });
    }

    const threadId = parsePositiveInt(update?.message?.message_thread_id);
    const replyPayload: Record<string, unknown> = {
      chat_id: String(chatId),
      text: `Pong! Bot Meteo Sense aktif (${formatWibNow()} WIB).`,
      ...(typeof update?.message?.message_id === "number"
        ? { reply_to_message_id: update.message.message_id }
        : {}),
      ...(threadId !== null ? { message_thread_id: threadId } : {}),
    };

    // Keep timeout strictly below 5s so Telegram webhook acknowledges rapidly
    const replyRes = await callTelegramBotApi<TelegramSendMessageResult>(
      "sendMessage",
      replyPayload,
      3800
    );

    if (!replyRes.ok) {
      console.error("[POST /api/telegram/webhook] Failed to reply /ping:", replyRes.code);
      return NextResponse.json({ ok: true, handled: false, reason: replyRes.code });
    }

    return NextResponse.json({
      ok: true,
      handled: true,
      command: "ping",
      messageId: replyRes.result.message_id,
    });
  }

  return NextResponse.json({ ok: true, handled: false });
}
