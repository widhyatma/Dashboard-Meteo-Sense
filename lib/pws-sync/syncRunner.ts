import {
  sanitizeExcludedParams,
  sanitizeZeroFallbackParams,
  type PwsDeviceConfigClient,
  type PwsGuardEvaluation,
  type PwsProvider,
  type PwsStationSyncResultItem,
} from "./clientTypes";
import {
  buildSyncStatusKey,
  readAllProviderStations,
  readAllSyncStatuses,
  toClientDeviceConfigs,
  writeMergedSyncStatuses,
  type PwsSyncStatusEntry,
  type StoredPwsStationRecord,
} from "./configStore";
import { decryptSecret } from "./crypto";
import {
  createOpenMeteoRunCache,
  isOpenMeteoEnrichmentGloballyEnabled,
  type OpenMeteoFetchResult,
  type OpenMeteoRunCache,
} from "./openMeteo";
import { fetchLatestNodeTelemetry, type LatestNodeTelemetryResult } from "./rtdbSensorReader";
import {
  applyZeroFallbackToObservation,
  formatDateUtcForPws,
  redactPwsSecrets,
} from "./unitConverters";

export { applyZeroFallbackToObservation };
import {
  inspectWindyObservationVariables,
  mergeWindyObservationWithOpenMeteo,
  sendObservationToWindy,
} from "./windyAdapter";
import {
  inspectWundergroundObservationVariables,
  sendObservationToWunderground,
  WUNDERGROUND_DEFAULT_TIMEOUT_MS,
} from "./wundergroundAdapter";

export const WINDY_STALE_MAX_AGE_MS = 15 * 60 * 1000;
export const WUNDERGROUND_STALE_MAX_AGE_MS = 20 * 60 * 1000;
export const PWS_STALE_MAX_AGE_MS = WINDY_STALE_MAX_AGE_MS;

export function getStaleMaxAgeMs(provider: PwsProvider): number {
  return provider === "wunderground"
    ? WUNDERGROUND_STALE_MAX_AGE_MS
    : WINDY_STALE_MAX_AGE_MS;
}

export interface PwsProviderRunBreakdown {
  evaluated: number;
  synced: number;
  skipped: number;
  failed: number;
}

export interface PwsSyncRunOptions {
  provider?: PwsProvider | "all";
  deviceId?: string;
  mode: "cron" | "manual";
  dryRun?: boolean;
  nowMs?: number;
}

export interface PwsSyncRunSummary {
  ok: true;
  mode: "cron" | "manual";
  dryRun: boolean;
  executedAt: string;
  totalEvaluated: number;
  syncedCount: number;
  skippedCount: number;
  failedCount: number;
  byProvider: Record<PwsProvider, PwsProviderRunBreakdown>;
  results: PwsStationSyncResultItem[];
  configs?: PwsDeviceConfigClient[];
}

function buildProviderSummaryBreakdown(
  results: PwsStationSyncResultItem[]
): Record<PwsProvider, PwsProviderRunBreakdown> {
  const tally = (prov: PwsProvider): PwsProviderRunBreakdown => {
    const items = results.filter((r) => r.provider === prov);
    return {
      evaluated: items.length,
      synced: items.filter((r) => r.status === "synced").length,
      skipped: items.filter((r) => r.status === "skipped").length,
      failed: items.filter((r) => r.status === "failed").length,
    };
  };
  return {
    windy: tally("windy"),
    wunderground: tally("wunderground"),
  };
}

