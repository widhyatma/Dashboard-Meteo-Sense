// lib/server/deviceIngestAuth.ts
// Per-device ingest key authentication (Option B: 1 unique key per physical station ID)
// backed by Firestore server-only collection `private_device_keys/{deviceId}` with 5-min in-memory cache.

import crypto from "node:crypto";
import { NextResponse } from "next/server";
import {
  getAdminFirestore,
  isFirebaseAdminConfigError,
  redactPemSecrets,
} from "@/lib/firebaseAdmin";
import { isReanalysisNode } from "@/lib/nodeRole";

const DEVICE_KEYS_COLLECTION = "private_device_keys";
const KEY_CACHE_TTL_MS = 5 * 60 * 1000;
const LAST_USED_TOUCH_INTERVAL_MS = 10 * 60 * 1000;
const VALID_DEVICE_ID_REGEX = /^[a-zA-Z0-9_-]{2,64}$/;

export interface StoredDeviceKeyDoc {
  deviceId: string;
  keyPrefix: string;
  keyHash: string;
  enabled: boolean;
  createdAt: string;
  rotatedAt: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
  updatedBy: string;
}

export interface DeviceKeyPublicMeta {
  deviceId: string;
  configured: boolean;
  enabled: boolean;
  keyPrefix: string | null;
  createdAt: string | null;
  rotatedAt: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
  updatedBy: string | null;
}

interface KeyCacheEntry {
  doc: StoredDeviceKeyDoc | null;
  fetchedAtMs: number;
}

const keyCache = new Map<string, KeyCacheEntry>();
const lastTouchMap = new Map<string, number>();

function assertServerSide(): void {
  if (typeof window !== "undefined") {
    throw new Error("lib/server/deviceIngestAuth hanya boleh dijalankan di server.");
  }
}

export function normalizeStationId(raw: string): string {
  return raw.trim();
}

export function validatePhysicalStationId(raw: string): { ok: true; deviceId: string } | { ok: false; error: string } {
  const deviceId = normalizeStationId(raw);
  if (!deviceId || !VALID_DEVICE_ID_REGEX.test(deviceId)) {
    return {
      ok: false,
      error: "Format ID perangkat tidak valid (gunakan huruf, angka, '-', atau '_', 2–64 karakter).",
    };
  }
  if (isReanalysisNode(deviceId)) {
    return {
      ok: false,
      error: "Node reanalisis (id-11) tidak diizinkan menerima telemetri ingest perangkat IoT.",
    };
  }
  return { ok: true, deviceId };
}

export function hashDeviceKey(plainKey: string): string {
  return crypto.createHash("sha256").update(plainKey, "utf8").digest("hex");
}

function timingSafeHexEqual(hexA: string, hexB: string): boolean {
  if (!hexA || !hexB || hexA.length !== hexB.length) return false;
  try {
    const bufA = Buffer.from(hexA, "hex");
    const bufB = Buffer.from(hexB, "hex");
    if (bufA.length !== bufB.length || bufA.length === 0) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
}

/**
 * Generates a unique per-station ingest key: `ms.<deviceId>.<32-char base64url>`
 * Embedding `<deviceId>` allows O(1) Firestore lookup without scanning the collection.
 */
export function generatePlainDeviceKey(deviceId: string): {
  plainKey: string;
  keyPrefix: string;
  keyHash: string;
} {
  const secretPart = crypto.randomBytes(24).toString("base64url");
  const plainKey = `ms.${deviceId}.${secretPart}`;
  const keyPrefix = `ms.${deviceId}.${secretPart.slice(0, 6)}...`;
  const keyHash = hashDeviceKey(plainKey);
  return { plainKey, keyPrefix, keyHash };
}

export function parseDeviceIdFromKey(plainKey: string): string | null {
  if (!plainKey.startsWith("ms.")) return null;
  const parts = plainKey.split(".");
  if (parts.length !== 3) return null;
  const candidate = parts[1]?.trim();
  if (!candidate || !VALID_DEVICE_ID_REGEX.test(candidate)) return null;
  return candidate;
}

export function extractRawDeviceKey(request: Request): string | null {
  const headerKey = request.headers.get("x-device-key");
  if (headerKey && headerKey.trim()) return headerKey.trim();

  const authHeader = request.headers.get("authorization");
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice("Bearer ".length).trim();
    if (token) return token;
  }
  return null;
}

export function invalidateDeviceKeyCache(deviceId: string): void {
  keyCache.delete(normalizeStationId(deviceId));
}

