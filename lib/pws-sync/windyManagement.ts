import type { PwsShareOption, WindyPwsDetailDto } from "./clientTypes";
import { redactPwsSecrets } from "./unitConverters";
import { WINDY_PWS_API_BASE } from "./windyAdapter";

export interface WindyStationMutationInput {
  name: string;
  share_option: PwsShareOption;
  enabled?: boolean;
  lat: number;
  lon: number;
  elev_m: number;
  agl_wind?: number | null;
  agl_temp?: number | null;
  station_type?: string | null;
  operator_text?: string | null;
  operator_url?: string | null;
  operator_logo?: string | null;
}

export interface WindyManagementResult<T = WindyPwsDetailDto> {
  ok: boolean;
  status?: number;
  data?: T;
  error?: string;
}

function getWindyApiKeyOrThrow(): string {
  const key = (process.env.WINDY_API_KEY || "").trim();
  if (!key) {
    throw new Error("WINDY_API_KEY belum dikonfigurasi di server.");
  }
  return key;
}

function sanitizeWindyPwsPayload(
  input: WindyStationMutationInput
): Record<string, unknown> {
  const name = input.name.trim();
  if (!name) {
    throw new Error("Nama stasiun Windy wajib diisi.");
  }

  const isPrivate = input.share_option === "private";
  const share_option: "only_windy" | "public" =
    input.share_option === "public" ? "public" : "only_windy";

  if (!Number.isFinite(input.lat) || input.lat < -90 || input.lat > 90) {
    throw new Error("Latitude (lat) stasiun Windy tidak valid.");
  }
  if (!Number.isFinite(input.lon) || input.lon < -180 || input.lon > 180) {
    throw new Error("Longitude (lon) stasiun Windy tidak valid.");
  }
  if (!Number.isFinite(input.elev_m) || input.elev_m < -500 || input.elev_m > 9000) {
    throw new Error("Elevasi (elev_m) stasiun Windy tidak valid.");
  }

  const hasAglWind =
    typeof input.agl_wind === "number" &&
    Number.isFinite(input.agl_wind) &&
    input.agl_wind >= 0;
  const hasAglTemp =
    typeof input.agl_temp === "number" &&
    Number.isFinite(input.agl_temp) &&
    input.agl_temp >= 0;

  if (!hasAglWind && !hasAglTemp) {
    throw new Error(
      "Windy API v2.0 mewajibkan minimal salah satu dari `agl_wind` atau `agl_temp`."
    );
  }

  const body: Record<string, unknown> = {
    name,
    share_option,
    lat: input.lat,
    lon: input.lon,
    elev_m: input.elev_m,
  };

  if (isPrivate) {
    // Di Windy API v2.0, `private` dipetakan ke `share_option: "only_windy"` + `enabled: false`
    body.enabled = false;
  } else if (typeof input.enabled === "boolean") {
    body.enabled = input.enabled;
  }
  if (hasAglWind) {
    body.agl_wind = input.agl_wind;
  }
  if (hasAglTemp) {
    body.agl_temp = input.agl_temp;
  }
  if (input.station_type && input.station_type.trim()) {
    body.station_type = input.station_type.trim();
  }
  if (input.operator_text && input.operator_text.trim()) {
    body.operator_text = input.operator_text.trim();
  }
  if (input.operator_url && input.operator_url.trim()) {
    const rawUrl = input.operator_url.trim();
    if (!/^https?:\/\/\S+$/i.test(rawUrl)) {
      throw new Error("Operator URL harus diawali http:// atau https://.");
    }
    body.operator_url = rawUrl;
  }
  if (input.operator_logo && input.operator_logo.trim()) {
    const rawLogo = input.operator_logo.trim();
    if (!/^https?:\/\/\S+$/i.test(rawLogo) && !/^data:image\/[a-z0-9.+-]+;base64,/i.test(rawLogo)) {
      throw new Error("Operator Logo harus berupa URL http(s):// atau base64 data URI.");
    }
    body.operator_logo = rawLogo;
  }

  return body;
}

