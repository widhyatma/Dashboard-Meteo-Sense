"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CloudRain, Clock, Info, Lock, Wind } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { fetchAllDevices } from "@/lib/FetchingDevice";
import { filterPhysicalDevices } from "@/lib/nodeRole";
import {
  PWS_CRON_METADATA,
  type PwsDeviceConfigClient,
  type PwsKnownDeviceOption,
  type PwsProvider,
  type PwsUpsertDevicePayload,
} from "@/lib/pws-sync/clientTypes";
import {
  deletePwsDeviceConfig,
  fetchPwsConfigs,
  importWindyStations,
  mergeKnownDeviceOptions,
  rotateWindyStationPassword,
  savePwsDeviceConfig,
  togglePwsDeviceEnabled,
  triggerPwsSync,
} from "@/lib/pws-sync/clientAdapter";
import { CronGuideDialog } from "./CronGuideDialog";
import { PwsDeleteDialog } from "./PwsDeleteDialog";
import { PwsDeviceFormDialog } from "./PwsDeviceFormDialog";
import { PwsProviderPanel } from "./PwsProviderPanel";
import { WindyVariableInspectorDialog } from "./WindyVariableInspectorDialog";

export function PwsSyncWorkspace() {
  const { user, loading: authLoading, isAuthorized } = useAuth();
  const isAdmin = isAuthorized(["Admin"]);
  const { toast } = useToast();

  const [activeProvider, setActiveProvider] = useState<PwsProvider>("windy");
  const [windyConfigs, setWindyConfigs] = useState<PwsDeviceConfigClient[]>([]);
  const [wuConfigs, setWuConfigs] = useState<PwsDeviceConfigClient[]>([]);
  const [knownDevices, setKnownDevices] = useState<PwsKnownDeviceOption[]>(() =>
    mergeKnownDeviceOptions([])
  );
  const [loading, setLoading] = useState<boolean>(true);
  const [syncingKey, setSyncingKey] = useState<string | null>(null);
  const [importingWindy, setImportingWindy] = useState<boolean>(false);

  const [cronGuideOpen, setCronGuideOpen] = useState<boolean>(false);
  const [formOpen, setFormOpen] = useState<boolean>(false);
  const [editingConfig, setEditingConfig] = useState<PwsDeviceConfigClient | null>(null);
  const [deletingConfig, setDeletingConfig] = useState<PwsDeviceConfigClient | null>(null);
  const [inspectingConfig, setInspectingConfig] = useState<PwsDeviceConfigClient | null>(null);

  const getFreshToken = useCallback(async (): Promise<string> => {
    if (!user) {
      throw new Error("Sesi autentikasi Admin tidak ditemukan.");
    }
    const token = await user.getIdToken();
    if (!token) {
      throw new Error("Firebase ID token tidak tersedia. Silakan login ulang.");
    }
    return token;
  }, [user]);

  const loadAll = useCallback(async () => {
    if (authLoading) return;
    if (!user || !isAdmin) {
      setWindyConfigs([]);
      setWuConfigs([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const idToken = await user.getIdToken();
      const [windyRes, wuRes, devices] = await Promise.all([
        fetchPwsConfigs("windy", idToken),
        fetchPwsConfigs("wunderground", idToken),
        fetchAllDevices(user.uid),
      ]);

      setWindyConfigs(windyRes.configs);
      setWuConfigs(wuRes.configs);
      setKnownDevices(mergeKnownDeviceOptions(filterPhysicalDevices(devices)));

      const firstError = windyRes.error || wuRes.error;
      if (firstError) {
        toast({
          variant: "destructive",
          title: "Gagal Memuat Konfigurasi PWS",
          description: firstError,
        });
      }
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Gagal Memuat Konfigurasi PWS",
        description: err instanceof Error ? err.message : "Terjadi kesalahan autentikasi.",
      });
    } finally {
      setLoading(false);
    }
  }, [authLoading, isAdmin, toast, user]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const getConfigsFor = (provider: PwsProvider) =>
    provider === "windy" ? windyConfigs : wuConfigs;

  const setConfigsFor = (provider: PwsProvider, next: PwsDeviceConfigClient[]) => {
    if (provider === "windy") {
      setWindyConfigs(next);
    } else {
      setWuConfigs(next);
    }
  };

  const handleOpenAdd = (provider: PwsProvider) => {
    if (!isAdmin) return;
    setActiveProvider(provider);
    setEditingConfig(null);
    setFormOpen(true);
  };

  const handleOpenEdit = (config: PwsDeviceConfigClient) => {
    if (!isAdmin) return;
    setActiveProvider(config.provider);
    setEditingConfig(config);
    setFormOpen(true);
  };

  const handleSaveDevice = async (payload: PwsUpsertDevicePayload) => {
    if (!isAdmin) return;
    const idToken = await getFreshToken();
    const result = await savePwsDeviceConfig(payload, idToken);
    if (!result.ok) {
      toast({
        variant: "destructive",
        title: "Gagal Menyimpan Perangkat",
        description: result.message,
      });
      throw new Error(result.message);
    }
    if (result.updatedConfigs) {
      setConfigsFor(payload.provider, result.updatedConfigs);
    }
    toast({
      variant: result.windySynced === false ? "destructive" : "default",
      title:
        result.windySynced === false
          ? "Tersimpan Lokal (Sync Windy Gagal)"
          : "Konfigurasi Disimpan",
      description: result.message,
    });
  };

  const handleRotateWindyPassword = async (config: PwsDeviceConfigClient) => {
    if (!isAdmin) return;
    const idToken = await getFreshToken();
    const result = await rotateWindyStationPassword(
      {
        stationKey: config.stationKey || config.id,
        stationId: config.stationId,
        length: 32,
      },
      idToken
    );
    if (!result.ok) {
      toast({
        variant: "destructive",
        title: "Gagal Merotasi Password",
        description: result.message,
      });
      throw new Error(result.message);
    }
    if (result.configs) {
      setWindyConfigs(result.configs);
      setEditingConfig((prev) => {
        if (!prev) return prev;
        return (
          result.configs?.find((c) => c.id === prev.id) ?? {
            ...prev,
            hasPassword: true,
          }
        );
      });
    }
    toast({
      title: "Password Windy Dirotasi",
      description: result.message,
    });
  };

  const handleToggleEnabled = async (config: PwsDeviceConfigClient, enabled: boolean) => {
    if (!isAdmin) return;
    try {
      const idToken = await getFreshToken();
      const result = await togglePwsDeviceEnabled(config, enabled, idToken);
      if (!result.ok) {
        toast({
          variant: "destructive",
          title: "Gagal Mengubah Status",
          description: result.message,
        });
        return;
      }
      if (result.updatedConfigs) {
        setConfigsFor(config.provider, result.updatedConfigs);
      }
      toast({
        title: enabled ? "Perangkat Diaktifkan" : "Perangkat Dinonaktifkan",
        description: result.message,
      });
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Gagal Mengubah Status",
        description: err instanceof Error ? err.message : "Kesalahan autentikasi.",
      });
    }
  };

  const handleConfirmDelete = async (
    config: PwsDeviceConfigClient,
    options?: { deleteOnWindy?: boolean }
  ) => {
    if (!isAdmin) return;
    try {
      const idToken = await getFreshToken();
      const result = await deletePwsDeviceConfig(config, idToken, options);
      if (!result.ok) {
        toast({
          variant: "destructive",
          title: "Gagal Menghapus Konfigurasi",
          description: result.message,
        });
        return;
      }
      if (result.updatedConfigs) {
        setConfigsFor(config.provider, result.updatedConfigs);
      }
      toast({
        title: "Konfigurasi Dihapus",
        description: result.message,
      });
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Gagal Menghapus Konfigurasi",
        description: err instanceof Error ? err.message : "Kesalahan autentikasi.",
      });
    }
  };

  const handleSyncOne = async (config: PwsDeviceConfigClient) => {
    if (!isAdmin) return;
    const key = `${config.provider}:${config.deviceId}`;
    setSyncingKey(key);
    try {
      const idToken = await getFreshToken();
      const result = await triggerPwsSync(config.provider, idToken, config.deviceId);
      if (result.updatedConfigs) {
        setConfigsFor(config.provider, result.updatedConfigs);
      }
      toast({
        variant: result.ok ? "default" : "destructive",
        title: result.ok ? "Sinkronisasi Selesai" : "Sinkronisasi Gagal",
        description: result.message,
      });
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Sinkronisasi Gagal",
        description: err instanceof Error ? err.message : "Kesalahan saat sinkronisasi.",
      });
    } finally {
      setSyncingKey(null);
    }
  };

  const handleSyncAll = async (provider: PwsProvider) => {
    if (!isAdmin) return;
    const key = `${provider}:all`;
    setSyncingKey(key);
    try {
      const idToken = await getFreshToken();
      const result = await triggerPwsSync(provider, idToken);
      if (result.updatedConfigs) {
        setConfigsFor(provider, result.updatedConfigs);
      }
      toast({
        variant: result.ok ? "default" : "destructive",
        title: result.ok ? "Sinkronisasi Massal Selesai" : "Sinkronisasi Massal Gagal",
        description: result.message,
      });
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Sinkronisasi Massal Gagal",
        description: err instanceof Error ? err.message : "Kesalahan saat sinkronisasi.",
      });
    } finally {
      setSyncingKey(null);
    }
  };

  const handleRunVariableDryRun = useCallback(
    async (config: PwsDeviceConfigClient) => {
      if (!isAdmin) return null;
      const idToken = await getFreshToken();
      const res = await triggerPwsSync(config.provider, idToken, config.deviceId, {
        dryRun: true,
      });
      if (!res.ok) {
        throw new Error(res.message);
      }
      return res.results?.[0] ?? null;
    },
    [getFreshToken, isAdmin]
  );

  const handleSaveVariableSettings = useCallback(
    async (
      config: PwsDeviceConfigClient,
      settings: { excludedParams: string[]; zeroFallbackParams: string[] }
    ) => {
      if (!isAdmin) return null;
      const idToken = await getFreshToken();
      const result = await savePwsDeviceConfig(
        {
          id: config.id,
          stationKey: config.stationKey || config.id,
          provider: config.provider,
          deviceId: config.deviceId,
          label: config.label,
          stationId: config.stationId,
          enabled: config.enabled,
          excludedParams: settings.excludedParams,
          zeroFallbackParams: settings.zeroFallbackParams,
          syncToWindy: false,
        },
        idToken
      );
      if (!result.ok) {
        toast({
          variant: "destructive",
          title: "Gagal Menyimpan Pengaturan Variabel",
          description: result.message,
        });
        throw new Error(result.message);
      }
      if (result.updatedConfigs) {
        setConfigsFor(config.provider, result.updatedConfigs);
        const updatedItem = result.updatedConfigs.find((c) => c.id === config.id) ?? null;
        if (updatedItem) {
          setInspectingConfig(updatedItem);
        }
        return updatedItem;
      }
      return null;
    },
    [getFreshToken, isAdmin, toast]
  );

  const handleImportWindy = async () => {
    if (!isAdmin) return;
    setImportingWindy(true);
    try {
      const idToken = await getFreshToken();
      const result = await importWindyStations(idToken);
      if (!result.ok) {
        toast({
          variant: "destructive",
          title: "Gagal Menarik Stasiun Windy",
          description: result.message,
        });
        return;
      }
      if (result.configs) {
        setWindyConfigs(result.configs);
      } else {
        const reloaded = await fetchPwsConfigs("windy", idToken);
        setWindyConfigs(reloaded.configs);
      }
      toast({
        title: "Daftar Stasiun Windy Diperbarui",
        description: result.message,
      });
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Gagal Menarik Stasiun Windy",
        description: err instanceof Error ? err.message : "Kesalahan koneksi ke API Windy.",
      });
    } finally {
      setImportingWindy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Cron Status Bar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100">
              Sinkronisasi Stasiun PWS (Windy &amp; Weather Underground)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Pengiriman data otomatis observasi AWS terkalibrasi ke jaringan Windy Stations v2.0 dan Weather Underground PWS.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 self-start lg:self-auto">
            <div className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/40 px-3 py-1.5 text-xs">
              <Clock className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="text-slate-600 dark:text-slate-300">
                Cron:{" "}
                <code className="font-mono font-medium text-slate-900 dark:text-slate-100">
                  {PWS_CRON_METADATA.endpoint}
                </code>{" "}
                <span className="text-slate-500 dark:text-slate-400">
                  ({PWS_CRON_METADATA.scheduleLabel} via {PWS_CRON_METADATA.schedulerProvider})
                </span>
              </span>
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 text-xs gap-1.5"
              onClick={() => setCronGuideOpen(true)}
            >
              <Info className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              Panduan Cron
            </Button>
          </div>
        </div>

        {!authLoading && !isAdmin && (
          <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
            <Lock className="h-3.5 w-3.5 shrink-0" />
            <span>
              Akses terbatas: hanya akun <strong>Admin</strong> yang diizinkan mengelola konfigurasi PWS dan menjalankan sinkronisasi.
            </span>
          </div>
        )}
      </div>

      {/* Separated Provider Tabs: Windy vs Weather Underground */}
      <Tabs
        value={activeProvider}
        onValueChange={(val) => setActiveProvider(val as PwsProvider)}
        className="w-full"
      >
        <TabsList className="grid w-full max-w-md grid-cols-2 h-10 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
          <TabsTrigger value="windy" className="text-xs font-medium gap-1.5 rounded-lg">
            <Wind className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
            Windy
            <Badge variant="secondary" className="ml-1 h-4 px-1.5 text-[10px] tabular-nums">
              {windyConfigs.length}
            </Badge>
          </TabsTrigger>
          <TabsTrigger value="wunderground" className="text-xs font-medium gap-1.5 rounded-lg">
            <CloudRain className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
            Wunderground
            <Badge variant="secondary" className="ml-1 h-4 px-1.5 text-[10px] tabular-nums">
              {wuConfigs.length}
            </Badge>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="windy" className="mt-4">
          <PwsProviderPanel
            provider="windy"
            configs={windyConfigs}
            loading={loading}
            isAdmin={isAdmin}
            syncingKey={syncingKey}
            importingWindy={importingWindy}
            onAdd={() => handleOpenAdd("windy")}
            onEdit={handleOpenEdit}
            onDelete={setDeletingConfig}
            onToggleEnabled={handleToggleEnabled}
            onSyncOne={handleSyncOne}
            onSyncAll={() => handleSyncAll("windy")}
            onImportWindy={handleImportWindy}
            onInspectVariables={(cfg) => setInspectingConfig(cfg)}
          />
        </TabsContent>

        <TabsContent value="wunderground" className="mt-4">
          <PwsProviderPanel
            provider="wunderground"
            configs={wuConfigs}
            loading={loading}
            isAdmin={isAdmin}
            syncingKey={syncingKey}
            onAdd={() => handleOpenAdd("wunderground")}
            onEdit={handleOpenEdit}
            onDelete={setDeletingConfig}
            onToggleEnabled={handleToggleEnabled}
            onSyncOne={handleSyncOne}
            onSyncAll={() => handleSyncAll("wunderground")}
            onInspectVariables={(cfg) => setInspectingConfig(cfg)}
          />
        </TabsContent>
      </Tabs>

      {/* Modals */}
      <CronGuideDialog open={cronGuideOpen} onOpenChange={setCronGuideOpen} />

      <PwsDeviceFormDialog
        open={formOpen}
        onOpenChange={(open) => {
          setFormOpen(open);
          if (!open) setEditingConfig(null);
        }}
        provider={activeProvider}
        editingConfig={editingConfig}
        knownDevices={knownDevices}
        existingDeviceIds={getConfigsFor(activeProvider)
          .map((c) => c.deviceId)
          .filter((id) => Boolean(id.trim()))}
        onSubmit={handleSaveDevice}
        onRotateWindyPassword={handleRotateWindyPassword}
      />

      <PwsDeleteDialog
        config={deletingConfig}
        onOpenChange={(open) => {
          if (!open) setDeletingConfig(null);
        }}
        onConfirmDelete={handleConfirmDelete}
      />

      <WindyVariableInspectorDialog
        config={inspectingConfig}
        isAdmin={isAdmin}
        onOpenChange={(open) => {
          if (!open) setInspectingConfig(null);
        }}
        onRunDryRun={handleRunVariableDryRun}
        onSaveVariableSettings={handleSaveVariableSettings}
        onSyncNow={handleSyncOne}
      />
    </div>
  );
}
