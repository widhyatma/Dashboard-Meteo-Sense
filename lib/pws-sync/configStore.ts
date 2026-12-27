import { FieldPath, FieldValue } from "firebase-admin/firestore";
import { isReanalysisNode } from "@/lib/nodeRole";
import {
  buildWindyStationUrl,
  buildWundergroundDashboardUrl,
  sanitizeExcludedParams,
  sanitizePwsBias,
  sanitizeZeroFallbackParams,
  toPwsStatusCode,
  type PwsBiasConfig,
  type PwsDeviceConfigClient,
  type PwsProvider,
  type PwsPublicStationLink,
  type PwsShareOption,
  type PwsSyncStatus,
  type PwsUpsertDevicePayload,
  type WindyPwsDetailDto,
} from "./clientTypes";
import { encryptSecret } from "./crypto";
import { getAdminFirestore } from "./firebaseAdmin";

const SECRETS_COLLECTION = "private_pws_secrets";
const PROVIDERS_DOC_ID = "providers";
const STATUS_COLLECTION = "pws_sync_status";
const LATEST_STATUS_DOC_ID = "latest";

export interface StoredPwsStationRecord {
  id: string;
  provider: PwsProvider;
  deviceId: string;
  label: string;
  stationId: string;
  enabled: boolean;
  passwordEnc: string | null;
  lat?: number | null;
  lon?: number | null;
  elev_m?: number | null;
  agl_wind?: number | null;
  agl_temp?: number | null;
  stationType?: string | null;
  shareOption?: PwsShareOption | null;
  operatorText?: string | null;
  operatorUrl?: string | null;
  operatorLogo?: string | null;
  excludedParams?: string[];
  zeroFallbackParams?: string[];
  enrichWithOpenMeteo?: boolean;
  applyBias?: boolean;
  bias?: PwsBiasConfig | null;
  windyIsOnline?: boolean | null;
  windyLastObsTime?: string | null;
  createdAt?: string | null;
  updatedAt: string;
}

export interface PwsSyncStatusEntry {
  provider: PwsProvider;
  deviceId: string;
  stationId?: string;
  lastSyncedTs: number | null;
  lastRunAt: string | null;
  status: PwsSyncStatus;
  message: string | null;
  retryAfter: string | null;
}

export type PwsSyncStatusMap = Record<string, PwsSyncStatusEntry>;

function normalizeExcludedParams(raw: unknown): string[] {
  return sanitizeExcludedParams(raw);
}

function normalizeHttpUrlOrThrow(raw: string | null | undefined, fieldLabel: string): string | null {
  if (raw === undefined || raw === null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!/^https?:\/\/\S+$/i.test(trimmed)) {
    throw new Error(`${fieldLabel} harus diawali http:// atau https://.`);
  }
  return trimmed;
}

function normalizeOperatorLogoOrThrow(raw: string | null | undefined): string | null {
  if (raw === undefined || raw === null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!/^https?:\/\/\S+$/i.test(trimmed) && !/^data:image\/[a-z0-9.+-]+;base64,/i.test(trimmed)) {
    throw new Error("Operator Logo harus berupa URL http(s):// atau data URI gambar.");
  }
  return trimmed;
}

function sanitizeKeySegment(raw: string): string {
  return raw.trim().replace(/[^A-Za-z0-9_-]+/g, "_");
}

function finiteNumberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

export function buildSyncStatusKey(
  provider: PwsProvider,
  deviceId: string,
  stationId?: string
): string {
  const cleanDevice = deviceId.trim();
  if (cleanDevice) return `${provider}:${cleanDevice}`;
  return `${provider}:station_${(stationId || "unknown").trim()}`;
}

export function buildConfigRecordId(
  provider: PwsProvider,
  deviceId: string,
  stationId?: string
): string {
  const cleanStation = sanitizeKeySegment(stationId || "");
  const cleanDevice = sanitizeKeySegment(deviceId || "");
  if (provider === "windy" && cleanStation) {
    return `windy__station_${cleanStation}`;
  }
  if (cleanDevice) return `${provider}__${cleanDevice}`;
  return `${provider}__station_${cleanStation || "unknown"}`;
}

