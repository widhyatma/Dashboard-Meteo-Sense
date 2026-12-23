// lib/server/telegramBot.ts
// Server-only Telegram Bot API client, environment checker, secret redactor, and webhook validator.

import { timingSafeEqual } from "node:crypto";
import type { TelegramConfigPresence } from "@/lib/telegramTypes";

const TELEGRAM_API_BASE = "https://api.telegram.org";
const DEFAULT_TIMEOUT_MS = 8000;

function assertServerSide(): void {
  if (typeof window !== "undefined") {
    throw new Error("lib/server/telegramBot hanya boleh dijalankan di server.");
  }
}

export interface TelegramEnvConfig {
  botToken: string | null;
  chatId: string | null;
  threadId: number | null;
  webhookSecret: string | null;
  cronSecret: string | null;
  allowedChatIds: string[];
}

export interface TelegramBotCommandDefinition {
  command: string;
  description: string;
}

export const TELEGRAM_BOT_COMMANDS: readonly TelegramBotCommandDefinition[] = [
  { command: "cuaca", description: "Observasi cuaca terkini stasiun AWS" },
  { command: "laporan", description: "Poster PNG laporan cuaca harian" },
  { command: "stasiun", description: "Daftar stasiun AWS aktif" },
  { command: "ping", description: "Cek status aktif bot & waktu WIB" },
  { command: "bantuan", description: "Daftar perintah dan contoh penggunaan" },
];

