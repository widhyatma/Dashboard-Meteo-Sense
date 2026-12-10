import { NextResponse } from "next/server";
import { requirePwsAdmin } from "@/lib/pws-sync/adminAuth";
import { upsertImportedWindyStations } from "@/lib/pws-sync/configStore";
import { parseEncryptionKeyHex } from "@/lib/pws-sync/crypto";
import { redactPwsSecrets } from "@/lib/pws-sync/unitConverters";
import { fetchWindyStationsWithDetails } from "@/lib/pws-sync/windyAdapter";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const auth = await requirePwsAdmin(request);
  if (!auth.ok) return auth.response;

  const windyApiKey = (process.env.WINDY_API_KEY || "").trim();
  if (!windyApiKey) {
    return NextResponse.json(
      {
        ok: false,
        error: "WINDY_API_KEY belum dikonfigurasi di server.",
        stage: "config_env",
        detail: "Variabel environment WINDY_API_KEY kosong atau belum disetel.",
      },
      { status: 500 }
    );
  }

  try {
    parseEncryptionKeyHex();
  } catch (err) {
    const msg = err instanceof Error ? err.message : "PWS_ENCRYPTION_KEY tidak valid.";
    return NextResponse.json(
      {
        ok: false,
        error: msg,
        stage: "config_env",
        detail: "Variabel environment PWS_ENCRYPTION_KEY wajib 64 karakter hex (32 byte).",
      },
      { status: 500 }
    );
  }

  try {
    const fetched = await fetchWindyStationsWithDetails(windyApiKey, 8000);
    if (!fetched.ok) {
      const safeDetail = redactPwsSecrets(
        fetched.detail || "Permintaan ke Windy Stations API v2.0 ditolak.",
        [windyApiKey]
      );
      console.error("[PWS Windy Import] Upstream Windy API rejected request:", {
        status: fetched.status ?? null,
        detail: safeDetail,
      });
      return NextResponse.json(
        {
          ok: false,
          error: fetched.status
            ? `Windy API v2.0 menolak permintaan (HTTP ${fetched.status}).`
            : "Gagal menghubungi server Windy Stations API v2.0.",
          stage: "windy_upstream",
          detail: safeDetail,
        },
        { status: 502 }
      );
    }

    const result = await upsertImportedWindyStations(fetched.stations);
    const savedPasswordCount = result.configs.filter((c) => c.hasPassword).length;
    const message =
      fetched.stations.length > 0
        ? `Berhasil menarik ${fetched.stations.length} stasiun Windy (${result.importedCount} baru, ${result.updatedCount} diperbarui, ${savedPasswordCount} dengan password tersimpan, ${result.unmappedCount} belum dipetakan).`
        : "Tidak ada stasiun ditemukan pada akun Windy Anda.";

    return NextResponse.json({
      ok: true,
      importedCount: result.importedCount,
      updatedCount: result.updatedCount,
      unmappedCount: result.unmappedCount,
      detailSuccessCount: fetched.detailSuccessCount,
      detailFailedCount: fetched.detailFailedCount,
      passwordFetchedCount: fetched.passwordFetchedCount,
      message,
      configs: result.configs,
    });
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Gagal memproses impor stasiun Windy.";
    const safeDetail = redactPwsSecrets(rawMsg, [windyApiKey]);
    console.error("[PWS Windy Import] Unexpected import error:", safeDetail);
    return NextResponse.json(
      {
        ok: false,
        error: "Gagal menghubungi atau menyimpan data stasiun Windy.",
        stage: "windy_upstream",
        detail: safeDetail,
      },
      { status: 502 }
    );
  }
}