function normalizeStoredRecord(
  raw: unknown,
  fallbackKey?: string
): StoredPwsStationRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const provider =
    r.provider === "windy" || r.provider === "wunderground" ? r.provider : null;
  if (!provider) return null;

  const deviceId = typeof r.deviceId === "string" ? r.deviceId.trim() : "";
  const stationId = typeof r.stationId === "string" ? r.stationId.trim() : "";
  const id =
    typeof r.id === "string" && r.id.trim()
      ? r.id.trim()
      : fallbackKey?.trim() || buildConfigRecordId(provider, deviceId, stationId);

  const shareOpt: PwsShareOption | null =
    r.shareOption === "public" ||
    r.shareOption === "only_windy" ||
    r.shareOption === "private"
      ? r.shareOption
      : r.share_option === "public" ||
        r.share_option === "only_windy" ||
        r.share_option === "private"
      ? (r.share_option as PwsShareOption)
      : null;

  return {
    id,
    provider,
    deviceId,
    label:
      typeof r.label === "string" && r.label.trim()
        ? r.label.trim()
        : deviceId || stationId || id,
    stationId,
    enabled: Boolean(r.enabled) && Boolean(deviceId),
    passwordEnc:
      typeof r.passwordEnc === "string" && r.passwordEnc.trim()
        ? r.passwordEnc
        : null,
    lat: finiteNumberOrNull(r.lat),
    lon: finiteNumberOrNull(r.lon),
    elev_m: finiteNumberOrNull(r.elev_m),
    agl_wind: finiteNumberOrNull(r.agl_wind ?? r.aglWind),
    agl_temp: finiteNumberOrNull(r.agl_temp ?? r.aglTemp),
    stationType: typeof r.stationType === "string" ? r.stationType : null,
    shareOption: shareOpt,
    operatorText:
      typeof r.operatorText === "string"
        ? r.operatorText
        : typeof r.operator_text === "string"
        ? r.operator_text
        : null,
    operatorUrl:
      typeof r.operatorUrl === "string"
        ? r.operatorUrl
        : typeof r.operator_url === "string"
        ? r.operator_url
        : null,
    operatorLogo:
      typeof r.operatorLogo === "string"
        ? r.operatorLogo
        : typeof r.operator_logo === "string"
        ? r.operator_logo
        : null,
    excludedParams: normalizeExcludedParams(r.excludedParams),
    zeroFallbackParams: sanitizeZeroFallbackParams(
      r.zeroFallbackParams ?? r.zero_fallback_params
    ),
    enrichWithOpenMeteo:
      provider === "windy"
        ? r.enrichWithOpenMeteo !== undefined
          ? Boolean(r.enrichWithOpenMeteo)
          : r.enrich_with_open_meteo !== undefined
          ? Boolean(r.enrich_with_open_meteo)
          : true
        : false,
    applyBias: Boolean(r.applyBias),
    bias: sanitizePwsBias(r.bias),
    windyIsOnline: typeof r.windyIsOnline === "boolean" ? r.windyIsOnline : null,
    windyLastObsTime:
      typeof r.windyLastObsTime === "string" ? r.windyLastObsTime : null,
    createdAt: typeof r.createdAt === "string" ? r.createdAt : null,
    updatedAt:
      typeof r.updatedAt === "string" ? r.updatedAt : new Date().toISOString(),
  };
}

function extractStationsMapFromDoc(
  data: Record<string, unknown> | undefined
): { map: Record<string, StoredPwsStationRecord>; isLegacyArray: boolean } {
  if (!data) return { map: {}, isLegacyArray: false };

  if (Array.isArray(data.stations)) {
    const map: Record<string, StoredPwsStationRecord> = {};
    for (const item of data.stations) {
      const norm = normalizeStoredRecord(item);
      if (norm) map[norm.id] = norm;
    }
    return { map, isLegacyArray: true };
  }

  if (data.stations && typeof data.stations === "object") {
    const map: Record<string, StoredPwsStationRecord> = {};
    for (const [key, item] of Object.entries(
      data.stations as Record<string, unknown>
    )) {
      const norm = normalizeStoredRecord(item, key);
      if (norm) map[norm.id] = norm;
    }
    return { map, isLegacyArray: false };
  }

  const map: Record<string, StoredPwsStationRecord> = {};
  if (Array.isArray(data.windy)) {
    for (const item of data.windy) {
      const norm = normalizeStoredRecord(item);
      if (norm) map[norm.id] = norm;
    }
  }
  if (Array.isArray(data.wunderground)) {
    for (const item of data.wunderground) {
      const norm = normalizeStoredRecord(item);
      if (norm) map[norm.id] = norm;
    }
  }
  return { map, isLegacyArray: Object.keys(map).length > 0 };
}

