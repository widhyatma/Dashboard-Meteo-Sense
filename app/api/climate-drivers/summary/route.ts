// app/api/climate-drivers/summary/route.ts
import { NextResponse } from "next/server";
import { fetchClimateDriversSummary } from "@/lib/climate-drivers/liveClimateFetcher";
import { buildCacheHeaders } from "@/lib/server/vercelCache";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const refresh =
      searchParams.get("refresh") === "true" ||
      searchParams.has("_t") ||
      searchParams.has("force");

    const summary = await fetchClimateDriversSummary(refresh);
    const isUnavailable = summary.sourceStatus === "unavailable";

    return NextResponse.json(summary, {
      status: isUnavailable ? 503 : 200,
      headers: buildCacheHeaders({
        sMaxAge: isUnavailable ? 0 : 3600,
        swr: isUnavailable ? 0 : 86400,
        tags: ["climate", "climate-summary"],
        isRefresh: refresh || isUnavailable,
      }),
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Gagal memuat ringkasan iklim";
    console.error("Error in GET /api/climate-drivers/summary:", error);
    return NextResponse.json(
      {
        error: "Gagal memuat ringkasan indeks iklim global",
        details: message,
        sourceStatus: "unavailable",
        isFallback: true,
        lastUpdated: "Tidak tersedia",
        dataPeriod: "—",
      },
      { status: 503 }
    );
  }
}
