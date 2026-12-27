import {
  isZeroFallbackAllowedParam,
  sanitizeExcludedParams,
  sanitizePwsBias,
  sanitizeZeroFallbackParams,
  type PwsBiasConfig,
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
  luxToWuSolarWm2,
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
export const WUNDERGROUND_SOFTWARE_TYPE = "MeteoSenseDashboard";
export const WUNDERGROUND_DEFAULT_TIMEOUT_MS = 5000;

export interface WundergroundSendResult {
  status: "synced" | "failed";
  httpStatus?: number;
  message: string;
}

export interface WundergroundBuildOptions {
  excludedParams?: string[];
  zeroFallbackParams?: string[];
  applyBias?: boolean;
  bias?: PwsBiasConfig | null;
}

/**
 * Menerapkan koreksi bias Weather Underground per stasiun (anti double-correction:
 * memakai nilai mentah RTDB bila tersedia, lalu clamp kelembapan 0..100 dan jaga dew <= temp).
 */
export function applyWundergroundBias(
  obs: NormalizedSensorObservation,
  options?: { applyBias?: boolean; bias?: PwsBiasConfig | null }
): NormalizedSensorObservation {
  if (!options?.applyBias) return obs;
  const cleanBias = sanitizePwsBias(options.bias);
  if (!cleanBias) return obs;

  const baseTemp = finiteOrUndefined(obs.rawTelemetry?.temperatureC ?? obs.temperatureC);
  const baseHumi = finiteOrUndefined(obs.rawTelemetry?.humidityPct ?? obs.humidityPct);
  const basePres = finiteOrUndefined(obs.rawTelemetry?.pressureHpa ?? obs.pressureHpa);
  const baseDew = finiteOrUndefined(obs.rawTelemetry?.dewPointC ?? obs.dewPointC);

  const temperatureC = baseTemp !== undefined ? roundTo(baseTemp + cleanBias.temp, 3) : undefined;
  const humidityPct =
    baseHumi !== undefined ? roundTo(clampValue(baseHumi + cleanBias.humi, 0, 100), 2) : undefined;
  const pressureHpa = basePres !== undefined ? roundTo(basePres + cleanBias.pres, 3) : undefined;

  let dewPointC: number | undefined;
  if (baseDew !== undefined) {
    dewPointC = roundTo(baseDew + cleanBias.dew, 3);
  } else if (temperatureC !== undefined && humidityPct !== undefined) {
    dewPointC = computeDewPointC(temperatureC, humidityPct);
  }
  if (dewPointC !== undefined && temperatureC !== undefined && dewPointC > temperatureC) {
    dewPointC = temperatureC;
  }

  return {
    ...obs,
    temperatureC,
    humidityPct,
    pressureHpa,
    dewPointC,
  };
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

  const effectiveObs = applyWundergroundBias(obs, options);
  const excluded = new Set(sanitizeExcludedParams(options?.excludedParams));
  const zeroFallback = new Set(sanitizeZeroFallbackParams(options?.zeroFallbackParams));

  const out: Record<string, string> = {
    ID: cleanStationId,
    dateutc: formatDateUtcForPws(effectiveObs.timestampMs),
    action: "updateraw",
  };
  if (!excluded.has("softwaretype")) {
    out.softwaretype = WUNDERGROUND_SOFTWARE_TYPE;
  }

  const tempC = finiteOrUndefined(effectiveObs.temperatureC);
  if (!excluded.has("tempf") && tempC !== undefined && tempC >= -100 && tempC <= 100) {
    out.tempf = String(celsiusToFahrenheit(tempC));
  }

  const humRaw = finiteOrUndefined(effectiveObs.humidityPct);
  const hum = humRaw !== undefined ? clampValue(humRaw, 0, 100) : undefined;
  if (!excluded.has("humidity") && hum !== undefined) {
    out.humidity = String(Math.round(hum));
  }

  const dewC =
    finiteOrUndefined(effectiveObs.dewPointC) ??
    (tempC !== undefined && hum !== undefined ? computeDewPointC(tempC, hum) : undefined);
  if (!excluded.has("dewptf") && dewC !== undefined && dewC >= -80 && dewC <= 60) {
    out.dewptf = String(celsiusToFahrenheit(dewC));
  }

  const pressHpa = finiteOrUndefined(effectiveObs.pressureHpa);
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

  const rainSourceMm = finiteOrUndefined(effectiveObs.rain60mMm ?? effectiveObs.rawRainfallMm);
  setWithZeroFallback("rainin", rainSourceMm, 0, 2500, mmToInches);
  setWithZeroFallback("dailyrainin", effectiveObs.rainDailyMm, 0, 5000, mmToInches);
  setWithZeroFallback("windspeedmph", effectiveObs.windSpeedMs, 0, 200, msToMph);
  setWithZeroFallback("windgustmph", effectiveObs.windGustMs, 0, 300, msToMph);

  if (!excluded.has("winddir")) {
    const winddir =
      effectiveObs.windDirDeg !== undefined ? normalizeWindDirDeg(effectiveObs.windDirDeg) : undefined;
    if (winddir !== undefined) {
      out.winddir = String(winddir);
    } else if (zeroFallback.has("winddir")) {
      out.winddir = "0";
    }
  }

  const soilTempC = finiteOrUndefined(effectiveObs.soilTempC);
  if (!excluded.has("soiltempf") && soilTempC !== undefined && soilTempC >= -40 && soilTempC <= 85) {
    out.soiltempf = String(celsiusToFahrenheit(soilTempC));
  }

  const wuSolarWm2 = effectiveObs.hasDirectSolarRadiation
    ? effectiveObs.solarRadiationWm2
    : finiteOrUndefined(effectiveObs.rawLux) !== undefined
    ? luxToWuSolarWm2(effectiveObs.rawLux!)
    : effectiveObs.solarRadiationWm2;

  setWithZeroFallback("UV", effectiveObs.uvIndex, 0, 70, (v) => roundTo(v, 1), ["uv"]);
  setWithZeroFallback("solarradiation", wuSolarWm2, 0, 2000, (v) => roundTo(v, 1));

  return out;
}

/**
 * Membangun daftar inspeksi parameter Weather Underground PWS untuk mode Dry-Run.
 */
export function inspectWundergroundObservationVariables(params: {
  stationId: string;
  excludedParams?: string[];
  zeroFallbackParams?: string[];
  applyBias?: boolean;
  bias?: PwsBiasConfig | null;
  rawValues: RawRtdbTelemetryFields | null;
  observation: NormalizedSensorObservation | null;
}): PwsVariableInspectionItem[] {
  const {
    stationId,
    excludedParams = [],
    zeroFallbackParams = [],
    applyBias = false,
    bias = null,
    rawValues,
    observation,
  } = params;

  const excludedSet = new Set(sanitizeExcludedParams(excludedParams));
  const zeroFallbackSet = new Set(sanitizeZeroFallbackParams(zeroFallbackParams));
  const cleanBias = applyBias ? sanitizePwsBias(bias) : null;
  const biasTag = cleanBias ? " + bias" : "";

  let activeQuery: Record<string, string> = {};
  if (stationId.trim() && observation) {
    try {
      activeQuery = buildWundergroundQueryParams(stationId, observation, {
        excludedParams: [],
        zeroFallbackParams: [],
        applyBias,
        bias: cleanBias,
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
      ? { field: "lux (* 0.0079)", val: rawValues.lux }
      : { field: "lux / solarRadiation", val: null };

  const dewSource =
    rawValues?.dew != null
      ? { field: `dew${biasTag}`, val: rawValues.dew }
      : rawValues?.temperature != null && rawValues?.humidity != null
      ? { field: `derived (Magnus)${biasTag}`, val: null }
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
      sourceField: `temperature (°C${biasTag} -> °F)`,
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
      sourceField: `humidity${biasTag}`,
      rawValue: rawValues?.humidity ?? null,
      convertedValue: toNumOrStr("humidity"),
      togglable: true,
    },
    {
      param: "baromin",
      label: "Tekanan Udara (inHg)",
      sourceField: `pressure (hPa${biasTag} -> inHg)`,
      rawValue: rawValues?.pressure ?? null,
      convertedValue: toNumOrStr("baromin"),
      togglable: true,
    },
    {
      param: "soiltempf",
      label: "Suhu Tanah (°F)",
      sourceField: "soil_temp (°C -> °F)",
      rawValue: rawValues?.soilTemp ?? null,
      convertedValue: toNumOrStr("soiltempf"),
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
      rawValue: WUNDERGROUND_SOFTWARE_TYPE,
      convertedValue: WUNDERGROUND_SOFTWARE_TYPE,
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
  applyBias?: boolean;
  bias?: PwsBiasConfig | null;
  timeoutMs?: number;
}): Promise<WundergroundSendResult> {
  const {
    stationId,
    password,
    observation,
    excludedParams,
    zeroFallbackParams,
    applyBias,
    bias,
    timeoutMs = WUNDERGROUND_DEFAULT_TIMEOUT_MS,
  } = options;

  let targetUrl: string;
  try {
    targetUrl = buildWundergroundRequestUrl(stationId, password, observation, {
      excludedParams,
      zeroFallbackParams,
      applyBias,
      bias,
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