function stationsMapToSortedList(
  map: Record<string, StoredPwsStationRecord>
): StoredPwsStationRecord[] {
  return Object.values(map);
}

export async function readAllProviderStations(): Promise<StoredPwsStationRecord[]> {
  const db = getAdminFirestore();
  const snap = await db
    .collection(SECRETS_COLLECTION)
    .doc(PROVIDERS_DOC_ID)
    .get();
  if (!snap.exists) return [];
  const { map } = extractStationsMapFromDoc(
    snap.data() as Record<string, unknown> | undefined
  );
  return stationsMapToSortedList(map);
}

export async function readProviderStationByKey(params: {
  provider: PwsProvider;
  stationKey?: string;
  id?: string;
  deviceId?: string;
}): Promise<StoredPwsStationRecord | null> {
  const stations = await readAllProviderStations();
  const targetKey = (params.stationKey || params.id || "").trim();
  const cleanDevice = (params.deviceId || "").trim();

  return (
    stations.find((s) => {
      if (s.provider !== params.provider) return false;
      if (targetKey && s.id === targetKey) return true;
      if (cleanDevice && s.deviceId === cleanDevice) return true;
      return false;
    }) || null
  );
}

export async function readAllSyncStatuses(): Promise<PwsSyncStatusMap> {
  const db = getAdminFirestore();
  const snap = await db
    .collection(STATUS_COLLECTION)
    .doc(LATEST_STATUS_DOC_ID)
    .get();
  if (!snap.exists) return {};
  const data = snap.data() as Record<string, unknown> | undefined;
  const entries = data?.entries;
  if (!entries || typeof entries !== "object") return {};

  const result: PwsSyncStatusMap = {};
  for (const [key, val] of Object.entries(entries as Record<string, unknown>)) {
    if (!val || typeof val !== "object") continue;
    const item = val as Record<string, unknown>;
    const provider =
      item.provider === "windy" || item.provider === "wunderground"
        ? item.provider
        : null;
    if (!provider) continue;
    result[key] = {
      provider,
      deviceId: typeof item.deviceId === "string" ? item.deviceId : "",
      stationId: typeof item.stationId === "string" ? item.stationId : undefined,
      lastSyncedTs:
        typeof item.lastSyncedTs === "number" && Number.isFinite(item.lastSyncedTs)
          ? item.lastSyncedTs
          : null,
      lastRunAt: typeof item.lastRunAt === "string" ? item.lastRunAt : null,
      status:
        item.status === "synced" ||
        item.status === "skipped" ||
        item.status === "failed" ||
        item.status === "never"
          ? item.status
          : "never",
      message: typeof item.message === "string" ? item.message : null,
      retryAfter: typeof item.retryAfter === "string" ? item.retryAfter : null,
    };
  }
  return result;
}

export async function writeMergedSyncStatuses(
  updates: Record<string, PwsSyncStatusEntry>,
  existingMap?: PwsSyncStatusMap
): Promise<PwsSyncStatusMap> {
  const current = existingMap ?? (await readAllSyncStatuses());
  const next: PwsSyncStatusMap = { ...current, ...updates };
  const db = getAdminFirestore();
  await db.collection(STATUS_COLLECTION).doc(LATEST_STATUS_DOC_ID).set({
    entries: next,
    updatedAt: new Date().toISOString(),
  });
  return next;
}

/**
 * Mengonversi record Firestore + status sinkronisasi ke DTO aman untuk browser.
 * TIDAK PERNAH menyertakan password plaintext maupun passwordEnc.
 */
