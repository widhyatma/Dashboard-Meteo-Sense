// app/api/climate-drivers/all/route.ts
import { NextResponse } from "next/server";
import { getUnifiedClimateData } from "@/lib/climate-drivers/officialClimateParser";
import { buildCacheHeaders } from "@/lib/server/vercelCache";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const refresh =
      searchParams.get("refresh") === "true" ||
      searchParams.has("_t") ||
      searchParams.has("force");

    const data = await getUnifiedClimateData(refresh);
    const isUnavailable = data.sourceStatus === "unavailable";

    return NextResponse.json(data, {
      status: isUnavailable ? 503 : 200,
      headers: {
        ...buildCacheHeaders({
          sMaxAge: isUnavailable ? 0 : 3600,
          swr: isUnavailable ? 0 : 86400,
          tags: ["climate", "climate-all"],
          isRefresh: refresh || isUnavailable,
        }),
        "Access-Control-Allow-Origin": "*",
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Gagal memuat data iklim terpadu";
    console.error("Error in GET /api/climate-drivers/all:", error);
    return NextResponse.json(
      {
        error: "Gagal memuat data indeks iklim terpadu",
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