function formatWibTimestamp(timestampMs: number): string {
  const d = new Date(timestampMs + 7 * 3600 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${pad(
    d.getUTCHours()
  )}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} WIB`;
}

export function evaluatePwsGuards(params: {
  station: StoredPwsStationRecord;
  telemetry: LatestNodeTelemetryResult | undefined;
  prevStatus: PwsSyncStatusEntry | undefined;
  nowMs: number;
}): PwsGuardEvaluation {
  const { station, telemetry, prevStatus, nowMs } = params;
  const obs = telemetry?.observation ?? null;
  const lastSeenMs = telemetry?.lastSeenTimestampMs ?? obs?.timestampMs ?? null;
  const ageMinutes =
    lastSeenMs !== null ? Math.max(0, Math.round((nowMs - lastSeenMs) / 60000)) : null;

  const maxAgeMs = getStaleMaxAgeMs(station.provider);
  const maxAgeMinutes = Math.round(maxAgeMs / 60000);
  const isStale = !obs || nowMs - obs.timestampMs > maxAgeMs;
  const staleDetail = !obs
    ? lastSeenMs !== null
      ? `Data terakhir berusia ${ageMinutes} menit (melebihi batas ${maxAgeMinutes} menit).`
      : "Belum ada data sensor terbaru di RTDB."
    : isStale
    ? `Data berumur ${ageMinutes} menit (batas maks. ${maxAgeMinutes} menit).`
    : `Data segar (${ageMinutes ?? 0} menit lalu).`;

  const currentTs = obs?.timestampMs ?? null;
  const lastSyncedTs = prevStatus?.lastSyncedTs ?? null;
  const isDuplicate =
    currentTs !== null && lastSyncedTs !== null && lastSyncedTs === currentTs;
  const duplicateDetail = isDuplicate
    ? `Timestamp ${new Date(currentTs).toISOString()} sudah tersinkronisasi sebelumnya.`
    : lastSyncedTs !== null
    ? "Timestamp baru, belum pernah dikirim."
    : "Belum ada riwayat sync sebelumnya.";

  const retryAfter = station.provider === "windy" ? prevStatus?.retryAfter ?? null : null;
  const retryMs = retryAfter ? Date.parse(retryAfter) : Number.NaN;
  const isRateLimited = Boolean(
    station.provider === "windy" && retryAfter && !Number.isNaN(retryMs) && nowMs < retryMs
  );
  const rateLimitDetail = isRateLimited
    ? `Terkunci rate-limit HTTP 429 hingga ${retryAfter}.`
    : "Tidak ada batas rate-limit aktif.";

  return {
    stale: {
      triggered: isStale,
      ageMinutes,
      maxAgeMinutes,
      detail: staleDetail,
    },
    duplicate: {
      triggered: isDuplicate,
      lastSyncedTs,
      currentTs,
      detail: duplicateDetail,
    },
    rateLimit: {
      triggered: isRateLimited,
      retryAfter,
      detail: rateLimitDetail,
    },
  };
}

export function evaluateStationDryRun(params: {
  station: StoredPwsStationRecord;
  telemetry: LatestNodeTelemetryResult | undefined;
  prevStatus: PwsSyncStatusEntry | undefined;
  nowMs: number;
  openMeteoResult?: OpenMeteoFetchResult | null;
}): PwsStationSyncResultItem {
  const { station, telemetry, prevStatus, nowMs, openMeteoResult = null } = params;
  const obs = telemetry?.observation ?? null;
  const lastSeenMs = telemetry?.lastSeenTimestampMs ?? obs?.timestampMs ?? null;
  const guards = evaluatePwsGuards({ station, telemetry, prevStatus, nowMs });
  const excludedParams = sanitizeExcludedParams(station.excludedParams);
  const zeroFallbackParams = sanitizeZeroFallbackParams(station.zeroFallbackParams);
  const enrichWindy =
    station.provider === "windy" &&
    station.enrichWithOpenMeteo !== false &&
    isOpenMeteoEnrichmentGloballyEnabled();

  const windyMerge =
    station.provider === "windy" && obs
      ? mergeWindyObservationWithOpenMeteo(
          obs,
          enrichWindy ? openMeteoResult?.data ?? null : null,
          { excludedParams }
        )
      : null;

  const variables =
    station.provider === "windy"
      ? inspectWindyObservationVariables({
          stationId: station.stationId,
          stationType: station.stationType,
          excludedParams,
          zeroFallbackParams,
          openMeteo: enrichWindy ? openMeteoResult?.data ?? null : null,
          enrichWithOpenMeteo: enrichWindy,
          rawValues: telemetry?.rawValues ?? null,
          observation: obs,
        })
      : inspectWundergroundObservationVariables({
          stationId: station.stationId,
          excludedParams,
          zeroFallbackParams,
          applyBias: station.applyBias,
          bias: station.bias,
          rawValues: telemetry?.rawValues ?? null,
          observation: obs,
        });

  let previewStatus: PwsStationSyncResultItem["status"] = "synced";
  let previewMsg = "Siap dikirim ke upstream.";

  if (!station.deviceId.trim()) {
    previewStatus = "skipped";
    previewMsg = "Stasiun belum dipetakan ke perangkat lokal.";
  } else if (!station.stationId.trim()) {
    previewStatus = "failed";
    previewMsg = `Station ID ${station.provider} belum diisi.`;
  } else if (!station.passwordEnc) {
    previewStatus = "failed";
    previewMsg = "Kredensial stasiun belum diatur.";
  } else if (guards.stale.triggered) {
    previewStatus = "skipped";
    previewMsg = guards.stale.detail;
  } else if (guards.duplicate.triggered) {
    previewStatus = "skipped";
    previewMsg = guards.duplicate.detail;
  } else if (guards.rateLimit.triggered) {
    previewStatus = "skipped";
    previewMsg = guards.rateLimit.detail;
  }

  return {
    id: station.id,
    provider: station.provider,
    deviceId: station.deviceId,
    stationId: station.stationId,
    status: previewStatus,
    message: previewMsg,
    dryRun: true,
    dataTimestamp: lastSeenMs ? new Date(lastSeenMs).toISOString() : null,
    rawDataTimestampWib: lastSeenMs ? formatWibTimestamp(lastSeenMs) : null,
    rawDataTimestampUtc: lastSeenMs ? `${formatDateUtcForPws(lastSeenMs)} UTC` : null,
    guards,
    variables,
    excludedParams,
    zeroFallbackParams,
    ...(windyMerge
      ? {
          fromSensor: windyMerge.fromSensor,
          filledFromOpenMeteo: windyMerge.filledFromOpenMeteo,
          ...(openMeteoResult?.warning ? { openMeteoWarning: openMeteoResult.warning } : {}),
        }
      : {}),
  };
}

export async function runPwsSync(options: PwsSyncRunOptions): Promise<PwsSyncRunSummary> {
  const nowMs = options.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const providerFilter = options.provider ?? "all";
  const targetDeviceId = options.deviceId?.trim() || "";
  const isDryRun = Boolean(options.dryRun);

  // 1. Baca Firestore terlebih dahulu (2 single-doc reads) untuk cek node yang aktif & terpetakan
  const [stations, statusMap] = await Promise.all([
    readAllProviderStations(),
    readAllSyncStatuses(),
  ]);

  const candidates = stations.filter((s) => {
    if (providerFilter !== "all" && s.provider !== providerFilter) return false;
    if (targetDeviceId) {
      return s.deviceId === targetDeviceId;
    }
    return s.enabled && s.deviceId.trim() !== "";
  });

  if (candidates.length === 0) {
    return {
      ok: true,
      mode: options.mode,
      dryRun: isDryRun,
      executedAt: nowIso,
      totalEvaluated: 0,
      syncedCount: 0,
      skippedCount: 0,
      failedCount: 0,
      byProvider: buildProviderSummaryBreakdown([]),
      results: [],
      ...(providerFilter !== "all"
        ? { configs: toClientDeviceConfigs(stations, statusMap, providerFilter) }
        : {}),
    };
  }

  // 2. Baca RTDB terbaru + jendela hujan khusus untuk node unik yang terpilih
  const uniqueDeviceIds = Array.from(
    new Set(candidates.map((c) => c.deviceId.trim()).filter(Boolean))
  );

  const telemetryEntries = await Promise.all(
    uniqueDeviceIds.map(async (devId): Promise<[string, LatestNodeTelemetryResult]> => {
      try {
        const res = await fetchLatestNodeTelemetry(devId, nowMs);
        return [devId, res];
      } catch {
        return [
          devId,
          { deviceId: devId, observation: null, rawValues: null, lastSeenTimestampMs: null },
        ];
      }
    })
  );
  const telemetryByDevice = new Map<string, LatestNodeTelemetryResult>(telemetryEntries);
  const openMeteoCache = createOpenMeteoRunCache();
  const openMeteoGlobalEnabled = isOpenMeteoEnrichmentGloballyEnabled();

  // Mode Dry-Run: Evaluasi guard + inspeksi variabel tanpa sentuh API upstream maupun tulis Firestore
  if (isDryRun) {
    const dryResults: PwsStationSyncResultItem[] = await Promise.all(
      candidates.map(async (station) => {
        const statusKey = buildSyncStatusKey(
          station.provider,
          station.deviceId,
          station.stationId
        );
        const shouldEnrichWindy =
          station.provider === "windy" &&
          station.enrichWithOpenMeteo !== false &&
          openMeteoGlobalEnabled;
        const openMeteoResult = shouldEnrichWindy
          ? await openMeteoCache.getForCoordinates(station.lat, station.lon, nowMs)
          : null;
        return evaluateStationDryRun({
          station,
          telemetry: telemetryByDevice.get(station.deviceId),
          prevStatus: statusMap[statusKey],
          nowMs,
          openMeteoResult,
        });
      })
    );

    return {
      ok: true,
      mode: options.mode,
      dryRun: true,
      executedAt: nowIso,
      totalEvaluated: dryResults.length,
      syncedCount: dryResults.filter((r) => r.status === "synced").length,
      skippedCount: dryResults.filter((r) => r.status === "skipped").length,
      failedCount: dryResults.filter((r) => r.status === "failed").length,
      byProvider: buildProviderSummaryBreakdown(dryResults),
      results: dryResults,
    };
  }

  // 3. Evaluasi Guard & kirim paralel via Promise.allSettled
  const statusUpdates: Record<string, PwsSyncStatusEntry> = {};

  const settled = await Promise.allSettled(
    candidates.map(async (station): Promise<PwsStationSyncResultItem> => {
      const statusKey = buildSyncStatusKey(
        station.provider,
        station.deviceId,
        station.stationId
      );
      const prevStatus = statusMap[statusKey];

      if (!station.deviceId.trim()) {
        const msg = "Stasiun belum dipetakan ke perangkat lokal.";
        statusUpdates[statusKey] = {
          provider: station.provider,
          deviceId: station.deviceId,
          stationId: station.stationId,
          lastSyncedTs: prevStatus?.lastSyncedTs ?? null,
          lastRunAt: nowIso,
          status: "skipped",
          message: msg,
          retryAfter: prevStatus?.retryAfter ?? null,
        };
        return {
          id: station.id,
          provider: station.provider,
          deviceId: station.deviceId,
          stationId: station.stationId,
          status: "skipped",
          message: msg,
        };
      }

      if (!station.stationId.trim()) {
        const msg = `Station ID ${station.provider} belum diisi.`;
        statusUpdates[statusKey] = {
          provider: station.provider,
          deviceId: station.deviceId,
          stationId: station.stationId,
          lastSyncedTs: prevStatus?.lastSyncedTs ?? null,
          lastRunAt: nowIso,
          status: "failed",
          message: msg,
          retryAfter: prevStatus?.retryAfter ?? null,
        };
        return {
          id: station.id,
          provider: station.provider,
          deviceId: station.deviceId,
          stationId: station.stationId,
          status: "failed",
          message: msg,
        };
      }

      if (!station.passwordEnc) {
        const msg = "Kredensial stasiun belum diatur.";
        statusUpdates[statusKey] = {
          provider: station.provider,
          deviceId: station.deviceId,
          stationId: station.stationId,
          lastSyncedTs: prevStatus?.lastSyncedTs ?? null,
          lastRunAt: nowIso,
          status: "failed",
          message: msg,
          retryAfter: prevStatus?.retryAfter ?? null,
        };
        return {
          id: station.id,
          provider: station.provider,
          deviceId: station.deviceId,
          stationId: station.stationId,
          status: "failed",
          message: msg,
        };
      }

      const telemetry = telemetryByDevice.get(station.deviceId);
      const obs = telemetry?.observation ?? null;
      const lastSeenMs = telemetry?.lastSeenTimestampMs ?? obs?.timestampMs ?? null;
      const lastSeenIso = lastSeenMs ? new Date(lastSeenMs).toISOString() : null;
      const guards = evaluatePwsGuards({ station, telemetry, prevStatus, nowMs });

      // Guard 1: Stale Guard (> 15 menit)
      if (!obs || guards.stale.triggered) {
        const msg = guards.stale.detail;
        statusUpdates[statusKey] = {
          provider: station.provider,
          deviceId: station.deviceId,
          stationId: station.stationId,
          lastSyncedTs: prevStatus?.lastSyncedTs ?? lastSeenMs,
          lastRunAt: nowIso,
          status: "skipped",
          message: msg,
          retryAfter: prevStatus?.retryAfter ?? null,
        };
        return {
          id: station.id,
          provider: station.provider,
          deviceId: station.deviceId,
          stationId: station.stationId,
          status: "skipped",
          message: msg,
          dataTimestamp: lastSeenIso,
        };
      }

      // Guard 2: Duplicate Guard (timestamp sama dengan lastSyncedTs)
      if (guards.duplicate.triggered) {
        const msg = guards.duplicate.detail;
        statusUpdates[statusKey] = {
          provider: station.provider,
          deviceId: station.deviceId,
          stationId: station.stationId,
          lastSyncedTs: prevStatus!.lastSyncedTs,
          lastRunAt: nowIso,
          status: "skipped",
          message: msg,
          retryAfter: prevStatus?.retryAfter ?? null,
        };
        return {
          id: station.id,
          provider: station.provider,
          deviceId: station.deviceId,
          stationId: station.stationId,
          status: "skipped",
          message: msg,
          dataTimestamp: new Date(obs.timestampMs).toISOString(),
        };
      }

      // Guard 3: Rate-Limit Guard khusus Windy
      if (guards.rateLimit.triggered) {
        const msg = guards.rateLimit.detail;
        statusUpdates[statusKey] = {
          provider: station.provider,
          deviceId: station.deviceId,
          stationId: station.stationId,
          lastSyncedTs: prevStatus?.lastSyncedTs ?? null,
          lastRunAt: nowIso,
          status: "skipped",
          message: msg,
          retryAfter: prevStatus?.retryAfter ?? null,
        };
        return {
          id: station.id,
          provider: station.provider,
          deviceId: station.deviceId,
          stationId: station.stationId,
          status: "skipped",
          httpStatus: 429,
          message: msg,
          dataTimestamp: new Date(obs.timestampMs).toISOString(),
        };
      }

      // Dekripsi password di RAM saja
      let plainPassword = "";
      try {
        plainPassword = decryptSecret(station.passwordEnc);
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : "Gagal mendekripsi password stasiun.";
        statusUpdates[statusKey] = {
          provider: station.provider,
          deviceId: station.deviceId,
          stationId: station.stationId,
          lastSyncedTs: prevStatus?.lastSyncedTs ?? null,
          lastRunAt: nowIso,
          status: "failed",
          message: msg,
          retryAfter: prevStatus?.retryAfter ?? null,
        };
        return {
          id: station.id,
          provider: station.provider,
          deviceId: station.deviceId,
          stationId: station.stationId,
          status: "failed",
          message: msg,
          dataTimestamp: new Date(obs.timestampMs).toISOString(),
        };
      }

      try {
        return await dispatchToProvider({
          station,
          plainPassword,
          obs,
          prevStatus,
          nowMs,
          nowIso,
          statusKey,
          statusUpdates,
          openMeteoCache,
          openMeteoGlobalEnabled,
        });
      } finally {
        plainPassword = "";
      }
    })
  );

  const results: PwsStationSyncResultItem[] = settled.map((entry, idx) => {
    if (entry.status === "fulfilled") {
      return entry.value;
    }
    const station = candidates[idx];
    const msg = redactPwsSecrets(
      entry.reason instanceof Error ? entry.reason.message : "Error sinkronisasi tak terduga."
    );
    const statusKey = buildSyncStatusKey(
      station.provider,
      station.deviceId,
      station.stationId
    );
    statusUpdates[statusKey] = {
      provider: station.provider,
      deviceId: station.deviceId,
      stationId: station.stationId,
      lastSyncedTs: statusMap[statusKey]?.lastSyncedTs ?? null,
      lastRunAt: nowIso,
      status: "failed",
      message: msg,
      retryAfter: statusMap[statusKey]?.retryAfter ?? null,
    };
    return {
      id: station.id,
      provider: station.provider,
      deviceId: station.deviceId,
      stationId: station.stationId,
      status: "failed",
      message: msg,
    };
  });

  const nextStatusMap =
    Object.keys(statusUpdates).length > 0
      ? await writeMergedSyncStatuses(statusUpdates, statusMap)
      : statusMap;

  const syncedCount = results.filter((r) => r.status === "synced").length;
  const skippedCount = results.filter((r) => r.status === "skipped").length;
  const failedCount = results.filter((r) => r.status === "failed").length;

  return {
    ok: true,
    mode: options.mode,
    dryRun: false,
    executedAt: nowIso,
    totalEvaluated: results.length,
    syncedCount,
    skippedCount,
    failedCount,
    byProvider: buildProviderSummaryBreakdown(results),
    results,
    ...(providerFilter !== "all"
      ? { configs: toClientDeviceConfigs(stations, nextStatusMap, providerFilter) }
      : {}),
  };
}

async function dispatchToProvider(params: {
  station: StoredPwsStationRecord;
  plainPassword: string;
  obs: NonNullable<LatestNodeTelemetryResult["observation"]>;
  prevStatus: PwsSyncStatusEntry | undefined;
  nowMs: number;
  nowIso: string;
  statusKey: string;
  statusUpdates: Record<string, PwsSyncStatusEntry>;
  openMeteoCache: OpenMeteoRunCache;
  openMeteoGlobalEnabled: boolean;
}): Promise<PwsStationSyncResultItem> {
  const {
    station,
    plainPassword,
    obs,
    prevStatus,
    nowMs,
    nowIso,
    statusKey,
    statusUpdates,
    openMeteoCache,
    openMeteoGlobalEnabled,
  } = params;
  const dataTsIso = new Date(obs.timestampMs).toISOString();

  const excludedParams = sanitizeExcludedParams(station.excludedParams);
  const zeroFallbackParams = sanitizeZeroFallbackParams(station.zeroFallbackParams);

  if (station.provider === "windy") {
    const shouldEnrichWindy =
      station.enrichWithOpenMeteo !== false && openMeteoGlobalEnabled;
    const openMeteoResult = shouldEnrichWindy
      ? await openMeteoCache.getForCoordinates(station.lat, station.lon, nowMs)
      : null;

    if (openMeteoResult && !openMeteoResult.ok && openMeteoResult.warning) {
      console.warn(
        `[PWS Windy] ${station.deviceId}/${station.stationId}: ${openMeteoResult.warning}`
      );
    }

    const merged = mergeWindyObservationWithOpenMeteo(
      obs,
      openMeteoResult?.data ?? null,
      { excludedParams }
    );

    const resolvedObs = applyZeroFallbackToObservation(merged.observation, {
      provider: "windy",
      excludedParams,
      zeroFallbackParams,
    });

    const res = await sendObservationToWindy({
      stationId: station.stationId,
      password: plainPassword,
      observation: resolvedObs,
      stationType: station.stationType,
      excludedParams,
      zeroFallbackParams,
      timeoutMs: 6000,
    });

    const nextRetryAfter =
      res.status === "synced"
        ? null
        : res.httpStatus === 429
        ? res.retryAfter || new Date(nowMs + 5 * 60 * 1000).toISOString()
        : prevStatus?.retryAfter ?? null;

    const nextLastSyncedTs =
      res.status === "synced" || res.httpStatus === 409
        ? obs.timestampMs
        : prevStatus?.lastSyncedTs ?? null;

    statusUpdates[statusKey] = {
      provider: "windy",
      deviceId: station.deviceId,
      stationId: station.stationId,
      lastSyncedTs: nextLastSyncedTs,
      lastRunAt: nowIso,
      status: res.status,
      message: res.message,
      retryAfter: nextRetryAfter,
    };

    return {
      id: station.id,
      provider: "windy",
      deviceId: station.deviceId,
      stationId: station.stationId,
      status: res.status,
      httpStatus: res.httpStatus,
      message: res.message,
      dataTimestamp: dataTsIso,
      fromSensor: merged.fromSensor,
      filledFromOpenMeteo: merged.filledFromOpenMeteo,
      ...(openMeteoResult?.warning ? { openMeteoWarning: openMeteoResult.warning } : {}),
    };
  }

  const resolvedObs = applyZeroFallbackToObservation(obs, {
    provider: station.provider,
    excludedParams,
    zeroFallbackParams,
  });

  const res = await sendObservationToWunderground({
    stationId: station.stationId,
    password: plainPassword,
    observation: resolvedObs,
    excludedParams,
    zeroFallbackParams,
    applyBias: station.applyBias,
    bias: station.bias,
    timeoutMs: WUNDERGROUND_DEFAULT_TIMEOUT_MS,
  });

  statusUpdates[statusKey] = {
    provider: "wunderground",
    deviceId: station.deviceId,
    stationId: station.stationId,
    lastSyncedTs:
      res.status === "synced" ? obs.timestampMs : prevStatus?.lastSyncedTs ?? null,
    lastRunAt: nowIso,
    status: res.status,
    message: res.message,
    retryAfter: null,
  };

  return {
    id: station.id,
    provider: "wunderground",
    deviceId: station.deviceId,
    stationId: station.stationId,
    status: res.status,
    httpStatus: res.httpStatus,
    message: res.message,
    dataTimestamp: dataTsIso,
  };
}