export function toClientDeviceConfigs(
  stations: StoredPwsStationRecord[],
  statusMap: PwsSyncStatusMap,
  providerFilter?: PwsProvider
): PwsDeviceConfigClient[] {
  return stations
    .filter((s) => (!providerFilter ? true : s.provider === providerFilter))
    .map((s) => {
      const statusKey = buildSyncStatusKey(s.provider, s.deviceId, s.stationId);
      const st = statusMap[statusKey];
      const lastDataTimestamp =
        st?.lastSyncedTs != null && Number.isFinite(st.lastSyncedTs)
          ? new Date(st.lastSyncedTs).toISOString()
          : s.windyLastObsTime || null;

      return {
        id: s.id,
        stationKey: s.id,
        provider: s.provider,
        deviceId: s.deviceId,
        label: s.label,
        stationId: s.stationId,
        enabled: s.enabled,
        hasPassword: Boolean(s.passwordEnc),
        lat: s.lat ?? null,
        lon: s.lon ?? null,
        elevM: s.elev_m ?? null,
        aglWind: s.agl_wind ?? null,
        aglTemp: s.agl_temp ?? null,
        stationType: s.stationType ?? null,
        shareOption: s.shareOption ?? null,
        operatorText: s.operatorText ?? null,
        operatorUrl: s.operatorUrl ?? null,
        operatorLogo: s.operatorLogo ?? null,
        excludedParams: s.excludedParams ?? [],
        zeroFallbackParams: s.zeroFallbackParams ?? [],
        enrichWithOpenMeteo:
          s.provider === "windy" ? s.enrichWithOpenMeteo !== false : false,
        applyBias: Boolean(s.applyBias),
        bias: s.bias ?? null,
        windyIsOnline: s.windyIsOnline ?? null,
        windyLastObsTime: s.windyLastObsTime ?? null,
        lastSyncStatus: st?.status ?? "never",
        lastStatus: toPwsStatusCode(st?.status ?? "never"),
        lastSyncAt: st?.lastRunAt ?? null,
        lastPushAt: st?.lastRunAt ?? null,
        lastDataTimestamp,
        lastPushedTimestamp:
          st?.lastSyncedTs != null && Number.isFinite(st.lastSyncedTs)
            ? Math.floor(st.lastSyncedTs / 1000)
            : null,
        lastSyncMessage: st?.message ?? null,
        lastError: st?.status === "failed" ? st.message ?? null : null,
        updatedAt: s.updatedAt,
      };
    })
    .sort((a, b) => {
      const aUnmapped = a.deviceId === "" ? 1 : 0;
      const bUnmapped = b.deviceId === "" ? 1 : 0;
      if (aUnmapped !== bUnmapped) return aUnmapped - bUnmapped;
      return (a.deviceId || a.stationId).localeCompare(
        b.deviceId || b.stationId,
        undefined,
        { numeric: true }
      );
    });
}

export async function listConfigsWithStatus(
  providerFilter?: PwsProvider
): Promise<PwsDeviceConfigClient[]> {
  const [stations, statuses] = await Promise.all([
    readAllProviderStations(),
    readAllSyncStatuses(),
  ]);
  return toClientDeviceConfigs(stations, statuses, providerFilter);
}

export const listClientConfigs = listConfigsWithStatus;

/**
 * Mengembalikan tautan stasiun PWS publik non-rahasia (hanya deviceId, provider, stationId, label, url).
 * TIDAK PERNAH menyertakan passwordEnc, stationKey, atau bias internal.
 */
export async function listPublicPwsLinks(): Promise<PwsPublicStationLink[]> {
  const stations = await readAllProviderStations();
  const links: PwsPublicStationLink[] = [];

  for (const s of stations) {
    if (!s.enabled) continue;
    const deviceId = s.deviceId.trim();
    const stationId = s.stationId.trim();
    if (!deviceId || !stationId) continue;
    if (isReanalysisNode({ id: deviceId })) continue;
    if (s.provider === "windy" && s.shareOption === "private") continue;

    links.push({
      deviceId,
      provider: s.provider,
      stationId,
      label: s.label,
      url:
        s.provider === "wunderground"
          ? buildWundergroundDashboardUrl(stationId)
          : buildWindyStationUrl(stationId),
    });
  }

  return links.sort((a, b) => {
    const cmp = a.deviceId.localeCompare(b.deviceId, undefined, { numeric: true });
    if (cmp !== 0) return cmp;
    return a.provider.localeCompare(b.provider);
  });
}

