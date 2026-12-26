// app/api/ingest/telemetry/route.ts
// @deprecated Fallback sementara selama migrasi ke Cloudflare Worker (`workers/ingest/src/index.ts`).
// Jangan dihapus sebelum Cloudflare Worker teruji penuh di perangkat produksi.
// Vercel Ingest Gateway for Meteo Sense ESP32 sensors & LoRa gateways.
// Verifies per-station X-Device-Key (Option B), applies tropical physical validation,
// writes atomically to RTDB /auto_weather_stat/{deviceId}/data via OAuth2 REST PATCH,
// and updates Firestore device_runtime_status/{deviceId} (throttled >= 5 min).

import { after, NextResponse } from "next/server";
import { metric } from "@vercel/functions";
import {
  getAdminFirestore,
  getAdminOAuthAccessToken,
  getAdminRtdbBaseUrl,
  isFirebaseAdminConfigError,
  redactPemSecrets,
} from "@/lib/firebaseAdmin";
import {
  touchDeviceKeyLastUsed,
  verifyDeviceIngestKey,
} from "@/lib/server/deviceIngestAuth";
import {
  MAX_INGEST_BATCH_SIZE,
  sanitizeTelemetryRecord,
  telemetryIngestRequestSchema,
  type RawTelemetryRecord,
  type SanitizedRtdbTelemetryRecord,
} from "@/lib/server/deviceIngestSchema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const RUNTIME_STATUS_COLLECTION = "device_runtime_status";
const RUNTIME_STATUS_THROTTLE_MS = 5 * 60 * 1000;
const RTDB_WRITE_TIMEOUT_MS = 10_000;

const lastRuntimeStatusWriteMap = new Map<string, number>();

async function writeBatchToRtdbRest(
  deviceId: string,
  entries: Record<string, SanitizedRtdbTelemetryRecord>
): Promise<void> {
  const baseUrl = getAdminRtdbBaseUrl().replace(/\/+$/, "");
  const accessToken = await getAdminOAuthAccessToken();
  const targetUrl = `${baseUrl}/auto_weather_stat/${encodeURIComponent(deviceId)}/data.json`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RTDB_WRITE_TIMEOUT_MS);

  try {
    const res = await fetch(targetUrl, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(entries),
      signal: controller.signal,
      cache: "no-store",
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`RTDB REST PATCH HTTP ${res.status}: ${errText.slice(0, 200)}`);
    }
  } finally {
    clearTimeout(timer);
  }
}

async function updateDeviceRuntimeStatusThrottled(
  deviceId: string,
  latestRecord: SanitizedRtdbTelemetryRecord,
  fwVersion?: string
): Promise<void> {
  const now = Date.now();
  const prev = lastRuntimeStatusWriteMap.get(deviceId) ?? 0;
  if (now - prev < RUNTIME_STATUS_THROTTLE_MS) return;

  lastRuntimeStatusWriteMap.set(deviceId, now);
  try {
    const docPayload: Record<string, unknown> = {
      deviceId,
      lastTimestamp: latestRecord.timestamp,
      lastSeenAt: new Date(now).toISOString(),
      ingestMode: "vercel_gateway",
      lastTemp: latestRecord.temperature ?? null,
      lastHumidity: latestRecord.humidity ?? null,
      lastPressure: latestRecord.pressure ?? null,
      lastDew: latestRecord.dew ?? null,
      lastRainfall: latestRecord.rainfall ?? null,
      lastRainrate: latestRecord.rainrate ?? null,
      lastVolt: latestRecord.volt ?? null,
    };
    if (fwVersion) {
      docPayload.fwVersion = fwVersion;
    }

    await getAdminFirestore()
      .collection(RUNTIME_STATUS_COLLECTION)
      .doc(deviceId)
      .set(docPayload, { merge: true });
  } catch (err) {
    console.warn(
      "[api/ingest/telemetry] Non-fatal runtime status update failed:",
      err instanceof Error ? redactPemSecrets(err.message) : err
    );
  }
}

