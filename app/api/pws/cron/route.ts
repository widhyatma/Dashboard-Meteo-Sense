import { NextResponse } from "next/server";
import { requirePwsCronSecret } from "@/lib/pws-sync/adminAuth";
import { runPwsSync } from "@/lib/pws-sync/syncRunner";
import { redactPwsSecrets } from "@/lib/pws-sync/unitConverters";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handleCron(request: Request) {
  const authError = requirePwsCronSecret(request);
  if (authError) return authError;

  try {
    const summary = await runPwsSync({
      provider: "all",
      mode: "cron",
    });

    // Selalu kembalikan HTTP 200 saat cron berjalan normal (termasuk jika ada skipped / offline / 409 / 429)
    // agar cron-job.org tidak menonaktifkan jadwal otomatis.
    return NextResponse.json(
      {
        ok: true,
        mode: summary.mode,
        executedAt: summary.executedAt,
        totalEvaluated: summary.totalEvaluated,
        syncedCount: summary.syncedCount,
        skippedCount: summary.skippedCount,
        failedCount: summary.failedCount,
        summary: summary.byProvider,
        results: summary.results,
      },
      { status: 200 }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Kesalahan fatal eksekusi cron PWS.";
    return NextResponse.json({ ok: false, error: redactPwsSecrets(msg) }, { status: 500 });
  }
}

export async function GET(request: Request) {
  return handleCron(request);
}

export async function POST(request: Request) {
  return handleCron(request);
}