function findMatchedStationKey(
  map: Record<string, StoredPwsStationRecord>,
  input: {
    provider: PwsProvider;
    requestedKey?: string;
    deviceId: string;
    stationId: string;
  }
): string | null {
  const { provider, requestedKey, deviceId, stationId } = input;
  if (requestedKey && map[requestedKey]?.provider === provider) {
    return requestedKey;
  }
  for (const [key, rec] of Object.entries(map)) {
    if (rec.provider !== provider) continue;
    if (deviceId && rec.deviceId === deviceId) return key;
  }
  if (provider === "windy" && stationId) {
    for (const [key, rec] of Object.entries(map)) {
      if (rec.provider === "windy" && rec.stationId === stationId) return key;
    }
  }
  return null;
}

/**
 * Create / Update stasiun secara transaksional di `private_pws_secrets/providers`.
 * - Menjaga kunci unik stabil (`stationKey`).
 * - Menolak `deviceId` ganda pada provider yang sama.
 * - Mempertahankan `passwordEnc` lama bila password baru kosong.
 */
export async function upsertStationConfig(
  payload: PwsUpsertDevicePayload
): Promise<PwsDeviceConfigClient[]> {
  const provider = payload.provider;
  const cleanDeviceId = payload.deviceId.trim();
  const cleanLabel = payload.label.trim();
  const cleanStationId = payload.stationId.trim();
  const rawPassword = payload.password?.trim() || "";
  const requestedKey = (payload.stationKey || payload.id || "").trim();

  if (!cleanDeviceId) {
    throw new Error("deviceId wajib diisi.");
  }
  if (!cleanLabel) {
    throw new Error("Label stasiun wajib diisi.");
  }
  if (!cleanStationId) {
    throw new Error(
      provider === "windy"
        ? "Station ID Windy wajib diisi."
        : "Station ID Weather Underground wajib diisi."
    );
  }

  const validatedOperatorUrl =
    payload.operatorUrl !== undefined
      ? normalizeHttpUrlOrThrow(payload.operatorUrl, "Operator URL")
      : undefined;
  const validatedOperatorLogo =
    payload.operatorLogo !== undefined
      ? normalizeOperatorLogoOrThrow(payload.operatorLogo)
      : undefined;
  const validatedExcludedParams =
    payload.excludedParams !== undefined
      ? normalizeExcludedParams(payload.excludedParams)
      : undefined;
  const validatedZeroFallbackParams =
    payload.zeroFallbackParams !== undefined
      ? sanitizeZeroFallbackParams(payload.zeroFallbackParams)
      : undefined;
  const validatedBias =
    payload.bias !== undefined
      ? payload.bias === null
        ? null
        : sanitizePwsBias(payload.bias)
      : undefined;

  const db = getAdminFirestore();
  const docRef = db.collection(SECRETS_COLLECTION).doc(PROVIDERS_DOC_ID);
  const nowIso = new Date().toISOString();

  const updatedList = await db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    const { map } = extractStationsMapFromDoc(
      snap.exists ? (snap.data() as Record<string, unknown>) : undefined
    );

    const matchedKey = findMatchedStationKey(map, {
      provider,
      requestedKey,
      deviceId: cleanDeviceId,
      stationId: cleanStationId,
    });
    const existing = matchedKey ? map[matchedKey] : null;

    // Validasi: 1 deviceId tidak boleh dipakai ganda oleh 2 stasiun berbeda di provider yang sama
    for (const [key, rec] of Object.entries(map)) {
      if (key === matchedKey) continue;
      if (rec.provider === provider && rec.deviceId !== "" && rec.deviceId === cleanDeviceId) {
        throw new Error(
          `Perangkat ${cleanDeviceId} sudah dipakai oleh stasiun ${rec.label} (${rec.stationId || key}).`
        );
      }
    }

    let passwordEnc = existing?.passwordEnc ?? null;
    if (rawPassword) {
      passwordEnc = encryptSecret(rawPassword);
    }
    if (provider === "wunderground" && !passwordEnc) {
      throw new Error(
        "Station Key / Password Weather Underground wajib diisi untuk perangkat baru."
      );
    }

    const stableKey =
      existing?.id || buildConfigRecordId(provider, cleanDeviceId, cleanStationId);

    const nextRecord: StoredPwsStationRecord = {
      id: stableKey,
      provider,
      deviceId: cleanDeviceId,
      label: cleanLabel,
      stationId: cleanStationId,
      enabled: Boolean(payload.enabled),
      passwordEnc,
      lat:
        payload.lat !== undefined
          ? finiteNumberOrNull(payload.lat)
          : existing?.lat ?? null,
      lon:
        payload.lon !== undefined
          ? finiteNumberOrNull(payload.lon)
          : existing?.lon ?? null,
      elev_m:
        payload.elevM !== undefined
          ? finiteNumberOrNull(payload.elevM)
          : existing?.elev_m ?? null,
      agl_wind:
        payload.aglWind !== undefined
          ? finiteNumberOrNull(payload.aglWind)
          : existing?.agl_wind ?? null,
      agl_temp:
        payload.aglTemp !== undefined
          ? finiteNumberOrNull(payload.aglTemp)
          : existing?.agl_temp ?? null,
      stationType:
        payload.stationType !== undefined
          ? payload.stationType?.trim() || null
          : existing?.stationType ?? null,
      shareOption:
        payload.shareOption !== undefined
          ? payload.shareOption
          : existing?.shareOption ?? null,
      operatorText:
        payload.operatorText !== undefined
          ? payload.operatorText?.trim() || null
          : existing?.operatorText ?? null,
      operatorUrl:
        validatedOperatorUrl !== undefined
          ? validatedOperatorUrl
          : existing?.operatorUrl ?? null,
      operatorLogo:
        validatedOperatorLogo !== undefined
          ? validatedOperatorLogo
          : existing?.operatorLogo ?? null,
      excludedParams:
        validatedExcludedParams !== undefined
          ? validatedExcludedParams
          : existing?.excludedParams ?? [],
      zeroFallbackParams:
        validatedZeroFallbackParams !== undefined
          ? validatedZeroFallbackParams
          : existing?.zeroFallbackParams ?? [],
      enrichWithOpenMeteo:
        provider === "windy"
          ? payload.enrichWithOpenMeteo !== undefined
            ? Boolean(payload.enrichWithOpenMeteo)
            : existing?.enrichWithOpenMeteo !== undefined
            ? Boolean(existing.enrichWithOpenMeteo)
            : true
          : false,
      applyBias:
        payload.applyBias !== undefined
          ? Boolean(payload.applyBias)
          : existing?.applyBias ?? false,
      bias:
        validatedBias !== undefined ? validatedBias : existing?.bias ?? null,
      windyIsOnline: existing?.windyIsOnline ?? null,
      windyLastObsTime: existing?.windyLastObsTime ?? null,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
    };

    const nextMap = { ...map, [stableKey]: nextRecord };
    tx.set(docRef, {
      version: 2,
      stations: nextMap,
      updatedAt: nowIso,
    });
    return stationsMapToSortedList(nextMap);
  });

  const statuses = await readAllSyncStatuses();
  return toClientDeviceConfigs(updatedList, statuses, provider);
}

