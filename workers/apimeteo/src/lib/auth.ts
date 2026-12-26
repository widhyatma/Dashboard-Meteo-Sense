// workers/apimeteo/src/lib/auth.ts
// Zero-dependency Web Crypto authentication:
// 1. Constant-time SHA-256 key verification (Firestore `private_device_keys/{stationId}` managed via
//    `/dashboard/perangkat` with 5-min isolate cache, plus optional `STATION_API_KEYS` emergency override).
// 2. Google OAuth2 Service Account RS256 JWT signing via `crypto.subtle` with isolate-level
//    caching of `CryptoKey` and access token (refreshed only when < 5 min remaining).

import type { Env } from "../types";

const GOOGLE_TOKEN_URI = "https://oauth2.googleapis.com/token";
const GOOGLE_OAUTH_SCOPE =
  "https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/userinfo.email";

const OAUTH_TOKEN_REFRESH_BUFFER_MS = 5 * 60 * 1000;
const OAUTH_TIMEOUT_MS = 6_000;
const FIRESTORE_TIMEOUT_MS = 6_000;
const KEY_CACHE_TTL_MS = 5 * 60 * 1000;
const KEY_NEGATIVE_CACHE_TTL_MS = 60 * 1000;

export const VALID_STATION_ID_REGEX = /^[a-zA-Z0-9_-]{2,32}$/;
export const REANALYSIS_BLOCKED_IDS = new Set(["id-11"]);

const textEncoder = new TextEncoder();

interface StoredDeviceKeyEntry {
  keyHash: string;
  enabled: boolean;
}

interface DeviceKeyCacheEntry {
  doc: StoredDeviceKeyEntry | null;
  expiresAtMs: number;
}

interface FirestoreDocumentResponse {
  fields?: Record<string, { stringValue?: string; booleanValue?: boolean }>;
}

// Isolate-level caches (resolved immutable/primitive values only — never cross-request I/O promises)
let cachedPemRaw: string | null = null;
let cachedSigningKey: CryptoKey | null = null;

let cachedOAuth: {
  clientEmail: string;
  accessToken: string;
  expiresAtMs: number;
} | null = null;

let cachedStationKeysRaw: string | null = null;
let cachedStationKeysMap: Record<string, string> | null = null;

const deviceKeyCache = new Map<string, DeviceKeyCacheEntry>();

export function invalidateOAuthCache(): void {
  cachedOAuth = null;
}

export function extractApiKey(request: Request): string | null {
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

export function parseDeviceIdFromPrefixedKey(apiKey: string): string | null {
  if (!apiKey.startsWith("ms.")) return null;
  const parts = apiKey.split(".");
  if (parts.length !== 3) return null;
  const candidate = parts[1]?.trim() ?? "";
  return VALID_STATION_ID_REGEX.test(candidate) ? candidate : null;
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

export async function sha256Hex(input: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", textEncoder.encode(input)));
  return bytesToHex(digest);
}

/**
 * Constant-time equality between two plaintext strings via SHA-256 digests (32-byte XOR).
 */
export async function constantTimeKeyEquals(
  providedKey: string,
  expectedKey: string
): Promise<boolean> {
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest("SHA-256", textEncoder.encode(providedKey)),
    crypto.subtle.digest("SHA-256", textEncoder.encode(expectedKey)),
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  if (bytesA.length !== bytesB.length || bytesA.length === 0) return false;

  let diff = 0;
  for (let i = 0; i < bytesA.length; i++) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
}

/**
 * Constant-time verification of plaintext API key against stored SHA-256 hex digest.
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

function getOptionalStationApiKeysMap(rawSecret: string | undefined): Record<string, string> | null {
  if (!rawSecret || !rawSecret.trim()) return null;
  if (cachedStationKeysRaw === rawSecret && cachedStationKeysMap) {
    return cachedStationKeysMap;
  }

  try {
    const parsed: unknown = JSON.parse(rawSecret);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const map: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "string" && v.trim().length > 0) {
        map[k.trim()] = v.trim();
      }
    }
    cachedStationKeysRaw = rawSecret;
    cachedStationKeysMap = map;
    return map;
  } catch {
    return null;
  }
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

export async function getGoogleAccessToken(env: Env): Promise<string> {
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

export function firestoreDocUrl(projectId: string, collection: string, docId: string): string {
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

export type VerifyStationKeyResult =
  | { ok: true; source: "firestore" | "secret_override" }
  | { ok: false; status: number; reason: string };

/**
 * Verifies a station API key:
 * 1. Primary (website-managed): Firestore `private_device_keys/{stationId}` with 5-min isolate cache.
 * 2. Optional emergency override: `STATION_API_KEYS` secret JSON (only if explicitly configured and station exists there).
 */
export async function verifyStationApiKey(
  env: Env,
  accessToken: string,
  stationId: string,
  providedKey: string
): Promise<VerifyStationKeyResult> {
  // Primary: Firestore private_device_keys/{stationId} controlled from /dashboard/perangkat
  const projectId = env.FIREBASE_PROJECT_ID?.trim();
  if (projectId) {
    const stored = await fetchStoredDeviceKeyFromFirestore(projectId, accessToken, stationId);
    if (stored) {
      if (!stored.enabled) {
        return { ok: false, status: 401, reason: "Device key has been revoked" };
      }
      const matches = await constantTimeKeyMatchesSha256Hex(providedKey, stored.keyHash);
      if (matches) {
        return { ok: true, source: "firestore" };
      }
      // If station exists in Firestore with a different active key, reject unless emergency override matches
    }
  }

  // Optional emergency override via STATION_API_KEYS secret JSON
  const overrideMap = getOptionalStationApiKeysMap(env.STATION_API_KEYS);
  if (overrideMap && overrideMap[stationId]) {
    const matches = await constantTimeKeyEquals(providedKey, overrideMap[stationId]);
    if (matches) {
      return { ok: true, source: "secret_override" };
    }
  }

  return { ok: false, status: 401, reason: "Invalid or unauthorized API key" };
}
