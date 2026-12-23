// app/api/telegram/status/route.ts
// Server-side Telegram configuration presence check and optional live bot verification (getMe + getWebhookInfo).

import { NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/server/requireAdminAuth";
import {
  callTelegramBotApi,
  getTelegramConfigPresence,
  getTelegramEnvConfig,
  redactTelegramToken,
  type TelegramGetMeResult,
  type TelegramWebhookInfoResult,
} from "@/lib/server/telegramBot";
import type { TelegramBotVerification, TelegramStatusResponse } from "@/lib/telegramTypes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const authResult = await requireAdminAuth(request, {
    forbiddenMessage:
      "Akses ditolak: hanya Administrator yang dapat memeriksa status konfigurasi Telegram.",
  });
  if (!authResult.ok) return authResult.response;

  const configured = getTelegramConfigPresence();
  const { searchParams } = new URL(request.url);
  const shouldVerify = searchParams.get("verify") === "1";

  if (!shouldVerify) {
    const payload: TelegramStatusResponse = {
      ok: true,
      configured,
    };
    return NextResponse.json(payload);
  }

  const checkedAt = new Date().toISOString();

  if (!configured.botToken) {
    const verification: TelegramBotVerification = {
      verified: false,
      botUsername: null,
      botName: null,
      webhookUrl: null,
      pendingUpdateCount: null,
      lastErrorMessage: null,
      error: "TELEGRAM_BOT_TOKEN belum dikonfigurasi di server.",
      checkedAt,
    };
    return NextResponse.json({
      ok: true,
      configured,
      verification,
    } satisfies TelegramStatusResponse);
  }

  const { botToken } = getTelegramEnvConfig();
  const [meRes, webhookRes] = await Promise.all([
    callTelegramBotApi<TelegramGetMeResult>("getMe", undefined, 8000),
    callTelegramBotApi<TelegramWebhookInfoResult>("getWebhookInfo", undefined, 8000),
  ]);

  if (!meRes.ok) {
    const verification: TelegramBotVerification = {
      verified: false,
      botUsername: null,
      botName: null,
      webhookUrl: null,
      pendingUpdateCount: null,
      lastErrorMessage: null,
      error: meRes.error,
      checkedAt,
    };
    return NextResponse.json({
      ok: true,
      configured,
      verification,
    } satisfies TelegramStatusResponse);
  }

  const botName = [meRes.result.first_name, meRes.result.last_name]
    .filter((part): part is string => Boolean(part && part.trim()))
    .join(" ")
    .trim();

  const webhookUrl =
    webhookRes.ok && webhookRes.result.url ? webhookRes.result.url.trim() : null;
  const pendingUpdateCount =
    webhookRes.ok && typeof webhookRes.result.pending_update_count === "number"
      ? webhookRes.result.pending_update_count
      : null;
  const lastErrorMessage =
    webhookRes.ok && webhookRes.result.last_error_message
      ? redactTelegramToken(webhookRes.result.last_error_message, botToken)
      : null;

  const verification: TelegramBotVerification = {
    verified: true,
    botUsername: meRes.result.username ? `@${meRes.result.username}` : null,
    botName: botName || null,
    webhookUrl,
    pendingUpdateCount,
    lastErrorMessage,
    error: webhookRes.ok ? null : `getMe berhasil, tetapi getWebhookInfo gagal: ${webhookRes.error}`,
    checkedAt,
  };

  return NextResponse.json({
    ok: true,
    configured,
    verification,
  } satisfies TelegramStatusResponse);
}
