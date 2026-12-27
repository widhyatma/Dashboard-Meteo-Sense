import {
  isZeroFallbackAllowedParam,
  sanitizeExcludedParams,
  sanitizeZeroFallbackParams,
  type PwsVariableInspectionItem,
  type PwsVariableStatus,
  type WindyObservationsDto,
  type WindyPwsDetailDto,
} from "./clientTypes";
import type { OpenMeteoCurrentSnapshot } from "./openMeteo";
import {
  clampValue,
  computeDewPointC,
  finiteOrUndefined,
  kelvinToCelsius,
  normalizeWindDirDeg,
  pascalToHpa,
  redactPwsSecrets,
  roundTo,
  type NormalizedSensorObservation,
  type RawRtdbTelemetryFields,
} from "./unitConverters";

export const WINDY_PWS_API_BASE = "https://stations.windy.com";
export const WINDY_OBSERVATION_UPDATE_ENDPOINT =
  `${WINDY_PWS_API_BASE}/api/v2/observation/update`;

export interface WindyApiJsonResult<T> {
  ok: boolean;
  status?: number;
  data?: T;
  detail?: string;
}

/**
 * Helper aman memanggil Windy Stations API v2.0 dengan header `windy-api-key`
 * dan fallback 1x via query `?key=` bila upstream mengembalikan 401/403.
 * Tidak pernah membocorkan apiKey atau password ke log maupun error detail.
 */