export function parsePositiveInt(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed || !/^\d+$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

export function getTelegramEnvConfig(): TelegramEnvConfig {
  assertServerSide();
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || null;
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim() || null;
  const threadId = parsePositiveInt(process.env.TELEGRAM_THREAD_ID);
  const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim() || null;
  const cronSecret =
    process.env.TELEGRAM_CRON_SECRET?.trim() ||
    process.env.CRON_SECRET?.trim() ||
    null;
  const allowedChatIds = (process.env.TELEGRAM_ALLOWED_CHAT_IDS || "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);

  return {
    botToken,
    chatId,
    threadId,
    webhookSecret,
    cronSecret,
    allowedChatIds,
  };
}

export function isTelegramChatAllowed(chatId: string | number): boolean {
  const { allowedChatIds } = getTelegramEnvConfig();
  if (allowedChatIds.length === 0) return true;
  return allowedChatIds.includes(String(chatId).trim());
}

export function getTelegramConfigPresence(): TelegramConfigPresence {
  const env = getTelegramEnvConfig();
  return {
    botToken: Boolean(env.botToken),
    chatId: Boolean(env.chatId),
    threadId: env.threadId !== null,
    webhookSecret: Boolean(env.webhookSecret),
    cronSecret: Boolean(env.cronSecret),
  };
}

/**
 * Strips any Telegram Bot token pattern from strings before logging or returning errors.
 */
export function redactTelegramToken(text: string, token?: string | null): string {
  let sanitized = text;
  if (token && token.length >= 8) {
    sanitized = sanitized.split(token).join("[REDACTED_TOKEN]");
  }
  sanitized = sanitized.replace(/bot\d+:[A-Za-z0-9_-]+/g, "bot[REDACTED]");
  sanitized = sanitized.replace(/\b\d{7,12}:[A-Za-z0-9_-]{20,}\b/g, "[REDACTED_TOKEN]");
  return sanitized;
}

export interface TelegramApiSuccess<T> {
  ok: true;
  result: T;
}

export interface TelegramApiFailure {
  ok: false;
  status: number;
  code: string;
  error: string;
  telegramErrorCode?: number;
}

export type TelegramApiResult<T> = TelegramApiSuccess<T> | TelegramApiFailure;

export interface TelegramGetMeResult {
  id: number;
  is_bot: boolean;
  first_name: string;
  last_name?: string;
  username?: string;
}

export interface TelegramWebhookInfoResult {
  url: string;
  has_custom_certificate?: boolean;
  pending_update_count?: number;
  last_error_date?: number;
  last_error_message?: string;
}

export interface TelegramSendMessageResult {
  message_id: number;
  date: number;
  chat?: {
    id: number | string;
    type?: string;
    title?: string;
    username?: string;
  };
  message_thread_id?: number;
}

function mapTelegramApiError(
  httpStatus: number,
  telegramErrorCode: number | undefined,
  rawDescription: string | undefined,
  botToken: string
): TelegramApiFailure {
  const safeDesc = redactTelegramToken(rawDescription || "", botToken).trim();
  const lower = safeDesc.toLowerCase();

  if (httpStatus === 401 || telegramErrorCode === 401) {
    return {
      ok: false,
      status: 502,
      code: "telegram_unauthorized",
      telegramErrorCode: telegramErrorCode ?? 401,
      error: "Token bot Telegram tidak valid atau sudah dicabut (401 Unauthorized).",
    };
  }

  if (lower.includes("chat not found")) {
    return {
      ok: false,
      status: 400,
      code: "chat_not_found",
      telegramErrorCode: telegramErrorCode ?? 400,
      error:
        "Chat ID tidak ditemukan oleh bot. Pastikan Chat ID benar dan akun/grup sudah mengirim /start atau bot sudah ditambahkan ke grup.",
    };
  }

  if (lower.includes("message thread not found")) {
    return {
      ok: false,
      status: 400,
      code: "thread_not_found",
      telegramErrorCode: telegramErrorCode ?? 400,
      error:
        "Topic / Thread ID tidak ditemukan pada grup Telegram tujuan. Periksa kembali angka Topic ID.",
    };
  }

  if (lower.includes("can't parse entities") || lower.includes("unsupported start tag")) {
    return {
      ok: false,
      status: 400,
      code: "invalid_parse_mode",
      telegramErrorCode: telegramErrorCode ?? 400,
      error:
        "Format HTML pesan tidak valid menurut Telegram. Periksa penutup tag HTML atau gunakan mode Teks Biasa.",
    };
  }

  if (httpStatus === 403 || telegramErrorCode === 403 || lower.includes("bot was blocked")) {
    return {
      ok: false,
      status: 403,
      code: "telegram_forbidden",
      telegramErrorCode: telegramErrorCode ?? 403,
      error:
        "Bot tidak diizinkan mengirim pesan ke chat tujuan (diblokir pengguna atau belum memiliki izin di grup/channel).",
    };
  }

  if (httpStatus === 429 || telegramErrorCode === 429) {
    return {
      ok: false,
      status: 429,
      code: "telegram_rate_limited",
      telegramErrorCode: telegramErrorCode ?? 429,
      error: "Telegram API membatasi laju permintaan (429 Too Many Requests). Coba lagi beberapa saat.",
    };
  }

  return {
    ok: false,
    status: httpStatus >= 400 && httpStatus < 500 ? 400 : 502,
    code: "telegram_api_error",
    telegramErrorCode: telegramErrorCode ?? httpStatus,
    error: safeDesc
      ? `Telegram API menolak permintaan (${telegramErrorCode ?? httpStatus}): ${safeDesc}`
      : `Telegram API mengembalikan status HTTP ${httpStatus}.`,
  };
}

export async function callTelegramBotApi<T>(
  method: string,
  payload?: Record<string, unknown>,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<TelegramApiResult<T>> {
  assertServerSide();

  const { botToken } = getTelegramEnvConfig();
  if (!botToken) {
    return {
      ok: false,
      status: 503,
      code: "missing_bot_token",
      error: "TELEGRAM_BOT_TOKEN belum dikonfigurasi di server.",
    };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const url = `${TELEGRAM_API_BASE}/bot${botToken}/${method}`;
    const response = await fetch(url, {
      method: payload ? "POST" : "GET",
      headers: payload ? { "Content-Type": "application/json" } : undefined,
      body: payload ? JSON.stringify(payload) : undefined,
      cache: "no-store",
      signal: controller.signal,
    });

    let body: {
      ok?: boolean;
      result?: T;
      error_code?: number;
      description?: string;
    } | null = null;

    try {
      body = (await response.json()) as {
        ok?: boolean;
        result?: T;
        error_code?: number;
        description?: string;
      };
    } catch {
      body = null;
    }

    if (!response.ok || !body?.ok) {
      return mapTelegramApiError(
        response.status,
        body?.error_code,
        body?.description,
        botToken
      );
    }

    return {
      ok: true,
      result: body.result as T,
    };
  } catch (err) {
    const isAbort =
      (err instanceof Error && err.name === "AbortError") ||
      (typeof err === "object" &&
        err !== null &&
        (err as { name?: string }).name === "AbortError");

    if (isAbort) {
      return {
        ok: false,
        status: 504,
        code: "telegram_timeout",
        error: `Koneksi ke Telegram Bot API (${method}) melebihi batas waktu (${Math.round(timeoutMs / 1000)} detik).`,
      };
    }

    const safeMessage =
      err instanceof Error ? redactTelegramToken(err.message, botToken) : "Network error";
    console.error(`[telegramBot] Request failed for ${method}:`, safeMessage);
    return {
      ok: false,
      status: 502,
      code: "telegram_network_error",
      error: "Gagal terhubung ke server Telegram Bot API. Periksa konektivitas jaringan server.",
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

export type WebhookSecretVerification =
  | { ok: true }
  | { ok: false; status: 401 | 503; code: string; error: string };

export function verifyTelegramWebhookSecret(
  headerValue: string | null
): WebhookSecretVerification {
  assertServerSide();

  const { webhookSecret } = getTelegramEnvConfig();
  if (!webhookSecret) {
    return {
      ok: false,
      status: 503,
      code: "missing_webhook_secret",
      error: "TELEGRAM_WEBHOOK_SECRET belum dikonfigurasi di server.",
    };
  }

  const provided = headerValue?.trim() || "";
  if (!provided) {
    return {
      ok: false,
      status: 401,
      code: "missing_secret_header",
      error: "Header x-telegram-bot-api-secret-token diperlukan.",
    };
  }

  const expectedBuf = Buffer.from(webhookSecret, "utf8");
  const providedBuf = Buffer.from(provided, "utf8");

  if (expectedBuf.length !== providedBuf.length) {
    return {
      ok: false,
      status: 401,
      code: "invalid_webhook_secret",
      error: "Webhook secret token tidak valid.",
    };
  }

  const matched = timingSafeEqual(expectedBuf, providedBuf);
  if (!matched) {
    return {
      ok: false,
      status: 401,
      code: "invalid_webhook_secret",
      error: "Webhook secret token tidak valid.",
    };
  }

  return { ok: true };
}

export interface SendTelegramTextInput {
  chatId: string;
  text: string;
  parseMode?: "HTML" | "plain";
  messageThreadId?: number | null;
  replyToMessageId?: number | null;
  disableWebPagePreview?: boolean;
  timeoutMs?: number;
}

export async function sendTelegramTextMessage(
  input: SendTelegramTextInput
): Promise<TelegramApiResult<TelegramSendMessageResult>> {
  const payload: Record<string, unknown> = {
    chat_id: input.chatId,
    text: input.text.slice(0, 4096),
    ...(input.parseMode === "HTML" ? { parse_mode: "HTML" } : {}),
    ...(input.messageThreadId !== null && input.messageThreadId !== undefined
      ? { message_thread_id: input.messageThreadId }
      : {}),
    ...(typeof input.replyToMessageId === "number" && input.replyToMessageId > 0
      ? { reply_to_message_id: input.replyToMessageId }
      : {}),
    ...(input.disableWebPagePreview ? { disable_web_page_preview: true } : {}),
  };

  return callTelegramBotApi<TelegramSendMessageResult>(
    "sendMessage",
    payload,
    input.timeoutMs ?? DEFAULT_TIMEOUT_MS
  );
}

export async function sendTelegramChatAction(
  chatId: string,
  action: "typing" | "upload_photo",
  messageThreadId?: number | null
): Promise<void> {
  try {
    await callTelegramBotApi<boolean>(
      "sendChatAction",
      {
        chat_id: chatId,
        action,
        ...(messageThreadId !== null && messageThreadId !== undefined
          ? { message_thread_id: messageThreadId }
          : {}),
      },
      3500
    );
  } catch {
    // Non-critical UX indicator; ignore transient failures
  }
}

export interface SendTelegramPhotoInput {
  chatId: string;
  photoBuffer: Buffer;
  filename: string;
  caption?: string;
  parseMode?: "HTML" | "plain";
  messageThreadId?: number | null;
  replyToMessageId?: number | null;
  timeoutMs?: number;
}

export async function sendTelegramPhoto(
  input: SendTelegramPhotoInput
): Promise<TelegramApiResult<TelegramSendMessageResult>> {
  assertServerSide();

  const { botToken } = getTelegramEnvConfig();
  if (!botToken) {
    return {
      ok: false,
      status: 503,
      code: "missing_bot_token",
      error: "TELEGRAM_BOT_TOKEN belum dikonfigurasi di server.",
    };
  }

  const timeoutMs = input.timeoutMs ?? 15_000;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const formData = new FormData();
    formData.append("chat_id", input.chatId);

    const bytes = new Uint8Array(input.photoBuffer);
    const photoBlob = new Blob([bytes], { type: "image/png" });
    formData.append("photo", photoBlob, input.filename);

    if (input.caption && input.caption.trim()) {
      formData.append("caption", input.caption.trim().slice(0, 1024));
      if (input.parseMode === "HTML") {
        formData.append("parse_mode", "HTML");
      }
    }

    if (input.messageThreadId !== null && input.messageThreadId !== undefined) {
      formData.append("message_thread_id", String(input.messageThreadId));
    }

    if (typeof input.replyToMessageId === "number" && input.replyToMessageId > 0) {
      formData.append("reply_to_message_id", String(input.replyToMessageId));
    }

    const url = `${TELEGRAM_API_BASE}/bot${botToken}/sendPhoto`;
    const response = await fetch(url, {
      method: "POST",
      body: formData,
      cache: "no-store",
      signal: controller.signal,
    });

    let body: {
      ok?: boolean;
      result?: TelegramSendMessageResult;
      error_code?: number;
      description?: string;
    } | null = null;

    try {
      body = (await response.json()) as {
        ok?: boolean;
        result?: TelegramSendMessageResult;
        error_code?: number;
        description?: string;
      };
    } catch {
      body = null;
    }

    if (!response.ok || !body?.ok) {
      return mapTelegramApiError(
        response.status,
        body?.error_code,
        body?.description,
        botToken
      );
    }

    return {
      ok: true,
      result: body.result as TelegramSendMessageResult,
    };
  } catch (err) {
    const isAbort =
      (err instanceof Error && err.name === "AbortError") ||
      (typeof err === "object" &&
        err !== null &&
        (err as { name?: string }).name === "AbortError");

    if (isAbort) {
      return {
        ok: false,
        status: 504,
        code: "telegram_timeout",
        error: `Pengiriman gambar ke Telegram (sendPhoto) melebihi batas waktu (${Math.round(timeoutMs / 1000)} detik).`,
      };
    }

    const safeMessage =
      err instanceof Error ? redactTelegramToken(err.message, botToken) : "Network error";
    console.error("[telegramBot] sendPhoto failed:", safeMessage);
    return {
      ok: false,
      status: 502,
      code: "telegram_network_error",
      error: "Gagal terhubung ke server Telegram Bot API saat mengirim gambar.",
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

export type CronSecretVerification =
  | { ok: true }
  | { ok: false; status: 401 | 503; code: string; error: string };

export function verifyTelegramCronSecret(
  authorizationHeader: string | null
): CronSecretVerification {
  assertServerSide();

  const { cronSecret } = getTelegramEnvConfig();
  if (!cronSecret) {
    return {
      ok: false,
      status: 503,
      code: "missing_cron_secret",
      error: "TELEGRAM_CRON_SECRET belum dikonfigurasi di server.",
    };
  }

  if (!authorizationHeader || !authorizationHeader.startsWith("Bearer ")) {
    return {
      ok: false,
      status: 401,
      code: "missing_cron_bearer",
      error: "Header Authorization: Bearer <TELEGRAM_CRON_SECRET> diperlukan.",
    };
  }

  const provided = authorizationHeader.slice("Bearer ".length).trim();
  if (!provided) {
    return {
      ok: false,
      status: 401,
      code: "invalid_cron_secret",
      error: "Bearer secret cron tidak valid.",
    };
  }

  const expectedBuf = Buffer.from(cronSecret, "utf8");
  const providedBuf = Buffer.from(provided, "utf8");

  if (expectedBuf.length !== providedBuf.length || !timingSafeEqual(expectedBuf, providedBuf)) {
    return {
      ok: false,
      status: 401,
      code: "invalid_cron_secret",
      error: "Bearer secret cron tidak cocok.",
    };
  }

  return { ok: true };
}
