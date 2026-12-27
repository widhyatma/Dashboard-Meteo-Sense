import { NextResponse } from "next/server";
import { requirePwsAdmin } from "@/lib/pws-sync/adminAuth";
import {
  sanitizePwsBias,
  sanitizeZeroFallbackParams,
  type PwsProvider,
  type PwsShareOption,
  type PwsUpsertDevicePayload,
} from "@/lib/pws-sync/clientTypes";
import {
  deleteStationConfig,
  listConfigsWithStatus,
  readAllProviderStations,
  readProviderStationByKey,
  upsertStationConfig,
} from "@/lib/pws-sync/configStore";
import { parseEncryptionKeyHex } from "@/lib/pws-sync/crypto";
import { redactPwsSecrets } from "@/lib/pws-sync/unitConverters";
import {
  createStationOnWindy,
  deleteStationOnWindy,
  updateStationOnWindy,
} from "@/lib/pws-sync/windyManagement";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function parseProvider(value: unknown): PwsProvider | undefined {
  if (value === "windy" || value === "wunderground") return value;
  return undefined;
}

function optionalFiniteNumber(value: unknown): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function parseUpsertBody(body: Record<string, unknown>, provider: PwsProvider): PwsUpsertDevicePayload {
  const shareRaw = body.shareOption ?? body.share_option;
  const shareOption: PwsShareOption | undefined =
    shareRaw === "public" || shareRaw === "only_windy" || shareRaw === "private"
      ? shareRaw
      : undefined;

  const rawLogo = body.operatorLogo ?? body.operator_logo;
  const operatorLogo =
    rawLogo === null
      ? null
      : typeof rawLogo === "string"
      ? rawLogo
      : undefined;

  const rawExcluded = body.excludedParams ?? body.excluded_params;
  const excludedParams = Array.isArray(rawExcluded)
    ? rawExcluded.filter((x): x is string => typeof x === "string")
    : undefined;

  const rawZeroFallback = body.zeroFallbackParams ?? body.zero_fallback_params;
  const zeroFallbackParams = Array.isArray(rawZeroFallback)
    ? sanitizeZeroFallbackParams(rawZeroFallback)
    : undefined;

  const rawEnrich = body.enrichWithOpenMeteo ?? body.enrich_with_open_meteo;
  const enrichWithOpenMeteo =
    rawEnrich !== undefined ? Boolean(rawEnrich) : undefined;

  const applyBias =
    body.applyBias !== undefined ? Boolean(body.applyBias) : undefined;
  const bias =
    body.bias === null
      ? null
      : body.bias !== undefined
      ? sanitizePwsBias(body.bias)
      : undefined;

  return {
    id: typeof body.id === "string" ? body.id : undefined,
    stationKey: typeof body.stationKey === "string" ? body.stationKey : undefined,
    provider,
    deviceId: typeof body.deviceId === "string" ? body.deviceId : "",
    label: typeof body.label === "string" ? body.label : typeof body.name === "string" ? body.name : "",
    stationId: typeof body.stationId === "string" ? body.stationId : "",
    enabled: Boolean(body.enabled),
    password: typeof body.password === "string" ? body.password : undefined,
    createOnWindy: Boolean(body.createOnWindy),
    syncToWindy: Boolean(body.syncToWindy),
    lat: optionalFiniteNumber(body.lat),
    lon: optionalFiniteNumber(body.lon),
    elevM: optionalFiniteNumber(body.elevM ?? body.elev_m),
    aglWind: optionalFiniteNumber(body.aglWind ?? body.agl_wind),
    aglTemp: optionalFiniteNumber(body.aglTemp ?? body.agl_temp),
    stationType:
      typeof (body.stationType ?? body.station_type) === "string"
        ? String(body.stationType ?? body.station_type)
        : undefined,
    shareOption,
    operatorText:
      typeof (body.operatorText ?? body.operator_text) === "string"
        ? String(body.operatorText ?? body.operator_text)
        : undefined,
    operatorUrl:
      typeof (body.operatorUrl ?? body.operator_url) === "string"
        ? String(body.operatorUrl ?? body.operator_url)
        : undefined,
    operatorLogo,
    excludedParams,
    zeroFallbackParams,
    enrichWithOpenMeteo,
    applyBias,
    bias,
  };
}