/**
 * Memperbarui passwordEnc hasil rotasi password Windy API v2.0.
 */
export async function updateStationRotatedPassword(params: {
  stationKey?: string;
  stationId: string;
  newPlainPassword: string;
}): Promise<PwsDeviceConfigClient[]> {
  const cleanStationId = params.stationId.trim();
  const requestedKey = (params.stationKey || "").trim();
  if (!cleanStationId) {
    throw new Error("stationId wajib diisi untuk rotasi password.");
  }
  const encrypted = encryptSecret(params.newPlainPassword);

  const db = getAdminFirestore();
  const docRef = db.collection(SECRETS_COLLECTION).doc(PROVIDERS_DOC_ID);
  const nowIso = new Date().toISOString();

  const updatedList = await db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    const { map } = extractStationsMapFromDoc(
      snap.exists ? (snap.data() as Record<string, unknown>) : undefined
    );

    let targetKey =
      requestedKey && map[requestedKey]?.provider === "windy"
        ? requestedKey
        : null;
    if (!targetKey) {
      for (const [k, rec] of Object.entries(map)) {
        if (rec.provider === "windy" && rec.stationId === cleanStationId) {
          targetKey = k;
          break;
        }
      }
    }

    if (!targetKey || !map[targetKey]) {
      throw new Error(`Stasiun Windy ${cleanStationId} tidak ditemukan di Firestore.`);
    }

    const nextMap = {
      ...map,
      [targetKey]: {
        ...map[targetKey],
        passwordEnc: encrypted,
        updatedAt: nowIso,
      },
    };
    tx.set(docRef, {
      version: 2,
      stations: nextMap,
      updatedAt: nowIso,
    });
    return stationsMapToSortedList(nextMap);
  });

  const statuses = await readAllSyncStatuses();
  return toClientDeviceConfigs(updatedList, statuses, "windy");
}

