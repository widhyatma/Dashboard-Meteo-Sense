#!/usr/bin/env node
/**
 * scripts/telegram-webhook.mjs
 * Reusable local CLI utility to inspect Telegram Bot info, detect Chat/Thread IDs,
 * and manage Telegram Webhook registration using credentials from .env.local.
 *
 * Zero external dependencies (Node.js 18+ built-ins only).
 * Never prints TELEGRAM_BOT_TOKEN or TELEGRAM_WEBHOOK_SECRET to stdout/stderr.
 *
 * Usage:
 *   node scripts/telegram-webhook.mjs --info
 *   node scripts/telegram-webhook.mjs --updates
 *   node scripts/telegram-webhook.mjs --set https://meteo.jeris.web.id/api/telegram/webhook [--drop-pending]
 *   node scripts/telegram-webhook.mjs --sync-commands
 *   node scripts/telegram-webhook.mjs --delete [--drop-pending]
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

const TELEGRAM_API_BASE = "https://api.telegram.org";
const DEFAULT_TIMEOUT_MS = 8000;
const WEBHOOK_SECRET_REGEX = /^[A-Za-z0-9_-]{1,256}$/;
const BOT_COMMANDS = [
  { command: "cuaca", description: "Observasi cuaca terkini stasiun AWS" },
  { command: "laporan", description: "Poster PNG laporan cuaca harian" },
  { command: "stasiun", description: "Daftar stasiun AWS aktif" },
  { command: "ping", description: "Cek status aktif bot & waktu WIB" },
  { command: "bantuan", description: "Daftar perintah dan contoh penggunaan" },
];

function stripOuterQuotes(raw) {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function loadEnvFile(filePath, target) {
  if (!fs.existsSync(filePath)) return false;
  const content = fs.readFileSync(filePath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    const val = stripOuterQuotes(line.slice(eqIdx + 1));
    if (key && !(key in target)) {
      target[key] = val;
    }
  }
  return true;
}

function loadLocalTelegramEnv() {
  const merged = {};
  // Priority: process.env > .env.local > .env
  for (const key of [
    "TELEGRAM_BOT_TOKEN",
    "TELEGRAM_CHAT_ID",
    "TELEGRAM_THREAD_ID",
    "TELEGRAM_WEBHOOK_SECRET",
  ]) {
    if (process.env[key] && process.env[key].trim()) {
      merged[key] = process.env[key].trim();
    }
  }
  loadEnvFile(path.join(ROOT_DIR, ".env.local"), merged);
  loadEnvFile(path.join(ROOT_DIR, ".env"), merged);

  return {
    botToken: merged.TELEGRAM_BOT_TOKEN?.trim() || "",
    chatId: merged.TELEGRAM_CHAT_ID?.trim() || "",
    threadId: merged.TELEGRAM_THREAD_ID?.trim() || "",
    webhookSecret: merged.TELEGRAM_WEBHOOK_SECRET?.trim() || "",
  };
}

function redactSecrets(text, env) {
  let out = String(text ?? "");
  if (env.botToken && env.botToken.length >= 8) {
    out = out.split(env.botToken).join("[REDACTED_TOKEN]");
  }
  if (env.webhookSecret && env.webhookSecret.length >= 8) {
    out = out.split(env.webhookSecret).join("[REDACTED_SECRET]");
  }
  out = out.replace(/bot\d+:[A-Za-z0-9_-]+/g, "bot[REDACTED]");
  out = out.replace(/\b\d{7,12}:[A-Za-z0-9_-]{20,}\b/g, "[REDACTED_TOKEN]");
  return out;
}

async function callTelegramApi(method, env, payload = undefined, timeoutMs = DEFAULT_TIMEOUT_MS) {
  if (!env.botToken) {
    return {
      ok: false,
      status: 0,
      errorCode: 0,
      description: "TELEGRAM_BOT_TOKEN belum diisi di .env.local.",
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const url = `${TELEGRAM_API_BASE}/bot${env.botToken}/${method}`;
    const res = await fetch(url, {
      method: payload ? "POST" : "GET",
      headers: payload ? { "Content-Type": "application/json" } : undefined,
      body: payload ? JSON.stringify(payload) : undefined,
      signal: controller.signal,
    });

    let body = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }

    if (!res.ok || !body?.ok) {
      return {
        ok: false,
        status: res.status,
        errorCode: body?.error_code ?? res.status,
        description: redactSecrets(
          body?.description || `HTTP ${res.status}`,
          env
        ),
      };
    }

    return {
      ok: true,
      status: res.status,
      result: body.result,
    };
  } catch (err) {
    const isAbort = err && typeof err === "object" && err.name === "AbortError";
    return {
      ok: false,
      status: 0,
      errorCode: 0,
      description: isAbort
        ? `Timeout setelah ${Math.round(timeoutMs / 1000)} detik.`
        : redactSecrets(err instanceof Error ? err.message : String(err), env),
    };
  } finally {
    clearTimeout(timer);
  }
}

function printEnvPresence(env) {
  console.log("Status Environment (.env.local / process.env):");
  console.log(`  - TELEGRAM_BOT_TOKEN      : ${env.botToken ? "Terisi" : "Kosong"}`);
  console.log(`  - TELEGRAM_CHAT_ID        : ${env.chatId ? "Terisi" : "Kosong"}`);
  console.log(`  - TELEGRAM_THREAD_ID      : ${env.threadId ? "Terisi" : "Kosong (opsional)"}`);
  console.log(`  - TELEGRAM_WEBHOOK_SECRET : ${env.webhookSecret ? "Terisi" : "Kosong"}`);
}

async function handleInfo(env) {
  printEnvPresence(env);
  console.log("");

  if (!env.botToken) {
    console.error("Error: TELEGRAM_BOT_TOKEN belum tersedia di .env.local.");
    process.exit(1);
  }

  const [meRes, webhookRes] = await Promise.all([
    callTelegramApi("getMe", env),
    callTelegramApi("getWebhookInfo", env),
  ]);

  if (!meRes.ok) {
    console.error(`Gagal memanggil getMe (${meRes.errorCode}): ${meRes.description}`);
    process.exit(1);
  }

  const me = meRes.result;
  const fullName = [me.first_name, me.last_name].filter(Boolean).join(" ").trim();
  console.log("Informasi Bot (getMe):");
  console.log(`  - Bot ID       : ${me.id}`);
  console.log(`  - Nama         : ${fullName || "-"}`);
  console.log(`  - Username     : ${me.username ? `@${me.username}` : "-"}`);
  console.log("");

  if (!webhookRes.ok) {
    console.error(
      `Gagal memanggil getWebhookInfo (${webhookRes.errorCode}): ${webhookRes.description}`
    );
    process.exit(1);
  }

  const wh = webhookRes.result;
  console.log("Informasi Webhook (getWebhookInfo):");
  console.log(`  - URL Aktif       : ${wh.url ? wh.url : "(Belum terdaftar / mode polling)"}`);
  console.log(`  - Pending Updates : ${wh.pending_update_count ?? 0}`);
  if (wh.last_error_message) {
    console.log(
      `  - Error Terakhir  : ${redactSecrets(wh.last_error_message, env)}`
    );
  }
}

function extractChatRecords(updates) {
  const map = new Map();

  for (const upd of updates) {
    const msg =
      upd?.message ||
      upd?.edited_message ||
      upd?.channel_post ||
      upd?.callback_query?.message ||
      null;
    const chat = msg?.chat || upd?.my_chat_member?.chat || null;
    if (!chat || chat.id === undefined || chat.id === null) continue;

    const threadId =
      typeof msg?.message_thread_id === "number" && msg.message_thread_id > 0
        ? msg.message_thread_id
        : null;
    const key = `${chat.id}:${threadId ?? ""}`;

    const label =
      chat.title ||
      (chat.username ? `@${chat.username}` : "") ||
      [chat.first_name, chat.last_name].filter(Boolean).join(" ") ||
      "(tanpa nama)";

    map.set(key, {
      chatId: String(chat.id),
      type: chat.type || "unknown",
      label,
      username: chat.username ? `@${chat.username}` : "-",
      threadId,
    });
  }

  return Array.from(map.values());
}

async function handleUpdates(env) {
  if (!env.botToken) {
    console.error("Error: TELEGRAM_BOT_TOKEN belum tersedia di .env.local.");
    process.exit(1);
  }

  const res = await callTelegramApi("getUpdates?limit=50", env);
  if (!res.ok) {
    if (res.status === 409 || res.errorCode === 409) {
      console.log(
        "Info (409 Conflict): Bot saat ini memiliki webhook aktif, sehingga getUpdates tidak dapat dijalankan."
      );
      console.log(
        "Webhook produksi tidak diubah. Jalankan --info untuk memeriksa URL webhook aktif."
      );
      return;
    }
    console.error(`Gagal memanggil getUpdates (${res.errorCode}): ${res.description}`);
    process.exit(1);
  }

  const updates = Array.isArray(res.result) ? res.result : [];
  const chats = extractChatRecords(updates);

  if (chats.length === 0) {
    console.log("Belum ada update chat pada antrean getUpdates.");
    console.log(
      "Kirim 1 pesan (mis. /start) ke bot atau di grup target, lalu jalankan ulang perintah --updates."
    );
    return;
  }

  console.log(`Ditemukan ${chats.length} target chat/topik dari ${updates.length} update:`);
  for (const item of chats) {
    const threadPart =
      item.threadId !== null ? ` | message_thread_id=${item.threadId}` : "";
    console.log(
      `  - chat_id=${item.chatId} | type=${item.type} | name="${item.label}" | username=${item.username}${threadPart}`
    );
  }
}

async function handleSetWebhook(env, targetUrl, dropPending) {
  if (!env.botToken) {
    console.error("Error: TELEGRAM_BOT_TOKEN belum tersedia di .env.local.");
    process.exit(1);
  }

  if (!targetUrl) {
    console.error("Error: URL webhook wajib disertakan setelah --set.");
    process.exit(1);
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(targetUrl);
  } catch {
    console.error("Error: Format URL webhook tidak valid.");
    process.exit(1);
  }

  if (parsedUrl.protocol !== "https:") {
    console.error("Error: Telegram mensyaratkan URL webhook menggunakan HTTPS.");
    process.exit(1);
  }

  if (
    parsedUrl.hostname.includes("preview") ||
    parsedUrl.hostname.includes("localhost") ||
    parsedUrl.hostname.endsWith(".vercel.app")
  ) {
    console.warn(
      "Peringatan: Hostname terlihat seperti lingkungan Preview/lokal. Disarankan mendaftarkan webhook hanya ke domain Production."
    );
  }

  if (!env.webhookSecret) {
    console.error(
      "Error: TELEGRAM_WEBHOOK_SECRET belum diisi di .env.local. Wajib diisi agar validasi x-telegram-bot-api-secret-token aktif."
    );
    process.exit(1);
  }

  if (!WEBHOOK_SECRET_REGEX.test(env.webhookSecret)) {
    console.error(
      "Error: TELEGRAM_WEBHOOK_SECRET hanya boleh berisi karakter A-Z, a-z, 0-9, _, dan - (maks. 256 karakter)."
    );
    process.exit(1);
  }

  const res = await callTelegramApi("setWebhook", env, {
    url: parsedUrl.toString(),
    secret_token: env.webhookSecret,
    drop_pending_updates: Boolean(dropPending),
  });

  if (!res.ok) {
    console.error(`Gagal mendaftarkan webhook (${res.errorCode}): ${res.description}`);
    process.exit(1);
  }

  console.log(`Webhook berhasil didaftarkan ke: ${parsedUrl.toString()}`);
  console.log("Secret header x-telegram-bot-api-secret-token aktif (nilai dirahasiakan).");
}

async function handleDeleteWebhook(env, dropPending) {
  if (!env.botToken) {
    console.error("Error: TELEGRAM_BOT_TOKEN belum tersedia di .env.local.");
    process.exit(1);
  }

  const res = await callTelegramApi("deleteWebhook", env, {
    drop_pending_updates: Boolean(dropPending),
  });

  if (!res.ok) {
    console.error(`Gagal menghapus webhook (${res.errorCode}): ${res.description}`);
    process.exit(1);
  }

  console.log("Webhook Telegram berhasil dihapus.");
}

async function handleSyncCommands(env) {
  if (!env.botToken) {
    console.error("Error: TELEGRAM_BOT_TOKEN belum tersedia di .env.local.");
    process.exit(1);
  }

  const res = await callTelegramApi("setMyCommands", env, {
    commands: BOT_COMMANDS,
  });

  if (!res.ok) {
    console.error(
      `Gagal menyinkronkan menu perintah (setMyCommands ${res.errorCode}): ${res.description}`
    );
    process.exit(1);
  }

  console.log(`Menu perintah Telegram berhasil disinkronkan (${BOT_COMMANDS.length} perintah):`);
  for (const item of BOT_COMMANDS) {
    console.log(`  - /${item.command} : ${item.description}`);
  }
}

function printHelp() {
  console.log(`Penggunaan: node scripts/telegram-webhook.mjs <opsi>

Opsi:
  --info                      Cek status env (.env.local), info bot (getMe), dan status webhook (getWebhookInfo)
  --updates                   Deteksi chat_id dan message_thread_id terbaru lewat getUpdates (aman jika 409)
  --set <https-url>           Daftarkan webhook ke URL HTTPS memakai TELEGRAM_WEBHOOK_SECRET dari .env.local
  --sync-commands             Sinkronkan menu slash command bot (/cuaca, /laporan, /stasiun, /ping, /bantuan)
  --delete                    Hapus pendaftaran webhook saat ini
  --drop-pending              Tambahan opsional untuk --set atau --delete agar membuang pending update lama
  --help, -h                  Tampilkan panduan ini

Contoh:
  node scripts/telegram-webhook.mjs --info
  node scripts/telegram-webhook.mjs --updates
  node scripts/telegram-webhook.mjs --set https://meteo.jeris.web.id/api/telegram/webhook
  node scripts/telegram-webhook.mjs --sync-commands
`);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
    printHelp();
    return;
  }

  const env = loadLocalTelegramEnv();
  const dropPending = args.includes("--drop-pending");

  if (args.includes("--info")) {
    await handleInfo(env);
    return;
  }

  if (args.includes("--updates")) {
    await handleUpdates(env);
    return;
  }

  const setIdx = args.indexOf("--set");
  if (setIdx !== -1) {
    const url = args[setIdx + 1];
    await handleSetWebhook(env, url, dropPending);
    return;
  }

  if (args.includes("--sync-commands")) {
    await handleSyncCommands(env);
    return;
  }

  if (args.includes("--delete")) {
    await handleDeleteWebhook(env, dropPending);
    return;
  }

  console.error("Opsi tidak dikenal. Gunakan --help untuk melihat daftar perintah.");
  process.exit(1);
}

main().catch((err) => {
  console.error("Terjadi kesalahan tak terduga:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
