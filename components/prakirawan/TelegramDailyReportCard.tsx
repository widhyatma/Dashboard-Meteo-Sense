// components/prakirawan/TelegramDailyReportCard.tsx
"use client";

import React, { useCallback, useEffect, useState } from "react";
import type { User } from "firebase/auth";
import {
  AlertCircle,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Eye,
  FileImage,
  Loader2,
  Save,
  Send,
  XCircle,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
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
  TelegramDailyReportConfig,
  TelegramDailyReportRunResponse,
  TelegramDailyReportStatus,
  TelegramDailyStationOption,
  TelegramObservationMode,
} from "@/lib/telegramTypes";
import {
  fetchDailyReportConfig,
  runDailyReport,
  saveDailyReportConfig,
  TelegramApiError,
} from "@/components/prakirawan/telegramClient";

const PRODUCTION_CRON_ENDPOINT = "https://meteo.jeris.web.id/api/telegram/daily-report";

function getYesterdayWibYmd(): string {
  const nowWibMs = Date.now() + 7 * 3600_000 - 24 * 3600_000;
  const d = new Date(nowWibMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatWibDateTime(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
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

function stripSimpleHtmlTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

interface TelegramDailyReportCardProps {
  user: User;
}

export default function TelegramDailyReportCard({ user }: TelegramDailyReportCardProps) {
  const { toast } = useToast();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [stations, setStations] = useState<TelegramDailyStationOption[]>([]);
  const [status, setStatus] = useState<TelegramDailyReportStatus | null>(null);
  const [cronSecretConfigured, setCronSecretConfigured] = useState<boolean>(false);

  // Editable config fields
  const [enabled, setEnabled] = useState<boolean>(true);
  const [sensorId, setSensorId] = useState<string>("id-05");
  const [observationMode, setObservationMode] = useState<TelegramObservationMode>("utc");
  const [includeForecast, setIncludeForecast] = useState<boolean>(true);
  const [useCalibration, setUseCalibration] = useState<boolean>(true);
  const [targetChatId, setTargetChatId] = useState<string>("");
  const [targetThreadId, setTargetThreadId] = useState<string>("");

  // Manual preview / send date override
  const [testDate, setTestDate] = useState<string>(() => getYesterdayWibYmd());

  // Action states
  const [saving, setSaving] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [sendingNow, setSendingNow] = useState(false);
  const [previewResult, setPreviewResult] = useState<TelegramDailyReportRunResponse | null>(null);
  const [sendResult, setSendResult] = useState<TelegramDailyReportRunResponse | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Collapsible cron guide
  const [showCronGuide, setShowCronGuide] = useState(false);
  const [copiedCronUrl, setCopiedCronUrl] = useState(false);

  const hydrateFromConfig = (cfg: TelegramDailyReportConfig) => {
    setEnabled(cfg.enabled);
    setSensorId(cfg.sensorId || "id-05");
    setObservationMode(cfg.observationMode || "utc");
    setIncludeForecast(cfg.includeForecast);
    setUseCalibration(cfg.useCalibration);
    setTargetChatId(cfg.targetChatId || "");
    setTargetThreadId(cfg.targetThreadId !== null ? String(cfg.targetThreadId) : "");
  };

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await fetchDailyReportConfig(user);
      hydrateFromConfig(data.config);
      setStatus(data.status);
      setCronSecretConfigured(data.cronSecretConfigured);
      setStations(data.stations);
    } catch (err) {
      const msg =
        err instanceof TelegramApiError
          ? err.message
          : "Gagal memuat konfigurasi laporan harian otomatis.";
      setLoadError(msg);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const handleSaveConfig = async () => {
    setSaving(true);
    setActionError(null);
    try {
      const updated = await saveDailyReportConfig(user, {
        enabled,
        sensorId,
        observationMode,
        includeForecast,
        useCalibration,
        targetChatId: targetChatId.trim(),
        targetThreadId: targetThreadId.trim() === "" ? null : targetThreadId.trim(),
      });
      hydrateFromConfig(updated.config);
      setStatus(updated.status);
      setCronSecretConfigured(updated.cronSecretConfigured);
      toast({
        title: "Pengaturan Disimpan",
        description: `Laporan harian otomatis diatur untuk stasiun ${updated.config.sensorId}.`,
      });
    } catch (err) {
      const msg =
        err instanceof TelegramApiError ? err.message : "Gagal menyimpan konfigurasi.";
      setActionError(msg);
      toast({
        variant: "destructive",
        title: "Gagal Menyimpan",
        description: msg,
      });
    } finally {
      setSaving(false);
    }
  };

  const handlePreviewImage = async () => {
    setPreviewing(true);
    setActionError(null);
    try {
      const res = await runDailyReport(user, {
        dryRun: true,
        date: testDate || undefined,
        sensorId,
        observationMode,
        includeForecast,
        useCalibration,
      });
      setPreviewResult(res);
      toast({
        title: "Pratinjau Infografis Siap",
        description: `Poster 1080×1350 untuk ${res.sensorName} (${res.reportDate}) berhasil dirender.`,
      });
    } catch (err) {
      const msg =
        err instanceof TelegramApiError ? err.message : "Gagal merender pratinjau infografis.";
      setActionError(msg);
      setPreviewResult(null);
      toast({
        variant: "destructive",
        title: "Gagal Merender Pratinjau",
        description: msg,
      });
    } finally {
      setPreviewing(false);
    }
  };

  const handleSendNow = async () => {
    setSendingNow(true);
    setActionError(null);
    setSendResult(null);
    try {
      const res = await runDailyReport(user, {
        dryRun: false,
        force: true,
        date: testDate || undefined,
        sensorId,
        observationMode,
        includeForecast,
        useCalibration,
        targetChatId: targetChatId.trim() || undefined,
        targetThreadId: targetThreadId.trim() || undefined,
      });
      setSendResult(res);
      toast({
        title: "Infografis Laporan Harian Terkirim",
        description: `Foto laporan ${res.sensorName} (${res.reportDate}) terkirim (Message ID #${res.messageId ?? "-"}).`,
      });
      void loadConfig();
    } catch (err) {
      const msg =
        err instanceof TelegramApiError
          ? err.message
          : "Gagal mengirim gambar laporan harian ke Telegram.";
      setActionError(msg);
      toast({
        variant: "destructive",
        title: "Pengiriman Gagal",
        description: msg,
      });
    } finally {
      setSendingNow(false);
    }
  };

  const handleDownloadPreviewPng = () => {
    if (!previewResult?.imageDataUrl) return;
    const link = document.createElement("a");
    link.href = previewResult.imageDataUrl;
    link.download = `Infografis_Harian_${previewResult.sensorId}_${previewResult.reportDate}_${previewResult.observationMode.toUpperCase()}.png`;
    link.click();
  };

  const handleCopyCronEndpoint = async () => {
    try {
      await navigator.clipboard.writeText(PRODUCTION_CRON_ENDPOINT);
      setCopiedCronUrl(true);
      setTimeout(() => setCopiedCronUrl(false), 2000);
    } catch {
      toast({
        variant: "destructive",
        title: "Gagal Menyalin",
        description: "Browser tidak mengizinkan akses clipboard.",
      });
    }
  };

  const stationOptions: TelegramDailyStationOption[] =
    stations.length > 0
      ? stations.some((s) => s.id === sensorId)
        ? stations
        : [{ id: sensorId, name: sensorId.toUpperCase(), location: "" }, ...stations]
      : [{ id: "id-05", name: "Stasiun id-05", location: "" }];

  if (loading) {
    return <Skeleton className="h-72 w-full rounded-xl" />;
  }

  return (
    <Card className="border-slate-200 dark:border-slate-800 shadow-sm">
      <CardHeader className="pb-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <CardTitle className="text-base flex items-center gap-2">
              <FileImage className="h-4 w-4 text-sky-600 dark:text-sky-400" />
              Laporan Cuaca Harian Otomatis (07:05 WIB)
            </CardTitle>
            <CardDescription className="text-xs">
              Render poster infografis PNG 1080×1350 di server untuk stasiun utama dan kirim
              otomatis ke Telegram setiap pagi melalui <code className="font-mono">cron-job.org</code>.
            </CardDescription>
          </div>

          <div className="flex items-center gap-3 self-start sm:self-center">
            <div className="flex items-center gap-2">
              <Switch
                id="daily-report-enabled"
                checked={enabled}
                onCheckedChange={setEnabled}
                disabled={saving}
              />
              <Label htmlFor="daily-report-enabled" className="text-xs font-medium cursor-pointer">
                {enabled ? "Otomatis Aktif" : "Nonaktif"}
              </Label>
            </div>
            <Badge
              variant="outline"
              className={
                cronSecretConfigured
                  ? "text-[11px] border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                  : "text-[11px] border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300"
              }
            >
              {cronSecretConfigured ? "Cron Secret Siap" : "Cron Secret Kosong"}
            </Badge>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-5">
        {loadError && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle className="text-xs font-semibold">Gagal Memuat Pengaturan</AlertTitle>
            <AlertDescription className="text-xs">{loadError}</AlertDescription>
          </Alert>
        )}

        {/* Last Execution Status Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-3.5 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <CalendarClock className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" />
            <span className="font-medium text-slate-700 dark:text-slate-200">
              Eksekusi Terakhir:
            </span>
            {status?.lastStatus === "sent" ? (
              <Badge
                variant="outline"
                className="gap-1 text-[11px] border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
              >
                <CheckCircle2 className="h-3 w-3" />
                Terkirim (#{status.lastMessageId ?? "-"})
              </Badge>
            ) : status?.lastStatus === "skipped" ? (
              <Badge
                variant="outline"
                className="text-[11px] border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300"
              >
                Dilewati
              </Badge>
            ) : status?.lastStatus === "failed" ? (
              <Badge
                variant="outline"
                className="gap-1 text-[11px] border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
              >
                <XCircle className="h-3 w-3" />
                Gagal
              </Badge>
            ) : (
              <span className="text-slate-500 dark:text-slate-400">Belum pernah dijalankan</span>
            )}
          </div>
          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            {status?.lastRunAt
              ? `${formatWibDateTime(status.lastRunAt)}${
                  status.lastReportDate ? ` · Data ${status.lastReportDate}` : ""
                }`
              : "Jadwal harian: 07:05 WIB"}
          </div>
        </div>

        {/* Settings Form Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="space-y-1.5">
            <Label htmlFor="daily-sensor-id" className="text-xs font-medium">
              Stasiun Utama
            </Label>
            <Select value={sensorId} onValueChange={setSensorId} disabled={saving || previewing || sendingNow}>
              <SelectTrigger id="daily-sensor-id" className="h-9 text-xs">
                <SelectValue placeholder="Pilih stasiun" />
              </SelectTrigger>
              <SelectContent>
                {stationOptions.map((st) => (
                  <SelectItem key={st.id} value={st.id}>
                    {st.id} — {st.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="daily-obs-mode" className="text-xs font-medium">
              Standar Pengamatan
            </Label>
            <Select
              value={observationMode}
              onValueChange={(v) => setObservationMode(v as TelegramObservationMode)}
              disabled={saving || previewing || sendingNow}
            >
              <SelectTrigger id="daily-obs-mode" className="h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="utc">UTC Sinoptik (07:00–07:00 WIB)</SelectItem>
                <SelectItem value="calendar">Kalender Lokal (00:00–23:59 WIB)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="daily-test-date" className="text-xs font-medium">
              Tanggal Pratinjau / Uji
            </Label>
            <Input
              id="daily-test-date"
              type="date"
              value={testDate}
              onChange={(e) => setTestDate(e.target.value)}
              className="h-9 text-xs font-mono"
              disabled={previewing || sendingNow}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="daily-override-chat" className="text-xs font-medium">
              Override Chat ID <span className="font-normal text-slate-400">(opsional)</span>
            </Label>
            <Input
              id="daily-override-chat"
              type="text"
              value={targetChatId}
              onChange={(e) => setTargetChatId(e.target.value)}
              placeholder="Default TELEGRAM_CHAT_ID"
              className="h-9 text-xs font-mono"
              disabled={saving || sendingNow}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center">
          <div className="flex items-center gap-2">
            <Switch
              id="daily-include-forecast"
              checked={includeForecast}
              onCheckedChange={setIncludeForecast}
              disabled={saving}
            />
            <Label htmlFor="daily-include-forecast" className="text-xs cursor-pointer">
              Sertakan prakiraan hari ini di caption
            </Label>
          </div>

          <div className="flex items-center gap-2">
            <Switch
              id="daily-use-calibration"
              checked={useCalibration}
              onCheckedChange={setUseCalibration}
              disabled={saving}
            />
            <Label htmlFor="daily-use-calibration" className="text-xs cursor-pointer">
              Terapkan kalibrasi sensor
            </Label>
          </div>

          <div className="flex items-center gap-2">
            <Label htmlFor="daily-thread-id" className="text-xs shrink-0 text-slate-500">
              Topic ID:
            </Label>
            <Input
              id="daily-thread-id"
              type="text"
              inputMode="numeric"
              value={targetThreadId}
              onChange={(e) => setTargetThreadId(e.target.value)}
              placeholder="Opsional"
              className="h-8 text-xs font-mono"
              disabled={saving || sendingNow}
            />
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={handleSaveConfig}
            disabled={saving || previewing || sendingNow}
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            Simpan Pengaturan
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            className="gap-1.5 border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-300 hover:bg-sky-50 dark:hover:bg-sky-950/40"
            onClick={handlePreviewImage}
            disabled={previewing || sendingNow}
          >
            {previewing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Eye className="h-3.5 w-3.5" />
            )}
            {previewing ? "Merender PNG..." : "Pratinjau Infografis PNG"}
          </Button>

          <Button
            type="button"
            size="sm"
            className="gap-1.5 bg-sky-600 hover:bg-sky-700 text-white"
            onClick={handleSendNow}
            disabled={sendingNow || previewing}
          >
            {sendingNow ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            {sendingNow ? "Mengirim Foto..." : "Kirim Laporan Sekarang"}
          </Button>
        </div>

        {actionError && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle className="text-xs font-semibold">Operasi Gagal</AlertTitle>
            <AlertDescription className="text-xs">{actionError}</AlertDescription>
          </Alert>
        )}

        {sendResult && !sendResult.dryRun && (
          <Alert className="border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <AlertTitle className="text-xs font-semibold">
              Infografis Laporan Harian Berhasil Dikirim
            </AlertTitle>
            <AlertDescription className="text-xs space-y-1 pt-0.5">
              <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px]">
                <span>message_id: #{sendResult.messageId ?? "-"}</span>
                <span>chat_id: {sendResult.chatIdUsed ?? "-"}</span>
                <span>stasiun: {sendResult.sensorId}</span>
                <span>tanggal: {sendResult.reportDate}</span>
              </div>
              {sendResult.sentAt && (
                <div className="text-[11px] opacity-90">
                  Terkirim pada {formatWibDateTime(sendResult.sentAt)}
                </div>
              )}
            </AlertDescription>
          </Alert>
        )}

        {/* Live Rendered PNG + Caption Preview */}
        {previewResult?.imageDataUrl && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                Pratinjau Hasil Render Server ({previewResult.sensorName} · {previewResult.reportDate})
              </div>
              <div className="flex items-center gap-2">
                {previewResult.imageByteLength ? (
                  <Badge variant="outline" className="text-[11px] font-mono">
                    1080×1350 PNG · {(previewResult.imageByteLength / 1024).toFixed(0)} KB
                  </Badge>
                ) : null}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 px-2.5 text-[11px] gap-1"
                  onClick={handleDownloadPreviewPng}
                >
                  <Download className="h-3 w-3" />
                  Unduh PNG
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
              <div className="md:col-span-5 flex justify-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={previewResult.imageDataUrl}
                  alt={`Infografis Laporan Harian ${previewResult.sensorId}`}
                  className="w-full max-w-[320px] rounded-2xl border border-slate-200 dark:border-slate-700 shadow-md bg-white"
                />
              </div>
              <div className="md:col-span-7 space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Pratinjau Caption Telegram ({previewResult.caption?.length ?? 0} / 1024 karakter)
                </div>
                <pre className="whitespace-pre-wrap break-words rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-3 text-xs leading-relaxed text-slate-800 dark:text-slate-200 font-sans">
                  {stripSimpleHtmlTags(previewResult.caption || "")}
                </pre>
                {previewResult.stats && (
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Total sampel pengamatan: <strong>{previewResult.stats.sampleCount}</strong> titik
                    data · Mode: <strong>{previewResult.observationMode.toUpperCase()}</strong>.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Collapsible cron-job.org Setup Guide */}
        <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 overflow-hidden">
          <button
            type="button"
            onClick={() => setShowCronGuide((prev) => !prev)}
            className="w-full flex items-center justify-between px-3.5 py-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-50/60 dark:bg-slate-900/40 hover:bg-slate-100/70 dark:hover:bg-slate-800/50 transition-colors"
          >
            <span>Panduan Setup Jadwal 07:05 WIB di cron-job.org</span>
            {showCronGuide ? (
              <ChevronUp className="h-4 w-4 text-slate-400" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-400" />
            )}
          </button>

          {showCronGuide && (
            <div className="p-3.5 space-y-2.5 text-xs text-slate-600 dark:text-slate-300 border-t border-slate-200/80 dark:border-slate-800">
              <div className="flex items-center justify-between gap-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2">
                <code className="font-mono text-[11px] truncate text-slate-800 dark:text-slate-100">
                  POST {PRODUCTION_CRON_ENDPOINT}
                </code>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-[11px] gap-1 shrink-0"
                  onClick={handleCopyCronEndpoint}
                >
                  {copiedCronUrl ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-600" />
                      Tersalin
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      Salin URL
                    </>
                  )}
                </Button>
              </div>

              <ul className="list-disc pl-4 space-y-1 text-[11px] leading-relaxed">
                <li>
                  <strong>Jadwal:</strong> Setiap hari pukul <strong>07:05</strong> zona waktu{" "}
                  <code className="font-mono">Asia/Jakarta</code> (atau{" "}
                  <code className="font-mono">5 0 * * *</code> dalam UTC).
                </li>
                <li>
                  <strong>Header Wajib:</strong>{" "}
                  <code className="font-mono">Authorization: Bearer &lt;TELEGRAM_CRON_SECRET&gt;</code>
                </li>
                <li>
                  <strong>Idempotency Guard:</strong> Server otomatis mencegah pengiriman ganda di
                  hari WIB yang sama bila cron terpanggil ulang.
                </li>
              </ul>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
