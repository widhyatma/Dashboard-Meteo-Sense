// app/api/analysis/daily/route.ts
import { NextResponse } from "next/server";
import { fetchRtdbRangeRest } from "@/lib/server/rtdbRestReader";
import {
  buildCacheHeaders,
  getRuntimeCached,
  isHistoricalEndMs,
} from "@/lib/server/vercelCache";
import {
  aggregateHourlyAnalysis,
  calculateParameterStats,
  generateDailyHeatmapMatrix,
} from "@/lib/climatology/aggregateAnalysis";
import { AnalysisStats } from "@/lib/climatology/analysisTypes";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const sensorId = searchParams.get("sensorId");
  const dateStr = searchParams.get("date"); // YYYY-MM-DD
  const tzParam = searchParams.get("timezone")?.toUpperCase();
  const timezone: "WIB" | "UTC" = tzParam === "UTC" ? "UTC" : "WIB";
  const calibrationStr = searchParams.get("calibration");
  const useCalibration = calibrationStr === "true";

  if (!sensorId) {
    return NextResponse.json({ error: "sensorId is required" }, { status: 400 });
  }

  const isRefresh =
    searchParams.get("refresh") === "true" ||
    searchParams.has("_t") ||
    searchParams.has("force");

  try {
    let yyyy: number;
    let mm: number;
    let dd: number;

    if (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      const [y, m, d] = dateStr.split("-");
      yyyy = parseInt(y, 10);
      mm = parseInt(m, 10) - 1;
      dd = parseInt(d, 10);
    } else {
      const now = new Date();
      const offsetMs = timezone === "WIB" ? 7 * 3600 * 1000 : 0;
      const targetNow = new Date(now.getTime() + offsetMs);
      yyyy = targetNow.getUTCFullYear();
      mm = targetNow.getUTCMonth();
      dd = targetNow.getUTCDate();
    }

    const baseUtcEpoch = Date.UTC(yyyy, mm, dd, 0, 0, 0, 0);
    const startTimestamp = timezone === "WIB" ? baseUtcEpoch - 7 * 3600 * 1000 : baseUtcEpoch;
    const endTimestamp = startTimestamp + 24 * 3600 * 1000 - 1;

    const historical = isHistoricalEndMs(endTimestamp);
    const sMaxAge = historical ? 3600 : 120;
    const swr = historical ? 86400 : 300;
    const runtimeTtl = historical ? 21600 : 120;

    const cacheKey = `analysis:daily:${sensorId}:${startTimestamp}:${endTimestamp}:${useCalibration}:${timezone}`;
    const tags = ["analysis-daily", `sensor:${sensorId}`];

    const { value: payload, hit, layer } = await getRuntimeCached(
      cacheKey,
      {
        ttlSeconds: runtimeTtl,
        tags,
        bypass: isRefresh,
        name: "analysis-daily",
      },
      async () => {
        const rawPoints = await fetchRtdbRangeRest(
          sensorId,
          startTimestamp,
          endTimestamp,
          useCalibration
        );
        const points = aggregateHourlyAnalysis(rawPoints, timezone);

        const stats: AnalysisStats = {
          temperature: calculateParameterStats(rawPoints.map((p) => p.temperature)),
          humidity: calculateParameterStats(rawPoints.map((p) => p.humidity)),
          pressure: calculateParameterStats(rawPoints.map((p) => p.pressure)),
        };

        const heatmaps = {
          temperature: generateDailyHeatmapMatrix(rawPoints, (p) => p.temperature, timezone),
          humidity: generateDailyHeatmapMatrix(rawPoints, (p) => p.humidity, timezone),
          pressure: generateDailyHeatmapMatrix(rawPoints, (p) => p.pressure, timezone),
        };
        const formattedDate = `${yyyy}-${String(mm + 1).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;

        return {
          sensorId,
          date: formattedDate,
          timezone,
          points,
          stats,
          heatmaps,
        };
      }
    );

    return NextResponse.json(payload, {
      headers: buildCacheHeaders({
        sMaxAge,
        swr,
        tags,
        isRefresh,
        xCache: hit ? `HIT-${layer}` : "MISS",
      }),
    });
  } catch (error: any) {
    console.error("Error in GET /api/analysis/daily:", error);
    return NextResponse.json({ error: error.message || "Internal Server Error" }, { status: 500 });
  }
}
