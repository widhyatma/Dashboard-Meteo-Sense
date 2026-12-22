// app/api/reanalysis/data/route.ts
import { NextResponse } from "next/server";
import { processERA5Hourly } from "@/lib/reanalysis/climatology";
import { fetchERA5FromSqlite } from "@/lib/reanalysis/era5SqliteSource";
import { fetchReanalysisHourlyForValidation } from "@/lib/reanalysis/reanalysisMonthlyStore";
import { KEBUMEN_REANALYSIS_COORDS } from "@/lib/nodeRole";
import {
  buildCacheHeaders,
  getRuntimeCached,
  isHistoricalDateStr,
} from "@/lib/server/vercelCache";

export const dynamic = "force-dynamic";

function isWithinKebumenReanalysisDomain(lat: number, lng: number): boolean {
  return (
    Math.abs(lat - KEBUMEN_REANALYSIS_COORDS.lat) <= 0.45 &&
    Math.abs(lng - KEBUMEN_REANALYSIS_COORDS.lng) <= 0.45
  );
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const latStr = searchParams.get("latitude");
  const lngStr = searchParams.get("longitude");
  const startDate = searchParams.get("startDate"); // YYYY-MM-DD
  const endDate = searchParams.get("endDate"); // YYYY-MM-DD
  const requestedSource = searchParams.get("source") || "auto"; // "auto" | "firestore" | "sqlite" | "online"
  const requestedModel = searchParams.get("model") || "auto";
  const explicitRefresh =
    searchParams.get("refresh") === "true" || searchParams.get("force") === "true";
  const isRefresh = explicitRefresh || searchParams.has("_t");
  const firestoreRefreshMode: boolean | "recent" = explicitRefresh
    ? true
    : searchParams.has("_t")
      ? "recent"
      : false;

  if (!latStr || !lngStr || !startDate || !endDate) {
    return NextResponse.json(
      { error: "latitude, longitude, startDate, and endDate are required parameters" },
      { status: 400 }
    );
  }

  const lat = Number(latStr);
  const lng = Number(lngStr);

  if (isNaN(lat) || isNaN(lng)) {
    return NextResponse.json({ error: "Invalid coordinate values" }, { status: 400 });
  }

  const variables = [
    "temperature_2m",
    "relative_humidity_2m",
    "dew_point_2m",
    "surface_pressure",
    "pressure_msl",
    "rain",
    "precipitation",
    "wind_speed_10m",
    "wind_gusts_10m",
    "wind_direction_10m",
    "cloud_cover",
    "shortwave_radiation",
    "soil_temperature_0_to_7cm",
    "soil_moisture_0_to_7cm",
  ];

  const historical = isHistoricalDateStr(endDate);
  const sMaxAge = historical ? 86400 : 900;
  const swr = historical ? 604800 : 1800;
  const runtimeTtl = historical ? 86400 : 900;
  const cacheKey = `reanalysis:${lat.toFixed(3)}:${lng.toFixed(3)}:${startDate}:${endDate}:${requestedSource}:${requestedModel}`;
  const tags = ["reanalysis"];

  try {
    const { value: climatology, hit, layer } = await getRuntimeCached(
      cacheKey,
      {
        ttlSeconds: runtimeTtl,
        tags,
        bypass: isRefresh,
        name: "reanalysis-data",
      },
      async () => {
        const todayStr = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
        const end = new Date(endDate);
        const now = new Date(todayStr);
        const diffDays = Math.floor((now.getTime() - end.getTime()) / (1000 * 3600 * 24));

        const useForecastIfs =
          requestedModel === "ecmwf_ifs" || (requestedModel !== "era5_land" && diffDays < 6);

        let rawData: any = null;
        let sourceModelUsed = "ECMWF ERA5-Land (9 km)";
        const inKebumenDomain = isWithinKebumenReanalysisDomain(lat, lng);
        const requestedEndMs = Date.parse(`${endDate}T23:59:59+07:00`);

        // 0A. Firestore Single-Collection Validator (reanalysis_monthly: GEE ERA5-Land + GPM IMERG V07 EQM)
        if (requestedSource === "firestore" || (requestedSource === "auto" && inKebumenDomain)) {
          const fsRes = await fetchReanalysisHourlyForValidation(
            startDate,
            endDate,
            lat,
            lng,
            firestoreRefreshMode
          );
          if (fsRes && fsRes.hourly.time.length > 0) {
            const lastTs = fsRes.hourlyTimestamps?.[fsRes.hourlyTimestamps.length - 1] ?? 0;
            const coversEnd =
              requestedSource === "firestore" ||
              !Number.isFinite(requestedEndMs) ||
              requestedEndMs - lastTs <= 48 * 3600 * 1000;
            if (coversEnd) {
              rawData = fsRes;
              sourceModelUsed = fsRes.sourceModel;
            }
          }
        }

        // 0B. Database SQLite Lokal (era5_data.db) hanya di lingkungan non-Vercel
        if (
          !rawData &&
          process.env.VERCEL !== "1" &&
          requestedSource !== "online" &&
          requestedSource !== "firestore"
        ) {
          const sqliteRes = fetchERA5FromSqlite(startDate, endDate, lat, lng);
          if (sqliteRes && sqliteRes.hourly.time.length > 0) {
            rawData = sqliteRes;
            sourceModelUsed = sqliteRes.sourceModel;
          }
        }

        if (!rawData && useForecastIfs) {
          const forecastUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&start_date=${startDate}&end_date=${endDate}&hourly=${variables.join(",")}&models=ecmwf_ifs&wind_speed_unit=ms&timezone=auto`;
          const res = await fetch(forecastUrl);
          if (res.ok) {
            rawData = await res.json();
            sourceModelUsed = "ECMWF IFS (Operational 9 km, 0-Day Lag)";
          }
        }

        if (!rawData) {
          const today = new Date();
          const maxArchiveDate = new Date(today.getTime() - 3 * 24 * 60 * 60 * 1000)
            .toISOString()
            .substring(0, 10);
          const safeArchiveEnd = endDate > maxArchiveDate ? maxArchiveDate : endDate;
          const safeArchiveStart = startDate > safeArchiveEnd ? safeArchiveEnd : startDate;
          const archiveUrl = `https://archive-api.open-meteo.com/v1/archive?latitude=${lat}&longitude=${lng}&start_date=${safeArchiveStart}&end_date=${safeArchiveEnd}&hourly=${variables.join(",")}&models=era5_land,era5&wind_speed_unit=ms&timezone=auto`;

          const res = await fetch(archiveUrl);
          if (res.ok) {
            rawData = await res.json();
            sourceModelUsed = "ECMWF ERA5-Land (High-Res 9 km Reanalysis)";
          } else {
            const errText = await res.text();
            const fallbackUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&start_date=${startDate}&end_date=${endDate}&hourly=${variables.join(",")}&models=ecmwf_ifs&wind_speed_unit=ms&timezone=auto`;
            const fbRes = await fetch(fallbackUrl);
            if (fbRes.ok) {
              rawData = await fbRes.json();
              sourceModelUsed = "ECMWF IFS (Fallback Real-Time)";
            } else {
              throw new Error(`Open-Meteo responded with status ${res.status}: ${errText}`);
            }
          }
        }

        const processed = processERA5Hourly(rawData);
        (processed as any).sourceModel = sourceModelUsed;
        if (Array.isArray(rawData?.hourlyTimestamps)) {
          (processed as any).hourly.timestamps = rawData.hourlyTimestamps;
        }
        return processed;
      }
    );

    return NextResponse.json(climatology, {
      headers: buildCacheHeaders({
        sMaxAge,
        swr,
        tags,
        isRefresh,
        xCache: hit ? `HIT-${layer}` : "MISS",
      }),
    });
  } catch (error: any) {
    console.error("Error in GET /api/reanalysis/data:", error);
    return NextResponse.json(
      { error: error.message || "Failed to process reanalysis data" },
      { status: 500 }
    );
  }
}
