// workers/ingest/src/index.ts
// Cloudflare Worker Telemetry Ingest Gateway for Meteo Sense ESP32 & LoRa stations.
// Zero runtime dependencies — pure Web Crypto + Fetch API (< 10 ms CPU time).
// Verifies per-station keys directly against Firestore `private_device_keys/{deviceId}`
// (managed in `/dashboard/perangkat`) with 5-min isolate cache & constant-time SHA-256 check,
// writes atomically to RTDB `/auto_weather_stat/{stationId}/data/{ts}` (+ sibling `/latest`),
// and updates throttled heartbeat/lastUsedAt via `ctx.waitUntil()`.

export interface Env {
  FIREBASE_PROJECT_ID: string;
  FIREBASE_DB_URL: string;
  FIREBASE_CLIENT_EMAIL: string;
  FIREBASE_PRIVATE_KEY: string;
}

export interface SanitizedTelemetryRecord {
  timestamp: number;
  temperature?: number;
  humidity?: number;
  pressure?: number;
  dew?: number;
  rainfall?: number;
  rainrate?: number;
  tips?: number;
  volt?: number;
  lux?: number;
  soil_temp?: number;
  wind_speed?: number;
  wind_dir?: number;
}

export interface LatestTelemetryNode extends SanitizedTelemetryRecord {
  rx_ts: number;
}

interface StoredDeviceKeyEntry {
  keyHash: string;
  enabled: boolean;
}

interface DeviceKeyCacheEntry {
  doc: StoredDeviceKeyEntry | null;
  expiresAtMs: number;
}

interface FirestoreFieldValue {
  stringValue?: string;
  booleanValue?: boolean;
  integerValue?: string;
  doubleValue?: number;
  nullValue?: null;
}

interface FirestoreDocumentResponse {
  fields?: Record<string, FirestoreFieldValue>;
}

const MAX_BODY_BYTES = 32 * 1024; // 32 KB hard limit
const MAX_BATCH_SIZE = 60; // Max 60 records per request
const MIN_VALID_UNIX_SECONDS = 1_700_000_000; // Nov 2023
const MAX_FUTURE_DRIFT_SECONDS = 86_400; // +24h tolerance (matches ESP32/Next.js)
const LATEST_BACKFILL_MAX_AGE_SECONDS = 600; // 10 minutes guard for /latest node
const OAUTH_TOKEN_REFRESH_BUFFER_MS = 5 * 60 * 1000; // Refresh OAuth token if < 5 min left
const KEY_CACHE_TTL_MS = 5 * 60 * 1000; // 5-min positive cache for private_device_keys
const KEY_NEGATIVE_CACHE_TTL_MS = 60 * 1000; // 1-min negative cache so newly issued keys work quickly
const LAST_USED_THROTTLE_MS = 10 * 60 * 1000; // Update lastUsedAt max once per 10 min per isolate
const RUNTIME_STATUS_THROTTLE_MS = 5 * 60 * 1000; // Update device_runtime_status max once per 5 min
const OAUTH_TIMEOUT_MS = 6_000;
const FIRESTORE_TIMEOUT_MS = 6_000;
const RTDB_TIMEOUT_MS = 8_000;

const VALID_STATION_ID_REGEX = /^[a-zA-Z0-9_-]{2,64}$/;
const REANALYSIS_BLOCKED_IDS = new Set(["id-11"]);
const GOOGLE_TOKEN_URI = "https://oauth2.googleapis.com/token";
const GOOGLE_OAUTH_SCOPE =
  "https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/userinfo.email";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8");

// Isolate-level caches (resolved immutable/primitive values only — never cross-request I/O promises)
let cachedPemRaw: string | null = null;
let cachedSigningKey: CryptoKey | null = null;

let cachedOAuth: {
  clientEmail: string;
  accessToken: string;
  expiresAtMs: number;
} | null = null;

