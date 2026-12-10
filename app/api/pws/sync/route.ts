import { NextResponse } from "next/server";
import { requirePwsAdmin } from "@/lib/pws-sync/adminAuth";
import type { PwsProvider } from "@/lib/pws-sync/clientTypes";
import { runPwsSync } from "@/lib/pws-sync/syncRunner";
import { redactPwsSecrets } from "@/lib/pws-sync/unitConverters";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const auth = await requirePwsAdmin(request);
  if (!auth.ok) return auth.response;

  let provider: PwsProvider | "all" = "all";
  let deviceId: string | undefined;
  let dryRun = false;

  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    if (body.provider === "windy" || body.provider === "wunderground" || body.provider === "all") {
      provider = body.provider;
    } else if (body.provider !== undefined) {
      return NextResponse.json(
        { ok: false, error: "Provider harus 'windy', 'wunderground', atau 'all'." },
        { status: 400 }
      );
    }
    if (typeof body.deviceId === "string" && body.deviceId.trim()) {
      deviceId = body.deviceId.trim();
    }
    dryRun = Boolean(body.dryRun);
  } catch {
    return NextResponse.json({ ok: false, error: "Body JSON tidak valid." }, { status: 400 });
  }

  try {
    const summary = await runPwsSync({
      provider,
      deviceId,
      mode: "manual",
      dryRun,
    });

    let message: string;
    if (summary.totalEvaluated === 0) {
      message = deviceId
        ? `Perangkat ${deviceId} tidak ditemukan atau belum dikonfigurasi.`
        : `Tidak ada perangkat aktif yang siap disinkronkan pada ${provider}.`;
    } else if (dryRun && summary.results.length === 1) {
      const item = summary.results[0];
      message = `[DRY-RUN] Preview variabel ${item.deviceId}: ${item.message}`;
    } else if (summary.results.length === 1) {
      const item = summary.results[0];
      message = `[${item.status.toUpperCase()}] ${item.deviceId}: ${item.message}`;
    } else {
      message = `Selesai mengevaluasi ${summary.totalEvaluated} stasiun: ${summary.syncedCount} synced, ${summary.skippedCount} skipped, ${summary.failedCount} failed.`;
    }

    return NextResponse.json({
      ...summary,
      message,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Gagal menjalankan sinkronisasi PWS.";
    return NextResponse.json({ ok: false, error: redactPwsSecrets(msg) }, { status: 500 });
  }
}
