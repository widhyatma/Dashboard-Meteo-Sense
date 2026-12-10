import {
  isZeroFallbackAllowedParam,
  sanitizeExcludedParams,
  sanitizeZeroFallbackParams,
  type PwsVariableInspectionItem,
  type PwsVariableStatus,
} from "./clientTypes";
import {
  celsiusToFahrenheit,
  clampValue,
  computeDewPointC,
  finiteOrUndefined,
  formatDateUtcForPws,
  hpaToInHg,
  mmToInches,
  msToMph,
  normalizeWindDirDeg,
  redactPwsSecrets,
  roundTo,
  type NormalizedSensorObservation,
  type RawRtdbTelemetryFields,
} from "./unitConverters";

export const WUNDERGROUND_UPDATE_ENDPOINT =
  "https://weatherstation.wunderground.com/weatherstation/updateweatherstation.php";

export interface WundergroundSendResult {
  status: "synced" | "failed";
  httpStatus?: number;
  message: string;
}

export interface WundergroundBuildOptions {
  excludedParams?: string[];
  zeroFallbackParams?: string[];
}

function isParamSelected(set: ReadonlySet<string>, param: string, aliases: string[] = []): boolean {
  if (set.has(param)) return true;
  return aliases.some((alias) => set.has(alias));
}

/**
 * Membangun parameter query Weather Underground PWS (tanpa password) untuk inspeksi & pengujian aman.
 */
export function buildWundergroundQueryParams(
  stationId: string,
  obs: NormalizedSensorObservation,
  options?: WundergroundBuildOptions
): Record<string, string> {
  const cleanStationId = stationId.trim();
  if (!cleanStationId) {
    throw new Error("Station ID Weather Underground wajib diisi.");
  }
  if (!Number.isFinite(obs.timestampMs) || obs.timestampMs <= 0) {
    throw new Error("Timestamp observasi tidak valid.");
  }

  const excluded = new Set(sanitizeExcludedParams(options?.excludedParams));
  const zeroFallback = new Set(sanitizeZeroFallbackParams(options?.zeroFallbackParams));

  const out: Record<string, string> = {
    ID: cleanStationId,
    dateutc: formatDateUtcForPws(obs.timestampMs),
    action: "updateraw",
  };
  if (!excluded.has("softwaretype")) {
    out.softwaretype = "MeteoSense";
  }

  const tempC = finiteOrUndefined(obs.temperatureC);
  if (!excluded.has("tempf") && tempC !== undefined && tempC >= -100 && tempC <= 100) {
    out.tempf = String(celsiusToFahrenheit(tempC));
  }

  const humRaw = finiteOrUndefined(obs.humidityPct);
  const hum = humRaw !== undefined ? clampValue(humRaw, 0, 100) : undefined;
  if (!excluded.has("humidity") && hum !== undefined) {
    out.humidity = String(Math.round(hum));
  }

  const dewC =
    finiteOrUndefined(obs.dewPointC) ??
    (tempC !== undefined && hum !== undefined ? computeDewPointC(tempC, hum) : undefined);
  if (!excluded.has("dewptf") && dewC !== undefined && dewC >= -80 && dewC <= 60) {
    out.dewptf = String(celsiusToFahrenheit(dewC));
  }

  const pressHpa = finiteOrUndefined(obs.pressureHpa);
  if (!excluded.has("baromin") && pressHpa !== undefined && pressHpa >= 500 && pressHpa <= 1500) {
    out.baromin = String(hpaToInHg(pressHpa));
  }

  const setWithZeroFallback = (
    wuKey: string,
    rawVal: number | undefined,
    min: number,
    max: number,
    convert: (val: number) => number,
    aliases: string[] = []
  ) => {
    if (isParamSelected(excluded, wuKey, aliases)) return;
    const valid = finiteOrUndefined(rawVal);
    if (valid !== undefined && valid >= min && valid <= max) {
      out[wuKey] = String(convert(valid));
      return;
    }
    if (isParamSelected(zeroFallback, wuKey, aliases)) {
      out[wuKey] = "0";
    }
  };

  setWithZeroFallback("rainin", obs.rain60mMm, 0, 2500, mmToInches);
  setWithZeroFallback("dailyrainin", obs.rainDailyMm, 0, 5000, mmToInches);
  setWithZeroFallback("windspeedmph", obs.windSpeedMs, 0, 200, msToMph);
  setWithZeroFallback("windgustmph", obs.windGustMs, 0, 300, msToMph);

  if (!excluded.has("winddir")) {
    const winddir =
      obs.windDirDeg !== undefined ? normalizeWindDirDeg(obs.windDirDeg) : undefined;
    if (winddir !== undefined) {
      out.winddir = String(winddir);
    } else if (zeroFallback.has("winddir")) {
      out.winddir = "0";
    }
  }

  setWithZeroFallback("UV", obs.uvIndex, 0, 70, (v) => roundTo(v, 1), ["uv"]);
  setWithZeroFallback("solarradiation", obs.solarRadiationWm2, 0, 2000, (v) => roundTo(v, 1));

  return out;
}