const deviceKeyCache = new Map<string, DeviceKeyCacheEntry>();
const lastUsedWriteMap = new Map<string, number>();
const lastRuntimeStatusWriteMap = new Map<string, number>();

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...(extraHeaders ?? {}),
    },
  });
}

function redactSecrets(message: string): string {
  return message
    .replace(/-----BEGIN[\s\S]*?-----END[^-]+-----/g, "[REDACTED_KEY]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]");
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * August-Roche-Magnus dew point (17.625 / 243.04), clamped so Td <= T.
 * Mirrors existing Next.js ingest behavior since ESP32 Rainfall firmware omits `dew`.
 */
function computeDewPoint(tempC: number, rhPct: number): number {
  const safeRh = Math.min(100, Math.max(1, rhPct));
  const gamma = Math.log(safeRh / 100) + (17.625 * tempC) / (243.04 + tempC);
  const td = (243.04 * gamma) / (17.625 - gamma);
  return roundTo(Math.min(td, tempC), 2);
}

function toFiniteNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  if (typeof val === "boolean") return null;
  const n = typeof val === "number" ? val : Number(val);
  return Number.isFinite(n) ? n : null;
}

function parseDeviceIdFromPrefixedKey(apiKey: string): string | null {
  if (!apiKey.startsWith("ms.")) return null;
  const parts = apiKey.split(".");
  if (parts.length !== 3) return null;
  const candidate = parts[1]?.trim() ?? "";
  return VALID_STATION_ID_REGEX.test(candidate) ? candidate : null;
}

function extractApiKey(request: Request): string | null {
  // Primary header `x-api-key`, with 100% backward-compatible fallback to live ESP32 `x-device-key`
  const xApiKey = request.headers.get("x-api-key")?.trim();
  if (xApiKey) return xApiKey;

  const xDeviceKey = request.headers.get("x-device-key")?.trim();
  if (xDeviceKey) return xDeviceKey;

  const auth = request.headers.get("authorization")?.trim();
  if (auth && auth.toLowerCase().startsWith("bearer ")) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }

  return null;
}

/**
 * Reads request body with a strict 32 KB streaming byte cap to prevent unbounded memory buffering.
 */