/**
 * Menghapus stasiun dari map `stations` di `private_pws_secrets/providers`
 * menggunakan FieldValue.delete() serta membersihkan entri statusnya di `pws_sync_status/latest`.
 */
export async function deleteStationConfig(params: {
  provider?: PwsProvider;
  stationKey?: string;
  id?: string;
  deviceId?: string;
}): Promise<PwsDeviceConfigClient[]> {
  const cleanKey = (params.stationKey || params.id || "").trim();
  const cleanDeviceId = (params.deviceId || "").trim();
  const provider = params.provider;

  if (!cleanKey && !cleanDeviceId) {
    throw new Error("Parameter stationKey atau deviceId diperlukan untuk menghapus konfigurasi.");
  }

  const db = getAdminFirestore();
  const providersRef = db.collection(SECRETS_COLLECTION).doc(PROVIDERS_DOC_ID);
  const statusRef = db.collection(STATUS_COLLECTION).doc(LATEST_STATUS_DOC_ID);
  const nowIso = new Date().toISOString();

  let deletedRecord: StoredPwsStationRecord | null = null;
  let remainingList: StoredPwsStationRecord[] = [];

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(providersRef);
    if (!snap.exists) {
      throw new Error("Dokumen konfigurasi PWS tidak ditemukan.");
    }
    const { map, isLegacyArray } = extractStationsMapFromDoc(
      snap.data() as Record<string, unknown>
    );

    let targetKey: string | null = null;
    if (cleanKey && map[cleanKey]) {
      if (!provider || map[cleanKey].provider === provider) {
        targetKey = cleanKey;
      }
    }
    if (!targetKey && cleanDeviceId) {
      for (const [k, rec] of Object.entries(map)) {
        if ((!provider || rec.provider === provider) && rec.deviceId === cleanDeviceId) {
          targetKey = k;
          break;
        }
      }
    }

    if (!targetKey || !map[targetKey]) {
      throw new Error("Konfigurasi perangkat tidak ditemukan.");
    }

    deletedRecord = map[targetKey];
    const nextMap = { ...map };
    delete nextMap[targetKey];
    remainingList = stationsMapToSortedList(nextMap);

    if (isLegacyArray) {
      tx.set(providersRef, {
        version: 2,
        stations: nextMap,
        updatedAt: nowIso,
      });
    } else {
      tx.update(
        providersRef,
        new FieldPath("stations", targetKey),
        FieldValue.delete(),
        "updatedAt",
        nowIso
      );
    }
  });

  // Bersihkan entri status terkait di pws_sync_status/latest
  if (deletedRecord) {
    const rec = deletedRecord as StoredPwsStationRecord;
    const statusKey = buildSyncStatusKey(rec.provider, rec.deviceId, rec.stationId);
    const statusSnap = await statusRef.get();
    if (statusSnap.exists) {
      await statusRef
        .update(
          new FieldPath("entries", statusKey),
          FieldValue.delete(),
          "updatedAt",
          nowIso
        )
        .catch(() => undefined);
    }
  }

  const statuses = await readAllSyncStatuses();
  return toClientDeviceConfigs(remainingList, statuses, provider);
}

/**
 * Mengimpor daftar stasiun dari Windy API v2.0 secara transaksional dengan mempertahankan mapping deviceId lokal.
 */
