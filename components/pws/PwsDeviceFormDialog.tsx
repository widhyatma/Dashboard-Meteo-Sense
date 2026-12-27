"use client";

import React, { useEffect, useState } from "react";
import { Eye, EyeOff, KeyRound, Loader2, RefreshCw, SlidersHorizontal } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DEFAULT_WUNDERGROUND_BIAS,
  PWS_PROVIDER_META,
  type PwsDeviceConfigClient,
  type PwsKnownDeviceOption,
  type PwsProvider,
  type PwsShareOption,
  type PwsUpsertDevicePayload,
} from "@/lib/pws-sync/clientTypes";

const CUSTOM_DEVICE_VALUE = "__custom__";

type WindyAddMode = "create" | "connect";

interface PwsDeviceFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  provider: PwsProvider;
  editingConfig: PwsDeviceConfigClient | null;
  knownDevices: PwsKnownDeviceOption[];
  existingDeviceIds: string[];
  onSubmit: (payload: PwsUpsertDevicePayload) => Promise<void>;
  onRotateWindyPassword?: (config: PwsDeviceConfigClient) => Promise<void>;
}

function parseOptionalNum(raw: string): number | null {
  const cleaned = raw.trim();
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function isValidImagePreviewUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  return /^https?:\/\/\S+$/i.test(trimmed) || /^data:image\/[a-z0-9.+-]+;base64,/i.test(trimmed);
}