export async function fetchWindyApiJson<T>(
  apiPath: string,
  windyApiKey: string,
  timeoutMs: number = 8000
): Promise<WindyApiJsonResult<T>> {
  const cleanKey = windyApiKey.trim();
  const normalizedPath = apiPath.startsWith("/") ? apiPath : `/${apiPath}`;
  const cleanUrl = `${WINDY_PWS_API_BASE}${normalizedPath}`;

  try {
    let res = await fetch(cleanUrl, {
      method: "GET",
      headers: {
        "windy-api-key": cleanKey,
        Accept: "application/json",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });

    // Fallback sekali via query ?key= jika header windy-api-key ditolak (401/403)
    if (res.status === 401 || res.status === 403) {
      const separator = cleanUrl.includes("?") ? "&" : "?";
      const fallbackUrl = `${cleanUrl}${separator}key=${encodeURIComponent(cleanKey)}`;
      res = await fetch(fallbackUrl, {
        method: "GET",
        headers: {
          Accept: "application/json",
        },
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      });
    }

    if (!res.ok) {
      const rawErr = await res.text().catch(() => "");
      const detail = redactPwsSecrets(
        `Windy API ${normalizedPath} HTTP ${res.status}: ${(rawErr || res.statusText).slice(0, 180)}`,
        [cleanKey]
      );
      return { ok: false, status: res.status, detail };
    }

    const data = (await res.json()) as T;
    return { ok: true, status: res.status, data };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : "Gagal menghubungi API Windy.";
    return {
      ok: false,
      detail: redactPwsSecrets(`${normalizedPath}: ${rawMsg}`, [cleanKey]),
    };
  }
}

export interface WindyStationsImportFetchResult {
  ok: boolean;
  status?: number;
  detail?: string;
  stations: WindyPwsDetailDto[];
  detailSuccessCount: number;
  detailFailedCount: number;
  passwordFetchedCount: number;
}

/**
 * Mengambil daftar stasiun (GET /api/v2/pws) lalu mengambil detail + password tiap stasiun
 * secara paralel via Promise.allSettled (GET /api/v2/pws/{id}).
 */
export async function fetchWindyStationsWithDetails(
  windyApiKey: string,
  timeoutMs: number = 8000
): Promise<WindyStationsImportFetchResult> {
  const listRes = await fetchWindyApiJson<unknown>("/api/v2/pws", windyApiKey, timeoutMs);
  if (!listRes.ok) {
    return {
      ok: false,
      status: listRes.status,
      detail: listRes.detail || "Gagal mengambil daftar stasiun Windy.",
      stations: [],
      detailSuccessCount: 0,
      detailFailedCount: 0,
      passwordFetchedCount: 0,
    };
  }

  if (!Array.isArray(listRes.data)) {
    return {
      ok: false,
      status: 502,
      detail: "Respons GET /api/v2/pws bukan array JSON.",
      stations: [],
      detailSuccessCount: 0,
      detailFailedCount: 0,
      passwordFetchedCount: 0,
    };
  }

  const baseStations = (listRes.data as WindyPwsDetailDto[]).filter(
    (s) => s && String(s.id ?? "").trim() !== ""
  );

  const detailSettled = await Promise.allSettled(
    baseStations.map((station) =>
      fetchWindyApiJson<WindyPwsDetailDto>(
        `/api/v2/pws/${encodeURIComponent(String(station.id).trim())}`,
        windyApiKey,
        timeoutMs
      )
    )
  );

  let detailSuccessCount = 0;
  let detailFailedCount = 0;
  let passwordFetchedCount = 0;

  const mergedStations: WindyPwsDetailDto[] = baseStations.map((base, idx) => {
    const settled = detailSettled[idx];
    if (
      settled?.status === "fulfilled" &&
      settled.value.ok &&
      settled.value.data &&
      typeof settled.value.data === "object"
    ) {
      detailSuccessCount++;
      const detail = settled.value.data;
      const mergedPassword =
        typeof detail.password === "string" && detail.password.trim()
          ? detail.password.trim()
          : typeof base.password === "string" && base.password.trim()
          ? base.password.trim()
          : "";
      if (mergedPassword) passwordFetchedCount++;

      return {
        ...base,
        ...detail,
        id: String(detail.id ?? base.id),
        password: mergedPassword,
      };
    }

    detailFailedCount++;
    const fallbackPw =
      typeof base.password === "string" && base.password.trim() ? base.password.trim() : "";
    if (fallbackPw) passwordFetchedCount++;
    return {
      ...base,
      id: String(base.id),
      password: fallbackPw,
    };
  });

  return {
    ok: true,
    status: listRes.status,
    stations: mergedStations,
    detailSuccessCount,
    detailFailedCount,
    passwordFetchedCount,
  };
}

export interface WindySendResult {
  status: "synced" | "skipped" | "failed";
  httpStatus?: number;
  message: string;
  retryAfter?: string;
}

export function parseRetryAfterIso(
  rawRetryAfter: unknown,
  nowMs: number = Date.now()
): string | undefined {
  if (rawRetryAfter == null) return undefined;

  if (typeof rawRetryAfter === "number" && Number.isFinite(rawRetryAfter) && rawRetryAfter > 0) {
    if (rawRetryAfter > 1e12) {
      return new Date(rawRetryAfter).toISOString();
    }
    if (rawRetryAfter > 1e9) {
      return new Date(rawRetryAfter * 1000).toISOString();
    }
    return new Date(nowMs + rawRetryAfter * 1000).toISOString();
  }

  if (typeof rawRetryAfter === "string") {
    const trimmed = rawRetryAfter.trim();
    if (!trimmed) return undefined;
    if (/^\d+(\.\d+)?$/.test(trimmed)) {
      return parseRetryAfterIso(Number(trimmed), nowMs);
    }
    const parsedMs = Date.parse(trimmed);
    if (!Number.isNaN(parsedMs)) {
      return new Date(parsedMs).toISOString();
    }
  }

  return undefined;
}

export interface WindyBuildOptions {
  stationType?: string | null;
  excludedParams?: string[];
  zeroFallbackParams?: string[];
}

export interface WindyOpenMeteoMergeResult {
  observation: NormalizedSensorObservation;
  fromSensor: string[];
  filledFromOpenMeteo: string[];
  openMeteoParams: ReadonlySet<string>;
}

/**
 * Menggabungkan observasi sensor fisik dengan fallback Open-Meteo per variabel.
 * Aturan ketat:
 * - Nilai sensor fisik valid (`Number.isFinite`) SELALU menjadi prioritas utama.
 * - Open-Meteo hanya mengisi variabel yang kosong/tidak tersedia pada sensor fisik.
 * - Parameter dalam `excludedParams` tidak diisi dan tidak dicatat pada ringkasan sumber.
 */
export function mergeWindyObservationWithOpenMeteo(
  obs: NormalizedSensorObservation,
  openMeteo: OpenMeteoCurrentSnapshot | null | undefined,
  options?: { excludedParams?: string[] }
): WindyOpenMeteoMergeResult {
  const excluded = new Set(sanitizeExcludedParams(options?.excludedParams));
  const merged: NormalizedSensorObservation = { ...obs };
  const fromSensor: string[] = [];
  const filledFromOpenMeteo: string[] = [];
  const openMeteoParams = new Set<string>();

  const validRange = (val: unknown, min: number, max: number): number | undefined => {
    const n = finiteOrUndefined(val);
    return n !== undefined && n >= min && n <= max ? n : undefined;
  };

  // 1. temp (°C)
  const sensorTemp = validRange(obs.temperatureC, -100, 100);
  if (!excluded.has("temp")) {
    if (sensorTemp !== undefined) {
      fromSensor.push("temp");
    } else {
      const omTemp = validRange(openMeteo?.temperatureC, -100, 100);
      if (omTemp !== undefined) {
        merged.temperatureC = omTemp;
        filledFromOpenMeteo.push("temp");
        openMeteoParams.add("temp");
      }
    }
  }

  // 2. humidity (%)
  const sensorHumRaw = finiteOrUndefined(obs.humidityPct);
  const sensorHum = sensorHumRaw !== undefined ? clampValue(sensorHumRaw, 0, 100) : undefined;
  if (!excluded.has("humidity")) {
    if (sensorHum !== undefined) {
      fromSensor.push("humidity");
    } else {
      const omHumRaw = finiteOrUndefined(openMeteo?.humidityPct);
      if (omHumRaw !== undefined) {
        merged.humidityPct = clampValue(omHumRaw, 0, 100);
        filledFromOpenMeteo.push("humidity");
        openMeteoParams.add("humidity");
      }
    }
  }

  // 3. dewpoint (°C)
  const sensorDewDirect = validRange(obs.dewPointC, -60, 50);
  const sensorDewDerived =
    sensorDewDirect === undefined && sensorTemp !== undefined && sensorHum !== undefined
      ? validRange(computeDewPointC(sensorTemp, sensorHum), -60, 50)
      : undefined;
  if (!excluded.has("dewpoint")) {
    if (sensorDewDirect !== undefined || sensorDewDerived !== undefined) {
      fromSensor.push("dewpoint");
    } else {
      const omDew = validRange(openMeteo?.dewPointC, -60, 50);
      if (omDew !== undefined) {
        merged.dewPointC = omDew;
        filledFromOpenMeteo.push("dewpoint");
        openMeteoParams.add("dewpoint");
      }
    }
  }

  // 4. mbar (hPa) — fallback hanya ke surface_pressure (bukan pressure_msl)
  const sensorPress = validRange(obs.pressureHpa, 500, 1500);
  if (!excluded.has("mbar")) {
    if (sensorPress !== undefined) {
      fromSensor.push("mbar");
    } else {
      const omPress = validRange(openMeteo?.surfacePressureHpa, 500, 1500);
      if (omPress !== undefined) {
        merged.pressureHpa = omPress;
        filledFromOpenMeteo.push("mbar");
        openMeteoParams.add("mbar");
      }
    }
  }

  // 5. wind (m/s)
  const sensorWind = validRange(obs.windSpeedMs, 0, 200);
  if (!excluded.has("wind")) {
    if (sensorWind !== undefined) {
      fromSensor.push("wind");
    } else {
      const omWind = validRange(openMeteo?.windSpeedMs, 0, 200);
      if (omWind !== undefined) {
        merged.windSpeedMs = omWind;
        filledFromOpenMeteo.push("wind");
        openMeteoParams.add("wind");
      }
    }
  }

  // 6. winddir (0..360°)
  const sensorWindDir =
    obs.windDirDeg !== undefined ? normalizeWindDirDeg(obs.windDirDeg) : undefined;
  if (!excluded.has("winddir")) {
    if (sensorWindDir !== undefined) {
      fromSensor.push("winddir");
    } else {
      const omWindDir =
        openMeteo?.windDirDeg !== undefined
          ? normalizeWindDirDeg(openMeteo.windDirDeg)
          : undefined;
      if (omWindDir !== undefined) {
        merged.windDirDeg = omWindDir;
        filledFromOpenMeteo.push("winddir");
        openMeteoParams.add("winddir");
      }
    }
  }

  // 7. gust (m/s)
  const sensorGust = validRange(obs.windGustMs, 0, 300);
  if (!excluded.has("gust")) {
    if (sensorGust !== undefined) {
      fromSensor.push("gust");
    } else {
      const omGust = validRange(openMeteo?.windGustMs, 0, 300);
      if (omGust !== undefined) {
        merged.windGustMs = omGust;
        filledFromOpenMeteo.push("gust");
        openMeteoParams.add("gust");
      }
    }
  }

  // 8. precip (mm/jam)
  const sensorPrecip = validRange(obs.rain60mMm, 0, 2500);
  if (!excluded.has("precip")) {
    if (sensorPrecip !== undefined) {
      fromSensor.push("precip");
    } else {
      const omPrecip = validRange(openMeteo?.precipitationMm, 0, 2500);
      if (omPrecip !== undefined) {
        merged.rain60mMm = omPrecip;
        filledFromOpenMeteo.push("precip");
        openMeteoParams.add("precip");
      }
    }
  }

  // 9. uv (indeks)
  const sensorUv = validRange(obs.uvIndex, 0, 70);
  if (!excluded.has("uv")) {
    if (sensorUv !== undefined) {
      fromSensor.push("uv");
    } else {
      const omUv = validRange(openMeteo?.uvIndex, 0, 70);
      if (omUv !== undefined) {
        merged.uvIndex = omUv;
        filledFromOpenMeteo.push("uv");
        openMeteoParams.add("uv");
      }
    }
  }

  // 10. solarradiation (W/m²) — sensor fisik prioritas, fallback Open-Meteo shortwave_radiation
  const sensorSolar = validRange(obs.solarRadiationWm2, 0, 2000);
  if (!excluded.has("solarradiation")) {
    if (sensorSolar !== undefined) {
      fromSensor.push("solarradiation");
    } else {
      const omSolar = validRange(openMeteo?.solarRadiationWm2, 0, 2000);
      if (omSolar !== undefined) {
        merged.solarRadiationWm2 = omSolar;
        filledFromOpenMeteo.push("solarradiation");
        openMeteoParams.add("solarradiation");
      }
    }
  }

  return {
    observation: merged,
    fromSensor,
    filledFromOpenMeteo,
    openMeteoParams,
  };
}

/**
 * Membangun URL & parameter query eksak Windy Stations API v2.0.
 * Kredensial dikirim via header Authorization: Bearer, bukan query string.
 */
export function buildWindyUpdateRequest(
  stationId: string,
  obs: NormalizedSensorObservation,
  options?: WindyBuildOptions
): { url: string; queryParams: Record<string, string> } {
  const cleanStationId = stationId.trim();
  if (!cleanStationId) {
    throw new Error("Station ID Windy wajib diisi.");
  }
  if (!Number.isFinite(obs.timestampMs) || obs.timestampMs <= 0) {
    throw new Error("Timestamp observasi tidak valid.");
  }

  const excluded = new Set(sanitizeExcludedParams(options?.excludedParams));
  const zeroFallback = new Set(sanitizeZeroFallbackParams(options?.zeroFallbackParams));

  const params = new URLSearchParams();
  params.set("id", cleanStationId);
  params.set("ts", String(Math.floor(obs.timestampMs / 1000)));
  if (!excluded.has("softwaretype")) {
    params.set("softwaretype", "MeteoSense");
  }
  const cleanStationType = options?.stationType?.trim();
  if (cleanStationType && !excluded.has("stationtype")) {
    params.set("stationtype", cleanStationType.slice(0, 100));
  }

  const temp = finiteOrUndefined(obs.temperatureC);
  if (!excluded.has("temp") && temp !== undefined && temp >= -100 && temp <= 100) {
    params.set("temp", String(roundTo(temp, 2)));
  }

  const humRaw = finiteOrUndefined(obs.humidityPct);
  const hum = humRaw !== undefined ? clampValue(humRaw, 0, 100) : undefined;
  if (!excluded.has("humidity") && hum !== undefined) {
    params.set("humidity", String(roundTo(hum, 1)));
  }

  const dewRaw =
    finiteOrUndefined(obs.dewPointC) ??
    (temp !== undefined && hum !== undefined ? computeDewPointC(temp, hum) : undefined);
  if (!excluded.has("dewpoint") && dewRaw !== undefined && dewRaw >= -60 && dewRaw <= 50) {
    params.set("dewpoint", String(roundTo(dewRaw, 2)));
  }

  // Konsisten mengirim tekanan dalam hPa via parameter `mbar` (tanpa duplikasi `pressure`)
  const mbar = finiteOrUndefined(obs.pressureHpa);
  if (!excluded.has("mbar") && mbar !== undefined && mbar >= 500 && mbar <= 1500) {
    params.set("mbar", String(roundTo(mbar, 2)));
  }

  const setNumericWithZeroFallback = (
    param: string,
    rawVal: number | undefined,
    min: number,
    max: number,
    decimals: number | "int"
  ) => {
    if (excluded.has(param)) return;
    const valid = finiteOrUndefined(rawVal);
    if (valid !== undefined && valid >= min && valid <= max) {
      const formatted = decimals === "int" ? valid : roundTo(valid, decimals);
      params.set(param, String(formatted));
      return;
    }
    if (zeroFallback.has(param)) {
      params.set(param, "0");
    }
  };

  setNumericWithZeroFallback("precip", obs.rain60mMm, 0, 2500, 2);
  setNumericWithZeroFallback("wind", obs.windSpeedMs, 0, 200, 2);
  setNumericWithZeroFallback("gust", obs.windGustMs, 0, 300, 2);

  if (!excluded.has("winddir")) {
    const winddir =
      obs.windDirDeg !== undefined ? normalizeWindDirDeg(obs.windDirDeg) : undefined;
    if (winddir !== undefined) {
      params.set("winddir", String(winddir));
    } else if (zeroFallback.has("winddir")) {
      params.set("winddir", "0");
    }
  }

  setNumericWithZeroFallback("uv", obs.uvIndex, 0, 70, 1);
  setNumericWithZeroFallback("solarradiation", obs.solarRadiationWm2, 0, 2000, 1);

  const queryParams: Record<string, string> = {};
  params.forEach((value, key) => {
    queryParams[key] = value;
  });

  return {
    url: `${WINDY_OBSERVATION_UPDATE_ENDPOINT}?${params.toString()}`,
    queryParams,
  };
}

/**
 * Membangun daftar inspeksi lengkap ke-14 parameter resmi Windy API v2.0 untuk mode Dry-Run.
 */
export function inspectWindyObservationVariables(params: {
  stationId: string;
  stationType?: string | null;
  excludedParams?: string[];
  zeroFallbackParams?: string[];
  openMeteo?: OpenMeteoCurrentSnapshot | null;
  enrichWithOpenMeteo?: boolean;
  rawValues: RawRtdbTelemetryFields | null;
  observation: NormalizedSensorObservation | null;
}): PwsVariableInspectionItem[] {
  const {
    stationId,
    stationType,
    excludedParams = [],
    zeroFallbackParams = [],
    openMeteo = null,
    enrichWithOpenMeteo = false,
    rawValues,
    observation,
  } = params;
  const excludedSet = new Set(sanitizeExcludedParams(excludedParams));
  const zeroFallbackSet = new Set(sanitizeZeroFallbackParams(zeroFallbackParams));

  const mergedInfo =
    observation && enrichWithOpenMeteo && openMeteo
      ? mergeWindyObservationWithOpenMeteo(observation, openMeteo, { excludedParams: [] })
      : null;
  const effectiveObservation = mergedInfo?.observation ?? observation;
  const openMeteoParams = mergedInfo?.openMeteoParams ?? new Set<string>();

  let activeQuery: Record<string, string> = {};
  if (stationId.trim() && effectiveObservation) {
    try {
      // Bangun nilai observasi (sensor + Open-Meteo jika aktif) tanpa excluded maupun zeroFallback
      activeQuery = buildWindyUpdateRequest(stationId, effectiveObservation, {
        stationType,
        excludedParams: [],
        zeroFallbackParams: [],
      }).queryParams;
    } catch {
      activeQuery = {};
    }
  }

  const toNumOrStr = (key: string, numeric = true): string | number | null => {
    const val = activeQuery[key];
    if (val === undefined) return null;
    if (!numeric) return val;
    const n = Number(val);
    return Number.isFinite(n) ? n : val;
  };

  const rawSolarSource =
    rawValues?.solarRadiation != null
      ? { field: "solarRadiation", val: rawValues.solarRadiation }
      : rawValues?.lux != null
      ? { field: "lux (/ 126.7)", val: rawValues.lux }
      : { field: "lux / solarRadiation", val: null };

  const dewSource =
    rawValues?.dew != null
      ? { field: "dew", val: rawValues.dew }
      : rawValues?.temperature != null && rawValues?.humidity != null
      ? { field: "derived (Magnus)", val: null }
      : { field: "dew", val: null };

  const definitions: Array<{
    param: string;
    label: string;
    sourceField: string;
    rawValue: string | number | null;
    convertedValue: string | number | null;
    togglable: boolean;
  }> = [
    {
      param: "temp",
      label: "Suhu Udara (°C)",
      sourceField: "temperature",
      rawValue: rawValues?.temperature ?? null,
      convertedValue: toNumOrStr("temp"),
      togglable: true,
    },
    {
      param: "dewpoint",
      label: "Titik Embun (°C)",
      sourceField: dewSource.field,
      rawValue: dewSource.val,
      convertedValue: toNumOrStr("dewpoint"),
      togglable: true,
    },
    {
      param: "humidity",
      label: "Kelembapan Relatif (%)",
      sourceField: "humidity",
      rawValue: rawValues?.humidity ?? null,
      convertedValue: toNumOrStr("humidity"),
      togglable: true,
    },
    {
      param: "mbar",
      label: "Tekanan Udara (hPa / mbar)",
      sourceField: "pressure",
      rawValue: rawValues?.pressure ?? null,
      convertedValue: toNumOrStr("mbar"),
      togglable: true,
    },
    {
      param: "wind",
      label: "Kecepatan Angin (m/s)",
      sourceField: "windSpeed",
      rawValue: rawValues?.windSpeed ?? null,
      convertedValue: toNumOrStr("wind"),
      togglable: true,
    },
    {
      param: "gust",
      label: "Hembusan Angin Maks (m/s)",
      sourceField: "windSpeedMax / wind_gust",
      rawValue: rawValues?.windGust ?? null,
      convertedValue: toNumOrStr("gust"),
      togglable: true,
    },
    {
      param: "winddir",
      label: "Arah Angin (°)",
      sourceField: "windDirection",
      rawValue: rawValues?.windDir ?? null,
      convertedValue: toNumOrStr("winddir"),
      togglable: true,
    },
    {
      param: "precip",
      label: "Curah Hujan 1 Jam (mm)",
      sourceField: "rainfall (60m delta)",
      rawValue: rawValues?.rain60mMm ?? rawValues?.rainfall ?? null,
      convertedValue: toNumOrStr("precip"),
      togglable: true,
    },
    {
      param: "uv",
      label: "Indeks UV",
      sourceField: "uv / uvIndex",
      rawValue: rawValues?.uvIndex ?? null,
      convertedValue: toNumOrStr("uv"),
      togglable: true,
    },
    {
      param: "solarradiation",
      label: "Radiasi Surya (W/m²)",
      sourceField: rawSolarSource.field,
      rawValue: rawSolarSource.val,
      convertedValue: toNumOrStr("solarradiation"),
      togglable: true,
    },
    {
      param: "ts",
      label: "Timestamp Observasi (UTC Detik)",
      sourceField: "RTDB key (epoch s)",
      rawValue: observation ? Math.floor(observation.timestampMs / 1000) : null,
      convertedValue: toNumOrStr("ts"),
      togglable: false,
    },
    {
      param: "id",
      label: "Station ID Windy",
      sourceField: "station_config",
      rawValue: stationId.trim() || null,
      convertedValue: stationId.trim() || null,
      togglable: false,
    },
    {
      param: "stationtype",
      label: "Tipe Perangkat Keras",
      sourceField: "station_config",
      rawValue: stationType?.trim() || null,
      convertedValue: stationType?.trim() || null,
      togglable: true,
    },
    {
      param: "softwaretype",
      label: "Perangkat Lunak Pengirim",
      sourceField: "station_config",
      rawValue: "MeteoSense",
      convertedValue: "MeteoSense",
      togglable: true,
    },
  ];

  return definitions.map((d) => {
    const zeroFallbackAllowed = isZeroFallbackAllowedParam(d.param);
    const isExcluded = d.togglable && excludedSet.has(d.param);
    const isFromOpenMeteo = openMeteoParams.has(d.param);
    const hasResolvedVal = d.convertedValue !== null && d.convertedValue !== "";

    let status: PwsVariableStatus;
    let convertedValue = d.convertedValue;
    let sourceField = d.sourceField;

    if (isExcluded) {
      status = "excluded";
    } else if (hasResolvedVal && isFromOpenMeteo) {
      status = "open_meteo";
      sourceField = "Open-Meteo (model)";
    } else if (hasResolvedVal) {
      status = "ready";
    } else if (zeroFallbackAllowed && zeroFallbackSet.has(d.param)) {
      status = "zero_fallback";
      convertedValue = 0;
    } else {
      status = "missing";
      convertedValue = null;
    }

    return {
      param: d.param,
      label: d.label,
      sourceField,
      rawValue: d.rawValue,
      convertedValue,
      status,
      togglable: d.togglable,
      zeroFallbackAllowed,
    };
  });
}

/**
 * Normalisasi array seri waktu dari GET /api/v2/observation (Kelvin/Pa -> °C/hPa).
 */
export function normalizeWindyObservationSeries(dto: WindyObservationsDto): Array<{
  timestampMs: number;
  tempC?: number;
  dewPointC?: number;
  humidityPct?: number;
  pressureHpa?: number;
  windSpeedMs?: number;
  windGustMs?: number;
  windDirDeg?: number;
  precip1hMm?: number;
  uvIndex?: number;
  solarRadiationWm2?: number;
}> {
  if (!Array.isArray(dto.ts)) return [];
  return dto.ts.map((timestampMs, idx) => {
    const tempK = finiteOrUndefined(dto.temp?.[idx]);
    const dewK = finiteOrUndefined(dto.dew_point?.[idx]);
    const pressPa = finiteOrUndefined(dto.pressure?.[idx]);
    return {
      timestampMs,
      tempC: tempK !== undefined ? kelvinToCelsius(tempK) : undefined,
      dewPointC: dewK !== undefined ? kelvinToCelsius(dewK) : undefined,
      humidityPct: finiteOrUndefined(dto.rh?.[idx]),
      pressureHpa: pressPa !== undefined ? pascalToHpa(pressPa) : undefined,
      windSpeedMs: finiteOrUndefined(dto.wind?.[idx]),
      windGustMs: finiteOrUndefined(dto.wind_gust?.[idx]),
      windDirDeg: finiteOrUndefined(dto.wind_dir?.[idx]),
      precip1hMm: finiteOrUndefined(dto.precip_1h?.[idx]),
      uvIndex: finiteOrUndefined(dto.uv?.[idx]),
      solarRadiationWm2: finiteOrUndefined(dto.solar_radiation?.[idx]),
    };
  });
}

export async function sendObservationToWindy(options: {
  stationId: string;
  password: string;
  observation: NormalizedSensorObservation;
  stationType?: string | null;
  excludedParams?: string[];
  zeroFallbackParams?: string[];
  timeoutMs?: number;
}): Promise<WindySendResult> {
  const {
    stationId,
    password,
    observation,
    stationType,
    excludedParams,
    zeroFallbackParams,
    timeoutMs = 6000,
  } = options;

  if (!password.trim()) {
    return {
      status: "failed",
      message: "Station password Windy belum diatur.",
    };
  }

  let url: string;
  try {
    ({ url } = buildWindyUpdateRequest(stationId, observation, {
      stationType,
      excludedParams,
      zeroFallbackParams,
    }));
  } catch (err) {
    return {
      status: "failed",
      message: err instanceof Error ? err.message : "Payload Windy tidak valid.",
    };
  }

  try {
    const res = await fetch(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${password.trim()}`,
        Accept: "application/json",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (res.status === 200 || res.ok) {
      return {
        status: "synced",
        httpStatus: res.status,
        message: "Observasi berhasil dikirim ke Windy.",
      };
    }

    if (res.status === 409) {
      return {
        status: "skipped",
        httpStatus: 409,
        message: "Observasi duplikat dilewati Windy (HTTP 409).",
      };
    }

    const rawText = await res.text().catch(() => "");
    let parsedJson: Record<string, unknown> | null = null;
    try {
      parsedJson = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : null;
    } catch {
      parsedJson = null;
    }

    if (res.status === 429) {
      const headerRetry = res.headers.get("retry-after");
      const retryAfter = parseRetryAfterIso(
        parsedJson?.retry_after ?? parsedJson?.retryAfter ?? headerRetry
      );
      return {
        status: "skipped",
        httpStatus: 429,
        retryAfter,
        message: retryAfter
          ? `Rate limit Windy aktif (HTTP 429), coba lagi setelah ${retryAfter}.`
          : "Rate limit Windy aktif (HTTP 429).",
      };
    }

    const detail =
      typeof parsedJson?.message === "string"
        ? parsedJson.message
        : typeof parsedJson?.error === "string"
        ? parsedJson.error
        : rawText || res.statusText || "Permintaan ditolak Windy";

    return {
      status: "failed",
      httpStatus: res.status,
      message: redactPwsSecrets(
        `Windy HTTP ${res.status}: ${detail.slice(0, 180)}`,
        [password]
      ),
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : "Gagal menghubungi server Windy.";
    return {
      status: "failed",
      message: redactPwsSecrets(rawMsg, [password]),
    };
  }
}