export async function upsertImportedWindyStations(
  windyStations: WindyPwsDetailDto[]
): Promise<{
  importedCount: number;
  updatedCount: number;
  unmappedCount: number;
  configs: PwsDeviceConfigClient[];
}> {
  const db = getAdminFirestore();
  const docRef = db.collection(SECRETS_COLLECTION).doc(PROVIDERS_DOC_ID);
  const nowIso = new Date().toISOString();

  let importedCount = 0;
  let updatedCount = 0;

  const updatedList = await db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    const { map } = extractStationsMapFromDoc(
      snap.exists ? (snap.data() as Record<string, unknown>) : undefined
    );
    const nextMap: Record<string, StoredPwsStationRecord> = { ...map };

    for (const w of windyStations) {
      const stationId = String(w.id ?? "").trim();
      if (!stationId) continue;

      let matchKey: string | null = null;
      for (const [k, rec] of Object.entries(nextMap)) {
        if (rec.provider === "windy" && rec.stationId === stationId) {
          matchKey = k;
          break;
        }
      }

      const encryptedPw =
        typeof w.password === "string" && w.password.trim()
          ? encryptSecret(w.password.trim())
          : null;

      if (matchKey && nextMap[matchKey]) {
        const prev = nextMap[matchKey];
        nextMap[matchKey] = {
          ...prev,
          label: w.name?.trim() || prev.label,
          stationId,
          deviceId: prev.deviceId,
          enabled: prev.deviceId ? prev.enabled : false,
          passwordEnc: encryptedPw ?? prev.passwordEnc,
          lat: finiteNumberOrNull(w.lat) ?? prev.lat ?? null,
          lon: finiteNumberOrNull(w.lon) ?? prev.lon ?? null,
          elev_m: finiteNumberOrNull(w.elev_m) ?? prev.elev_m ?? null,
          agl_wind: finiteNumberOrNull(w.agl_wind) ?? prev.agl_wind ?? null,
          agl_temp: finiteNumberOrNull(w.agl_temp) ?? prev.agl_temp ?? null,
          stationType: w.station_type ?? prev.stationType ?? null,
          shareOption:
            w.share_option === "public" || w.share_option === "only_windy"
              ? w.share_option
              : prev.shareOption ?? null,
          operatorText: w.operator_text ?? prev.operatorText ?? null,
          operatorUrl: w.operator_url ?? prev.operatorUrl ?? null,
          operatorLogo:
            w.operator_logo !== undefined
              ? w.operator_logo || null
              : prev.operatorLogo ?? null,
          excludedParams: prev.excludedParams ?? [],
          zeroFallbackParams: prev.zeroFallbackParams ?? [],
          windyIsOnline:
            typeof w.is_online === "boolean"
              ? w.is_online
              : prev.windyIsOnline ?? null,
          windyLastObsTime:
            w.last_observation_time ?? prev.windyLastObsTime ?? null,
          updatedAt: nowIso,
        };
        updatedCount++;
      } else {
        const newKey = buildConfigRecordId("windy", "", stationId);
        nextMap[newKey] = {
          id: newKey,
          provider: "windy",
          deviceId: "",
          label: w.name?.trim() || `Windy Station ${stationId}`,
          stationId,
          enabled: false,
          passwordEnc: encryptedPw,
          lat: finiteNumberOrNull(w.lat),
          lon: finiteNumberOrNull(w.lon),
          elev_m: finiteNumberOrNull(w.elev_m),
          agl_wind: finiteNumberOrNull(w.agl_wind),
          agl_temp: finiteNumberOrNull(w.agl_temp),
          stationType: w.station_type ?? null,
          shareOption:
            w.share_option === "public" || w.share_option === "only_windy"
              ? w.share_option
              : null,
          operatorText: w.operator_text ?? null,
          operatorUrl: w.operator_url ?? null,
          operatorLogo: w.operator_logo ?? null,
          excludedParams: [],
          zeroFallbackParams: [],
          windyIsOnline: typeof w.is_online === "boolean" ? w.is_online : null,
          windyLastObsTime: w.last_observation_time ?? null,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        importedCount++;
      }
    }

    tx.set(docRef, {
      version: 2,
      stations: nextMap,
      updatedAt: nowIso,
    });
    return stationsMapToSortedList(nextMap);
  });

  const statuses = await readAllSyncStatuses();
  const configs = toClientDeviceConfigs(updatedList, statuses, "windy");
  const unmappedCount = configs.filter((c) => !c.deviceId.trim()).length;

  return {
    importedCount,
    updatedCount,
    unmappedCount,
    configs,
  };
}
