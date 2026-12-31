// app/api/climate-drivers/enso/history/route.ts
import { NextResponse } from "next/server";
import { parseEnsoHistory } from "@/lib/climate-drivers/officialClimateParser";
import { buildCacheHeaders } from "@/lib/server/vercelCache";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const yearsStr = searchParams.get("years");
  const years = yearsStr ? Math.max(1, Number.parseInt(yearsStr, 10) || 5) : 5;
  const refresh =
    searchParams.get("refresh") === "true" ||
    searchParams.has("_t") ||
    searchParams.has("force");

  try {
    const result = await parseEnsoHistory(years, refresh);
    const isUnavailable = result.sourceStatus === "unavailable";

    return NextResponse.json(result, {
      status: isUnavailable ? 503 : 200,
      headers: buildCacheHeaders({
        sMaxAge: isUnavailable ? 0 : 3600,
        swr: isUnavailable ? 0 : 86400,
        tags: ["climate", "climate-enso"],
        isRefresh: refresh || isUnavailable,
        xCache: result.cacheLayer || "origin",
      }),
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Gagal memuat riwayat ENSO";
    return NextResponse.json(
      {
        error: "Gagal memuat riwayat indeks ENSO",
        details: message,
        sourceStatus: "unavailable",
        isFallback: true,
        lastUpdated: "Tidak tersedia",
        dataPeriod: "—",
        data: [],
      },
      { status: 503 }
    );
  }
}
