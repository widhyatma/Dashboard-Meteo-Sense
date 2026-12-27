// workers/apimeteo/src/routes/ingest.ts
// POST /v1/ingest
// Enforces 32 KB body cap, max 60 records/batch, constant-time API key auth (Firestore
// private_device_keys managed via /dashboard/perangkat + optional STATION_API_KEYS override),
// tropical physical sanitization, 1x multi-path RTDB PATCH /.json?print=silent (+ sibling /latest
// with 10-min backfill guard), and compact machine JSON response `{"ok":true,"data":{"saved":N}}`.

import {
  extractApiKey,
  firestoreDocUrl,
  getGoogleAccessToken,
  invalidateOAuthCache,
  parseDeviceIdFromPrefixedKey,
  REANALYSIS_BLOCKED_IDS,
  VALID_STATION_ID_REGEX,
  verifyStationApiKey,
} from "../lib/auth";
import { fail, okMachine, redactSecrets } from "../lib/response";
import type {
  Env,
  LatestTelemetryNode,
  RequestMeta,
  SanitizedTelemetryRecord,
} from "../types";

const MAX_BODY_BYTES = 32 * 1024; // 32 KB
const MAX_BATCH_SIZE = 60; // Max 60 records per request
const MIN_VALID_UNIX_SECONDS = 1_700_000_000; // Nov 2023
const MAX_FUTURE_DRIFT_SECONDS = 86_400; // +24h tolerance
const LATEST_BACKFILL_MAX_AGE_SECONDS = 600; // 10 minutes
const RTDB_TIMEOUT_MS = 8_000;
const FIRESTORE_TIMEOUT_MS = 6_000;
const LAST_USED_THROTTLE_MS = 10 * 60 * 1000;
const RUNTIME_STATUS_THROTTLE_MS = 5 * 60 * 1000;

const textDecoder = new TextDecoder("utf-8");

// Isolate-level throttle maps for non-blocking background metadata writes
const lastUsedWriteMap = new Map<string, number>();
const lastRuntimeStatusWriteMap = new Map<string, number>();

interface FirestoreFieldValue {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  nullValue?: null;
}

const MAX_METRIC_DECIMALS = 5;

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * August-Roche-Magnus dew point (17.625 / 243.04), clamped so Td <= T.
 */
function computeDewPoint(tempC: number, rhPct: number): number {
  const safeRh = Math.min(100, Math.max(1, rhPct));
  const gamma = Math.log(safeRh / 100) + (17.625 * tempC) / (243.04 + tempC);
  const td = (243.04 * gamma) / (17.625 - gamma);
  return roundTo(Math.min(td, tempC), MAX_METRIC_DECIMALS);
}

function toFiniteNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  if (typeof val === "boolean") return null;
  const n = typeof val === "number" ? val : Number(val);
  return Number.isFinite(n) ? n : null;
}

function readStringField(obj: Record<string, unknown>, ...keys: string[]): string | null {
  for (const k of keys) {
    const val = obj[k];
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim();
    }
  }
  return null;
}

async function readBoundedBodyText(
  request: Request
): Promise<{ ok: true; text: string } | { ok: false; status: number; code: "PAYLOAD_TOO_LARGE" | "INVALID_PAYLOAD"; message: string }> {
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const declaredLen = Number(contentLengthHeader);
    if (Number.isFinite(declaredLen) && declaredLen > MAX_BODY_BYTES) {
      return {
        ok: false,
        status: 413,
        code: "PAYLOAD_TOO_LARGE",
        message: "Request body exceeds 32 KB limit",
      };
    }
  }

  if (!request.body) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_PAYLOAD",
      message: "Request body is required",
    };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      totalBytes += value.byteLength;
      if (totalBytes > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => {});
        return {
          ok: false,
          status: 413,
          code: "PAYLOAD_TOO_LARGE",
          message: "Request body exceeds 32 KB limit",
        };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  if (totalBytes === 0) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_PAYLOAD",
      message: "Request body cannot be empty",
    };
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return { ok: true, text: textDecoder.decode(merged) };
}

export type SanitizeRecordOutcome =
  | { ok: true; record: SanitizedTelemetryRecord }
  | { ok: false; kind: "timestamp" | "payload"; reason: string };

