// app/api/analysis/weekly/route.ts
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
  calculateHistogramBins,
  generateHeatmapMatrix,
  getTimeParts,
} from "@/lib/climatology/aggregateAnalysis";
import { AnalysisStats } from "@/lib/climatology/analysisTypes";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const sensorId = searchParams.get("sensorId");
  const startDateStr = searchParams.get("startDate"); // YYYY-MM-DD
  const tzParam = searchParams.get("timezone")?.toUpperCase();
  const timezone: "WIB" | "UTC" = tzParam === "UTC" ? "UTC" : "WIB";
  const calibrationStr = searchParams.get("calibration");
  const daysStr = searchParams.get("days");
  const useCalibration = calibrationStr === "true";
  const days = daysStr ? parseInt(daysStr, 10) : 7;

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

    if (startDateStr && /^\d{4}-\d{2}-\d{2}$/.test(startDateStr)) {
      const [y, m, d] = startDateStr.split("-");
      yyyy = parseInt(y, 10);
      mm = parseInt(m, 10) - 1;
      dd = parseInt(d, 10);
    } else {
      const now = new Date();
      const offsetMs = timezone === "WIB" ? 7 * 3600 * 1000 : 0;
      const targetNow = new Date(now.getTime() + offsetMs);
      targetNow.setUTCDate(targetNow.getUTCDate() - (days - 1));
      yyyy = targetNow.getUTCFullYear();
      mm = targetNow.getUTCMonth();
      dd = targetNow.getUTCDate();
    }

    const baseUtcEpoch = Date.UTC(yyyy, mm, dd, 0, 0, 0, 0);
    const startTimestamp = timezone === "WIB" ? baseUtcEpoch - 7 * 3600 * 1000 : baseUtcEpoch;
    const endTimestamp = startTimestamp + days * 24 * 60 * 60 * 1000 - 1;

    const historical = isHistoricalEndMs(endTimestamp);
    const sMaxAge = historical ? 3600 : 180;
    const swr = historical ? 86400 : 600;
    const runtimeTtl = historical ? 21600 : 180;

    const cacheKey = `analysis:weekly:${sensorId}:${startTimestamp}:${endTimestamp}:${useCalibration}:${timezone}`;
    const tags = ["analysis-weekly", `sensor:${sensorId}`];

    const { value: payload, hit, layer } = await getRuntimeCached(
      cacheKey,
      {
        ttlSeconds: runtimeTtl,
        tags,
        bypass: isRefresh,
        name: "analysis-weekly",
      },
      async () => {
        const rawPoints = await fetchRtdbRangeRest(
          sensorId,
          startTimestamp,
          endTimestamp,
          useCalibration
        );

        const hourlyWeekly = aggregateHourlyAnalysis(rawPoints, timezone);
        const points = hourlyWeekly.map((p) => {
          const wib = getTimeParts(p.timestamp, "WIB");
          const utc = getTimeParts(p.timestamp, "UTC");
          const activeTp = timezone === "WIB" ? wib : utc;
          return {
            ...p,
            dayLabel: activeTp.dayLabel,
            dayLabelWib: wib.dayLabel,
            dayLabelUtc: utc.dayLabel,
          };
        });

        const stats: AnalysisStats = {
          temperature: calculateParameterStats(rawPoints.map((p) => p.temperature)),
          humidity: calculateParameterStats(rawPoints.map((p) => p.humidity)),
          pressure: calculateParameterStats(rawPoints.map((p) => p.pressure)),
          rainfall: calculateParameterStats(rawPoints.map((p) => p.rainfall)),
          windSpeed: calculateParameterStats(
            rawPoints.map((p) => (p as any).windSpeed ?? (p as any).wind_speed ?? 0)
          ),
          solarRadiation: calculateParameterStats(rawPoints.map((p) => p.lux ?? 0)),
        };

        const histograms = {
          temperature: {
            bins: calculateHistogramBins(rawPoints.map((p) => p.temperature)),
            stats: stats.temperature,
          },
          humidity: {
            bins: calculateHistogramBins(rawPoints.map((p) => p.humidity)),
            stats: stats.humidity,
          },
          pressure: {
            bins: calculateHistogramBins(rawPoints.map((p) => p.pressure)),
            stats: stats.pressure,
          },
        };

        const heatmaps = {
          temperature: generateHeatmapMatrix(rawPoints, (p) => p.temperature, timezone),
          humidity: generateHeatmapMatrix(rawPoints, (p) => p.humidity, timezone),
          pressure: generateHeatmapMatrix(rawPoints, (p) => p.pressure, timezone),
        };

        const startDateFormatted = getTimeParts(startTimestamp, timezone).ymd;
        const endDateFormatted = getTimeParts(endTimestamp, timezone).ymd;

        return {
          sensorId,
          startDate: startDateFormatted,
          endDate: endDateFormatted,
          timezone,
          points,
          stats,
          histograms,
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
    console.error("Error in GET /api/analysis/weekly:", error);
    return NextResponse.json({ error: error.message || "Internal Server Error" }, { status: 500 });
  }
}