/**
 * Membangun daftar inspeksi parameter Weather Underground PWS untuk mode Dry-Run.
 */
export function inspectWundergroundObservationVariables(params: {
  stationId: string;
  excludedParams?: string[];
  zeroFallbackParams?: string[];
  rawValues: RawRtdbTelemetryFields | null;
  observation: NormalizedSensorObservation | null;
}): PwsVariableInspectionItem[] {
  const {
    stationId,
    excludedParams = [],
    zeroFallbackParams = [],
    rawValues,
    observation,
  } = params;

  const excludedSet = new Set(sanitizeExcludedParams(excludedParams));
  const zeroFallbackSet = new Set(sanitizeZeroFallbackParams(zeroFallbackParams));

  let activeQuery: Record<string, string> = {};
  if (stationId.trim() && observation) {
    try {
      activeQuery = buildWundergroundQueryParams(stationId, observation, {
        excludedParams: [],
        zeroFallbackParams: [],
      });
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
    aliases?: string[];
  }> = [
    {
      param: "tempf",
      label: "Suhu Udara (°F)",
      sourceField: "temperature (°C -> °F)",
      rawValue: rawValues?.temperature ?? null,
      convertedValue: toNumOrStr("tempf"),
      togglable: true,
    },
    {
      param: "dewptf",
      label: "Titik Embun (°F)",
      sourceField: dewSource.field,
      rawValue: dewSource.val,
      convertedValue: toNumOrStr("dewptf"),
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
      param: "baromin",
      label: "Tekanan Udara (inHg)",
      sourceField: "pressure (hPa -> inHg)",
      rawValue: rawValues?.pressure ?? null,
      convertedValue: toNumOrStr("baromin"),
      togglable: true,
    },
    {
      param: "windspeedmph",
      label: "Kecepatan Angin (mph)",
      sourceField: "windSpeed (m/s -> mph)",
      rawValue: rawValues?.windSpeed ?? null,
      convertedValue: toNumOrStr("windspeedmph"),
      togglable: true,
    },
    {
      param: "windgustmph",
      label: "Hembusan Angin Maks (mph)",
      sourceField: "windSpeedMax / wind_gust",
      rawValue: rawValues?.windGust ?? null,
      convertedValue: toNumOrStr("windgustmph"),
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
      param: "rainin",
      label: "Curah Hujan 1 Jam (in)",
      sourceField: "rainfall (60m delta -> in)",
      rawValue: rawValues?.rain60mMm ?? rawValues?.rainfall ?? null,
      convertedValue: toNumOrStr("rainin"),
      togglable: true,
    },
    {
      param: "dailyrainin",
      label: "Curah Hujan Harian (in)",
      sourceField: "rainfall (00:00 WIB -> in)",
      rawValue: rawValues?.rainDailyMm ?? null,
      convertedValue: toNumOrStr("dailyrainin"),
      togglable: true,
    },
    {
      param: "UV",
      label: "Indeks UV",
      sourceField: "uv / uvIndex",
      rawValue: rawValues?.uvIndex ?? null,
      convertedValue: toNumOrStr("UV"),
      togglable: true,
      aliases: ["uv"],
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
      param: "dateutc",
      label: "Timestamp Observasi (UTC)",
      sourceField: "RTDB key (UTC)",
      rawValue: observation ? Math.floor(observation.timestampMs / 1000) : null,
      convertedValue: toNumOrStr("dateutc", false),
      togglable: false,
    },
    {
      param: "ID",
      label: "Station ID Wunderground",
      sourceField: "station_config",
      rawValue: stationId.trim() || null,
      convertedValue: stationId.trim() || null,
      togglable: false,
    },
    {
      param: "action",
      label: "Aksi Protokol WU",
      sourceField: "station_config",
      rawValue: "updateraw",
      convertedValue: "updateraw",
      togglable: false,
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
    const isExcluded =
      d.togglable && isParamSelected(excludedSet, d.param, d.aliases ?? []);
    const hasSensorVal = d.convertedValue !== null && d.convertedValue !== "";

    let status: PwsVariableStatus;
    let convertedValue = d.convertedValue;

    if (isExcluded) {
      status = "excluded";
    } else if (hasSensorVal) {
      status = "ready";
    } else if (
      zeroFallbackAllowed &&
      isParamSelected(zeroFallbackSet, d.param, d.aliases ?? [])
    ) {
      status = "zero_fallback";
      convertedValue = 0;
    } else {
      status = "missing";
      convertedValue = null;
    }

    return {
      param: d.param,
      label: d.label,
      sourceField: d.sourceField,
      rawValue: d.rawValue,
      convertedValue,
      status,
      togglable: d.togglable,
      zeroFallbackAllowed,
    };
  });
}

export function buildWundergroundRequestUrl(
  stationId: string,
  password: string,
  obs: NormalizedSensorObservation,
  options?: WundergroundBuildOptions
): string {
  const cleanPassword = password.trim();
  if (!cleanPassword) {
    throw new Error("Station Key / Password Weather Underground belum diatur.");
  }
  const publicParams = buildWundergroundQueryParams(stationId, obs, options);
  const search = new URLSearchParams();
  search.set("ID", publicParams.ID);
  search.set("PASSWORD", cleanPassword);
  for (const [k, v] of Object.entries(publicParams)) {
    if (k === "ID") continue;
    search.set(k, v);
  }
  return `${WUNDERGROUND_UPDATE_ENDPOINT}?${search.toString()}`;
}

export async function sendObservationToWunderground(options: {
  stationId: string;
  password: string;
  observation: NormalizedSensorObservation;
  excludedParams?: string[];
  zeroFallbackParams?: string[];
  timeoutMs?: number;
}): Promise<WundergroundSendResult> {
  const {
    stationId,
    password,
    observation,
    excludedParams,
    zeroFallbackParams,
    timeoutMs = 6000,
  } = options;

  let targetUrl: string;
  try {
    targetUrl = buildWundergroundRequestUrl(stationId, password, observation, {
      excludedParams,
      zeroFallbackParams,
    });
  } catch (err) {
    return {
      status: "failed",
      message: err instanceof Error ? err.message : "Payload Wunderground tidak valid.",
    };
  }

  try {
    const res = await fetch(targetUrl, {
      method: "GET",
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = (await res.text().catch(() => "")).trim();
    const isSuccess = res.status === 200 && text.toLowerCase().includes("success");

    if (isSuccess) {
      return {
        status: "synced",
        httpStatus: res.status,
        message: "Observasi berhasil dikirim ke Weather Underground.",
      };
    }

    return {
      status: "failed",
      httpStatus: res.status,
      message: redactPwsSecrets(
        `Wunderground HTTP ${res.status}: ${text.slice(0, 180) || res.statusText || "Gagal"}`,
        [password]
      ),
    };
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Gagal menghubungi server Weather Underground.";
    return {
      status: "failed",
      message: redactPwsSecrets(rawMsg, [password]),
    };
  }
}
