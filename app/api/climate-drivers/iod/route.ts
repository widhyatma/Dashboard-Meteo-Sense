// app/api/climate-drivers/iod/route.ts
import { NextResponse } from "next/server";
import { fetchLiveIodData } from "@/lib/climate-drivers/liveClimateFetcher";
import { buildCacheHeaders } from "@/lib/server/vercelCache";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const refresh =
      searchParams.get("refresh") === "true" ||
      searchParams.has("_t") ||
      searchParams.has("force");

    const data = await fetchLiveIodData(refresh);
    const isUnavailable = data.sourceStatus === "unavailable";

    return NextResponse.json(data, {
      status: isUnavailable ? 503 : 200,
      headers: buildCacheHeaders({
        sMaxAge: isUnavailable ? 0 : 3600,
        swr: isUnavailable ? 0 : 86400,
        tags: ["climate", "climate-iod"],
        isRefresh: refresh || isUnavailable,
        xCache: data.cacheLayer || "origin",
      }),
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Gagal memuat data IOD";
    console.error("Error in GET /api/climate-drivers/iod:", error);
    return NextResponse.json(
      {
        error: "Gagal memuat data indeks IOD",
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