async function callWindyManagementApi<T>(options: {
  method: "POST" | "PUT" | "DELETE";
  path: string;
  body?: Record<string, unknown>;
  timeoutMs?: number;
}): Promise<WindyManagementResult<T>> {
  let apiKey: string;
  try {
    apiKey = getWindyApiKeyOrThrow();
  } catch (err) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : "WINDY_API_KEY belum dikonfigurasi.",
    };
  }

  const normalizedPath = options.path.startsWith("/")
    ? options.path
    : `/${options.path}`;
  const cleanUrl = `${WINDY_PWS_API_BASE}${normalizedPath}`;
  const bodyJson = options.body ? JSON.stringify(options.body) : undefined;

  const execute = async (useQueryKey: boolean) => {
    const target = useQueryKey
      ? `${cleanUrl}?key=${encodeURIComponent(apiKey)}`
      : cleanUrl;
    const headers: Record<string, string> = {
      Accept: "application/json",
    };
    if (!useQueryKey) {
      headers["windy-api-key"] = apiKey;
    }
    if (bodyJson) {
      headers["Content-Type"] = "application/json";
    }
    return fetch(target, {
      method: options.method,
      headers,
      ...(bodyJson ? { body: bodyJson } : {}),
      cache: "no-store",
      signal: AbortSignal.timeout(options.timeoutMs ?? 8000),
    });
  };

  try {
    let res = await execute(false);
    if (res.status === 401 || res.status === 403) {
      res = await execute(true);
    }

    const rawText = await res.text().catch(() => "");
    let parsed: unknown = null;
    try {
      parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
      parsed = null;
    }

    if (!res.ok) {
      const msgFromBody =
        parsed && typeof parsed === "object"
          ? ((parsed as Record<string, unknown>).message ??
              (parsed as Record<string, unknown>).error ??
              rawText)
          : rawText;
      const detail = redactPwsSecrets(
        `Windy ${options.method} ${normalizedPath} HTTP ${res.status}: ${String(
          msgFromBody || res.statusText || "Ditolak Windy"
        ).slice(0, 220)}`,
        [apiKey]
      );
      return { ok: false, status: res.status, error: detail };
    }

    return {
      ok: true,
      status: res.status,
      data: parsed as T,
    };
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Gagal menghubungi API Windy.";
    return {
      ok: false,
      error: redactPwsSecrets(`${options.method} ${normalizedPath}: ${rawMsg}`, [
        apiKey,
      ]),
    };
  }
}

export async function createStationOnWindy(
  input: WindyStationMutationInput
): Promise<WindyManagementResult<WindyPwsDetailDto>> {
  let payload: Record<string, unknown>;
  try {
    payload = sanitizeWindyPwsPayload(input);
  } catch (err) {
    return {
      ok: false,
      status: 400,
      error: err instanceof Error ? err.message : "Payload pembuatan stasiun tidak valid.",
    };
  }

  const res = await callWindyManagementApi<WindyPwsDetailDto>({
    method: "POST",
    path: "/api/v2/pws",
    body: payload,
  });

  if (!res.ok) return res;
  if (!res.data || !res.data.id || !res.data.password) {
    return {
      ok: false,
      status: 502,
      error: "Respons POST /api/v2/pws Windy tidak menyertakan `id` atau `password` stasiun baru.",
    };
  }
  return res;
}

export async function updateStationOnWindy(
  stationId: string,
  input: WindyStationMutationInput
): Promise<WindyManagementResult<WindyPwsDetailDto>> {
  const cleanId = stationId.trim();
  if (!cleanId) {
    return { ok: false, status: 400, error: "Station ID Windy wajib diisi." };
  }

  let payload: Record<string, unknown>;
  try {
    payload = sanitizeWindyPwsPayload(input);
  } catch (err) {
    return {
      ok: false,
      status: 400,
      error: err instanceof Error ? err.message : "Payload pembaruan stasiun tidak valid.",
    };
  }

  return callWindyManagementApi<WindyPwsDetailDto>({
    method: "PUT",
    path: `/api/v2/pws/${encodeURIComponent(cleanId)}`,
    body: payload,
  });
}

export async function rotatePasswordOnWindy(
  stationId: string,
  length: number = 32
): Promise<WindyManagementResult<WindyPwsDetailDto>> {
  const cleanId = stationId.trim();
  if (!cleanId) {
    return { ok: false, status: 400, error: "Station ID Windy wajib diisi." };
  }

  const clampedLen = Math.min(64, Math.max(16, Math.round(length || 32)));
  const res = await callWindyManagementApi<WindyPwsDetailDto>({
    method: "POST",
    path: `/api/v2/pws/${encodeURIComponent(cleanId)}/password`,
    body: { length: clampedLen },
  });

  if (!res.ok) return res;
  if (!res.data || !res.data.password || !String(res.data.password).trim()) {
    return {
      ok: false,
      status: 502,
      error: "Respons rotasi password Windy tidak menyertakan `password` baru.",
    };
  }
  return res;
}

export async function deleteStationOnWindy(
  stationId: string
): Promise<WindyManagementResult<unknown>> {
  const cleanId = stationId.trim();
  if (!cleanId) {
    return { ok: false, status: 400, error: "Station ID Windy wajib diisi." };
  }

  return callWindyManagementApi<unknown>({
    method: "DELETE",
    path: `/api/v2/pws/${encodeURIComponent(cleanId)}`,
  });
}