async function fetchStoredDeviceKey(deviceId: string): Promise<StoredDeviceKeyDoc | null> {
  const key = normalizeStationId(deviceId);
  const now = Date.now();
  const cached = keyCache.get(key);
  if (cached && now - cached.fetchedAtMs < KEY_CACHE_TTL_MS) {
    return cached.doc;
  }

  const snap = await getAdminFirestore().collection(DEVICE_KEYS_COLLECTION).doc(key).get();
  if (!snap.exists) {
    keyCache.set(key, { doc: null, fetchedAtMs: now });
    return null;
  }

  const data = snap.data() as Partial<StoredDeviceKeyDoc> | undefined;
  if (!data || typeof data.keyHash !== "string") {
    keyCache.set(key, { doc: null, fetchedAtMs: now });
    return null;
  }

  const parsed: StoredDeviceKeyDoc = {
    deviceId: key,
    keyPrefix: typeof data.keyPrefix === "string" ? data.keyPrefix : `ms.${key}.***`,
    keyHash: data.keyHash,
    enabled: data.enabled !== false,
    createdAt: typeof data.createdAt === "string" ? data.createdAt : new Date().toISOString(),
    rotatedAt: typeof data.rotatedAt === "string" ? data.rotatedAt : null,
    revokedAt: typeof data.revokedAt === "string" ? data.revokedAt : null,
    lastUsedAt: typeof data.lastUsedAt === "string" ? data.lastUsedAt : null,
    updatedBy: typeof data.updatedBy === "string" ? data.updatedBy : "system",
  };
  keyCache.set(key, { doc: parsed, fetchedAtMs: now });
  return parsed;
}

export type VerifyDeviceKeyResult =
  | { ok: true; deviceId: string; keyPrefix: string }
  | { ok: false; response: NextResponse };

export async function verifyDeviceIngestKey(
  request: Request,
  explicitDeviceId?: string
): Promise<VerifyDeviceKeyResult> {
  assertServerSide();

  const rawKey = extractRawDeviceKey(request);
  if (!rawKey) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: "Header X-Device-Key diperlukan." },
        { status: 401 }
      ),
    };
  }

  const headerDeviceId = request.headers.get("x-device-id")?.trim();
  const keyEmbeddedId = parseDeviceIdFromKey(rawKey);
  const targetDeviceId = keyEmbeddedId || explicitDeviceId?.trim() || headerDeviceId || "";

  const validated = validatePhysicalStationId(targetDeviceId);
  if (!validated.ok) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: validated.error },
        { status: isReanalysisNode(targetDeviceId) ? 403 : 400 }
      ),
    };
  }

  // Option B: 1 unique key per station — reject cross-station writes immediately
  if (explicitDeviceId && normalizeStationId(explicitDeviceId) !== validated.deviceId) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          ok: false,
          error: `Device key ini hanya berlaku untuk stasiun '${validated.deviceId}', bukan '${explicitDeviceId}'.`,
        },
        { status: 403 }
      ),
    };
  }

  let stored: StoredDeviceKeyDoc | null;
  try {
    stored = await fetchStoredDeviceKey(validated.deviceId);
  } catch (err) {
    if (isFirebaseAdminConfigError(err)) {
      return {
        ok: false,
        response: NextResponse.json(
          { ok: false, error: "Konfigurasi Firebase Admin server belum lengkap." },
          { status: 503 }
        ),
      };
    }
    const safeMsg = err instanceof Error ? redactPemSecrets(err.message) : "Gagal memeriksa kredensial perangkat.";
    console.error("[deviceIngestAuth] Firestore lookup error:", safeMsg);
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: "Gagal memverifikasi kunci perangkat di server." },
        { status: 500 }
      ),
    };
  }

  if (!stored) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: "Kunci perangkat tidak ditemukan atau belum diterbitkan." },
        { status: 401 }
      ),
    };
  }

  if (!stored.enabled) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: "Kunci perangkat telah dicabut/dinonaktifkan." },
        { status: 403 }
      ),
    };
  }

  const incomingHash = hashDeviceKey(rawKey);
  if (!timingSafeHexEqual(incomingHash, stored.keyHash)) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: "Kunci perangkat tidak valid." },
        { status: 401 }
      ),
    };
  }

  return {
    ok: true,
    deviceId: stored.deviceId,
    keyPrefix: stored.keyPrefix,
  };
}

/**
 * Throttled update of `lastUsedAt` in Firestore (max once per 10 minutes per warm instance).
 */