export async function GET(request: Request) {
  const auth = await requirePwsAdmin(request);
  if (!auth.ok) return auth.response;

  try {
    const { searchParams } = new URL(request.url);
    const providerParam = searchParams.get("provider");
    const provider = providerParam ? parseProvider(providerParam) : undefined;
    if (providerParam && !provider) {
      return NextResponse.json(
        { ok: false, error: "Parameter provider tidak valid." },
        { status: 400 }
      );
    }

    const configs = await listConfigsWithStatus(provider);
    return NextResponse.json({ ok: true, configs });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Gagal memuat konfigurasi PWS.";
    return NextResponse.json({ ok: false, error: redactPwsSecrets(msg) }, { status: 500 });
  }
}

async function handleUpsert(request: Request, isPost: boolean) {
  const auth = await requirePwsAdmin(request);
  if (!auth.ok) return auth.response;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Body JSON tidak valid." },
      { status: 400 }
    );
  }

  const provider = parseProvider(body.provider);
  if (!provider) {
    return NextResponse.json(
      { ok: false, error: "Provider harus 'windy' atau 'wunderground'." },
      { status: 400 }
    );
  }

  const payload = parseUpsertBody(body, provider);

  if (payload.password?.trim() || payload.createOnWindy) {
    try {
      parseEncryptionKeyHex();
    } catch (err) {
      return NextResponse.json(
        {
          ok: false,
          stage: "config_env",
          error: err instanceof Error ? err.message : "PWS_ENCRYPTION_KEY tidak valid.",
        },
        { status: 500 }
      );
    }
  }

  // Mode 1: Buat stasiun baru di Windy API v2.0 -> enkripsi password -> simpan ke Firestore
  if (provider === "windy" && payload.createOnWindy) {
    const cleanDevice = payload.deviceId.trim();
    if (!cleanDevice) {
      return NextResponse.json(
        { ok: false, error: "deviceId lokal wajib dipilih sebelum membuat stasiun baru." },
        { status: 400 }
      );
    }

    const currentStations = await readAllProviderStations();
    const conflict = currentStations.find(
      (s) => s.provider === "windy" && s.deviceId === cleanDevice
    );
    if (conflict) {
      return NextResponse.json(
        {
          ok: false,
          error: `Perangkat ${cleanDevice} sudah terhubung ke stasiun ${conflict.label} (${conflict.stationId}).`,
        },
        { status: 400 }
      );
    }

    const createdRes = await createStationOnWindy({
      name: payload.label,
      share_option: payload.shareOption ?? "public",
      enabled: payload.enabled,
      lat: Number(payload.lat),
      lon: Number(payload.lon),
      elev_m: Number(payload.elevM),
      agl_wind: payload.aglWind ?? undefined,
      agl_temp: payload.aglTemp ?? undefined,
      station_type: payload.stationType ?? undefined,
      operator_text: payload.operatorText ?? undefined,
      operator_url: payload.operatorUrl ?? undefined,
      operator_logo: payload.operatorLogo ?? undefined,
    });

    if (!createdRes.ok || !createdRes.data) {
      return NextResponse.json(
        {
          ok: false,
          stage: "windy_upstream",
          error: createdRes.error || "Gagal membuat stasiun baru di Windy.",
        },
        { status: createdRes.status === 400 ? 400 : 502 }
      );
    }

    const created = createdRes.data;
    try {
      const configs = await upsertStationConfig({
        ...payload,
        stationId: String(created.id),
        password: String(created.password),
        lat: created.lat ?? payload.lat,
        lon: created.lon ?? payload.lon,
        elevM: created.elev_m ?? payload.elevM,
        aglWind: created.agl_wind ?? payload.aglWind,
        aglTemp: created.agl_temp ?? payload.aglTemp,
        stationType: created.station_type ?? payload.stationType,
        shareOption:
          payload.shareOption === "private"
            ? "private"
            : created.share_option ?? payload.shareOption,
        operatorText: created.operator_text ?? payload.operatorText,
        operatorUrl: created.operator_url ?? payload.operatorUrl,
        operatorLogo: created.operator_logo ?? payload.operatorLogo,
      });

      return NextResponse.json(
        {
          ok: true,
          localSaved: true,
          windySynced: true,
          stationId: String(created.id),
          hasPassword: true,
          configs,
        },
        { status: isPost ? 201 : 200 }
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal menyimpan stasiun Windy ke Firestore.";
      return NextResponse.json(
        { ok: false, error: redactPwsSecrets(msg, [created.password]) },
        { status: 500 }
      );
    }
  }

  // Mode 2: Simpan ke Firestore terlebih dahulu, lalu opsional sinkronkan metadata ke Windy
  let configs;
  try {
    configs = await upsertStationConfig(payload);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Gagal menyimpan konfigurasi PWS.";
    const status =
      msg.includes("wajib") || msg.includes("sudah dipakai") || msg.includes("sudah terdaftar")
        ? 400
        : 500;
    return NextResponse.json(
      { ok: false, error: redactPwsSecrets(msg, [payload.password]) },
      { status }
    );
  }

  if (provider === "windy" && payload.syncToWindy) {
    const saved = await readProviderStationByKey({
      provider: "windy",
      stationKey: payload.stationKey || payload.id,
      deviceId: payload.deviceId,
    });

    const targetStationId = (payload.stationId || saved?.stationId || "").trim();
    if (!targetStationId) {
      return NextResponse.json({
        ok: true,
        localSaved: true,
        windySynced: false,
        windyError: "Station ID Windy tidak tersedia untuk sinkronisasi.",
        configs,
      });
    }

    const latVal = payload.lat ?? saved?.lat;
    const lonVal = payload.lon ?? saved?.lon;
    const elevVal = payload.elevM ?? saved?.elev_m;
    const aglWindVal = payload.aglWind ?? saved?.agl_wind;
    const aglTempVal = payload.aglTemp ?? saved?.agl_temp;

    const windyUpdate = await updateStationOnWindy(targetStationId, {
      name: payload.label,
      share_option: payload.shareOption ?? saved?.shareOption ?? "public",
      enabled: payload.enabled,
      lat: typeof latVal === "number" ? latVal : Number.NaN,
      lon: typeof lonVal === "number" ? lonVal : Number.NaN,
      elev_m: typeof elevVal === "number" ? elevVal : Number.NaN,
      agl_wind: aglWindVal,
      agl_temp: aglTempVal,
      station_type: payload.stationType ?? saved?.stationType,
      operator_text: payload.operatorText ?? saved?.operatorText,
      operator_url: payload.operatorUrl ?? saved?.operatorUrl,
      operator_logo:
        payload.operatorLogo !== undefined
          ? payload.operatorLogo
          : saved?.operatorLogo,
    });

    if (!windyUpdate.ok) {
      return NextResponse.json({
        ok: true,
        localSaved: true,
        windySynced: false,
        windyError: windyUpdate.error || "Sinkronisasi metadata ke Windy gagal.",
        configs,
      });
    }

    return NextResponse.json({
      ok: true,
      localSaved: true,
      windySynced: true,
      configs,
    });
  }

  return NextResponse.json({
    ok: true,
    localSaved: true,
    windySynced: null,
    configs,
  });
}

