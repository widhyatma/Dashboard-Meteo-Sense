import { auth } from "@/lib/ConfigFirebase";
import type {
  PwsDeviceConfigClient,
  PwsLoadConfigsResult,
  PwsProvider,
  PwsPublicStationLink,
  PwsStationSyncResultItem,
  PwsSyncActionResult,
  PwsUpsertDevicePayload,
  PwsWindyImportResult,
  PwsWindyRotatePasswordResult,
} from "./clientTypes";

const DEFAULT_FALLBACK_DEVICES: Array<{ deviceId: string; label: string }> = [
  { deviceId: "id-01", label: "Stasiun AWS id-01" },
  { deviceId: "id-02", label: "Stasiun AWS id-02" },
  { deviceId: "id-03", label: "Stasiun AWS id-03" },
  { deviceId: "id-04", label: "Stasiun AWS id-04" },
  { deviceId: "id-05", label: "Stasiun AWS id-05" },
];

export function mergeKnownDeviceOptions(
  firestoreDevices: Array<{ id: string; name?: string }>
): Array<{ deviceId: string; label: string }> {
  const byId = new Map<string, string>();
  for (const item of DEFAULT_FALLBACK_DEVICES) {
    byId.set(item.deviceId, item.label);
  }
  for (const dev of firestoreDevices) {
    if (!dev.id) continue;
    byId.set(dev.id, dev.name?.trim() || dev.id);
  }
  return Array.from(byId.entries())
    .map(([deviceId, label]) => ({ deviceId, label }))
    .sort((a, b) => a.deviceId.localeCompare(b.deviceId, undefined, { numeric: true }));
}

async function safeParseJson(res: Response): Promise<Record<string, unknown> | null> {
  const contentType = res.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) return null;
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function resolveFirebaseIdToken(explicitToken?: string | null): Promise<string> {
  const cleaned = explicitToken?.trim();
  if (cleaned) return cleaned;

  await auth.authStateReady();
  const current = auth.currentUser;
  if (!current) {
    throw new Error("Sesi Firebase Auth belum siap atau Anda belum login sebagai Admin.");
  }
  return current.getIdToken();
}