export function sanitizeTelemetryRecord(
  rawObj: Record<string, unknown>,
  nowUnixSec: number
): SanitizeRecordOutcome {
  const rawTsVal = rawObj.ts !== undefined ? rawObj.ts : rawObj.timestamp;
  const rawTsNum = toFiniteNumber(rawTsVal);
  if (rawTsNum === null) {
    return { ok: false, kind: "timestamp", reason: "Missing or non-numeric timestamp" };
  }

  // Auto-normalize ms (>= 1e12) to Unix seconds; accept any valid integer second as-is
  const ts = rawTsNum >= 1e12 ? Math.floor(rawTsNum / 1000) : rawTsNum;
  if (
    !Number.isInteger(ts) ||
    ts < MIN_VALID_UNIX_SECONDS ||
    ts > nowUnixSec + MAX_FUTURE_DRIFT_SECONDS
  ) {
    return { ok: false, kind: "timestamp", reason: "Timestamp out of valid Unix epoch range" };
  }

  const record: SanitizedTelemetryRecord = { timestamp: ts };

  const temp = toFiniteNumber(rawObj.temperature);
  if (temp !== null && temp >= 5.0 && temp <= 48.0) {
    record.temperature = roundTo(temp, MAX_METRIC_DECIMALS);
  }

  const hum = toFiniteNumber(rawObj.humidity);
  if (hum !== null) {
    if (hum >= 15.0 && hum <= 100.0) {
      record.humidity = roundTo(hum, MAX_METRIC_DECIMALS);
    } else if (hum > 100.0 && hum <= 102.0) {
      record.humidity = 100.0;
    }
  }

  const press = toFiniteNumber(rawObj.pressure);
  if (press !== null && press >= 900.0 && press <= 1040.0) {
    record.pressure = roundTo(press, MAX_METRIC_DECIMALS);
  }

  const rawDewInput = rawObj.dew;
  const tempRejected = rawObj.temperature !== undefined && rawObj.temperature !== null && record.temperature === undefined;
  const humRejected = rawObj.humidity !== undefined && rawObj.humidity !== null && record.humidity === undefined;
  const dew = toFiniteNumber(rawDewInput);
  if (tempRejected || humRejected) {
    // Discard dew point if its source temperature or humidity failed physical range validation
  } else if (dew !== null && dew >= -5.0 && dew <= 45.0) {
    let td = roundTo(dew, MAX_METRIC_DECIMALS);
    if (record.temperature !== undefined && td > record.temperature) {
      td = record.temperature;
    }
    record.dew = td;
  } else if (record.temperature !== undefined && record.humidity !== undefined) {
    record.dew = computeDewPoint(record.temperature, record.humidity);
  }

  const rainfall = toFiniteNumber(rawObj.rainfall);
  if (rainfall !== null && rainfall >= 0 && rainfall <= 500) {
    record.rainfall = roundTo(rainfall, MAX_METRIC_DECIMALS);
  }

  const rainrate = toFiniteNumber(rawObj.rainrate);
  if (rainrate !== null && rainrate >= 0 && rainrate <= 500) {
    record.rainrate = roundTo(rainrate, MAX_METRIC_DECIMALS);
  }

  const tips = toFiniteNumber(rawObj.tips);
  if (tips !== null) {
    const tipsInt = Math.round(tips);
    if (tipsInt >= 0 && tipsInt <= 10_000) {
      record.tips = tipsInt;
    }
  }

  const volt = toFiniteNumber(rawObj.volt);
  if (volt !== null && volt >= 2.5 && volt <= 5.5) {
    record.volt = roundTo(volt, MAX_METRIC_DECIMALS);
  }

  const lux = toFiniteNumber(rawObj.lux);
  if (lux !== null && lux >= 0 && lux <= 200_000) {
    record.lux = roundTo(lux, MAX_METRIC_DECIMALS);
  }

  const soilTemp = toFiniteNumber(rawObj.soil_temp);
  if (soilTemp !== null && soilTemp >= 0 && soilTemp <= 70) {
    record.soil_temp = roundTo(soilTemp, MAX_METRIC_DECIMALS);
  }

  const wsRaw = rawObj.wind_speed !== undefined ? rawObj.wind_speed : rawObj.windSpeed;
  const windSpeed = toFiniteNumber(wsRaw);
  if (windSpeed !== null && windSpeed >= 0 && windSpeed <= 100) {
    record.wind_speed = roundTo(windSpeed, MAX_METRIC_DECIMALS);
  }

  const wdRaw = rawObj.wind_dir !== undefined ? rawObj.wind_dir : rawObj.windDirection;
  const windDir = toFiniteNumber(wdRaw);
  if (windDir !== null && windDir >= 0 && windDir <= 360) {
    record.wind_dir = roundTo(windDir, MAX_METRIC_DECIMALS);
  }

  const hasCoreSensor =
    record.temperature !== undefined ||
    record.humidity !== undefined ||
    record.pressure !== undefined ||
    record.lux !== undefined ||
    record.soil_temp !== undefined ||
    record.wind_speed !== undefined;
  const hasRainData =
    (record.rainfall !== undefined && record.rainfall > 0) ||
    (record.rainrate !== undefined && record.rainrate > 0) ||
    (record.tips !== undefined && record.tips > 0);

  if (!hasCoreSensor && !hasRainData) {
    return { ok: false, kind: "payload", reason: "No valid finite sensor metrics in record" };
  }

  return { ok: true, record };
}

