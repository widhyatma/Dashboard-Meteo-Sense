import { NextResponse } from "next/server";
import { requirePwsAdmin } from "@/lib/pws-sync/adminAuth";
import {
  readProviderStationByKey,
  updateStationRotatedPassword,
} from "@/lib/pws-sync/configStore";
import { parseEncryptionKeyHex } from "@/lib/pws-sync/crypto";
import { redactPwsSecrets } from "@/lib/pws-sync/unitConverters";
import { rotatePasswordOnWindy } from "@/lib/pws-sync/windyManagement";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const auth = await requirePwsAdmin(request);
  if (!auth.ok) return auth.response;

  try {
    parseEncryptionKeyHex();
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        stage: "config_env",
        error: err instanceof Error ? err.message : "PWS_ENCRYPTION_KEY tidak valid.",
      },
      { status: 500 }
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Body JSON tidak valid." },
      { status: 400 }
    );
  }

  const stationKey =
    typeof body.stationKey === "string"
      ? body.stationKey.trim()
      : typeof body.id === "string"
      ? body.id.trim()
      : undefined;
  let stationId = typeof body.stationId === "string" ? body.stationId.trim() : "";
  const length =
    typeof body.length === "number" && Number.isFinite(body.length)
      ? body.length
      : 32;

  if (!stationId && stationKey) {
    const existing = await readProviderStationByKey({
      provider: "windy",
      stationKey,
    });
    stationId = existing?.stationId || "";
  }

  if (!stationId) {
    return NextResponse.json(
      { ok: false, error: "stationId Windy wajib diisi untuk rotasi password." },
      { status: 400 }
    );
  }

  const rotated = await rotatePasswordOnWindy(stationId, length);
  if (!rotated.ok || !rotated.data?.password) {
    return NextResponse.json(
      {
        ok: false,
        stage: "windy_upstream",
        error: rotated.error || "Gagal merotasi password stasiun di Windy.",
      },
      { status: 502 }
    );
  }

  try {
    const configs = await updateStationRotatedPassword({
      stationKey,
      stationId,
      newPlainPassword: rotated.data.password,
    });

    return NextResponse.json({
      ok: true,
      hasPassword: true,
      message:
        "Password stasiun Windy berhasil dirotasi dan langsung disimpan terenkripsi ke Firestore.",
      configs,
    });
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.message
        : "Password di Windy berubah, tetapi gagal menyimpan ciphertext ke Firestore.";
    return NextResponse.json(
      {
        ok: false,
        error: redactPwsSecrets(msg, [rotated.data.password]),
      },
      { status: 500 }
    );
  }
}
