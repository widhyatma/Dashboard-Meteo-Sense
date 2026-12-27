"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  CircleDot,
  Clock,
  Info,
  ListChecks,
  Loader2,
  Lock,
  MinusCircle,
  RefreshCw,
  Send,
  ShieldAlert,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import type {
  PwsDeviceConfigClient,
  PwsStationSyncResultItem,
  PwsVariableStatus,
} from "@/lib/pws-sync/clientTypes";

interface WindyVariableInspectorDialogProps {
  config: PwsDeviceConfigClient | null;
  isAdmin: boolean;
  onOpenChange: (open: boolean) => void;
  onRunDryRun: (config: PwsDeviceConfigClient) => Promise<PwsStationSyncResultItem | null>;
  onSaveVariableSettings: (
    config: PwsDeviceConfigClient,
    settings: { excludedParams: string[]; zeroFallbackParams: string[] }
  ) => Promise<PwsDeviceConfigClient | null>;
  onSyncNow: (config: PwsDeviceConfigClient) => Promise<void>;
}

function renderVarStatusBadge(status: PwsVariableStatus) {
  if (status === "ready") {
    return (
      <Badge
        variant="outline"
        className="gap-1 text-[10px] font-medium border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300"
      >
        <CheckCircle2 className="h-3 w-3" /> Siap Kirim
      </Badge>
    );
  }
  if (status === "open_meteo") {
    return (
      <Badge
        variant="outline"
        className="gap-1 text-[10px] font-medium border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-800/70 dark:bg-violet-950/50 dark:text-violet-300"
      >
        <CircleDot className="h-3 w-3" /> Open-Meteo
      </Badge>
    );
  }
  if (status === "zero_fallback") {
    return (
      <Badge
        variant="outline"
        className="gap-1 text-[10px] font-medium border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300"
      >
        <CircleDot className="h-3 w-3" /> Default 0 (Kosong)
      </Badge>
    );
  }
  if (status === "excluded") {
    return (
      <Badge
        variant="outline"
        className="gap-1 text-[10px] font-medium border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300"
      >
        <MinusCircle className="h-3 w-3" /> Nonaktif
      </Badge>
    );
  }
  return (
    <Badge
      variant="outline"
      className="text-[10px] font-normal border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-400"
    >
      Kosong
    </Badge>
  );
}

function renderGuardBadge(label: string, triggered: boolean, detail: string) {
  return (
    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-2.5 space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
          {label}
        </span>
        <Badge
          variant="outline"
          className={
            triggered
              ? "text-[10px] font-medium border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
              : "text-[10px] font-medium border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
          }
        >
          {triggered ? "Aktif (Skip)" : "Lolos"}
        </Badge>
      </div>
      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">{detail}</p>
    </div>
  );
}