export async function POST(request: Request) {
  const startedAt = performance.now();
  let outcome = "error";

  try {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      outcome = "validation_error";
      return NextResponse.json(
        { ok: false, error: "Payload harus berupa JSON valid." },
        { status: 400 }
      );
    }

    const parsed = telemetryIngestRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      outcome = "validation_error";
      return NextResponse.json(
        {
          ok: false,
          error: `Format payload tidak valid (maks. ${MAX_INGEST_BATCH_SIZE} record per request).`,
          details: parsed.error.issues.slice(0, 5).map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        },
        { status: 400 }
      );
    }

    const bodyData = parsed.data;
    const isBatch = "records" in bodyData;
    const bodyDeviceId = bodyData.deviceId;
    const fwVersion = bodyData.fwVersion;
    const rawRecords: RawTelemetryRecord[] = isBatch ? bodyData.records : [bodyData];

    // Verify per-device API key (Option B: 1 unique key per physical station ID)
    const authResult = await verifyDeviceIngestKey(request, bodyDeviceId);
    if (!authResult.ok) {
      outcome = "auth_error";
      return authResult.response;
    }

    const { deviceId } = authResult;
    const nowUnixSec = Math.floor(Date.now() / 1000);
    const rtdbPatchMap: Record<string, SanitizedRtdbTelemetryRecord> = {};
    const rejected: Array<{ index: number; reason: string }> = [];
    let latestRecord: SanitizedRtdbTelemetryRecord | null = null;

    for (let i = 0; i < rawRecords.length; i++) {
      const rec = rawRecords[i];

      // Option B strict station isolation on per-record deviceId if supplied
      if (rec.deviceId && rec.deviceId.trim() !== deviceId) {
        rejected.push({
          index: i,
          reason: `Record deviceId '${rec.deviceId}' tidak cocok dengan kunci stasiun '${deviceId}'.`,
        });
        continue;
      }

      const sanitized = sanitizeTelemetryRecord(rec, i, nowUnixSec);
      if (!sanitized.ok) {
        rejected.push({ index: sanitized.index, reason: sanitized.reason });
        continue;
      }

      rtdbPatchMap[String(sanitized.timestamp)] = sanitized.payload;
      if (!latestRecord || sanitized.timestamp >= latestRecord.timestamp) {
        latestRecord = sanitized.payload;
      }
    }

    const acceptedKeys = Object.keys(rtdbPatchMap);
    if (acceptedKeys.length === 0 || !latestRecord) {
      outcome = "validation_error";
      return NextResponse.json(
        {
          ok: false,
          error: "Tidak ada record telemetri valid yang lolos pemeriksaan fisis.",
          accepted: 0,
          rejected: rejected.length,
          rejectedDetails: rejected.slice(0, 5),
        },
        { status: 422 }
      );
    }

    await writeBatchToRtdbRest(deviceId, rtdbPatchMap);

    const latestSnapshot = latestRecord;
    after(async () => {
      await Promise.all([
        touchDeviceKeyLastUsed(deviceId),
        updateDeviceRuntimeStatusThrottled(deviceId, latestSnapshot, fwVersion),
      ]);
    });

    outcome = "success";
    metric("telemetry.ingest.batch_size", acceptedKeys.length);

    return NextResponse.json(
      {
        ok: true,
        deviceId,
        accepted: acceptedKeys.length,
        rejected: rejected.length,
        ...(rejected.length > 0 ? { rejectedDetails: rejected.slice(0, 5) } : {}),
        serverTime: nowUnixSec,
      },
      {
        headers: {
          Deprecation: "true",
          "X-Ingest-Fallback": "vercel-nextjs",
        },
      }
    );
  } catch (err) {
    if (isFirebaseAdminConfigError(err)) {
      outcome = "config_error";
      return NextResponse.json(
        { ok: false, error: "Konfigurasi Firebase Admin server belum lengkap." },
        { status: 503 }
      );
    }
    outcome = "rtdb_error";
    const safeMsg =
      err instanceof Error ? redactPemSecrets(err.message) : "Gagal menulis telemetri ke Firebase.";
    console.error("[api/ingest/telemetry] Error:", safeMsg);
    return NextResponse.json(
      { ok: false, error: "Gagal menyimpan telemetri perangkat ke RTDB." },
      { status: 502 }
    );
  } finally {
    metric("telemetry.ingest.requests", 1, { outcome });
    metric("telemetry.ingest.duration_ms", performance.now() - startedAt, { outcome });
  }
}
