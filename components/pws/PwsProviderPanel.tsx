"use client";

import React from "react";
import {
  CheckCircle2,
  Clock,
  DownloadCloud,
  Edit,
  ExternalLink,
  KeyRound,
  ListChecks,
  Lock,
  Plus,
  Radio,
  RefreshCw,
  Send,
  Trash2,
  XCircle,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import {
  buildWundergroundDashboardUrl,
  PWS_PROVIDER_META,
  toPwsStatusCode,
  type PwsDeviceConfigClient,
  type PwsProvider,
  type PwsSyncStatus,
} from "@/lib/pws-sync/clientTypes";

interface PwsProviderPanelProps {
  provider: PwsProvider;
  configs: PwsDeviceConfigClient[];
  loading: boolean;
  isAdmin: boolean;
  syncingKey: string | null;
  importingWindy?: boolean;
  onAdd: () => void;
  onEdit: (config: PwsDeviceConfigClient) => void;
  onDelete: (config: PwsDeviceConfigClient) => void;
  onToggleEnabled: (config: PwsDeviceConfigClient, enabled: boolean) => void;
  onSyncOne: (config: PwsDeviceConfigClient) => void;
  onSyncAll: () => void;
  onImportWindy?: () => void;
  onInspectVariables?: (config: PwsDeviceConfigClient) => void;
}

function formatIsoTimestamp(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function renderSyncStatusBadge(status: PwsSyncStatus) {
  const code = toPwsStatusCode(status);
  switch (status) {
    case "synced":
      return (
        <Badge
          variant="outline"
          className="gap-1 text-[11px] font-medium border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300"
        >
          <CheckCircle2 className="h-3 w-3" /> {code}
        </Badge>
      );
    case "skipped":
      return (
        <Badge
          variant="outline"
          className="gap-1 text-[11px] font-medium border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300"
        >
          <Clock className="h-3 w-3" /> {code}
        </Badge>
      );
    case "failed":
      return (
        <Badge
          variant="outline"
          className="gap-1 text-[11px] font-medium border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300"
        >
          <XCircle className="h-3 w-3" /> {code}
        </Badge>
      );
    default:
      return (
        <Badge
          variant="outline"
          className="text-[11px] font-normal border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300"
        >
          Belum pernah
        </Badge>
      );
  }
}

function renderCredentialBadge(hasPassword: boolean) {
  if (hasPassword) {
    return (
      <Badge
        variant="outline"
        className="gap-1 text-[11px] font-medium border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300"
      >
        <KeyRound className="h-3 w-3" /> Password tersimpan
      </Badge>
    );
  }
  return (
    <Badge
      variant="outline"
      className="gap-1 text-[11px] font-medium border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300"
    >
      <Lock className="h-3 w-3" /> Belum diatur
    </Badge>
  );
}

export function PwsProviderPanel({
  provider,
  configs,
  loading,
  isAdmin,
  syncingKey,
  importingWindy = false,
  onAdd,
  onEdit,
  onDelete,
  onToggleEnabled,
  onSyncOne,
  onSyncAll,
  onImportWindy,
  onInspectVariables,
}: PwsProviderPanelProps) {
  const meta = PWS_PROVIDER_META[provider];
  const isWindy = provider === "windy";
  const activeCount = configs.filter((c) => c.enabled).length;

  const latestSyncAt = configs.reduce<string | null>((latest, item) => {
    if (!item.lastSyncAt) return latest;
    if (!latest) return item.lastSyncAt;
    return item.lastSyncAt > latest ? item.lastSyncAt : latest;
  }, null);

  const isBulkSyncing = syncingKey === `${provider}:all`;

  return (
    <div className="space-y-4">
      {/* Status Summary & Actions Card */}
      <Card
        className={`rounded-xl border border-slate-200 border-t-2 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs overflow-hidden ${isWindy
            ? "border-t-sky-500 dark:border-t-sky-500"
            : "border-t-indigo-500 dark:border-t-indigo-500"
          }`}
      >
        <CardHeader
          className={`pb-3 border-b border-slate-100 dark:border-slate-800 ${isWindy
              ? "bg-sky-50/35 dark:bg-sky-950/15"
              : "bg-indigo-50/35 dark:bg-indigo-950/15"
            }`}
        >
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <CardTitle className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {meta.title}
                </CardTitle>
                <Badge
                  variant="outline"
                  className={
                    isWindy
                      ? "text-[11px] font-medium border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800 dark:bg-sky-950/50 dark:text-sky-300"
                      : "text-[11px] font-medium border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-300"
                  }
                >
                  {meta.apiLabel}
                </Badge>
              </div>
              <CardDescription className="text-xs text-slate-500 dark:text-slate-400">
                {meta.description}
              </CardDescription>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isWindy && onImportWindy && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 text-xs gap-1.5 border-sky-200 bg-sky-50/70 text-sky-700 hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-300 dark:hover:bg-sky-900/50"
                  disabled={!isAdmin || importingWindy}
                  onClick={onImportWindy}
                >
                  <DownloadCloud className={`h-3.5 w-3.5 ${importingWindy ? "animate-pulse" : ""}`} />
                  {importingWindy ? "Menarik dari Windy..." : "Sinkronasi Daftar Stasiun Windy"}
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 text-xs gap-1.5"
                disabled={!isAdmin || configs.length === 0 || isBulkSyncing}
                onClick={onSyncAll}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isBulkSyncing ? "animate-spin" : ""}`} />
                Sync Semua {meta.shortName}
              </Button>
              <Button
                type="button"
                size="sm"
                className="h-8 text-xs gap-1.5"
                disabled={!isAdmin}
                onClick={onAdd}
              >
                <Plus className="h-3.5 w-3.5" />
                Tambah Perangkat
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-3 py-2.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Perangkat Aktif</div>
              <div className="mt-0.5 text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {activeCount}{" "}
                <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                  / {configs.length} terdaftar
                </span>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-3 py-2.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Sinkronisasi Terakhir</div>
              <div className="mt-0.5 text-sm font-medium tabular-nums text-slate-900 dark:text-slate-100">
                {latestSyncAt ? formatIsoTimestamp(latestSyncAt) : "Belum pernah"}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-3 py-2.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Hak Akses</div>
              <div className="mt-0.5 text-sm font-medium text-slate-900 dark:text-slate-100">
                {isAdmin ? "Admin (Baca & Tulis)" : "Baca Saja (Non-Admin)"}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Device List Card */}
      <Card className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs overflow-hidden">
        {loading ? (
          <CardContent className="p-4 space-y-3">
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-14 w-full rounded-lg" />
            ))}
          </CardContent>
        ) : configs.length === 0 ? (
          <CardContent className="py-12 px-4 text-center space-y-3">
            <div className="mx-auto w-10 h-10 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-400">
              <Radio className="h-5 w-5" />
            </div>
            <div className="space-y-1 max-w-md mx-auto">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Belum ada perangkat {meta.shortName} terdaftar
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Tambahkan node AWS (seperti <code className="font-mono">id-01</code>,{" "}
                <code className="font-mono">id-03</code>, <code className="font-mono">id-05</code>, atau perangkat baru) untuk mengatur sinkronisasi ke {meta.title}.
              </p>
            </div>
            {isAdmin && (
              <Button type="button" size="sm" variant="outline" className="h-8 text-xs gap-1.5" onClick={onAdd}>
                <Plus className="h-3.5 w-3.5" />
                Tambah Perangkat {meta.shortName}
              </Button>
            )}
          </CardContent>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-3 font-medium">Perangkat</th>
                    <th className="px-4 py-3 font-medium">Station ID</th>
                    <th className="px-4 py-3 font-medium">Aktif</th>
                    <th className="px-4 py-3 font-medium">Kredensial</th>
                    <th className="px-4 py-3 font-medium">Status Sync</th>
                    <th className="px-4 py-3 font-medium">Data Terakhir</th>
                    <th className="px-4 py-3 font-medium text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {configs.map((cfg) => {
                    const isSyncingOne = syncingKey === `${cfg.provider}:${cfg.deviceId}`;
                    const isUnmapped = !cfg.deviceId.trim();
                    return (
                      <tr
                        key={cfg.id}
                        className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30 transition-colors"
                      >
                        <td className="px-4 py-3">
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-2">
                              {isUnmapped ? (
                                <Badge
                                  variant="outline"
                                  className="text-[10px] font-medium border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
                                >
                                  Belum dipetakan
                                </Badge>
                              ) : (
                                <span className="inline-flex items-center rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-700 dark:text-slate-200">
                                  {cfg.deviceId}
                                </span>
                              )}
                              <span className="font-medium text-slate-900 dark:text-slate-100">
                                {cfg.label}
                              </span>
                            </div>
                            {cfg.lat != null && cfg.lon != null && (
                              <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                {cfg.lat.toFixed(4)}, {cfg.lon.toFixed(4)}
                              </div>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-700 dark:text-slate-300">
                          <div className="flex flex-col items-start gap-1">
                            {cfg.stationId ? (
                              cfg.provider === "wunderground" ? (
                                <a
                                  href={buildWundergroundDashboardUrl(cfg.stationId)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-indigo-700 dark:text-indigo-300 hover:underline"
                                >
                                  <span>{cfg.stationId}</span>
                                  <ExternalLink className="h-3 w-3 shrink-0" />
                                </a>
                              ) : (
                                <span>{cfg.stationId}</span>
                              )
                            ) : (
                              "—"
                            )}
                            {cfg.provider === "wunderground" && cfg.applyBias && (
                              <Badge
                                variant="outline"
                                className="text-[10px] font-sans font-medium border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-300"
                              >
                                Bias Aktif
                              </Badge>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <Switch
                            checked={cfg.enabled}
                            disabled={!isAdmin || isUnmapped}
                            aria-label={`Aktifkan sync ${cfg.deviceId || cfg.stationId}`}
                            onCheckedChange={(checked) => onToggleEnabled(cfg, checked)}
                          />
                        </td>
                        <td className="px-4 py-3">{renderCredentialBadge(cfg.hasPassword)}</td>
                        <td className="px-4 py-3">
                          <div className="space-y-0.5 max-w-[220px]">
                            {renderSyncStatusBadge(cfg.lastSyncStatus)}
                            {cfg.lastSyncAt && (
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                {formatIsoTimestamp(cfg.lastSyncAt)}
                              </div>
                            )}
                            {cfg.lastSyncMessage && (
                              <div
                                title={cfg.lastSyncMessage}
                                className="text-[11px] text-slate-500 dark:text-slate-400 truncate"
                              >
                                {cfg.lastSyncMessage}
                              </div>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 tabular-nums text-slate-600 dark:text-slate-300">
                          {formatIsoTimestamp(cfg.lastDataTimestamp)}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-1.5">
                            {onInspectVariables && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-7 px-2 text-[11px] gap-1"
                                disabled={!isAdmin || isUnmapped}
                                onClick={() => onInspectVariables(cfg)}
                              >
                                <ListChecks className="h-3 w-3 text-sky-600 dark:text-sky-400" />
                                Cek Variabel
                              </Button>
                            )}
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-7 px-2 text-[11px] gap-1"
                              disabled={!isAdmin || isUnmapped || isSyncingOne}
                              onClick={() => onSyncOne(cfg)}
                            >
                              {isSyncingOne ? (
                                <RefreshCw className="h-3 w-3 animate-spin" />
                              ) : (
                                <Send className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                              )}
                              Tes Kirim PWS
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-7 px-2 text-[11px] gap-1"
                              disabled={!isAdmin}
                              onClick={() => onEdit(cfg)}
                            >
                              <Edit className="h-3 w-3" />
                              {isUnmapped ? "Petakan" : "Edit"}
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                              disabled={!isAdmin}
                              aria-label={`Hapus ${cfg.label}`}
                              onClick={() => onDelete(cfg)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
              {configs.map((cfg) => {
                const isSyncingOne = syncingKey === `${cfg.provider}:${cfg.deviceId}`;
                const isUnmapped = !cfg.deviceId.trim();
                return (
                  <div key={cfg.id} className="p-4 space-y-3 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          {isUnmapped ? (
                            <Badge
                              variant="outline"
                              className="text-[10px] font-medium border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
                            >
                              Belum dipetakan
                            </Badge>
                          ) : (
                            <span className="inline-flex items-center rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-700 dark:text-slate-200">
                              {cfg.deviceId}
                            </span>
                          )}
                          <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {cfg.label}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono flex items-center gap-1.5 flex-wrap">
                          <span>Station ID:</span>
                          {cfg.stationId ? (
                            cfg.provider === "wunderground" ? (
                              <a
                                href={buildWundergroundDashboardUrl(cfg.stationId)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-indigo-700 dark:text-indigo-300 hover:underline"
                              >
                                {cfg.stationId}
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            ) : (
                              <span>{cfg.stationId}</span>
                            )
                          ) : (
                            "—"
                          )}
                          {cfg.provider === "wunderground" && cfg.applyBias && (
                            <Badge
                              variant="outline"
                              className="text-[10px] font-sans font-medium border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-300"
                            >
                              Bias Aktif
                            </Badge>
                          )}
                        </div>
                      </div>
                      <Switch
                        checked={cfg.enabled}
                        disabled={!isAdmin || isUnmapped}
                        aria-label={`Aktifkan sync ${cfg.deviceId || cfg.stationId}`}
                        onCheckedChange={(checked) => onToggleEnabled(cfg, checked)}
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {renderCredentialBadge(cfg.hasPassword)}
                      {renderSyncStatusBadge(cfg.lastSyncStatus)}
                    </div>
                    {cfg.lastSyncMessage && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                        {cfg.lastSyncMessage}
                      </p>
                    )}

                    <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50/80 dark:bg-slate-800/40 border border-slate-200/70 dark:border-slate-800 p-2.5 text-[11px] tabular-nums">
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block">Sync Terakhir</span>
                        <span className="font-medium text-slate-800 dark:text-slate-200">
                          {formatIsoTimestamp(cfg.lastSyncAt)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block">Data Terakhir</span>
                        <span className="font-medium text-slate-800 dark:text-slate-200">
                          {formatIsoTimestamp(cfg.lastDataTimestamp)}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                      {onInspectVariables && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-8 text-xs gap-1"
                          disabled={!isAdmin || isUnmapped}
                          onClick={() => onInspectVariables(cfg)}
                        >
                          <ListChecks className="h-3 w-3 text-sky-600 dark:text-sky-400" />
                          Cek Variabel
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8 text-xs gap-1"
                        disabled={!isAdmin || isUnmapped || isSyncingOne}
                        onClick={() => onSyncOne(cfg)}
                      >
                        {isSyncingOne ? (
                          <RefreshCw className="h-3 w-3 animate-spin" />
                        ) : (
                          <Send className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                        )}
                        Tes Kirim PWS
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8 text-xs gap-1"
                        disabled={!isAdmin}
                        onClick={() => onEdit(cfg)}
                      >
                        <Edit className="h-3 w-3" />
                        {isUnmapped ? "Petakan" : "Edit"}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        disabled={!isAdmin}
                        aria-label={`Hapus ${cfg.label}`}
                        onClick={() => onDelete(cfg)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