export function WindyVariableInspectorDialog({
  config,
  isAdmin,
  onOpenChange,
  onRunDryRun,
  onSaveVariableSettings,
  onSyncNow,
}: WindyVariableInspectorDialogProps) {
  const [loading, setLoading] = useState(false);
  const [savingParam, setSavingParam] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<PwsStationSyncResultItem | null>(null);
  const [localExcluded, setLocalExcluded] = useState<string[]>([]);
  const [localZeroFallback, setLocalZeroFallback] = useState<string[]>([]);

  const providerLabel = config?.provider === "wunderground" ? "Wunderground" : "Windy";

  const loadPreview = useCallback(
    async (target: PwsDeviceConfigClient) => {
      setLoading(true);
      setError(null);
      try {
        const res = await onRunDryRun(target);
        setPreview(res);
        setLocalExcluded(res?.excludedParams ?? target.excludedParams ?? []);
        setLocalZeroFallback(res?.zeroFallbackParams ?? target.zeroFallbackParams ?? []);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : `Gagal memuat preview variabel ${providerLabel}.`
        );
      } finally {
        setLoading(false);
      }
    },
    [onRunDryRun, providerLabel]
  );

  const activeConfigId = config?.id ?? null;

  useEffect(() => {
    if (!config || !activeConfigId) {
      setPreview(null);
      setError(null);
      return;
    }
    setLocalExcluded(config.excludedParams ?? []);
    setLocalZeroFallback(config.zeroFallbackParams ?? []);
    loadPreview(config);
    // Hanya memuat ulang otomatis saat stasiun yang diinspeksi berubah
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeConfigId]);

  const persistSettingsAndReload = async (
    param: string,
    nextExcluded: string[],
    nextZeroFallback: string[]
  ) => {
    if (!config || !isAdmin) return;
    setSavingParam(param);
    setError(null);
    try {
      const updated = await onSaveVariableSettings(config, {
        excludedParams: nextExcluded,
        zeroFallbackParams: nextZeroFallback,
      });
      const targetForPreview = updated ?? {
        ...config,
        excludedParams: nextExcluded,
        zeroFallbackParams: nextZeroFallback,
      };
      setLocalExcluded(targetForPreview.excludedParams ?? nextExcluded);
      setLocalZeroFallback(targetForPreview.zeroFallbackParams ?? nextZeroFallback);
      await loadPreview(targetForPreview);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Gagal menyimpan pengaturan variabel."
      );
    } finally {
      setSavingParam(null);
    }
  };

  const handleToggleSendParam = async (param: string, checked: boolean) => {
    const nextExcluded = checked
      ? localExcluded.filter((p) => p !== param)
      : Array.from(new Set([...localExcluded, param]));
    await persistSettingsAndReload(param, nextExcluded, localZeroFallback);
  };

  const handleToggleZeroFallbackParam = async (param: string, checked: boolean) => {
    const nextZeroFallback = checked
      ? Array.from(new Set([...localZeroFallback, param]))
      : localZeroFallback.filter((p) => p !== param);
    await persistSettingsAndReload(param, localExcluded, nextZeroFallback);
  };

  const handleSyncClick = async () => {
    if (!config || !isAdmin) return;
    setSyncing(true);
    setError(null);
    try {
      await onSyncNow(config);
      await loadPreview(config);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : `Gagal menjalankan sinkronisasi ke ${providerLabel}.`
      );
    } finally {
      setSyncing(false);
    }
  };

  const readyCount =
    preview?.variables?.filter(
      (v) => v.status === "ready" || v.status === "open_meteo" || v.status === "zero_fallback"
    ).length ?? 0;
  const openMeteoCount =
    preview?.variables?.filter((v) => v.status === "open_meteo").length ?? 0;
  const zeroFallbackCount =
    preview?.variables?.filter((v) => v.status === "zero_fallback").length ?? 0;
  const totalVars = preview?.variables?.length ?? (config?.provider === "wunderground" ? 16 : 14);

  return (
    <Dialog open={Boolean(config)} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl max-h-[90vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-slate-100">
            <ListChecks className="h-4 w-4 text-sky-600 dark:text-sky-400" />
            <span>Inspektor Variabel &amp; Dry-Run {providerLabel}</span>
            {config && (
              <Badge
                variant="outline"
                className="font-mono text-[10px] border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800 dark:bg-sky-950/50 dark:text-sky-300"
              >
                {config.deviceId} → {config.stationId}
              </Badge>
            )}
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-500 dark:text-slate-400">
            Pratinjau langsung payload telemetri Firebase RTDB terkalibrasi tanpa mengirim ke API{" "}
            {providerLabel} dan tanpa mengubah status sinkronisasi.
          </DialogDescription>
        </DialogHeader>

        {loading && !preview ? (
          <div className="space-y-3 py-2">
            <Skeleton className="h-20 w-full rounded-lg" />
            <Skeleton className="h-64 w-full rounded-lg" />
          </div>
        ) : (
          <div className="space-y-4">
            {error && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
                {error}
              </div>
            )}

            {/* Guard & Timestamp Summary */}
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/30 p-3 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <Clock className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                  <span className="text-slate-600 dark:text-slate-300">
                    Data RTDB Terakhir:{" "}
                    <strong className="font-mono text-slate-900 dark:text-slate-100">
                      {preview?.rawDataTimestampWib || "Belum ada"}
                    </strong>
                    {preview?.rawDataTimestampUtc && (
                      <span className="text-slate-500 dark:text-slate-400 font-mono ml-1.5">
                        ({preview.rawDataTimestampUtc})
                      </span>
                    )}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {preview?.guards?.stale.ageMinutes != null && (
                    <Badge variant="secondary" className="text-[11px] tabular-nums">
                      Umur: {preview.guards.stale.ageMinutes} menit
                    </Badge>
                  )}
                  <Badge variant="outline" className="text-[11px] tabular-nums">
                    {readyCount} / {totalVars} parameter siap kirim
                    {openMeteoCount > 0 ? ` (${openMeteoCount} Open-Meteo)` : ""}
                    {zeroFallbackCount > 0 ? ` (${zeroFallbackCount} default 0)` : ""}
                  </Badge>
                </div>
              </div>

              {preview?.guards && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {renderGuardBadge(
                    `Stale Guard (>${preview.guards.stale.maxAgeMinutes}m)`,
                    preview.guards.stale.triggered,
                    preview.guards.stale.detail
                  )}
                  {renderGuardBadge(
                    "Duplicate Guard",
                    preview.guards.duplicate.triggered,
                    preview.guards.duplicate.detail
                  )}
                  {renderGuardBadge(
                    "Rate-Limit Guard",
                    preview.guards.rateLimit.triggered,
                    preview.guards.rateLimit.detail
                  )}
                </div>
              )}

              {config?.provider === "wunderground" && config.applyBias && config.bias && (
                <div className="flex flex-wrap items-center gap-2 rounded-md border border-indigo-200/80 bg-indigo-50/70 px-2.5 py-1.5 text-[11px] text-indigo-800 dark:border-indigo-900/60 dark:bg-indigo-950/30 dark:text-indigo-200">
                  <span className="font-semibold">Koreksi Bias WU Aktif:</span>
                  <span className="font-mono">
                    T {config.bias.temp >= 0 ? "+" : ""}{config.bias.temp}°C · RH {config.bias.humi >= 0 ? "+" : ""}{config.bias.humi}% · P {config.bias.pres >= 0 ? "+" : ""}{config.bias.pres} hPa · Td {config.bias.dew >= 0 ? "+" : ""}{config.bias.dew}°C
                  </span>
                </div>
              )}

              {preview?.openMeteoWarning && (
                <div className="flex items-center gap-2 rounded-md border border-amber-200/80 bg-amber-50/70 px-2.5 py-1.5 text-[11px] text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                  <span>Peringatan Open-Meteo: {preview.openMeteoWarning}</span>
                </div>
              )}

              {preview && preview.status !== "synced" && (
                <div className="flex items-center gap-2 rounded-md border border-amber-200/80 bg-amber-50/70 px-2.5 py-1.5 text-[11px] text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                  <span>Simulasi Sync: {preview.message}</span>
                </div>
              )}
            </div>

            {/* Petunjuk opsi Default 0 */}
            <div className="flex items-start gap-2 rounded-lg border border-sky-200/80 bg-sky-50/60 px-3 py-2 text-[11px] text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-sky-200">
              <Info className="h-3.5 w-3.5 mt-0.5 text-sky-600 dark:text-sky-400 shrink-0" />
              <span>
                Opsi <strong>Default 0 jika kosong</strong> disarankan khusus untuk parameter seperti
                curah hujan (<code className="font-mono">precip</code> /{" "}
                <code className="font-mono">rainin</code>) pada stasiun yang memiliki sensor hujan
                fisik. Toggle dinonaktifkan untuk tekanan udara (
                <code className="font-mono">mbar</code> / <code className="font-mono">baromin</code>
                ), parameter non-numerik, serta parameter termodinamika.
              </span>
            </div>

            {/* Parameters Table */}
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-3 py-2.5 font-medium w-10 text-center">Kirim</th>
                    <th className="px-3 py-2.5 font-medium w-28 text-center">
                      Default <code className="font-mono">0</code> jika kosong
                    </th>
                    <th className="px-3 py-2.5 font-medium">Parameter {providerLabel}</th>
                    <th className="px-3 py-2.5 font-medium">Sumber Firebase</th>
                    <th className="px-3 py-2.5 font-medium text-right">Mentah</th>
                    <th className="px-3 py-2.5 font-medium text-right">Terkonversi</th>
                    <th className="px-3 py-2.5 font-medium text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(preview?.variables ?? []).map((item) => {
                    const isChecked = item.status !== "excluded";
                    const isZeroFallbackChecked = localZeroFallback.includes(item.param);
                    const isSavingThis = savingParam === item.param;
                    return (
                      <tr
                        key={item.param}
                        className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30"
                      >
                        <td className="px-3 py-2 text-center">
                          {item.togglable ? (
                            <Checkbox
                              checked={isChecked}
                              disabled={!isAdmin || isSavingThis}
                              aria-label={`Aktifkan parameter ${item.param}`}
                              onCheckedChange={(val) =>
                                handleToggleSendParam(item.param, val === true)
                              }
                            />
                          ) : (
                            <span
                              title={`Parameter wajib protokol ${providerLabel}`}
                              className="inline-flex items-center justify-center text-slate-400"
                            >
                              <Lock className="h-3.5 w-3.5" />
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-center">
                          <Checkbox
                            checked={item.zeroFallbackAllowed ? isZeroFallbackChecked : false}
                            disabled={!isAdmin || !item.zeroFallbackAllowed || isSavingThis}
                            title={
                              item.zeroFallbackAllowed
                                ? `Isi nilai 0 otomatis bila sensor ${item.param} kosong`
                                : "Tidak berlaku untuk parameter non-numerik, tekanan udara (mbar / baromin), atau parameter suhu/RH"
                            }
                            aria-label={`Default 0 jika kosong untuk ${item.param}`}
                            onCheckedChange={(val) =>
                              handleToggleZeroFallbackParam(item.param, val === true)
                            }
                          />
                        </td>
                        <td className="px-3 py-2">
                          <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {item.param}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {item.label}
                          </div>
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {item.sourceField}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {item.rawValue !== null ? String(item.rawValue) : "—"}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                          {item.convertedValue !== null ? String(item.convertedValue) : "—"}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {renderVarStatusBadge(item.status)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <DialogFooter className="flex-col sm:flex-row gap-2 sm:justify-between">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            Tutup
          </Button>
          <div className="flex flex-wrap items-center gap-2 justify-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5"
              disabled={!config || loading || syncing}
              onClick={() => config && loadPreview(config)}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh Preview
            </Button>
            {isAdmin && (
              <Button
                type="button"
                size="sm"
                className="gap-1.5"
                disabled={!config || loading || syncing}
                onClick={handleSyncClick}
              >
                {syncing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                Sync Sekarang ke {providerLabel}
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
