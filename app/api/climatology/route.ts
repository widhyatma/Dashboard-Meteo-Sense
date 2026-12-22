// app/api/climatology/route.ts
import { NextResponse } from "next/server";
import { fetchRtdbRangeRest } from "@/lib/server/rtdbRestReader";
import {
  buildCacheHeaders,
  getRuntimeCached,
  isHistoricalEndMs,
} from "@/lib/server/vercelCache";
import { buildUTCDateRange } from "@/lib/climatology/dateRangeBuilder";
import { aggregateHourly } from "@/lib/climatology/aggregateHourly";
import { aggregateDaily } from "@/lib/climatology/aggregateDaily";
import { calculateStats } from "@/lib/climatology/calculateStatistics";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const sensorId = searchParams.get("sensorId");
  const preset = searchParams.get("preset"); // "daily" | "weekly" | "monthly" | "yearly"
  const monthStr = searchParams.get("month");
  const yearStr = searchParams.get("year");
  const dasarianStr = searchParams.get("dasarian");
  const calibrationStr = searchParams.get("calibration");
  const useCalibration = calibrationStr === "true";

  if (!sensorId) {
    return NextResponse.json({ error: "sensorId is required" }, { status: 400 });
  }

  if (!preset) {
    return NextResponse.json({ error: "preset is required" }, { status: 400 });
  }

  const isRefresh =
    searchParams.get("refresh") === "true" ||
    searchParams.has("_t") ||
    searchParams.has("force");

  try {
    const year = yearStr ? Number(yearStr) : undefined;
    const month = monthStr ? Number(monthStr) : undefined;
    const dasarian = dasarianStr ? Number(dasarianStr) : undefined;

    const { start, end } = buildUTCDateRange(preset, year, month, dasarian);
    const historical = isHistoricalEndMs(end.getTime());
    const sMaxAge = historical ? 3600 : 300;
    const swr = historical ? 86400 : 600;
    const runtimeTtl = historical ? 21600 : 300;

    const cacheKey = `climatology:${sensorId}:${preset}:${year}:${month}:${dasarian}:${useCalibration}`;
    const tags = ["climatology", `sensor:${sensorId}`];

    const { value: payload, hit, layer } = await getRuntimeCached(
      cacheKey,
      {
        ttlSeconds: runtimeTtl,
        tags,
        bypass: isRefresh,
        name: "climatology",
      },
      async () => {
        // Buffer fetch start by 15 minutes to capture previous reading across 00:00 UTC boundary
        const fetchStart = start.getTime() - 15 * 60 * 1000;
        const resolution = preset === "yearly" ? "hourly" : undefined;
        const rawPoints = await fetchRtdbRangeRest(
          sensorId,
          fetchStart,
          end.getTime(),
          useCalibration,
          resolution
        );

        const dailyPoints = aggregateDaily(rawPoints).filter(
          (p) => p.timestamp >= start.getTime() && p.timestamp <= end.getTime()
        );
        const hourlyPoints = aggregateHourly(rawPoints).filter(
          (p) => p.timestamp >= start.getTime() && p.timestamp <= end.getTime()
        );

        const isHourly = preset === "daily";
        const points = isHourly ? hourlyPoints : dailyPoints;
        const periodRawPoints = rawPoints.filter(
          (p) => p.timestamp >= start.getTime() && p.timestamp <= end.getTime()
        );
        const stats = calculateStats(periodRawPoints, dailyPoints, hourlyPoints, isHourly);

        return {
          sensorId,
          preset,
          startDate: start.toISOString(),
          endDate: end.toISOString(),
          points,
          stats,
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
    console.error("Error in GET /api/climatology:", error);
    return NextResponse.json({ error: error.message || "Internal Server Error" }, { status: 500 });
  }
}
