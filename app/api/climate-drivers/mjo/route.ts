// app/api/climate-drivers/mjo/route.ts
import { NextResponse } from "next/server";
import { fetchLiveMjoData } from "@/lib/climate-drivers/liveClimateFetcher";
import { buildCacheHeaders } from "@/lib/server/vercelCache";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const refresh =
      searchParams.get("refresh") === "true" ||
      searchParams.has("_t") ||
      searchParams.has("force");

    const data = await fetchLiveMjoData(refresh);
    const isUnavailable = data.sourceStatus === "unavailable";

    return NextResponse.json(data, {
      status: isUnavailable ? 503 : 200,
      headers: buildCacheHeaders({
        sMaxAge: isUnavailable ? 0 : 3600,
        swr: isUnavailable ? 0 : 86400,
        tags: ["climate", "climate-mjo"],
        isRefresh: refresh || isUnavailable,
        xCache: data.cacheLayer || "origin",
      }),
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Gagal memuat data MJO";
    console.error("Error in GET /api/climate-drivers/mjo:", error);
    return NextResponse.json(
      {
        error: "Gagal memuat data indeks MJO",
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