export async function PUT(request: Request) {
  return handleUpsert(request, false);
}

export async function POST(request: Request) {
  return handleUpsert(request, true);
}

export async function DELETE(request: Request) {
  const auth = await requirePwsAdmin(request);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  let body: Record<string, unknown> = {};
  if ((request.headers.get("content-type") || "").includes("application/json")) {
    body = ((await request.json().catch(() => ({}))) as Record<string, unknown>) || {};
  }

  const provider =
    parseProvider(body.provider) ?? parseProvider(searchParams.get("provider"));
  const stationKey =
    (typeof body.stationKey === "string" ? body.stationKey : undefined) ??
    (typeof body.id === "string" ? body.id : undefined) ??
    searchParams.get("stationKey") ??
    searchParams.get("id") ??
    undefined;
  const deviceId =
    (typeof body.deviceId === "string" ? body.deviceId : undefined) ??
    searchParams.get("deviceId") ??
    undefined;
  const deleteOnWindy =
    body.deleteOnWindy === true || searchParams.get("deleteOnWindy") === "true";

  if (!stationKey && !deviceId) {
    return NextResponse.json(
      { ok: false, error: "Parameter stationKey atau deviceId wajib diisi." },
      { status: 400 }
    );
  }

  try {
    const existing = await readProviderStationByKey({
      provider: provider ?? "windy",
      stationKey,
      deviceId,
    });

    const targetProvider = provider ?? existing?.provider;

    if (deleteOnWindy && targetProvider === "windy" && existing?.stationId) {
      const windyDel = await deleteStationOnWindy(existing.stationId);
      if (!windyDel.ok) {
        return NextResponse.json(
          {
            ok: false,
            stage: "windy_upstream",
            error: windyDel.error || "Gagal menghapus stasiun dari akun Windy.",
          },
          { status: 502 }
        );
      }
    }

    const configs = await deleteStationConfig({
      provider: targetProvider,
      stationKey,
      deviceId,
    });
    return NextResponse.json({
      ok: true,
      deletedOnWindy: Boolean(deleteOnWindy && targetProvider === "windy" && existing?.stationId),
      configs,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Gagal menghapus konfigurasi PWS.";
    const status = msg.includes("tidak ditemukan") ? 404 : 400;
    return NextResponse.json({ ok: false, error: redactPwsSecrets(msg) }, { status });
  }
}