function buildAuthHeaders(idToken: string, includeJson: boolean = false): HeadersInit {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${idToken}`,
  };
  if (includeJson) {
    headers["Content-Type"] = "application/json";
  }
  return headers;
}

function extractApiError(json: Record<string, unknown> | null, fallback: string): string {
  const errMsg =
    json && typeof json.error === "string" && json.error.trim()
      ? json.error.trim()
      : json && typeof json.message === "string" && json.message.trim()
      ? json.message.trim()
      : fallback;
  const stage =
    json && typeof json.stage === "string" && json.stage.trim() ? `[${json.stage.trim()}] ` : "";
  const detail =
    json && typeof json.detail === "string" && json.detail.trim() ? ` (${json.detail.trim()})` : "";
  return `${stage}${errMsg}${detail}`;
}

export async function fetchPwsConfigs(
  provider: PwsProvider,
  idToken?: string | null
): Promise<PwsLoadConfigsResult & { error?: string }> {
  try {
    const token = await resolveFirebaseIdToken(idToken);
    const res = await fetch(`/api/pws/config?provider=${encodeURIComponent(provider)}`, {
      cache: "no-store",
      headers: buildAuthHeaders(token),
    });
    const json = await safeParseJson(res);
    if (!res.ok) {
      return {
        configs: [],
        previewMode: false,
        error: extractApiError(json, `Gagal memuat konfigurasi (${res.status}).`),
      };
    }
    return {
      configs: Array.isArray(json?.configs) ? (json.configs as PwsDeviceConfigClient[]) : [],
      previewMode: false,
    };
  } catch (err) {
    return {
      configs: [],
      previewMode: false,
      error: err instanceof Error ? err.message : "Gagal menghubungi server PWS.",
    };
  }
}

export async function savePwsDeviceConfig(
  payload: PwsUpsertDevicePayload,
  idToken?: string | null
): Promise<PwsSyncActionResult> {
  const cleanDeviceId = payload.deviceId.trim();
  const cleanLabel = payload.label.trim();
  const cleanStationId = payload.stationId.trim();

  try {
    const token = await resolveFirebaseIdToken(idToken);
    const method = payload.createOnWindy ? "POST" : "PUT";
    const res = await fetch("/api/pws/config", {
      method,
      headers: buildAuthHeaders(token, true),
      body: JSON.stringify({
        ...payload,
        deviceId: cleanDeviceId,
        label: cleanLabel,
        stationId: cleanStationId,
      }),
    });

    const json = await safeParseJson(res);
    if (!res.ok) {
      return {
        ok: false,
        provider: payload.provider,
        deviceId: cleanDeviceId,
        message: extractApiError(json, `Gagal menyimpan konfigurasi (${res.status}).`),
        previewMode: false,
      };
    }

    const windySynced =
      typeof json?.windySynced === "boolean" ? json.windySynced : null;
    const windyError =
      typeof json?.windyError === "string" && json.windyError.trim()
        ? json.windyError.trim()
        : null;

    let message = "Konfigurasi perangkat berhasil disimpan ke Firestore.";
    if (payload.createOnWindy) {
      message = `Stasiun baru berhasil dibuat di Windy (ID: ${
        typeof json?.stationId === "string" ? json.stationId : cleanStationId
      }) dan disimpan terenkripsi ke Firestore.`;
    } else if (windySynced === false) {
      message = `Tersimpan di Firestore, namun sinkronisasi ke Windy gagal: ${
        windyError || "Kesalahan API Windy"
      }`;
    } else if (windySynced === true) {
      message =
        "Konfigurasi tersimpan di Firestore dan profil stasiun di Windy berhasil diperbarui.";
    }

    return {
      ok: true,
      provider: payload.provider,
      deviceId: cleanDeviceId,
      localSaved: Boolean(json?.localSaved ?? true),
      windySynced,
      windyError,
      message,
      previewMode: false,
      updatedConfigs: Array.isArray(json?.configs)
        ? (json.configs as PwsDeviceConfigClient[])
        : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      provider: payload.provider,
      deviceId: cleanDeviceId,
      message: err instanceof Error ? err.message : "Gagal menghubungi server PWS.",
      previewMode: false,
    };
  }
}

export async function togglePwsDeviceEnabled(
  config: PwsDeviceConfigClient,
  enabled: boolean,
  idToken?: string | null
): Promise<PwsSyncActionResult> {
  return savePwsDeviceConfig(
    {
      id: config.id,
      stationKey: config.stationKey || config.id,
      provider: config.provider,
      deviceId: config.deviceId,
      label: config.label,
      stationId: config.stationId,
      enabled,
    },
    idToken
  );
}

export async function deletePwsDeviceConfig(
  config: PwsDeviceConfigClient,
  idToken?: string | null,
  options?: { deleteOnWindy?: boolean }
): Promise<PwsSyncActionResult> {
  try {
    const token = await resolveFirebaseIdToken(idToken);
    const res = await fetch("/api/pws/config", {
      method: "DELETE",
      headers: buildAuthHeaders(token, true),
      body: JSON.stringify({
        provider: config.provider,
        stationKey: config.stationKey || config.id,
        id: config.id,
        deviceId: config.deviceId.trim(),
        deleteOnWindy: Boolean(options?.deleteOnWindy),
      }),
    });
    const json = await safeParseJson(res);

    if (!res.ok) {
      return {
        ok: false,
        provider: config.provider,
        deviceId: config.deviceId,
        message: extractApiError(json, `Gagal menghapus konfigurasi (${res.status}).`),
        previewMode: false,
      };
    }

    const deletedOnWindy = Boolean(json?.deletedOnWindy);
    return {
      ok: true,
      provider: config.provider,
      deviceId: config.deviceId,
      message: deletedOnWindy
        ? `Stasiun ${config.label} berhasil dihapus permanen dari Windy dan Firestore.`
        : `Konfigurasi ${config.deviceId || config.stationId} berhasil dihapus dari Firestore.`,
      previewMode: false,
      updatedConfigs: Array.isArray(json?.configs)
        ? (json.configs as PwsDeviceConfigClient[])
        : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      provider: config.provider,
      deviceId: config.deviceId,
      message: err instanceof Error ? err.message : "Gagal menghubungi server PWS.",
      previewMode: false,
    };
  }
}

export async function rotateWindyStationPassword(
  params: { stationKey: string; stationId: string; length?: number },
  idToken?: string | null
): Promise<PwsWindyRotatePasswordResult> {
  try {
    const token = await resolveFirebaseIdToken(idToken);
    const res = await fetch("/api/pws/windy/rotate-password", {
      method: "POST",
      headers: buildAuthHeaders(token, true),
      body: JSON.stringify({
        stationKey: params.stationKey,
        stationId: params.stationId,
        length: params.length ?? 32,
      }),
    });
    const json = await safeParseJson(res);

    if (!res.ok) {
      return {
        ok: false,
        hasPassword: false,
        message: extractApiError(json, `Gagal merotasi password Windy (${res.status}).`),
      };
    }

    return {
      ok: Boolean(json?.ok ?? true),
      hasPassword: Boolean(json?.hasPassword ?? true),
      message:
        typeof json?.message === "string"
          ? json.message
          : "Password stasiun Windy berhasil dirotasi dan disimpan terenkripsi.",
      configs: Array.isArray(json?.configs)
        ? (json.configs as PwsDeviceConfigClient[])
        : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      hasPassword: false,
      message: err instanceof Error ? err.message : "Gagal menghubungi endpoint rotasi password.",
    };
  }
}

export async function importWindyStations(
  idToken?: string | null
): Promise<PwsWindyImportResult> {
  try {
    const token = await resolveFirebaseIdToken(idToken);
    const res = await fetch("/api/pws/windy/import", {
      method: "POST",
      headers: buildAuthHeaders(token),
    });
    const json = await safeParseJson(res);

    if (!res.ok) {
      return {
        ok: false,
        importedCount: 0,
        updatedCount: 0,
        unmappedCount: 0,
        message: extractApiError(json, `Gagal menarik daftar stasiun Windy (${res.status}).`),
        previewMode: false,
      };
    }

    return {
      ok: Boolean(json?.ok ?? true),
      importedCount: Number(json?.importedCount ?? 0),
      updatedCount: Number(json?.updatedCount ?? 0),
      unmappedCount: Number(json?.unmappedCount ?? 0),
      message:
        typeof json?.message === "string"
          ? json.message
          : "Daftar stasiun berhasil ditarik dari Windy API v2.0.",
      previewMode: false,
      configs: Array.isArray(json?.configs)
        ? (json.configs as PwsDeviceConfigClient[])
        : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      importedCount: 0,
      updatedCount: 0,
      unmappedCount: 0,
      message: err instanceof Error ? err.message : "Gagal menghubungi endpoint import Windy.",
      previewMode: false,
    };
  }
}

export async function triggerPwsSync(
  provider: PwsProvider,
  idToken?: string | null,
  deviceId?: string,
  options?: { dryRun?: boolean }
): Promise<PwsSyncActionResult> {
  try {
    const token = await resolveFirebaseIdToken(idToken);
    const payload: Record<string, unknown> = { provider };
    if (deviceId) payload.deviceId = deviceId;
    if (options?.dryRun) payload.dryRun = true;

    const res = await fetch("/api/pws/sync", {
      method: "POST",
      headers: buildAuthHeaders(token, true),
      body: JSON.stringify(payload),
    });
    const json = await safeParseJson(res);

    if (!res.ok) {
      return {
        ok: false,
        provider,
        deviceId,
        dryRun: Boolean(options?.dryRun),
        message: extractApiError(json, `Sinkronisasi gagal (${res.status}).`),
        previewMode: false,
      };
    }

    return {
      ok: Boolean(json?.ok ?? true),
      provider,
      deviceId,
      dryRun: Boolean(json?.dryRun ?? options?.dryRun),
      results: Array.isArray(json?.results)
        ? (json.results as PwsStationSyncResultItem[])
        : undefined,
      message:
        typeof json?.message === "string"
          ? json.message
          : "Sinkronisasi berhasil dijalankan.",
      previewMode: false,
      updatedConfigs: Array.isArray(json?.configs)
        ? (json.configs as PwsDeviceConfigClient[])
        : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      provider,
      deviceId,
      dryRun: Boolean(options?.dryRun),
      message: err instanceof Error ? err.message : "Gagal menghubungi endpoint sync PWS.",
      previewMode: false,
    };
  }
}

export async function fetchPublicPwsLinks(): Promise<PwsPublicStationLink[]> {
  try {
    const res = await fetch("/api/pws/public-links", { cache: "no-store" });
    if (!res.ok) return [];
    const json = await safeParseJson(res);
    return Array.isArray(json?.links) ? (json.links as PwsPublicStationLink[]) : [];
  } catch {
    return [];
  }
}
