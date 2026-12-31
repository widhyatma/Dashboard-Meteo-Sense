// app/api/climate-drivers/mjo/history/route.ts
import { NextResponse } from "next/server";
import { parseMjoHistory } from "@/lib/climate-drivers/officialClimateParser";
import { MAX_MJO_HISTORY_DAYS } from "@/lib/climate-drivers/liveClimateFetcher";
import { buildCacheHeaders } from "@/lib/server/vercelCache";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const yearsStr = searchParams.get("years");
  const daysStr = searchParams.get("days");
  const refresh =
    searchParams.get("refresh") === "true" ||
    searchParams.has("_t") ||
    searchParams.has("force");

  let days = MAX_MJO_HISTORY_DAYS;
  if (daysStr) {
    days = Math.min(MAX_MJO_HISTORY_DAYS, Math.max(30, Number.parseInt(daysStr, 10) || 365));
  } else if (yearsStr) {
    days = Math.min(MAX_MJO_HISTORY_DAYS, Math.max(1, Number.parseInt(yearsStr, 10) || 5) * 365);
  }

  try {
    const result = await parseMjoHistory(days, refresh);
    const isUnavailable = result.sourceStatus === "unavailable";

    return NextResponse.json(result, {
      status: isUnavailable ? 503 : 200,
      headers: buildCacheHeaders({
        sMaxAge: isUnavailable ? 0 : 3600,
        swr: isUnavailable ? 0 : 86400,
        tags: ["climate", "climate-mjo"],
        isRefresh: refresh || isUnavailable,
        xCache: result.cacheLayer || "origin",
      }),
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Gagal memuat riwayat MJO";
    return NextResponse.json(
      {
        error: "Gagal memuat riwayat indeks MJO",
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
