// app/api/weather/consensus/route.ts
import { NextResponse } from "next/server";
import { getWeatherNext3Flag } from "@/lib/flags";
import { GLOBAL_NWP_MODELS } from "@/lib/forecast/nwpConsensusEngine";
import { buildOperationalConsensus } from "@/lib/forecast/operationalConsensus";
import { buildCacheHeaders } from "@/lib/server/vercelCache";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const latStr = searchParams.get("lat") || "-7.67";
  const lonStr = searchParams.get("lon") || "109.65";
  const locationName = searchParams.get("location") || "Kebumen";
  const targetDateInput = searchParams.get("date");

  const lat = parseFloat(latStr);
  const lon = parseFloat(lonStr);

  if (isNaN(lat) || isNaN(lon)) {
    return NextResponse.json(
      { error: "Latitude dan longitude harus berupa angka valid." },
      { status: 400 }
    );
  }

  try {
    // 1. Tentukan tanggal target (WIB / GMT+7)
    let targetDateStr = targetDateInput;
    const nowWib = new Date();
    const todayWibStr = nowWib.toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });

    if (!targetDateStr || targetDateStr === "tomorrow") {
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      targetDateStr = tomorrow.toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
    } else if (targetDateStr === "today") {
      targetDateStr = todayWibStr;
    } else if (targetDateStr === "dayAfter") {
      const dayAfter = new Date();
      dayAfter.setDate(dayAfter.getDate() + 2);
      targetDateStr = dayAfter.toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
    }

    // 2. Cek flag WeatherNext 3 (tidak pernah menginjeksi simulasi sintetis ke konsensus operasional)
    const wn3Flag = await getWeatherNext3Flag().catch(() => false);
    const enableWeatherNext3 =
      Boolean(wn3Flag) ||
      process.env.ENABLE_WEATHERNEXT3 === "true" ||
      searchParams.get("weathernext") === "true";

    const modelIds = GLOBAL_NWP_MODELS.map((m) => m.id).join(",");
    const params = new URLSearchParams({
      latitude: lat.toString(),
      longitude: lon.toString(),
      hourly: "temperature_2m,relative_humidity_2m,weather_code,precipitation_probability,precipitation",
      models: modelIds,
      timezone: "Asia/Bangkok",
      start_date: targetDateStr,
      end_date: targetDateStr,
    });

    const refresh =
      searchParams.get("refresh") === "true" ||
      searchParams.has("_t") ||
      searchParams.has("force");

    const fetchHeaders = {
      "User-Agent": "MeteoSense-Dashboard/4.0 (https://github.com/evanalif113/Dashboard-Meteo-Sense)",
      Accept: "application/json",
    };

    const forecastUrl = `https://api.open-meteo.com/v1/forecast?${params.toString()}`;
    let response: Response | null = null;
    let usedModels = [...GLOBAL_NWP_MODELS];

    try {
      response = await fetch(forecastUrl, {
        headers: fetchHeaders,
        cache: refresh ? "no-store" : "default",
        next: { revalidate: 300 },
      });
    } catch (fetchErr: any) {
      console.warn("Primary 10-model fetch failed on cloud worker:", fetchErr?.message);
    }

    // Fallback otomatis ke 5 model inti jika 10 model diblokir/gagal di platform serverless
    if (!response || !response.ok) {
      console.warn("Retrying with core 5 NWP models fallback...");
      const coreModelIds = "ecmwf_ifs,gfs_seamless,icon_seamless,jma_seamless,cma_grapes_global";
      const fallbackParams = new URLSearchParams({
        latitude: lat.toString(),
        longitude: lon.toString(),
        hourly: "temperature_2m,relative_humidity_2m,weather_code,precipitation_probability,precipitation",
        models: coreModelIds,
        timezone: "Asia/Bangkok",
        start_date: targetDateStr,
        end_date: targetDateStr,
      });
      const fallbackUrl = `https://api.open-meteo.com/v1/forecast?${fallbackParams.toString()}`;
      response = await fetch(fallbackUrl, {
        headers: fetchHeaders,
        cache: "no-store",
      });
      usedModels = GLOBAL_NWP_MODELS.filter((m) =>
        ["ecmwf_ifs", "gfs_seamless", "icon_seamless", "jma_seamless", "cma_grapes_global"].includes(m.id)
      );
    }

    if (!response.ok) {
      const errText = await response.text();
      let friendlyMsg = `Open-Meteo API status ${response.status}: ${errText}`;
      try {
        const parsedErr = JSON.parse(errText);
        if (parsedErr.reason && parsedErr.reason.includes("out of allowed range")) {
          friendlyMsg = `Data prakiraan cuaca hanya tersedia hingga 15 hari ke depan. Tanggal ${targetDateStr} berada di luar jangkauan model prediksi.`;
        }
      } catch {}
      throw new Error(friendlyMsg);
    }

    const fcJson = await response.json();
    if (!fcJson?.hourly?.time) {
      throw new Error("Struktur data Open-Meteo tidak valid.");
    }

    const hourlyResults = buildOperationalConsensus(fcJson.hourly, targetDateStr, usedModels);
    const hasValidConsensus = hourlyResults.some((row) => row.modelPredictions.length > 0);

    return NextResponse.json(
      {
        success: hasValidConsensus,
        isFallback: usedModels.length < GLOBAL_NWP_MODELS.length,
        location: locationName,
        coordinates: { latitude: lat, longitude: lon },
        forecastDate: targetDateStr,
        generatedAt: new Date().toISOString(),
        modelsUsed: usedModels.filter((m) =>
          hourlyResults.some((row) => row.modelPredictions.some((p) => p.modelId === m.id))
        ),
        weatherNext3: { status: enableWeatherNext3 ? "unavailable" : "disabled" },
        status: hasValidConsensus ? "available" : "unavailable",
        rows: hourlyResults,
      },
      {
        headers: buildCacheHeaders({
          sMaxAge: 300,
          swr: 600,
          tags: ["weather-consensus"],
          isRefresh: refresh,
        }),
      }
    );
  } catch (error: any) {
    console.error("Error in /api/weather/consensus:", error);
    return NextResponse.json(
      { error: "Konsensus cuaca belum tersedia. Periksa tanggal prakiraan." },
      { status: 500 }
    );
  }
}
