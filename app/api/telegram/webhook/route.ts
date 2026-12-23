// app/api/telegram/webhook/route.ts
// Production-ready Telegram Webhook handler verified with x-telegram-bot-api-secret-token.
// Uses Next.js after() to acknowledge Telegram with immediate 200 OK while processing commands asynchronously.

import { after, NextResponse } from "next/server";
import {
  getTelegramEnvConfig,
  parsePositiveInt,
  redactTelegramToken,
  verifyTelegramWebhookSecret,
} from "@/lib/server/telegramBot";
import {
  handleTelegramWebhookCommand,
  parseTelegramSlashCommand,
} from "@/lib/server/telegramCommandHandler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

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

const SUPPORTED_COMMANDS = new Set([
  "start",
  "bantuan",
  "help",
  "ping",
  "stasiun",
  "cuaca",
  "laporan",
]);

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

  const msg = update?.message;
  const incomingText = msg?.text?.trim() || "";
  const chatId = msg?.chat?.id;

  if (!incomingText || chatId === undefined || chatId === null) {
    return NextResponse.json({ ok: true, handled: false });
  }

  const parsedCmd = parseTelegramSlashCommand(incomingText);
  if (!parsedCmd || !SUPPORTED_COMMANDS.has(parsedCmd.command)) {
    return NextResponse.json({ ok: true, handled: false });
  }

  const { botToken } = getTelegramEnvConfig();
  if (!botToken) {
    // Return 200 OK so Telegram does not storm retries when token is temporarily absent
    console.warn(
      `[POST /api/telegram/webhook] /${parsedCmd.command} received but TELEGRAM_BOT_TOKEN is unset.`
    );
    return NextResponse.json({ ok: true, handled: false, reason: "bot_token_missing" });
  }

  const threadId = parsePositiveInt(msg?.message_thread_id);
  const messageId =
    typeof msg?.message_id === "number" && msg.message_id > 0 ? msg.message_id : null;

  after(async () => {
    try {
      await handleTelegramWebhookCommand({
        chatId: String(chatId),
        messageId,
        threadId,
        command: parsedCmd.command,
        args: parsedCmd.args,
      });
    } catch (err) {
      const safeErr = redactTelegramToken(
        err instanceof Error ? err.message : String(err),
        botToken
      );
      console.error(
        `[POST /api/telegram/webhook] Unhandled error in after() for /${parsedCmd.command}:`,
        safeErr
      );
    }
  });

  return NextResponse.json({
    ok: true,
    handled: true,
    queued: true,
    command: parsedCmd.command,
  });
}