export function buildRtdbMultiPathPatch(
  stationId: string,
  records: SanitizedTelemetryRecord[],
  nowUnixSec: number
): {
  patch: Record<string, SanitizedTelemetryRecord | LatestTelemetryNode>;
  savedCount: number;
  newest: SanitizedTelemetryRecord | null;
  updatedLatest: boolean;
} {
  const patch: Record<string, SanitizedTelemetryRecord | LatestTelemetryNode> = {};
  const uniqueTimestamps = new Set<number>();
  let newest: SanitizedTelemetryRecord | null = null;

  for (const rec of records) {
    uniqueTimestamps.add(rec.timestamp);
    patch[`auto_weather_stat/${stationId}/data/${rec.timestamp}`] = rec;
    if (!newest || rec.timestamp >= newest.timestamp) {
      newest = rec;
    }
  }

  let updatedLatest = false;
  if (newest && nowUnixSec - newest.timestamp <= LATEST_BACKFILL_MAX_AGE_SECONDS) {
    patch[`auto_weather_stat/${stationId}/latest`] = {
      ...newest,
      rx_ts: nowUnixSec,
    };
    updatedLatest = true;
  }

  return {
    patch,
    savedCount: uniqueTimestamps.size,
    newest,
    updatedLatest,
  };
}

async function patchFirebaseRtdb(
  dbUrl: string,
  accessToken: string,
  patchPayload: Record<string, SanitizedTelemetryRecord | LatestTelemetryNode>
): Promise<void> {
  const cleanDbUrl = dbUrl.trim().replace(/\/+$/, "");
  const targetUrl = `${cleanDbUrl}/.json?print=silent`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RTDB_TIMEOUT_MS);

  try {
    const res = await fetch(targetUrl, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(patchPayload),
      signal: controller.signal,
    });

    if (res.status === 401) {
      invalidateOAuthCache();
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`RTDB PATCH HTTP ${res.status}: ${errText.slice(0, 150)}`);
    }
  } finally {
    clearTimeout(timer);
  }
}

function toFirestoreNumberOrNull(val: number | undefined): FirestoreFieldValue {
  if (val === undefined || !Number.isFinite(val)) {
    return { nullValue: null };
  }
  return { doubleValue: val };
}