export async function touchDeviceKeyLastUsed(deviceId: string): Promise<void> {
  const key = normalizeStationId(deviceId);
  const now = Date.now();
  const prev = lastTouchMap.get(key) ?? 0;
  if (now - prev < LAST_USED_TOUCH_INTERVAL_MS) return;

  lastTouchMap.set(key, now);
  try {
    const isoNow = new Date(now).toISOString();
    await getAdminFirestore()
      .collection(DEVICE_KEYS_COLLECTION)
      .doc(key)
      .set({ lastUsedAt: isoNow }, { merge: true });
    const cached = keyCache.get(key);
    if (cached?.doc) {
      cached.doc.lastUsedAt = isoNow;
    }
  } catch (err) {
    console.warn("[deviceIngestAuth] Non-fatal lastUsedAt update failed:", err instanceof Error ? err.message : err);
  }
}

export async function getDeviceIngestKeyMetadata(deviceId: string): Promise<DeviceKeyPublicMeta> {
  assertServerSide();
  const key = normalizeStationId(deviceId);
  const snap = await getAdminFirestore().collection(DEVICE_KEYS_COLLECTION).doc(key).get();

  if (!snap.exists) {
    return {
      deviceId: key,
      configured: false,
      enabled: false,
      keyPrefix: null,
      createdAt: null,
      rotatedAt: null,
      revokedAt: null,
      lastUsedAt: null,
      updatedBy: null,
    };
  }

  const data = snap.data() as Partial<StoredDeviceKeyDoc>;
  return {
    deviceId: key,
    configured: true,
    enabled: data.enabled !== false,
    keyPrefix: typeof data.keyPrefix === "string" ? data.keyPrefix : null,
    createdAt: typeof data.createdAt === "string" ? data.createdAt : null,
    rotatedAt: typeof data.rotatedAt === "string" ? data.rotatedAt : null,
    revokedAt: typeof data.revokedAt === "string" ? data.revokedAt : null,
    lastUsedAt: typeof data.lastUsedAt === "string" ? data.lastUsedAt : null,
    updatedBy: typeof data.updatedBy === "string" ? data.updatedBy : null,
  };
}

export async function issueOrRotateDeviceKey(
  deviceId: string,
  adminEmail: string
): Promise<{ plainKey: string; meta: DeviceKeyPublicMeta }> {
  assertServerSide();
  const key = normalizeStationId(deviceId);
  const ref = getAdminFirestore().collection(DEVICE_KEYS_COLLECTION).doc(key);
  const existing = await ref.get();
  const nowIso = new Date().toISOString();
  const { plainKey, keyPrefix, keyHash } = generatePlainDeviceKey(key);

  const prevCreatedAt =
    existing.exists && typeof existing.data()?.createdAt === "string"
      ? (existing.data()?.createdAt as string)
      : nowIso;

  const docData: StoredDeviceKeyDoc = {
    deviceId: key,
    keyPrefix,
    keyHash,
    enabled: true,
    createdAt: prevCreatedAt,
    rotatedAt: existing.exists ? nowIso : null,
    revokedAt: null,
    lastUsedAt:
      existing.exists && typeof existing.data()?.lastUsedAt === "string"
        ? (existing.data()?.lastUsedAt as string)
        : null,
    updatedBy: adminEmail || "admin",
  };

  await ref.set(docData, { merge: false });
  invalidateDeviceKeyCache(key);

  return {
    plainKey,
    meta: {
      deviceId: key,
      configured: true,
      enabled: true,
      keyPrefix,
      createdAt: docData.createdAt,
      rotatedAt: docData.rotatedAt,
      revokedAt: null,
      lastUsedAt: docData.lastUsedAt,
      updatedBy: docData.updatedBy,
    },
  };
}

export async function revokeDeviceKey(
  deviceId: string,
  adminEmail: string
): Promise<DeviceKeyPublicMeta> {
  assertServerSide();
  const key = normalizeStationId(deviceId);
  const ref = getAdminFirestore().collection(DEVICE_KEYS_COLLECTION).doc(key);
  const existing = await ref.get();
  const nowIso = new Date().toISOString();

  if (existing.exists) {
    await ref.set(
      {
        enabled: false,
        revokedAt: nowIso,
        updatedBy: adminEmail || "admin",
      },
      { merge: true }
    );
  }

  invalidateDeviceKeyCache(key);
  return getDeviceIngestKeyMetadata(key);
}
