// components/prakirawan/TelegramTestPanel.tsx
"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  Info,
  Loader2,
  Lock,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Webhook,
  XCircle,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type {
  TelegramBotVerification,
  TelegramConfigPresence,
  TelegramParseMode,
  TelegramTestSuccessResponse,
} from "@/lib/telegramTypes";
import {
  fetchTelegramStatus,
  sendTelegramTestMessage,
  TelegramApiError,
} from "@/components/prakirawan/telegramClient";
import TelegramDailyReportCard from "@/components/prakirawan/TelegramDailyReportCard";

const MAX_MESSAGE_LENGTH = 4096;
const WEBHOOK_ENDPOINT_PATH = "/api/telegram/webhook";

function formatWibTimestamp(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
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

function buildDefaultTestMessage(mode: TelegramParseMode): string {
  const nowWib = formatWibTimestamp(new Date());
  if (mode === "HTML") {
    return [
      "<b>[Uji Notifikasi Meteo Sense]</b>",
      "Sumber: <i>Panel Prakirawan Cuaca</i>",
      `Waktu: <code>${nowWib}</code>`,
      "Status: Pengujian pengiriman pesan Telegram berhasil.",
    ].join("\n");
  }

  return [
    "[Uji Notifikasi Meteo Sense]",
    "Sumber: Panel Prakirawan Cuaca",
    `Waktu: ${nowWib}`,
    "Status: Pengujian pengiriman pesan Telegram berhasil.",
  ].join("\n");
}

interface ConfigRowSpec {
  key: keyof TelegramConfigPresence;
  envName: string;
  description: string;
  required: boolean;
}

const CONFIG_ROWS: ConfigRowSpec[] = [
  {
    key: "botToken",
    envName: "TELEGRAM_BOT_TOKEN",
    description: "Token autentikasi Bot API (server-only)",
    required: true,
  },
  {
    key: "chatId",
    envName: "TELEGRAM_CHAT_ID",
    description: "Target default chat / grup / channel",
    required: true,
  },
  {
    key: "threadId",
    envName: "TELEGRAM_THREAD_ID",
    description: "ID topik forum default (opsional)",
    required: false,
  },
  {
    key: "webhookSecret",
    envName: "TELEGRAM_WEBHOOK_SECRET",
    description: "Secret validasi webhook masuk (opsional)",
    required: false,
  },
  {
    key: "cronSecret",
    envName: "TELEGRAM_CRON_SECRET",
    description: "Secret Bearer cron laporan harian 07:05 WIB",
    required: false,
  },
];

export default function TelegramTestPanel() {
  const { user, profile, loading: authLoading } = useAuth();
  const { toast } = useToast();

  const isAdmin = Boolean(user && profile?.role === "Admin");

  // Status & verification state
  const [configured, setConfigured] = useState<TelegramConfigPresence | null>(null);
  const [verification, setVerification] = useState<TelegramBotVerification | null>(null);
  const [statusLoading, setStatusLoading] = useState<boolean>(false);
  const [verifyingBot, setVerifyingBot] = useState<boolean>(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  // Test form state
  const [parseMode, setParseMode] = useState<TelegramParseMode>("plain");
  const [message, setMessage] = useState<string>(() => buildDefaultTestMessage("plain"));
  const [overrideChatId, setOverrideChatId] = useState<string>("");
  const [overrideThreadId, setOverrideThreadId] = useState<string>("");
  const [sending, setSending] = useState<boolean>(false);
  const [sendSuccess, setSendSuccess] = useState<TelegramTestSuccessResponse | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);

  // Copy webhook path state
  const [copiedWebhook, setCopiedWebhook] = useState<boolean>(false);

  const loadStatus = useCallback(
    async (verify = false) => {
      if (!user || !isAdmin) return;
      if (verify) {
        setVerifyingBot(true);
      } else {
        setStatusLoading(true);
      }
      setStatusError(null);

      try {
        const data = await fetchTelegramStatus(user, verify);
        setConfigured(data.configured);
        if (data.verification) {
          setVerification(data.verification);
          if (data.verification.verified) {
            toast({
              title: "Koneksi Bot Terverifikasi",
              description: data.verification.botUsername
                ? `Terhubung ke ${data.verification.botUsername}`
                : "Bot Telegram merespons dengan normal.",
            });
          } else if (data.verification.error) {
            toast({
              variant: "destructive",
              title: "Verifikasi Bot Gagal",
              description: data.verification.error,
            });
          }
        }
      } catch (err) {
        const msg =
          err instanceof TelegramApiError
            ? err.message
            : "Gagal memeriksa status konfigurasi Telegram.";
        setStatusError(msg);
        if (verify) {
          toast({
            variant: "destructive",
            title: "Gagal Cek Koneksi Bot",
            description: msg,
          });
        }
      } finally {
        setStatusLoading(false);
        setVerifyingBot(false);
      }
    },
    [user, isAdmin, toast]
  );

  useEffect(() => {
    if (!authLoading && isAdmin) {
      void loadStatus(false);
    }
  }, [authLoading, isAdmin, loadStatus]);

  const handleResetTemplate = () => {
    setMessage(buildDefaultTestMessage(parseMode));
    setSendError(null);
  };

  const handleParseModeChange = (nextMode: TelegramParseMode) => {
    setParseMode(nextMode);
  };

  const handleSendTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isAdmin || sending) return;

    const trimmedMsg = message.trim();
    if (!trimmedMsg) {
      setSendError("Pesan uji tidak boleh kosong.");
      return;
    }
    if (trimmedMsg.length > MAX_MESSAGE_LENGTH) {
      setSendError(`Pesan melebihi batas ${MAX_MESSAGE_LENGTH} karakter.`);
      return;
    }

    setSending(true);
    setSendError(null);
    setSendSuccess(null);

    try {
      const result = await sendTelegramTestMessage(user, {
        message: trimmedMsg,
        parseMode,
        chatId: overrideChatId.trim() || undefined,
        messageThreadId: overrideThreadId.trim() || undefined,
      });

      setSendSuccess(result);
      toast({
        title: "Pesan Uji Terkirim",
        description: `Berhasil dikirim ke chat ${result.chatIdUsed} (Message ID #${result.messageId}).`,
      });
    } catch (err) {
      const msg =
        err instanceof TelegramApiError
          ? err.message
          : "Terjadi kesalahan saat mengirim pesan uji ke Telegram.";
      setSendError(msg);
      toast({
        variant: "destructive",
        title: "Pengiriman Gagal",
        description: msg,
      });
    } finally {
      setSending(false);
    }
  };

  const handleCopyWebhookPath = async () => {
    try {
      await navigator.clipboard.writeText(WEBHOOK_ENDPOINT_PATH);
      setCopiedWebhook(true);
      setTimeout(() => setCopiedWebhook(false), 2000);
    } catch {
      toast({
        variant: "destructive",
        title: "Gagal Menyalin",
        description: "Browser tidak mengizinkan akses clipboard.",
      });
    }
  };

  if (authLoading) {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 space-y-4">
          <Skeleton className="h-64 w-full rounded-xl" />
          <Skeleton className="h-36 w-full rounded-xl" />
        </div>
        <div className="lg:col-span-7">
          <Skeleton className="h-[420px] w-full rounded-xl" />
        </div>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <Card className="border-slate-200 dark:border-slate-800">
        <CardContent className="flex flex-col items-center justify-center py-12 text-center gap-3">
          <div className="h-12 w-12 rounded-full bg-amber-100 dark:bg-amber-950/50 flex items-center justify-center text-amber-600 dark:text-amber-400">
            <Lock className="h-6 w-6" />
          </div>
          <div className="space-y-1 max-w-md">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Akses Terbatas Administrator
            </h3>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Panel status bot dan pengujian notifikasi Telegram hanya tersedia untuk akun dengan
              peran Administrator yang sedang login.
            </p>
          </div>
        </CardContent>
      </Card>
    );
  }

  const charCount = message.length;
  const isOverLimit = charCount > MAX_MESSAGE_LENGTH;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Left Column: Read-Only Server Configuration Status + Webhook Note */}
      <div className="lg:col-span-5 space-y-5">
        <Card className="border-slate-200 dark:border-slate-800 shadow-sm">
          <CardHeader className="pb-3">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-1">
                <CardTitle className="text-base flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-sky-600 dark:text-sky-400" />
                  Status Konfigurasi Server
                </CardTitle>
                <CardDescription className="text-xs">
                  Indikator read-only ketersediaan variabel server (nilai secret tidak dikirim ke
                  browser).
                </CardDescription>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 shrink-0"
                onClick={() => void loadStatus(false)}
                disabled={statusLoading || verifyingBot}
                title="Muat ulang status konfigurasi"
              >
                <RefreshCw
                  className={`h-4 w-4 ${statusLoading ? "animate-spin text-sky-600" : ""}`}
                />
              </Button>
            </div>
          </CardHeader>

          <CardContent className="space-y-4">
            {statusError && (
              <Alert variant="destructive" className="py-2.5">
                <AlertCircle className="h-4 w-4" />
                <AlertTitle className="text-xs font-semibold">Gagal Memuat Status</AlertTitle>
                <AlertDescription className="text-xs">{statusError}</AlertDescription>
              </Alert>
            )}

            <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-lg border border-slate-200/80 dark:border-slate-800 overflow-hidden">
              {CONFIG_ROWS.map((row) => {
                const isSet = configured ? Boolean(configured[row.key]) : null;
                return (
                  <div
                    key={row.key}
                    className="flex items-center justify-between gap-3 px-3 py-2.5 bg-slate-50/50 dark:bg-slate-900/40"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-mono font-medium text-slate-800 dark:text-slate-200 truncate">
                        {row.envName}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {row.description}
                      </div>
                    </div>
                    <div className="shrink-0">
                      {isSet === null ? (
                        <Skeleton className="h-5 w-20 rounded-full" />
                      ) : isSet ? (
                        <Badge
                          variant="outline"
                          className="gap-1 text-[11px] border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          Aktif
                        </Badge>
                      ) : row.required ? (
                        <Badge
                          variant="outline"
                          className="gap-1 text-[11px] border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                        >
                          <XCircle className="h-3 w-3" />
                          Belum diatur
                        </Badge>
                      ) : (
                        <Badge
                          variant="outline"
                          className="text-[11px] border-slate-200 bg-slate-100/80 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                        >
                          Opsional
                        </Badge>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full sm:w-auto gap-2 border-sky-200 dark:border-sky-800 hover:bg-sky-50 dark:hover:bg-sky-950/40 text-sky-700 dark:text-sky-300"
                onClick={() => void loadStatus(true)}
                disabled={verifyingBot || statusLoading}
              >
                {verifyingBot ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Bot className="h-4 w-4" />
                )}
                {verifyingBot ? "Memeriksa Koneksi..." : "Cek Koneksi Bot"}
              </Button>
            </div>

            {verification && (
              <div
                className={`rounded-lg border p-3 text-xs space-y-2 ${
                  verification.verified
                    ? "border-emerald-200/80 bg-emerald-50/50 dark:border-emerald-900/50 dark:bg-emerald-950/20"
                    : "border-rose-200/80 bg-rose-50/50 dark:border-rose-900/50 dark:bg-rose-950/20"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold flex items-center gap-1.5 text-slate-900 dark:text-slate-100">
                    {verification.verified ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <XCircle className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400" />
                    )}
                    {verification.verified ? "Bot Terhubung" : "Verifikasi Gagal"}
                  </span>
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    {formatWibTimestamp(verification.checkedAt)}
                  </span>
                </div>

                {verification.verified ? (
                  <dl className="grid grid-cols-1 gap-1.5 pt-1 text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-slate-500 dark:text-slate-400">Username Bot</dt>
                      <dd className="font-mono font-medium text-slate-800 dark:text-slate-200">
                        {verification.botUsername || "-"}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-slate-500 dark:text-slate-400">Nama Bot</dt>
                      <dd className="font-medium text-slate-800 dark:text-slate-200 truncate">
                        {verification.botName || "-"}
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-2">
                      <dt className="text-slate-500 dark:text-slate-400 shrink-0">Webhook URL</dt>
                      <dd className="font-mono text-right break-all text-slate-800 dark:text-slate-200">
                        {verification.webhookUrl || "Belum terdaftar (mode polling / manual)"}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-slate-500 dark:text-slate-400">Pending Update</dt>
                      <dd className="font-mono font-medium text-slate-800 dark:text-slate-200">
                        {verification.pendingUpdateCount ?? 0}
                      </dd>
                    </div>
                    {verification.lastErrorMessage && (
                      <div className="pt-1 text-amber-700 dark:text-amber-300">
                        Error webhook terakhir: {verification.lastErrorMessage}
                      </div>
                    )}
                    {verification.error && (
                      <div className="pt-1 text-amber-700 dark:text-amber-300">
                        {verification.error}
                      </div>
                    )}
                  </dl>
                ) : (
                  <p className="text-rose-700 dark:text-rose-300">
                    {verification.error || "Tidak dapat menghubungi Telegram Bot API."}
                  </p>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Compact Webhook Note Card */}
        <Card className="border-slate-200 dark:border-slate-800 shadow-sm">
          <CardHeader className="pb-2.5">
            <CardTitle className="text-sm flex items-center gap-2">
              <Webhook className="h-4 w-4 text-sky-600 dark:text-sky-400" />
              Catatan Webhook
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-xs text-slate-600 dark:text-slate-300">
            <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 px-3 py-2">
              <code className="font-mono text-xs text-slate-800 dark:text-slate-100 truncate">
                POST {WEBHOOK_ENDPOINT_PATH}
              </code>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 gap-1 text-xs shrink-0"
                onClick={handleCopyWebhookPath}
              >
                {copiedWebhook ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                    Tersalin
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Salin
                  </>
                )}
              </Button>
            </div>

            <div className="flex items-start gap-2 rounded-lg bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200/70 dark:border-sky-900/50 p-2.5 text-[11px] leading-relaxed text-sky-900 dark:text-sky-200">
              <Info className="h-3.5 w-3.5 mt-0.5 shrink-0 text-sky-600 dark:text-sky-400" />
              <p>
                Daftarkan webhook Telegram hanya ke domain <strong>Production</strong> (bukan URL
                Preview yang terkunci autentikasi Vercel). Pastikan{" "}
                <code className="font-mono">TELEGRAM_WEBHOOK_SECRET</code> cocok dengan parameter{" "}
                <code className="font-mono">secret_token</code> saat registrasi. Perintah{" "}
                <code className="font-mono">/ping</code> didukung untuk cek status aktif bot.
              </p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Right Column: Test Message Form */}
      <Card className="lg:col-span-7 border-slate-200 dark:border-slate-800 shadow-sm">
        <CardHeader className="pb-4">
          <CardTitle className="text-base flex items-center gap-2">
            <Send className="h-4 w-4 text-sky-600 dark:text-sky-400" />
            Uji Kirim Pesan Telegram
          </CardTitle>
          <CardDescription className="text-xs">
            Kirim pesan uji langsung melalui server untuk memverifikasi alur notifikasi Prakirawan
            ke chat atau topik grup tujuan.
          </CardDescription>
        </CardHeader>

        <CardContent>
          <form onSubmit={handleSendTest} className="space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="telegram-test-message" className="text-xs font-medium">
                  Isi Pesan Uji
                </Label>
                <div className="flex items-center gap-2">
                  <span
                    className={`text-[11px] font-mono tabular-nums ${
                      isOverLimit
                        ? "text-rose-600 dark:text-rose-400 font-semibold"
                        : "text-slate-400"
                    }`}
                  >
                    {charCount} / {MAX_MESSAGE_LENGTH}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2 text-[11px] gap-1 text-slate-600 dark:text-slate-300"
                    onClick={handleResetTemplate}
                    disabled={sending}
                  >
                    <RotateCcw className="h-3 w-3" />
                    Reset Template
                  </Button>
                </div>
              </div>

              <Textarea
                id="telegram-test-message"
                rows={6}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Tulis pesan uji untuk dikirim ke Telegram..."
                className="font-mono text-xs leading-relaxed resize-y"
                disabled={sending}
              />
              {parseMode === "HTML" && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Mode HTML mendukung tag dasar Telegram seperti{" "}
                  <code className="font-mono">&lt;b&gt;</code>,{" "}
                  <code className="font-mono">&lt;i&gt;</code>,{" "}
                  <code className="font-mono">&lt;code&gt;</code>, dan{" "}
                  <code className="font-mono">&lt;a href=&quot;...&quot;&gt;</code>.
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="telegram-parse-mode" className="text-xs font-medium">
                  Format Pesan
                </Label>
                <Select
                  value={parseMode}
                  onValueChange={(val) => handleParseModeChange(val as TelegramParseMode)}
                  disabled={sending}
                >
                  <SelectTrigger id="telegram-parse-mode" className="h-9 text-xs">
                    <SelectValue placeholder="Pilih format" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="plain">Teks Biasa</SelectItem>
                    <SelectItem value="HTML">HTML</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="telegram-chat-id" className="text-xs font-medium">
                  Override Chat ID{" "}
                  <span className="font-normal text-slate-400">(opsional)</span>
                </Label>
                <Input
                  id="telegram-chat-id"
                  type="text"
                  value={overrideChatId}
                  onChange={(e) => setOverrideChatId(e.target.value)}
                  placeholder="Default server"
                  className="h-9 text-xs font-mono"
                  disabled={sending}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="telegram-thread-id" className="text-xs font-medium">
                  Topic / Thread ID{" "}
                  <span className="font-normal text-slate-400">(opsional)</span>
                </Label>
                <Input
                  id="telegram-thread-id"
                  type="text"
                  inputMode="numeric"
                  value={overrideThreadId}
                  onChange={(e) => setOverrideThreadId(e.target.value)}
                  placeholder="Default server"
                  className="h-9 text-xs font-mono"
                  disabled={sending}
                />
              </div>
            </div>

            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Kosongkan <em>Override Chat ID</em> dan <em>Topic / Thread ID</em> untuk otomatis
              menggunakan nilai default yang tersimpan pada environment server.
            </p>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <Button
                type="submit"
                className="w-full sm:w-auto gap-2 bg-sky-600 hover:bg-sky-700 text-white"
                disabled={sending || !message.trim() || isOverLimit}
              >
                {sending ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Mengirim ke Telegram...
                  </>
                ) : (
                  <>
                    <Send className="h-4 w-4" />
                    Kirim Uji ke Telegram
                  </>
                )}
              </Button>
            </div>

            {sendSuccess && (
              <Alert className="border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <AlertTitle className="text-xs font-semibold">
                  Pesan Uji Berhasil Dikirim
                </AlertTitle>
                <AlertDescription className="text-xs space-y-1 pt-0.5">
                  <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px]">
                    <span>message_id: #{sendSuccess.messageId}</span>
                    <span>chat_id: {sendSuccess.chatIdUsed}</span>
                    {sendSuccess.messageThreadIdUsed !== null && (
                      <span>thread_id: {sendSuccess.messageThreadIdUsed}</span>
                    )}
                  </div>
                  <div className="text-[11px] opacity-90">
                    Dikirim pada {formatWibTimestamp(sendSuccess.sentAt)}
                  </div>
                </AlertDescription>
              </Alert>
            )}

            {sendError && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertTitle className="text-xs font-semibold">Gagal Mengirim Pesan</AlertTitle>
                <AlertDescription className="text-xs">{sendError}</AlertDescription>
              </Alert>
            )}
          </form>
        </CardContent>
      </Card>
      </div>

      {/* Daily Automated 07:05 WIB Infographic Report Card */}
      {user && <TelegramDailyReportCard user={user} />}
    </div>
  );
}