async function patchFirestoreFields(
  projectId: string,
  accessToken: string,
  collection: string,
  docId: string,
  fields: Record<string, FirestoreFieldValue>
): Promise<void> {
  const maskParams = Object.keys(fields)
    .map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`)
    .join("&");
  const url = `${firestoreDocUrl(projectId, collection, docId)}?${maskParams}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FIRESTORE_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ fields }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Firestore PATCH ${collection}/${docId} HTTP ${res.status}: ${errText.slice(0, 120)}`);
    }
  } finally {
    clearTimeout(timer);
  }
}

async function updateFirestoreMetadataThrottled(
  projectId: string,
  accessToken: string,
  stationId: string,
  latestRecord: SanitizedTelemetryRecord | null,
  fwVersion: string | null,
  updateLastUsed: boolean
): Promise<void> {
  const nowMs = Date.now();
  const isoNow = new Date(nowMs).toISOString();
  const tasks: Promise<void>[] = [];

  if (updateLastUsed) {
    const prevTouch = lastUsedWriteMap.get(stationId) ?? 0;
    if (nowMs - prevTouch >= LAST_USED_THROTTLE_MS) {
      lastUsedWriteMap.set(stationId, nowMs);
      tasks.push(
        patchFirestoreFields(projectId, accessToken, "private_device_keys", stationId, {
          lastUsedAt: { stringValue: isoNow },
        }).catch((err) => {
          console.warn(
            JSON.stringify({
              level: "warn",
              event: "last_used_update_failed",
              stationId,
              error: err instanceof Error ? redactSecrets(err.message) : "unknown",
            })
          );
        })
      );
    }
  }

  const prevStatus = lastRuntimeStatusWriteMap.get(stationId) ?? 0;
  if (latestRecord && nowMs - prevStatus >= RUNTIME_STATUS_THROTTLE_MS) {
    lastRuntimeStatusWriteMap.set(stationId, nowMs);
    const fields: Record<string, FirestoreFieldValue> = {
      deviceId: { stringValue: stationId },
      lastTimestamp: { integerValue: String(latestRecord.timestamp) },
      lastSeenAt: { stringValue: isoNow },
      ingestMode: { stringValue: "cloudflare_worker" },
      lastTemp: toFirestoreNumberOrNull(latestRecord.temperature),
      lastHumidity: toFirestoreNumberOrNull(latestRecord.humidity),
      lastPressure: toFirestoreNumberOrNull(latestRecord.pressure),
      lastDew: toFirestoreNumberOrNull(latestRecord.dew),
      lastRainfall: toFirestoreNumberOrNull(latestRecord.rainfall),
      lastRainrate: toFirestoreNumberOrNull(latestRecord.rainrate),
      lastVolt: toFirestoreNumberOrNull(latestRecord.volt),
    };
    if (fwVersion) {
      fields.fwVersion = { stringValue: fwVersion };
    }
    tasks.push(
      patchFirestoreFields(projectId, accessToken, "device_runtime_status", stationId, fields).catch(
        (err) => {
          console.warn(
            JSON.stringify({
              level: "warn",
              event: "runtime_status_update_failed",
              stationId,
              error: err instanceof Error ? redactSecrets(err.message) : "unknown",
            })
          );
        }
      )
    );
  }

  if (tasks.length > 0) {
    await Promise.all(tasks);
  }
}

export async function handleIngest(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  meta: RequestMeta
): Promise<Response> {
  const dbUrl = env.FIREBASE_DB_URL?.trim();
  const projectId = env.FIREBASE_PROJECT_ID?.trim();
  if (!dbUrl || !projectId) {
    return fail(500, "INTERNAL_ERROR", "Worker Firebase configuration incomplete", meta, env);
  }

  const apiKey = extractApiKey(request);
  if (!apiKey) {
    return fail(401, "UNAUTHORIZED", "Missing X-API-Key or X-Device-Key header", meta, env);
  }

  const bodyRead = await readBoundedBodyText(request);
  if (!bodyRead.ok) {
    return fail(bodyRead.status, bodyRead.code, bodyRead.message, meta, env);
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(bodyRead.text);
  } catch {
    return fail(400, "INVALID_JSON", "Request body must be valid JSON", meta, env);
  }

  if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
    return fail(400, "INVALID_PAYLOAD", "Payload must be a JSON object", meta, env);
  }

  const bodyObj = parsedBody as Record<string, unknown>;
  const rawRecordsInput = Array.isArray(bodyObj.records) ? bodyObj.records : [bodyObj];

  if (rawRecordsInput.length === 0 || rawRecordsInput.length > MAX_BATCH_SIZE) {
    return fail(
      400,
      "INVALID_PAYLOAD",
      `Batch size must be between 1 and ${MAX_BATCH_SIZE} records`,
      meta,
      env
    );
  }

  const firstRecObj =
    rawRecordsInput[0] &&
    typeof rawRecordsInput[0] === "object" &&
    !Array.isArray(rawRecordsInput[0])
      ? (rawRecordsInput[0] as Record<string, unknown>)
      : null;

  const topStationId = readStringField(bodyObj, "stationId", "deviceId");
  let fwVersion = readStringField(bodyObj, "fwVersion");
  if (!fwVersion) {
    const ua = request.headers.get("user-agent") ?? "";
    const uaMatch = ua.match(/MeteoSense-ESP32\/([0-9A-Za-z._-]{1,24})/i);
    if (uaMatch) {
      fwVersion = uaMatch[1];
    }
  }
  const firstRecStationId = firstRecObj
    ? readStringField(firstRecObj, "stationId", "deviceId")
    : null;
  const headerStationId =
    request.headers.get("x-station-id")?.trim() ||
    request.headers.get("x-device-id")?.trim() ||
    null;
  const keyEmbeddedStationId = parseDeviceIdFromPrefixedKey(apiKey);

  const stationId =
    topStationId ?? firstRecStationId ?? headerStationId ?? keyEmbeddedStationId ?? "";

  if (!stationId || !VALID_STATION_ID_REGEX.test(stationId)) {
    return fail(
      400,
      "INVALID_STATION_ID",
      "stationId must match ^[a-zA-Z0-9_-]{2,32}$",
      meta,
      env
    );
  }

  if (REANALYSIS_BLOCKED_IDS.has(stationId.toLowerCase())) {
    return fail(
      400,
      "INVALID_STATION_ID",
      "Reserved reanalysis stationId is not allowed for IoT ingest",
      meta,
      env
    );
  }

  if (keyEmbeddedStationId && keyEmbeddedStationId !== stationId) {
    return fail(401, "UNAUTHORIZED", "API key does not match stationId", meta, env);
  }

  let accessToken: string;
  try {
    accessToken = await getGoogleAccessToken(env);
  } catch (err) {
    const safeErr = err instanceof Error ? redactSecrets(err.message) : "OAuth error";
    console.error(
      JSON.stringify({ level: "error", event: "oauth_failed", requestId: meta.requestId, error: safeErr })
    );
    return fail(502, "UPSTREAM_ERROR", "Failed to authenticate with Firebase upstream", meta, env);
  }

  let authOutcome;
  try {
    authOutcome = await verifyStationApiKey(env, accessToken, stationId, apiKey);
  } catch (err) {
    const safeErr = err instanceof Error ? redactSecrets(err.message) : "Key verification error";
    console.error(
      JSON.stringify({
        level: "error",
        event: "key_lookup_failed",
        stationId,
        requestId: meta.requestId,
        error: safeErr,
      })
    );
    return fail(502, "UPSTREAM_ERROR", "Failed to verify station API key", meta, env);
  }

  if (!authOutcome.ok) {
    return fail(401, "UNAUTHORIZED", authOutcome.reason, meta, env);
  }

  const nowUnixSec = Math.floor(Date.now() / 1000);
  const validRecords: SanitizedTelemetryRecord[] = [];
  let timestampErrors = 0;
  let payloadErrors = 0;

  for (let i = 0; i < rawRecordsInput.length; i++) {
    const item = rawRecordsInput[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      payloadErrors++;
      continue;
    }
    const recObj = item as Record<string, unknown>;

    // Prevent cross-station injection inside a batch
    const perRecStationId = readStringField(recObj, "stationId", "deviceId");
    if (perRecStationId && perRecStationId !== stationId) {
      payloadErrors++;
      continue;
    }

    const sanitized = sanitizeTelemetryRecord(recObj, nowUnixSec);
    if (sanitized.ok) {
      validRecords.push(sanitized.record);
    } else if (sanitized.kind === "timestamp") {
      timestampErrors++;
    } else {
      payloadErrors++;
    }
  }

  if (validRecords.length === 0) {
    if (timestampErrors > 0 && payloadErrors === 0) {
      return fail(
        400,
        "INVALID_TIMESTAMP",
        "All records failed Unix epoch timestamp validation",
        meta,
        env
      );
    }
    return fail(
      400,
      "INVALID_PAYLOAD",
      "No valid telemetry records passed numeric validation",
      meta,
      env
    );
  }

  const { patch, savedCount, newest } = buildRtdbMultiPathPatch(stationId, validRecords, nowUnixSec);

  try {
    await patchFirebaseRtdb(dbUrl, accessToken, patch);
  } catch (err) {
    const safeErr = err instanceof Error ? redactSecrets(err.message) : "RTDB write failed";
    console.error(
      JSON.stringify({
        level: "error",
        event: "ingest_write_failed",
        stationId,
        records: savedCount,
        requestId: meta.requestId,
        error: safeErr,
      })
    );
    return fail(502, "UPSTREAM_ERROR", "Failed to persist telemetry to Firebase RTDB", meta, env);
  }

  ctx.waitUntil(
    updateFirestoreMetadataThrottled(
      projectId,
      accessToken,
      stationId,
      newest,
      fwVersion,
      authOutcome.source === "firestore"
    )
  );

  return okMachine({ saved: savedCount }, meta, env, 200);
}