export function PwsDeviceFormDialog({
  open,
  onOpenChange,
  provider,
  editingConfig,
  knownDevices,
  existingDeviceIds,
  onSubmit,
  onRotateWindyPassword,
}: PwsDeviceFormDialogProps) {
  const meta = PWS_PROVIDER_META[provider];
  const isWindy = provider === "windy";
  const isEditing = Boolean(editingConfig);
  const hasMappedDeviceId = Boolean(editingConfig?.deviceId?.trim());

  const [windyAddMode, setWindyAddMode] = useState<WindyAddMode>("create");
  const [selectedOption, setSelectedOption] = useState<string>("");
  const [customDeviceId, setCustomDeviceId] = useState<string>("");
  const [label, setLabel] = useState<string>("");
  const [stationId, setStationId] = useState<string>("");
  const [password, setPassword] = useState<string>("");
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [enabled, setEnabled] = useState<boolean>(true);

  // Windy metadata fields
  const [latStr, setLatStr] = useState<string>("");
  const [lonStr, setLonStr] = useState<string>("");
  const [elevStr, setElevStr] = useState<string>("");
  const [aglWindStr, setAglWindStr] = useState<string>("");
  const [aglTempStr, setAglTempStr] = useState<string>("");
  const [stationType, setStationType] = useState<string>("");
  const [shareOption, setShareOption] = useState<PwsShareOption>("public");
  const [operatorText, setOperatorText] = useState<string>("");
  const [operatorUrl, setOperatorUrl] = useState<string>("");
  const [operatorLogo, setOperatorLogo] = useState<string>("");
  const [logoImgFailed, setLogoImgFailed] = useState<boolean>(false);
  const [syncToWindy, setSyncToWindy] = useState<boolean>(true);
  const [enrichWithOpenMeteo, setEnrichWithOpenMeteo] = useState<boolean>(true);

  // Weather Underground bias correction fields
  const [applyBias, setApplyBias] = useState<boolean>(false);
  const [biasTempStr, setBiasTempStr] = useState<string>(String(DEFAULT_WUNDERGROUND_BIAS.temp));
  const [biasHumiStr, setBiasHumiStr] = useState<string>(String(DEFAULT_WUNDERGROUND_BIAS.humi));
  const [biasPresStr, setBiasPresStr] = useState<string>(String(DEFAULT_WUNDERGROUND_BIAS.pres));
  const [biasDewStr, setBiasDewStr] = useState<string>(String(DEFAULT_WUNDERGROUND_BIAS.dew));

  // Rotate password inline confirm
  const [confirmRotate, setConfirmRotate] = useState<boolean>(false);
  const [rotatingPassword, setRotatingPassword] = useState<boolean>(false);
  const [localHasPassword, setLocalHasPassword] = useState<boolean>(false);

  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);

  useEffect(() => {
    if (!open) {
      setPassword("");
      setShowPassword(false);
      setConfirmRotate(false);
      setFormError(null);
      return;
    }

    setConfirmRotate(false);
    setShowPassword(false);
    setLogoImgFailed(false);
    setFormError(null);

    if (editingConfig) {
      if (editingConfig.deviceId.trim()) {
        const isKnown = knownDevices.some((d) => d.deviceId === editingConfig.deviceId);
        setSelectedOption(isKnown ? editingConfig.deviceId : CUSTOM_DEVICE_VALUE);
        setCustomDeviceId(isKnown ? "" : editingConfig.deviceId);
      } else {
        const firstAvailable = knownDevices.find((d) => !existingDeviceIds.includes(d.deviceId));
        setSelectedOption(firstAvailable ? firstAvailable.deviceId : CUSTOM_DEVICE_VALUE);
        setCustomDeviceId("");
      }
      setLabel(editingConfig.label);
      setStationId(editingConfig.stationId || "");
      setPassword("");
      setEnabled(editingConfig.enabled);
      setLocalHasPassword(editingConfig.hasPassword);

      setLatStr(editingConfig.lat != null ? String(editingConfig.lat) : "");
      setLonStr(editingConfig.lon != null ? String(editingConfig.lon) : "");
      setElevStr(editingConfig.elevM != null ? String(editingConfig.elevM) : "");
      setAglWindStr(editingConfig.aglWind != null ? String(editingConfig.aglWind) : "");
      setAglTempStr(editingConfig.aglTemp != null ? String(editingConfig.aglTemp) : "2");
      setStationType(editingConfig.stationType || "");
      setShareOption(editingConfig.shareOption ?? "public");
      setOperatorText(editingConfig.operatorText || "");
      setOperatorUrl(editingConfig.operatorUrl || "");
      setOperatorLogo(editingConfig.operatorLogo || "");
      setSyncToWindy(Boolean(editingConfig.stationId.trim()));
      setEnrichWithOpenMeteo(editingConfig.enrichWithOpenMeteo !== false);
      setApplyBias(Boolean(editingConfig.applyBias));
      const b = editingConfig.bias ?? DEFAULT_WUNDERGROUND_BIAS;
      setBiasTempStr(String(b.temp));
      setBiasHumiStr(String(b.humi));
      setBiasPresStr(String(b.pres));
      setBiasDewStr(String(b.dew));
    } else {
      setWindyAddMode("create");
      const firstAvailable = knownDevices.find((d) => !existingDeviceIds.includes(d.deviceId));
      if (firstAvailable) {
        setSelectedOption(firstAvailable.deviceId);
        setLabel(firstAvailable.label);
      } else {
        setSelectedOption(CUSTOM_DEVICE_VALUE);
        setLabel("");
      }
      setCustomDeviceId("");
      setStationId("");
      setPassword("");
      setEnabled(true);
      setLocalHasPassword(false);

      setLatStr("-7.7365");
      setLonStr("109.6459");
      setElevStr("19");
      setAglWindStr("3");
      setAglTempStr("2");
      setStationType("Meteo Sense LoRa");
      setShareOption("public");
      setOperatorText("Jerukagung Meteorological Observatory");
      setOperatorUrl("https://cuaca.jeris.web.id");
      setOperatorLogo("");
      setSyncToWindy(false);
      setEnrichWithOpenMeteo(true);
      setApplyBias(false);
      setBiasTempStr(String(DEFAULT_WUNDERGROUND_BIAS.temp));
      setBiasHumiStr(String(DEFAULT_WUNDERGROUND_BIAS.humi));
      setBiasPresStr(String(DEFAULT_WUNDERGROUND_BIAS.pres));
      setBiasDewStr(String(DEFAULT_WUNDERGROUND_BIAS.dew));
    }
  }, [open, editingConfig, knownDevices, existingDeviceIds]);

  const resolvedDeviceId =
    selectedOption === CUSTOM_DEVICE_VALUE ? customDeviceId.trim() : selectedOption.trim();

  const isCreatingNewOnWindy = isWindy && !isEditing && windyAddMode === "create";
  const showWindySections =
    isWindy && (isCreatingNewOnWindy || (isEditing && Boolean(stationId.trim())));

  const handleSelectDevice = (val: string) => {
    setSelectedOption(val);
    setFormError(null);
    if (val !== CUSTOM_DEVICE_VALUE && !isEditing) {
      const found = knownDevices.find((d) => d.deviceId === val);
      if (found) {
        setLabel(found.label);
      }
    }
  };

  const handleRotatePasswordConfirm = async () => {
    if (!editingConfig || !onRotateWindyPassword) return;
    setFormError(null);
    setRotatingPassword(true);
    try {
      await onRotateWindyPassword(editingConfig);
      setLocalHasPassword(true);
      setConfirmRotate(false);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Gagal merotasi password stasiun Windy."
      );
    } finally {
      setRotatingPassword(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!resolvedDeviceId) {
      setFormError("ID Perangkat wajib diisi.");
      return;
    }
    const isDuplicateDevice =
      existingDeviceIds.includes(resolvedDeviceId) &&
      (!isEditing || editingConfig?.deviceId !== resolvedDeviceId);
    if (isDuplicateDevice) {
      setFormError(`Perangkat ${resolvedDeviceId} sudah terdaftar pada tab ${meta.shortName}.`);
      return;
    }
    if (!label.trim()) {
      setFormError("Nama / label stasiun wajib diisi.");
      return;
    }

    if (!isCreatingNewOnWindy && meta.stationIdRequired && !stationId.trim()) {
      setFormError(`Station ID ${meta.shortName} wajib diisi.`);
      return;
    }

    if (!isWindy && !isEditing && !password.trim()) {
      setFormError(`${meta.passwordLabel} wajib diisi saat menambahkan perangkat baru.`);
      return;
    }

    const cleanOpUrl = operatorUrl.trim();
    if (cleanOpUrl && !/^https?:\/\/\S+$/i.test(cleanOpUrl)) {
      setFormError("Operator URL harus diawali http:// atau https://.");
      return;
    }

    const cleanOpLogo = operatorLogo.trim();
    if (cleanOpLogo && !isValidImagePreviewUrl(cleanOpLogo)) {
      setFormError("Operator Logo harus berupa URL http(s):// atau data URI gambar.");
      return;
    }

    const latVal = parseOptionalNum(latStr);
    const lonVal = parseOptionalNum(lonStr);
    const elevVal = parseOptionalNum(elevStr);
    const aglWindVal = parseOptionalNum(aglWindStr);
    const aglTempVal = parseOptionalNum(aglTempStr);

    const needsWindyValidation =
      isCreatingNewOnWindy || (isWindy && isEditing && syncToWindy && Boolean(stationId.trim()));

    if (needsWindyValidation) {
      if (latVal === null || lonVal === null || elevVal === null) {
        setFormError("Latitude, Longitude, dan Elevasi (mdpl) wajib diisi angka valid.");
        return;
      }
      if (aglWindVal === null && aglTempVal === null) {
        setFormError(
          "Windy API v2.0 mewajibkan minimal salah satu tinggi sensor (AGL Wind atau AGL Temp)."
        );
        return;
      }
    }

    let wuBiasPayload: { applyBias: boolean; bias: { temp: number; humi: number; pres: number; dew: number } } | undefined;
    if (!isWindy) {
      const bTemp = parseOptionalNum(biasTempStr);
      const bHumi = parseOptionalNum(biasHumiStr);
      const bPres = parseOptionalNum(biasPresStr);
      const bDew = parseOptionalNum(biasDewStr);
      if (applyBias && (bTemp === null || bHumi === null || bPres === null || bDew === null)) {
        setFormError("Seluruh nilai bias (suhu, kelembapan, tekanan, titik embun) wajib berupa angka valid.");
        return;
      }
      wuBiasPayload = {
        applyBias,
        bias: {
          temp: bTemp ?? 0,
          humi: bHumi ?? 0,
          pres: bPres ?? 0,
          dew: bDew ?? 0,
        },
      };
    }

    setSubmitting(true);
    try {
      await onSubmit({
        id: editingConfig?.id,
        stationKey: editingConfig?.stationKey || editingConfig?.id,
        provider,
        deviceId: resolvedDeviceId,
        label: label.trim(),
        stationId: isCreatingNewOnWindy ? "" : stationId.trim(),
        enabled,
        password: !isCreatingNewOnWindy && password.trim() ? password.trim() : undefined,
        createOnWindy: isCreatingNewOnWindy,
        syncToWindy: isWindy && isEditing && Boolean(stationId.trim()) ? syncToWindy : false,
        ...(isWindy ? { enrichWithOpenMeteo } : {}),
        ...(wuBiasPayload ?? {}),
        ...(showWindySections
          ? {
              lat: latVal,
              lon: lonVal,
              elevM: elevVal,
              aglWind: aglWindVal,
              aglTemp: aglTempVal,
              stationType: stationType.trim() || null,
              shareOption,
              operatorText: operatorText.trim() || null,
              operatorUrl: cleanOpUrl || null,
              operatorLogo: cleanOpLogo || null,
            }
          : {}),
      });
      setPassword("");
      onOpenChange(false);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Gagal menyimpan konfigurasi perangkat."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl max-h-[90vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-slate-100">
            <span>{isEditing ? `Edit Perangkat ${meta.shortName}` : `Tambah Perangkat ${meta.shortName}`}</span>
            <Badge variant="outline" className="text-[10px] font-medium border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-300">
              {meta.shortName}
            </Badge>
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-500 dark:text-slate-400">
            {meta.description}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {isWindy && !isEditing && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-1.5">
              <button
                type="button"
                onClick={() => {
                  setWindyAddMode("create");
                  setFormError(null);
                }}
                className={`rounded-md px-2.5 py-2 text-left text-xs transition-colors ${
                  windyAddMode === "create"
                    ? "bg-white dark:bg-slate-900 text-sky-700 dark:text-sky-300 font-semibold shadow-2xs border border-sky-200 dark:border-sky-800"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                }`}
              >
                <div>1. Buat Stasiun Baru di Windy</div>
                <div className="text-[10px] font-normal opacity-80 mt-0.5">
                  Otomatis buat Station ID + enkripsi password
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  setWindyAddMode("connect");
                  setFormError(null);
                }}
                className={`rounded-md px-2.5 py-2 text-left text-xs transition-colors ${
                  windyAddMode === "connect"
                    ? "bg-white dark:bg-slate-900 text-sky-700 dark:text-sky-300 font-semibold shadow-2xs border border-sky-200 dark:border-sky-800"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                }`}
              >
                <div>2. Hubungkan Stasiun yang Ada</div>
                <div className="text-[10px] font-normal opacity-80 mt-0.5">
                  Input manual Station ID &amp; password opsional
                </div>
              </button>
            </div>
          )}

          {/* Bagian 1: Identitas & Visibilitas */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/20 p-3 space-y-3">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
              1. Identitas &amp; Visibilitas
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="pws-device-select" className="text-xs font-medium">
                  Perangkat AWS (deviceId)
                </Label>
                <Select
                  value={selectedOption}
                  onValueChange={handleSelectDevice}
                  disabled={hasMappedDeviceId}
                >
                  <SelectTrigger id="pws-device-select" className="h-9 text-xs bg-white dark:bg-slate-900">
                    <SelectValue placeholder="Pilih perangkat atau custom" />
                  </SelectTrigger>
                  <SelectContent>
                    {knownDevices.map((opt) => (
                      <SelectItem key={opt.deviceId} value={opt.deviceId} className="text-xs">
                        <span className="font-mono font-medium mr-1.5">{opt.deviceId}</span>
                        <span className="text-slate-500">— {opt.label}</span>
                      </SelectItem>
                    ))}
                    <SelectItem value={CUSTOM_DEVICE_VALUE} className="text-xs font-medium text-blue-600 dark:text-blue-400">
                      + Input ID Perangkat Custom
                    </SelectItem>
                  </SelectContent>
                </Select>
                {selectedOption === CUSTOM_DEVICE_VALUE && (
                  <Input
                    value={customDeviceId}
                    onChange={(e) => setCustomDeviceId(e.target.value)}
                    disabled={hasMappedDeviceId}
                    placeholder="mis. id-06 atau node-baru"
                    className="h-9 text-xs font-mono mt-1.5 bg-white dark:bg-slate-900"
                  />
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="pws-label-input" className="text-xs font-medium">
                  {isWindy ? "Nama Stasiun (name)" : "Label Stasiun"}
                </Label>
                <Input
                  id="pws-label-input"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="mis. MetSen Klimatologi Jerukagung"
                  className="h-9 text-xs bg-white dark:bg-slate-900"
                />
              </div>
            </div>

            {!isCreatingNewOnWindy && (
              <div className="space-y-1.5">
                <Label htmlFor="pws-station-id" className="text-xs font-medium">
                  {meta.stationIdLabel}
                </Label>
                <Input
                  id="pws-station-id"
                  value={stationId}
                  onChange={(e) => setStationId(e.target.value)}
                  placeholder={meta.stationIdPlaceholder}
                  className="h-9 text-xs font-mono bg-white dark:bg-slate-900"
                />
              </div>
            )}

            {showWindySections && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="pws-station-type" className="text-xs font-medium">
                    Tipe Perangkat (station_type)
                  </Label>
                  <Input
                    id="pws-station-type"
                    value={stationType}
                    onChange={(e) => setStationType(e.target.value)}
                    placeholder="mis. Meteo Sense-Net 6 / LoRa"
                    className="h-9 text-xs bg-white dark:bg-slate-900"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="pws-share-option" className="text-xs font-medium">
                    Visibilitas (share_option)
                  </Label>
                  <Select
                    value={shareOption}
                    onValueChange={(v) => setShareOption(v as PwsShareOption)}
                  >
                    <SelectTrigger id="pws-share-option" className="h-9 text-xs bg-white dark:bg-slate-900">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="public" className="text-xs">public — Publik</SelectItem>
                      <SelectItem value="only_windy" className="text-xs">only_windy — Hanya Windy</SelectItem>
                      <SelectItem value="private" className="text-xs">private — Privat (Sembunyikan)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2">
              <div className="space-y-0.5">
                <Label htmlFor="pws-enabled-switch" className="text-xs font-medium text-slate-800 dark:text-slate-200">
                  Aktifkan Sinkronisasi (enabled)
                </Label>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Sertakan perangkat ini saat sync manual dan cron 5 menit.
                </p>
              </div>
              <Switch
                id="pws-enabled-switch"
                checked={enabled}
                onCheckedChange={setEnabled}
              />
            </div>

            {isWindy && (
              <div className="flex items-center justify-between rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2">
                <div className="space-y-0.5 pr-3">
                  <Label htmlFor="pws-openmeteo-switch" className="text-xs font-medium text-slate-800 dark:text-slate-200">
                    Pelengkap Open-Meteo (Gap-Fill)
                  </Label>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Lengkapi variabel kosong (angin, hembusan, hujan, UV) dari Open-Meteo. Sensor fisik tetap prioritas utama.
                  </p>
                </div>
                <Switch
                  id="pws-openmeteo-switch"
                  checked={enrichWithOpenMeteo}
                  onCheckedChange={setEnrichWithOpenMeteo}
                />
              </div>
            )}
          </div>

          {/* Bagian 2: Koordinat & Tinggi Sensor */}
          {showWindySections && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/20 p-3 space-y-3">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                2. Koordinat &amp; Tinggi Sensor
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="space-y-1">
                  <Label htmlFor="pws-lat" className="text-xs">Latitude (lat)</Label>
                  <Input
                    id="pws-lat"
                    type="number"
                    step="any"
                    value={latStr}
                    onChange={(e) => setLatStr(e.target.value)}
                    placeholder="-7.7365"
                    className="h-8 text-xs font-mono bg-white dark:bg-slate-900"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="pws-lon" className="text-xs">Longitude (lon)</Label>
                  <Input
                    id="pws-lon"
                    type="number"
                    step="any"
                    value={lonStr}
                    onChange={(e) => setLonStr(e.target.value)}
                    placeholder="109.6459"
                    className="h-8 text-xs font-mono bg-white dark:bg-slate-900"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="pws-elev" className="text-xs">Elevasi mdpl (elev_m)</Label>
                  <Input
                    id="pws-elev"
                    type="number"
                    step="any"
                    value={elevStr}
                    onChange={(e) => setElevStr(e.target.value)}
                    placeholder="19"
                    className="h-8 text-xs font-mono bg-white dark:bg-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <Label htmlFor="pws-agl-wind" className="text-xs">Tinggi Anemometer (agl_wind, m)</Label>
                  <Input
                    id="pws-agl-wind"
                    type="number"
                    step="any"
                    value={aglWindStr}
                    onChange={(e) => setAglWindStr(e.target.value)}
                    placeholder="3"
                    className="h-8 text-xs font-mono bg-white dark:bg-slate-900"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="pws-agl-temp" className="text-xs">Tinggi Termometer (agl_temp, m)</Label>
                  <Input
                    id="pws-agl-temp"
                    type="number"
                    step="any"
                    value={aglTempStr}
                    onChange={(e) => setAglTempStr(e.target.value)}
                    placeholder="2"
                    className="h-8 text-xs font-mono bg-white dark:bg-slate-900"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Bagian 3: Profil Operator & Sinkronisasi Profil */}
          {showWindySections && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/20 p-3 space-y-3">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                3. Profil Operator
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <Label htmlFor="pws-op-text" className="text-xs">Nama / Catatan Operator</Label>
                  <Input
                    id="pws-op-text"
                    value={operatorText}
                    onChange={(e) => setOperatorText(e.target.value)}
                    placeholder="Jerukagung Meteorological Observatory"
                    className="h-8 text-xs bg-white dark:bg-slate-900"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="pws-op-url" className="text-xs">Operator URL</Label>
                  <Input
                    id="pws-op-url"
                    value={operatorUrl}
                    onChange={(e) => setOperatorUrl(e.target.value)}
                    placeholder="https://cuaca.jeris.web.id"
                    className="h-8 text-xs font-mono bg-white dark:bg-slate-900"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="pws-op-logo" className="text-xs">Operator Logo URL (Opsional)</Label>
                <div className="flex items-center gap-2.5">
                  <Input
                    id="pws-op-logo"
                    value={operatorLogo}
                    onChange={(e) => {
                      setOperatorLogo(e.target.value);
                      setLogoImgFailed(false);
                    }}
                    placeholder="https://stations.windy.com/media/...png"
                    className="h-8 text-xs font-mono bg-white dark:bg-slate-900"
                  />
                  {isValidImagePreviewUrl(operatorLogo) && !logoImgFailed && (
                    <img
                      src={operatorLogo.trim()}
                      alt="Preview Logo Operator"
                      onError={() => setLogoImgFailed(true)}
                      className="h-8 w-8 rounded border border-slate-200 dark:border-slate-700 object-contain bg-white shrink-0"
                    />
                  )}
                </div>
              </div>

              {isEditing && Boolean(stationId.trim()) && (
                <div className="flex items-center gap-2 pt-1">
                  <Checkbox
                    id="pws-sync-to-windy"
                    checked={syncToWindy}
                    onCheckedChange={(checked) => setSyncToWindy(checked === true)}
                  />
                  <Label
                    htmlFor="pws-sync-to-windy"
                    className="text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer"
                  >
                    Sekaligus perbarui profil stasiun di Windy
                  </Label>
                </div>
              )}
            </div>
          )}

          {/* Bagian Koreksi Bias Khusus Weather Underground */}
          {!isWindy && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/20 p-3 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                  <SlidersHorizontal className="h-3.5 w-3.5 text-indigo-500" />
                  2. Koreksi Bias Sensor (Opsional)
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 px-2 text-[11px]"
                  onClick={() => {
                    setApplyBias(true);
                    setBiasTempStr(String(DEFAULT_WUNDERGROUND_BIAS.temp));
                    setBiasHumiStr(String(DEFAULT_WUNDERGROUND_BIAS.humi));
                    setBiasPresStr(String(DEFAULT_WUNDERGROUND_BIAS.pres));
                    setBiasDewStr(String(DEFAULT_WUNDERGROUND_BIAS.dew));
                  }}
                >
                  Isi Default Bias
                </Button>
              </div>

              <div className="flex items-center justify-between rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2">
                <div className="space-y-0.5">
                  <Label htmlFor="pws-apply-bias" className="text-xs font-medium text-slate-800 dark:text-slate-200">
                    Terapkan Koreksi Bias (applyBias)
                  </Label>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Tambahkan offset pada suhu, RH (clamp 0–100%), tekanan, dan titik embun sebelum konversi imperial.
                  </p>
                </div>
                <Switch
                  id="pws-apply-bias"
                  checked={applyBias}
                  onCheckedChange={setApplyBias}
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="space-y-1">
                  <Label htmlFor="pws-bias-temp" className="text-xs">Suhu (°C)</Label>
                  <Input
                    id="pws-bias-temp"
                    type="number"
                    step="0.001"
                    disabled={!applyBias}
                    value={biasTempStr}
                    onChange={(e) => setBiasTempStr(e.target.value)}
                    placeholder="-1.432"
                    className="h-8 text-xs font-mono bg-white dark:bg-slate-900"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="pws-bias-humi" className="text-xs">RH (%)</Label>
                  <Input
                    id="pws-bias-humi"
                    type="number"
                    step="0.001"
                    disabled={!applyBias}
                    value={biasHumiStr}
                    onChange={(e) => setBiasHumiStr(e.target.value)}
                    placeholder="-3.022"
                    className="h-8 text-xs font-mono bg-white dark:bg-slate-900"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="pws-bias-pres" className="text-xs">Tekanan (hPa)</Label>
                  <Input
                    id="pws-bias-pres"
                    type="number"
                    step="0.001"
                    disabled={!applyBias}
                    value={biasPresStr}
                    onChange={(e) => setBiasPresStr(e.target.value)}
                    placeholder="2.051"
                    className="h-8 text-xs font-mono bg-white dark:bg-slate-900"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="pws-bias-dew" className="text-xs">Titik Embun (°C)</Label>
                  <Input
                    id="pws-bias-dew"
                    type="number"
                    step="0.001"
                    disabled={!applyBias}
                    value={biasDewStr}
                    onChange={(e) => setBiasDewStr(e.target.value)}
                    placeholder="-1.956"
                    className="h-8 text-xs font-mono bg-white dark:bg-slate-900"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Kredensial Write-Only & Rotasi Password */}
          {!isCreatingNewOnWindy && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="pws-secret-input" className="text-xs font-medium flex items-center gap-1.5">
                  <KeyRound className="h-3.5 w-3.5 text-slate-400" />
                  {meta.passwordLabel}
                  {isWindy && !isEditing && (
                    <span className="text-[11px] font-normal text-slate-400">(Opsional)</span>
                  )}
                </Label>
                {isEditing && localHasPassword && (
                  <Badge
                    variant="outline"
                    className="text-[10px] border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                  >
                    Password tersimpan
                  </Badge>
                )}
              </div>
              <div className="relative">
                <Input
                  id="pws-secret-input"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={
                    isEditing
                      ? meta.passwordEditPlaceholder
                      : isWindy
                      ? "Opsional (bisa ditarik lewat Import atau Rotasi Password)"
                      : meta.passwordCreatePlaceholder
                  }
                  className="h-9 text-xs pr-9 font-mono"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="absolute right-0.5 top-0.5 h-8 w-8 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Sembunyikan input" : "Lihat sementara input"}
                >
                  {showPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </Button>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Bersifat write-only: kredensial lama tidak pernah ditampilkan ulang ke browser.
              </p>

              {isWindy && isEditing && Boolean(stationId.trim()) && onRotateWindyPassword && (
                <div className="pt-1">
                  {!confirmRotate ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs gap-1.5 border-amber-200 bg-amber-50/70 text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                      onClick={() => setConfirmRotate(true)}
                      disabled={submitting || rotatingPassword}
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Rotasi Password Windy
                    </Button>
                  ) : (
                    <div className="rounded-lg border border-amber-200 bg-amber-50/80 dark:border-amber-900/60 dark:bg-amber-950/30 p-2.5 space-y-2">
                      <p className="text-[11px] text-amber-800 dark:text-amber-200">
                        Rotasi password akan langsung mengganti password di server Windy dan mengenkripsi password baru ke Firestore. Password lama segera tidak berlaku.
                      </p>
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="destructive"
                          className="h-7 text-[11px] gap-1"
                          onClick={handleRotatePasswordConfirm}
                          disabled={rotatingPassword}
                        >
                          {rotatingPassword && <Loader2 className="h-3 w-3 animate-spin" />}
                          Ya, Rotasi Sekarang
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 text-[11px]"
                          onClick={() => setConfirmRotate(false)}
                          disabled={rotatingPassword}
                        >
                          Batal
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {formError && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
              {formError}
            </div>
          )}

          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onOpenChange(false)}
              disabled={submitting || rotatingPassword}
            >
              Batal
            </Button>
            <Button type="submit" size="sm" disabled={submitting || rotatingPassword}>
              {submitting && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />}
              {isEditing
                ? "Simpan Perubahan"
                : isCreatingNewOnWindy
                ? "Buat di Windy & Simpan"
                : "Simpan Perangkat"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
