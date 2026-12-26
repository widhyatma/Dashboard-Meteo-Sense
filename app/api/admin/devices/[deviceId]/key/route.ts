// app/api/admin/devices/[deviceId]/key/route.ts
// Admin-only management for per-device Vercel Ingest Keys (Option B).
// GET: metadata + runtime status | POST: generate/rotate key (plaintext once) | DELETE: revoke key.

import { NextResponse } from "next/server";
import { metric } from "@vercel/functions";
import {
  getAdminFirestore,
  isFirebaseAdminConfigError,
  redactPemSecrets,
} from "@/lib/firebaseAdmin";
import { requireAdminAuth } from "@/lib/server/requireAdminAuth";
import {
  getDeviceIngestKeyMetadata,
  issueOrRotateDeviceKey,
  revokeDeviceKey,
  validatePhysicalStationId,
} from "@/lib/server/deviceIngestAuth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CANONICAL_INGEST_ENDPOINT = "https://apimeteo.jeris.web.id/api/ingest/telemetry";
const RUNTIME_STATUS_COLLECTION = "device_runtime_status";

interface RouteContext {
  params: Promise<{ deviceId: string }>;
}

async function resolveDeviceId(context: RouteContext): Promise<
  { ok: true; deviceId: string } | { ok: false; response: NextResponse }
> {
  const { deviceId: rawId } = await context.params;
  const decoded = decodeURIComponent(rawId || "").trim();
  const validated = validatePhysicalStationId(decoded);
  if (!validated.ok) {
    return {
      ok: false,
      response: NextResponse.json({ ok: false, error: validated.error }, { status: 400 }),
    };
  }
  return { ok: true, deviceId: validated.deviceId };
}

async function fetchRuntimeStatus(deviceId: string): Promise<Record<string, unknown> | null> {
  try {
    const snap = await getAdminFirestore()
      .collection(RUNTIME_STATUS_COLLECTION)
      .doc(deviceId)
      .get();
    return snap.exists ? (snap.data() as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function GET(request: Request, context: RouteContext) {
  const auth = await requireAdminAuth(request, {
    forbiddenMessage: "Akses ditolak: hanya Administrator yang dapat melihat status Device Key.",
  });
  if (!auth.ok) return auth.response;

  const target = await resolveDeviceId(context);
  if (!target.ok) return target.response;

  try {
    const [keyMeta, runtimeStatus] = await Promise.all([
      getDeviceIngestKeyMetadata(target.deviceId),
      fetchRuntimeStatus(target.deviceId),
    ]);

    return NextResponse.json({
      ok: true,
      endpoint: CANONICAL_INGEST_ENDPOINT,
      key: keyMeta,
      runtimeStatus,
    });
  } catch (err) {
    if (isFirebaseAdminConfigError(err)) {
      return NextResponse.json(
        { ok: false, error: err.message, code: err.code, missingEnvVars: err.missingEnvVars },
        { status: 503 }
      );
    }
    const safeMsg = err instanceof Error ? redactPemSecrets(err.message) : "Gagal memuat metadata kunci.";
    console.error("[api/admin/devices/key] GET error:", safeMsg);
    return NextResponse.json({ ok: false, error: "Gagal memuat status kunci perangkat." }, { status: 500 });
  }
}

export async function POST(request: Request, context: RouteContext) {
  const startedAt = performance.now();
  const auth = await requireAdminAuth(request, {
    forbiddenMessage: "Akses ditolak: hanya Administrator yang dapat menerbitkan atau merotasi Device Key.",
  });
  if (!auth.ok) return auth.response;

  const target = await resolveDeviceId(context);
  if (!target.ok) return target.response;

  let outcome = "error";
  try {
    const { plainKey, meta } = await issueOrRotateDeviceKey(
      target.deviceId,
      auth.admin.email || auth.admin.uid
    );
    outcome = "success";

    return NextResponse.json({
      ok: true,
      endpoint: CANONICAL_INGEST_ENDPOINT,
      plainKey,
      key: meta,
    });
  } catch (err) {
    if (isFirebaseAdminConfigError(err)) {
      outcome = "config_error";
      return NextResponse.json(
        { ok: false, error: err.message, code: err.code, missingEnvVars: err.missingEnvVars },
        { status: 503 }
      );
    }
    const safeMsg = err instanceof Error ? redactPemSecrets(err.message) : "Gagal menerbitkan kunci.";
    console.error("[api/admin/devices/key] POST error:", safeMsg);
    return NextResponse.json({ ok: false, error: "Gagal menerbitkan Device Key." }, { status: 500 });
  } finally {
    metric("device_keys.issued", 1, { outcome });
    metric("device_keys.duration_ms", performance.now() - startedAt, { outcome, action: "issue" });
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  const startedAt = performance.now();
  const auth = await requireAdminAuth(request, {
    forbiddenMessage: "Akses ditolak: hanya Administrator yang dapat mencabut Device Key.",
  });
  if (!auth.ok) return auth.response;

  const target = await resolveDeviceId(context);
  if (!target.ok) return target.response;

  let outcome = "error";
  try {
    const meta = await revokeDeviceKey(target.deviceId, auth.admin.email || auth.admin.uid);
    outcome = "success";

    return NextResponse.json({
      ok: true,
      endpoint: CANONICAL_INGEST_ENDPOINT,
      key: meta,
    });
  } catch (err) {
    if (isFirebaseAdminConfigError(err)) {
      outcome = "config_error";
      return NextResponse.json(
        { ok: false, error: err.message, code: err.code, missingEnvVars: err.missingEnvVars },
        { status: 503 }
      );
    }
    const safeMsg = err instanceof Error ? redactPemSecrets(err.message) : "Gagal mencabut kunci.";
    console.error("[api/admin/devices/key] DELETE error:", safeMsg);
    return NextResponse.json({ ok: false, error: "Gagal mencabut Device Key." }, { status: 500 });
  } finally {
    metric("device_keys.revoked", 1, { outcome });
    metric("device_keys.duration_ms", performance.now() - startedAt, { outcome, action: "revoke" });
  }
}