async function readBoundedBodyText(
  request: Request
): Promise<{ ok: true; text: string } | { ok: false; status: number; error: string }> {
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const declaredLen = Number(contentLengthHeader);
    if (Number.isFinite(declaredLen) && declaredLen > MAX_BODY_BYTES) {
      return { ok: false, status: 413, error: "Payload exceeds 32 KB limit" };
    }
  }

  if (!request.body) {
    return { ok: false, status: 400, error: "Empty request body" };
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
        return { ok: false, status: 413, error: "Payload exceeds 32 KB limit" };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  if (totalBytes === 0) {
    return { ok: false, status: 400, error: "Empty request body" };
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return { ok: true, text: textDecoder.decode(merged) };
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array | null {
  const clean = hex.trim().toLowerCase();
  if (clean.length === 0 || clean.length % 2 !== 0 || !/^[0-9a-f]+$/.test(clean)) {
    return null;
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * Constant-time verification of plaintext API key against stored SHA-256 hex digest
 * in Firestore `private_device_keys/{deviceId}.keyHash`.
 */
export async function constantTimeKeyMatchesSha256Hex(
  providedKey: string,
  expectedSha256Hex: string
): Promise<boolean> {
  const expectedBytes = hexToBytes(expectedSha256Hex);
  if (!expectedBytes || expectedBytes.length !== 32) return false;

  const incomingDigest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", textEncoder.encode(providedKey))
  );
  if (incomingDigest.length !== expectedBytes.length) return false;

  let diff = 0;
  for (let i = 0; i < incomingDigest.length; i++) {
    diff |= incomingDigest[i] ^ expectedBytes[i];
  }
  return diff === 0;
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", textEncoder.encode(input)));
  return bytesToHex(digest);
}

export function sanitizeTelemetryRecord(
  rawObj: Record<string, unknown>,
  nowUnixSec: number
): { ok: true; record: SanitizedTelemetryRecord } | { ok: false; reason: string } {
  const rawTsVal = rawObj.ts !== undefined ? rawObj.ts : rawObj.timestamp;
  const rawTsNum = toFiniteNumber(rawTsVal);
  if (rawTsNum === null) {
    return { ok: false, reason: "Missing or non-numeric timestamp" };
  }

  // Normalize milliseconds (>= 1e12) to Unix seconds; accept any valid integer second as-is
  const ts = rawTsNum >= 1e12 ? Math.floor(rawTsNum / 1000) : rawTsNum;
  if (
    !Number.isInteger(ts) ||
    ts < MIN_VALID_UNIX_SECONDS ||
    ts > nowUnixSec + MAX_FUTURE_DRIFT_SECONDS
  ) {
    return { ok: false, reason: "Timestamp out of valid range" };
  }

  const record: SanitizedTelemetryRecord = { timestamp: ts };

  const temp = toFiniteNumber(rawObj.temperature);
  if (temp !== null && temp >= 5.0 && temp <= 48.0) {
    record.temperature = roundTo(temp, 2);
  }

  const hum = toFiniteNumber(rawObj.humidity);
  if (hum !== null) {
    if (hum >= 15.0 && hum <= 100.0) {
      record.humidity = roundTo(hum, 2);
    } else if (hum > 100.0 && hum <= 102.0) {
      record.humidity = 100.0;
    }
  }

  const press = toFiniteNumber(rawObj.pressure);
  if (press !== null && press >= 900.0 && press <= 1040.0) {
    record.pressure = roundTo(press, 2);
  }

  const dew = toFiniteNumber(rawObj.dew);
  if (dew !== null && dew >= -5.0 && dew <= 45.0) {
    let td = roundTo(dew, 2);
    if (record.temperature !== undefined && td > record.temperature) {
      td = record.temperature;
    }
    record.dew = td;
  } else if (record.temperature !== undefined && record.humidity !== undefined) {
    record.dew = computeDewPoint(record.temperature, record.humidity);
  }

  const rainfall = toFiniteNumber(rawObj.rainfall);
  if (rainfall !== null && rainfall >= 0 && rainfall <= 500) {
    record.rainfall = roundTo(rainfall, 4);
  }

  const rainrate = toFiniteNumber(rawObj.rainrate);
  if (rainrate !== null && rainrate >= 0 && rainrate <= 500) {
    record.rainrate = roundTo(rainrate, 3);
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
    record.volt = roundTo(volt, 3);
  }

  const lux = toFiniteNumber(rawObj.lux);
  if (lux !== null && lux >= 0 && lux <= 200_000) {
    record.lux = roundTo(lux, 1);
  }

  const soilTemp = toFiniteNumber(rawObj.soil_temp);
  if (soilTemp !== null && soilTemp >= 0 && soilTemp <= 70) {
    record.soil_temp = roundTo(soilTemp, 2);
  }

  const wsRaw = rawObj.wind_speed !== undefined ? rawObj.wind_speed : rawObj.windSpeed;
  const windSpeed = toFiniteNumber(wsRaw);
  if (windSpeed !== null && windSpeed >= 0 && windSpeed <= 100) {
    record.wind_speed = roundTo(windSpeed, 2);
  }

  const wdRaw = rawObj.wind_dir !== undefined ? rawObj.wind_dir : rawObj.windDirection;
  const windDir = toFiniteNumber(wdRaw);
  if (windDir !== null && windDir >= 0 && windDir <= 360) {
    record.wind_dir = roundTo(windDir, 1);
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
    return { ok: false, reason: "No valid sensor metrics in record" };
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

function normalizePemPrivateKey(rawPem: string): string {
  let key = rawPem.trim();
  if (
    (key.startsWith('"') && key.endsWith('"')) ||
    (key.startsWith("'") && key.endsWith("'"))
  ) {
    key = key.slice(1, -1);
  }
  key = key
    .replace(/\\"/g, "")
    .replace(/^["']+|["']+$/g, "")
    .replace(/\\r\\n/g, "\n")
    .replace(/\\n/g, "\n")
    .replace(/\r\n/g, "\n")
    .trim();

  const beginMatch = key.match(/-----BEGIN [A-Z0-9 ]+-----/);
  const endMatch = key.match(/-----END [A-Z0-9 ]+-----/);
  if (
    beginMatch &&
    endMatch &&
    beginMatch.index !== undefined &&
    endMatch.index !== undefined &&
    endMatch.index > beginMatch.index
  ) {
    key = key.slice(beginMatch.index, endMatch.index + endMatch[0].length);
  }
  return key;
}

function pemToPkcs8Bytes(pem: string): Uint8Array {
  const b64 = pem
    .replace(/-----BEGIN [A-Z0-9 ]+-----/g, "")
    .replace(/-----END [A-Z0-9 ]+-----/g, "")
    .replace(/\s+/g, "");

  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlEncodeJson(obj: Record<string, unknown>): string {
  return base64UrlEncodeBytes(textEncoder.encode(JSON.stringify(obj)));
}

async function getSigningKey(rawPem: string): Promise<CryptoKey> {
  if (cachedPemRaw === rawPem && cachedSigningKey) {
    return cachedSigningKey;
  }

  const normalized = normalizePemPrivateKey(rawPem);
  const derBytes = pemToPkcs8Bytes(normalized);
  const key = await crypto.subtle.importKey(
    "pkcs8",
    derBytes,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );

  cachedPemRaw = rawPem;
  cachedSigningKey = key;
  return key;
}

async function getGoogleAccessToken(env: Env): Promise<string> {
  const clientEmail = env.FIREBASE_CLIENT_EMAIL?.trim();
  const privateKey = env.FIREBASE_PRIVATE_KEY;
  if (!clientEmail || !privateKey) {
    throw new Error("Missing FIREBASE_CLIENT_EMAIL or FIREBASE_PRIVATE_KEY");
  }

  const nowMs = Date.now();
  if (
    cachedOAuth &&
    cachedOAuth.clientEmail === clientEmail &&
    cachedOAuth.expiresAtMs - nowMs > OAUTH_TOKEN_REFRESH_BUFFER_MS
  ) {
    return cachedOAuth.accessToken;
  }

  const signingKey = await getSigningKey(privateKey);
  const iat = Math.floor(nowMs / 1000);
  const exp = iat + 3600;

  const headerB64 = base64UrlEncodeJson({ alg: "RS256", typ: "JWT" });
  const claimB64 = base64UrlEncodeJson({
    iss: clientEmail,
    scope: GOOGLE_OAUTH_SCOPE,
    aud: GOOGLE_TOKEN_URI,
    iat,
    exp,
  });
  const unsignedJwt = `${headerB64}.${claimB64}`;

  const signatureBuffer = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    signingKey,
    textEncoder.encode(unsignedJwt)
  );
  const assertion = `${unsignedJwt}.${base64UrlEncodeBytes(new Uint8Array(signatureBuffer))}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OAUTH_TIMEOUT_MS);

  try {
    const res = await fetch(GOOGLE_TOKEN_URI, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${encodeURIComponent(assertion)}`,
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`OAuth2 token exchange HTTP ${res.status}: ${errText.slice(0, 120)}`);
    }

    const tokenJson = (await res.json()) as {
      access_token?: string;
      expires_in?: number;
    };

    if (!tokenJson.access_token) {
      throw new Error("OAuth2 response missing access_token");
    }

    const expiresInSec = Math.max(60, Number(tokenJson.expires_in ?? 3600));
    cachedOAuth = {
      clientEmail,
      accessToken: tokenJson.access_token,
      expiresAtMs: nowMs + expiresInSec * 1000,
    };
    return cachedOAuth.accessToken;
  } finally {
    clearTimeout(timer);
  }
}

function firestoreDocUrl(projectId: string, collection: string, docId: string): string {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/${encodeURIComponent(collection)}/${encodeURIComponent(docId)}`;
}

async function fetchStoredDeviceKeyFromFirestore(
  projectId: string,
  accessToken: string,
  stationId: string
): Promise<StoredDeviceKeyEntry | null> {
  const nowMs = Date.now();
  const cached = deviceKeyCache.get(stationId);
  if (cached && nowMs < cached.expiresAtMs) {
    return cached.doc;
  }

  const url = firestoreDocUrl(projectId, "private_device_keys", stationId);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FIRESTORE_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
      signal: controller.signal,
    });

    if (res.status === 404) {
      deviceKeyCache.set(stationId, {
        doc: null,
        expiresAtMs: nowMs + KEY_NEGATIVE_CACHE_TTL_MS,
      });
      return null;
    }

    if (res.status === 401) {
      cachedOAuth = null;
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Firestore GET key HTTP ${res.status}: ${errText.slice(0, 120)}`);
    }

    const docJson = (await res.json()) as FirestoreDocumentResponse;
    const keyHash = docJson.fields?.keyHash?.stringValue?.trim();
    if (!keyHash) {
      deviceKeyCache.set(stationId, {
        doc: null,
        expiresAtMs: nowMs + KEY_NEGATIVE_CACHE_TTL_MS,
      });
      return null;
    }

    const enabled = docJson.fields?.enabled?.booleanValue !== false;
    const entry: StoredDeviceKeyEntry = { keyHash, enabled };
    deviceKeyCache.set(stationId, {
      doc: entry,
      expiresAtMs: nowMs + KEY_CACHE_TTL_MS,
    });
    return entry;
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
  fwVersion: string | null
): Promise<void> {
  const nowMs = Date.now();
  const isoNow = new Date(nowMs).toISOString();
  const tasks: Promise<void>[] = [];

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
      cachedOAuth = null;
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`RTDB PATCH HTTP ${res.status}: ${errText.slice(0, 150)}`);
    }
  } finally {
    clearTimeout(timer);
  }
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

const INGEST_PATHS = new Set(["/", "/api/ingest/telemetry"]);

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const pathname = new URL(request.url).pathname.replace(/\/+$/, "") || "/";

    if (pathname === "/health" && request.method === "GET") {
      return jsonResponse({ ok: true, service: "meteo-sense-ingest" }, 200);
    }

    if (!INGEST_PATHS.has(pathname)) {
      return jsonResponse({ ok: false, error: "Not found" }, 404);
    }

    if (request.method !== "POST") {
      return jsonResponse({ ok: false, error: "Method not allowed" }, 405, {
        Allow: "POST",
      });
    }

    const projectId = env.FIREBASE_PROJECT_ID?.trim();
    const dbUrl = env.FIREBASE_DB_URL?.trim();
    if (!projectId || !dbUrl) {
      return jsonResponse({ ok: false, error: "Worker Firebase config incomplete" }, 503);
    }

    const apiKey = extractApiKey(request);
    if (!apiKey) {
      return jsonResponse({ ok: false, error: "Missing API key header" }, 401);
    }

    const bodyRead = await readBoundedBodyText(request);
    if (!bodyRead.ok) {
      return jsonResponse({ ok: false, error: bodyRead.error }, bodyRead.status);
    }

    let parsedBody: unknown;
    try {
      parsedBody = JSON.parse(bodyRead.text);
    } catch {
      return jsonResponse({ ok: false, error: "Invalid JSON payload" }, 400);
    }

    if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
      return jsonResponse({ ok: false, error: "Payload must be a JSON object" }, 400);
    }

    const bodyObj = parsedBody as Record<string, unknown>;
    const rawRecordsInput = Array.isArray(bodyObj.records) ? bodyObj.records : [bodyObj];

    if (rawRecordsInput.length === 0 || rawRecordsInput.length > MAX_BATCH_SIZE) {
      return jsonResponse(
        { ok: false, error: `Batch size must be between 1 and ${MAX_BATCH_SIZE}` },
        400
      );
    }

    const firstRecObj =
      rawRecordsInput[0] && typeof rawRecordsInput[0] === "object" && !Array.isArray(rawRecordsInput[0])
        ? (rawRecordsInput[0] as Record<string, unknown>)
        : null;

    const topStationId = readStringField(bodyObj, "stationId", "deviceId");
    const fwVersion = readStringField(bodyObj, "fwVersion");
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
      return jsonResponse({ ok: false, error: "Invalid stationId" }, 400);
    }

    if (REANALYSIS_BLOCKED_IDS.has(stationId.toLowerCase())) {
      return jsonResponse({ ok: false, error: "Station ID is reserved" }, 403);
    }

    if (keyEmbeddedStationId && keyEmbeddedStationId !== stationId) {
      return jsonResponse({ ok: false, error: "API key does not match stationId" }, 403);
    }

    let accessToken: string;
    try {
      accessToken = await getGoogleAccessToken(env);
    } catch (err) {
      const safeErr = err instanceof Error ? redactSecrets(err.message) : "OAuth error";
      console.error(JSON.stringify({ level: "error", event: "oauth_failed", error: safeErr }));
      return jsonResponse({ ok: false, error: "Server auth configuration error" }, 503);
    }

    let storedKey: StoredDeviceKeyEntry | null;
    try {
      storedKey = await fetchStoredDeviceKeyFromFirestore(projectId, accessToken, stationId);
    } catch (err) {
      const safeErr = err instanceof Error ? redactSecrets(err.message) : "Key lookup failed";
      console.error(
        JSON.stringify({ level: "error", event: "key_lookup_failed", stationId, error: safeErr })
      );
      return jsonResponse({ ok: false, error: "Failed to verify device key" }, 502);
    }

    if (!storedKey) {
      return jsonResponse({ ok: false, error: "Device key not found" }, 401);
    }

    if (!storedKey.enabled) {
      return jsonResponse({ ok: false, error: "Device key revoked" }, 403);
    }

    const isKeyValid = await constantTimeKeyMatchesSha256Hex(apiKey, storedKey.keyHash);
    if (!isKeyValid) {
      return jsonResponse({ ok: false, error: "Invalid API key" }, 401);
    }

    const nowUnixSec = Math.floor(Date.now() / 1000);
    const validRecords: SanitizedTelemetryRecord[] = [];

    for (let i = 0; i < rawRecordsInput.length; i++) {
      const item = rawRecordsInput[i];
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const recObj = item as Record<string, unknown>;

      // Prevent cross-station injection inside a batch
      const perRecStationId = readStringField(recObj, "stationId", "deviceId");
      if (perRecStationId && perRecStationId !== stationId) {
        continue;
      }

      const sanitized = sanitizeTelemetryRecord(recObj, nowUnixSec);
      if (sanitized.ok) {
        validRecords.push(sanitized.record);
      }
    }

    if (validRecords.length === 0) {
      return jsonResponse({ ok: false, error: "No valid telemetry records" }, 422);
    }

    const { patch, savedCount, newest } = buildRtdbMultiPathPatch(stationId, validRecords, nowUnixSec);

    try {
      await patchFirebaseRtdb(dbUrl, accessToken, patch);
    } catch (err) {
      const safeErr = err instanceof Error ? redactSecrets(err.message) : "Upstream write failed";
      console.error(
        JSON.stringify({
          level: "error",
          event: "ingest_write_failed",
          stationId,
          records: savedCount,
          error: safeErr,
        })
      );
      return jsonResponse({ ok: false, error: "Failed to persist telemetry" }, 502);
    }

    // Non-blocking background update of lastUsedAt (10m throttle) & device_runtime_status (5m throttle)
    ctx.waitUntil(
      updateFirestoreMetadataThrottled(projectId, accessToken, stationId, newest, fwVersion)
    );

    return jsonResponse({ ok: true, saved: savedCount }, 200);
  },
};
