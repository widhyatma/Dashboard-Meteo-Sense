// app/api/climate-drivers/iod/forecast/route.ts
import { NextRequest, NextResponse } from "next/server";
import { getCache } from "@vercel/functions";
import { IodForecastData, IodForecastMonth } from "@/lib/climate-drivers/types";
import { fetchCanonicalIod } from "@/lib/climate-drivers/liveClimateFetcher";
import { getRuntimeCached, buildCacheHeaders } from "@/lib/server/vercelCache";

export const dynamic = "force-dynamic";

const SEASONAL_API_BASE = "https://seasonal-api.open-meteo.com/v1/seasonal";
const FORECAST_TTL_SEC = 12 * 3600; // 12h
const STALE_TTL_SEC = 7 * 24 * 3600; // 7d
const IS_VERCEL = process.env.VERCEL === "1";
const localStaleIodForecasts = new Map<string, IodForecastData>();

/**
 * Pure open-ocean grid points strictly inside the official WTIO and SETIO boxes
 * (verified non-null SST; avoids Sumatra, Java, and East African coastlines).
 * - WTIO:  10°S–10°N, 50°E–70°E
 * - SETIO: 10°S–0°S,  90°E–110°E
 */
const WTIO_GRID_POINTS = [
  { lat: -6, lon: 54 },
  { lat: -6, lon: 64 },
  { lat: 0, lon: 54 },
  { lat: 0, lon: 64 },
  { lat: 6, lon: 58 },
  { lat: 6, lon: 66 },
];

const SETIO_GRID_POINTS = [
  { lat: -2, lon: 92 },
  { lat: -5, lon: 92 },
  { lat: -8, lon: 94 },
  { lat: -8, lon: 100 },
  { lat: -9.5, lon: 105 },
  { lat: -9.5, lon: 109 },
];

const WTIO_CENTER = { lat: 0.0, lon: 60.0 };
const SETIO_CENTER = { lat: -6.5, lon: 98.7 };

/**
 * 1991-2020 12-month SST seasonal climatology (°C) for WTIO & SETIO open-ocean boxes
 * (derived from 30-year tropical Indian Ocean reanalysis cycle; anchored to live observed DMI at lead month 0).
 */
const WTIO_CLIM_1991_2020 = [
  27.54, 27.93, 28.48, 28.92, 28.78, 28.14,
  27.38, 27.29, 27.54, 27.67, 27.73, 27.62,
];
const SETIO_CLIM_1991_2020 = [
  27.85, 27.98, 28.2, 28.38, 28.51, 28.19,
  27.65, 27.33, 27.17, 27.3, 27.57, 27.76,
];

const SEASON_NAMES: Record<number, string> = {
  0: "DJF", 1: "JFM", 2: "FMA", 3: "MAM",
  4: "AMJ", 5: "MJJ", 6: "JJA", 7: "JAS",
  8: "ASO", 9: "SON", 10: "OND", 11: "NDJ",
};

const MONTH_NAMES_ID = [
  "Jan", "Feb", "Mar", "Apr", "Mei", "Jun",
  "Jul", "Agu", "Sep", "Okt", "Nov", "Des",
];

function getPercentile(arr: number[], q: number): number {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  if (sorted[base + 1] !== undefined) {
    return sorted[base] + rest * (sorted[base + 1] - sorted[base]);
  }
  return sorted[base];
}

function normalizeThreeProbs(aCount: number, bCount: number, cCount: number): [number, number, number] {
  const total = aCount + bCount + cCount;
  if (total === 0) return [0, 100, 0];
  const a = Math.round((aCount / total) * 100);
  const c = Math.round((cCount / total) * 100);
  const b = Math.max(0, 100 - a - c);
  return [a, b, c];
}

function formatIssuedDateId(d: Date): string {
  return `${d.getUTCDate()} ${MONTH_NAMES_ID[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

async function saveStaleIodForecast(key: string, data: IodForecastData): Promise<void> {
  localStaleIodForecasts.set(key, data);
  if (IS_VERCEL) {
    try {
      await getCache({ namespace: "meteo" }).set(key, data, {
        ttl: STALE_TTL_SEC,
        tags: ["climate-stale"],
      });
    } catch {
      // Non-fatal
    }
  }
}

async function readStaleIodForecast(key: string): Promise<IodForecastData | null> {
  if (IS_VERCEL) {
    try {
      const cached = (await getCache({ namespace: "meteo" }).get(key)) as IodForecastData | null;
      if (cached) return cached;
    } catch {
      // Fallback to local
    }
  }
  return localStaleIodForecasts.get(key) || null;
}

async function fetchBoxDailyMembers(
  points: Array<{ lat: number; lon: number }>
): Promise<{ times: string[]; memberKeys: string[]; locations: Array<{ daily?: Record<string, unknown> }> }> {
  const lats = points.map((p) => p.lat).join(",");
  const lons = points.map((p) => p.lon).join(",");
  const url = `${SEASONAL_API_BASE}?latitude=${lats}&longitude=${lons}&daily=sea_surface_temperature_mean&timezone=UTC`;

  const res = await fetch(url, {
    cache: "no-store",
    headers: { "User-Agent": "MeteoSense-Dashboard/2.2 (+https://meteo.jeris.web.id)" },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) {
    throw new Error(`Seasonal API HTTP ${res.status}`);
  }

  const raw = await res.json();
  const locations: Array<{ daily?: Record<string, unknown> }> = Array.isArray(raw) ? raw : [raw];
  const firstDaily = locations[0]?.daily as Record<string, unknown> | undefined;
  const times = Array.isArray(firstDaily?.time) ? (firstDaily!.time as string[]) : [];

  const memberKeys: string[] = [];
  if (Array.isArray(firstDaily?.sea_surface_temperature_mean)) {
    memberKeys.push("sea_surface_temperature_mean");
  }
  for (let i = 1; i <= 50; i++) {
    const k = `sea_surface_temperature_mean_member${String(i).padStart(2, "0")}`;
    if (Array.isArray(firstDaily?.[k])) memberKeys.push(k);
  }

  return { times, memberKeys, locations };
}

function aggregateBoxMonthlyMemberSst(
  times: string[],
  memberKeys: string[],
  locations: Array<{ daily?: Record<string, unknown> }>
): Record<string, Record<string, number>> {
  const buckets: Record<string, Record<string, number[]>> = {};

  for (let tIdx = 0; tIdx < times.length; tIdx++) {
    const mKey = times[tIdx].substring(0, 7);
    if (!buckets[mKey]) {
      buckets[mKey] = {};
      for (const k of memberKeys) buckets[mKey][k] = [];
    }

    for (const k of memberKeys) {
      let sum = 0;
      let cnt = 0;
      for (const loc of locations) {
        const arr = loc.daily?.[k] as Array<number | null> | undefined;
        const val = arr?.[tIdx];
        if (typeof val === "number" && Number.isFinite(val)) {
          sum += val;
          cnt += 1;
        }
      }
      if (cnt > 0) {
        buckets[mKey][k].push(sum / cnt);
      }
    }
  }

  const monthlyMeans: Record<string, Record<string, number>> = {};
  for (const [mKey, memberMap] of Object.entries(buckets)) {
    monthlyMeans[mKey] = {};
    for (const k of memberKeys) {
      const vals = memberMap[k];
      if (vals && vals.length > 0) {
        monthlyMeans[mKey][k] = vals.reduce((a, b) => a + b, 0) / vals.length;
      }
    }
  }
  return monthlyMeans;
}

async function computeLiveIodForecast(): Promise<IodForecastData | null> {
  // 1. Fetch live observed IOD (DMI + WTIO/SETIO poles) and both multi-point seasonal boxes in parallel
  const [canonicalIod, wtioBox, setioBox] = await Promise.all([
    fetchCanonicalIod(false),
    fetchBoxDailyMembers(WTIO_GRID_POINTS),
    fetchBoxDailyMembers(SETIO_GRID_POINTS),
  ]);

  const commonMembers = wtioBox.memberKeys.filter((k) => setioBox.memberKeys.includes(k));
  if (wtioBox.times.length === 0 || setioBox.times.length === 0 || commonMembers.length === 0) {
    return null;
  }

  const wtioMonthly = aggregateBoxMonthlyMemberSst(wtioBox.times, commonMembers, wtioBox.locations);
  const setioMonthly = aggregateBoxMonthlyMemberSst(setioBox.times, commonMembers, setioBox.locations);

  const sortedMonthKeys = Object.keys(wtioMonthly)
    .filter((m) => Boolean(setioMonthly[m]))
    .sort();
  if (sortedMonthKeys.length === 0) return null;

  // 2. Bias anchoring at lead month 0 against live observed DMI (and WTIO/SETIO poles if available)
  const observedDmi = canonicalIod.iod.dmi;
  const obsWtio = canonicalIod.latestWtioAnomaly;
  const obsSetio = canonicalIod.latestSetioAnomaly;

  let wtioBias = 0;
  let setioBias = 0;

  if (observedDmi !== null) {
    const firstKey = sortedMonthKeys[0];
    const firstMonthIdx = Number.parseInt(firstKey.split("-")[1], 10) - 1;
    const firstWVals = Object.values(wtioMonthly[firstKey]);
    const firstSVals = Object.values(setioMonthly[firstKey]);

    if (firstWVals.length > 0 && firstSVals.length > 0) {
      const meanW0 = firstWVals.reduce((a, b) => a + b, 0) / firstWVals.length;
      const meanS0 = firstSVals.reduce((a, b) => a + b, 0) / firstSVals.length;
      const rawAnomW0 = meanW0 - WTIO_CLIM_1991_2020[firstMonthIdx];
      const rawAnomS0 = meanS0 - SETIO_CLIM_1991_2020[firstMonthIdx];

      if (obsWtio !== null && obsSetio !== null) {
        // Align pole anomalies symmetrically so (targetW - targetS) === observedDmi exactly
        const residual = observedDmi - (obsWtio - obsSetio);
        const targetW = obsWtio + residual / 2;
        const targetS = obsSetio - residual / 2;
        wtioBias = rawAnomW0 - targetW;
        setioBias = rawAnomS0 - targetS;
      } else {
        const rawDmi0 = rawAnomW0 - rawAnomS0;
        const dmiBias = rawDmi0 - observedDmi;
        wtioBias = dmiBias / 2;
        setioBias = -dmiBias / 2;
      }
    }
  }

  // 3. Build monthly DMI ensemble distribution & dynamic probabilities (±0.40°C threshold)
  const months: IodForecastMonth[] = [];

  for (const mKey of sortedMonthKeys) {
    const [yearStr, monthStr] = mKey.split("-");
    const year = Number.parseInt(yearStr, 10);
    const monthIdx = Number.parseInt(monthStr, 10) - 1;
    const climW = WTIO_CLIM_1991_2020[monthIdx];
    const climS = SETIO_CLIM_1991_2020[monthIdx];

    const wtioSsts: number[] = [];
    const setioSsts: number[] = [];
    const wtioAnoms: number[] = [];
    const setioAnoms: number[] = [];
    const dmiMembers: number[] = [];

    for (const k of commonMembers) {
      const avgW = wtioMonthly[mKey][k];
      const avgS = setioMonthly[mKey][k];
      if (typeof avgW === "number" && typeof avgS === "number") {
        const anomW = avgW - climW - wtioBias;
        const anomS = avgS - climS - setioBias;
        const dmi = anomW - anomS;

        wtioSsts.push(avgW);
        setioSsts.push(avgS);
        wtioAnoms.push(anomW);
        setioAnoms.push(anomS);
        dmiMembers.push(Number(dmi.toFixed(2)));
      }
    }

    if (dmiMembers.length === 0) continue;

    const wtioMeanSst = Number((wtioSsts.reduce((a, b) => a + b, 0) / wtioSsts.length).toFixed(2));
    const setioMeanSst = Number(
      (setioSsts.reduce((a, b) => a + b, 0) / setioSsts.length).toFixed(2)
    );
    const wtioAnomaly = Number(
      (wtioAnoms.reduce((a, b) => a + b, 0) / wtioAnoms.length).toFixed(2)
    );
    const setioAnomaly = Number(
      (setioAnoms.reduce((a, b) => a + b, 0) / setioAnoms.length).toFixed(2)
    );

    const meanDmi = Number((dmiMembers.reduce((a, b) => a + b, 0) / dmiMembers.length).toFixed(2));
    const medianDmi = Number(getPercentile(dmiMembers, 0.5).toFixed(2));
    const minDmi = Number(Math.min(...dmiMembers).toFixed(2));
    const maxDmi = Number(Math.max(...dmiMembers).toFixed(2));
    const p10Dmi = Number(getPercentile(dmiMembers, 0.1).toFixed(2));
    const p25Dmi = Number(getPercentile(dmiMembers, 0.25).toFixed(2));
    const p75Dmi = Number(getPercentile(dmiMembers, 0.75).toFixed(2));
    const p90Dmi = Number(getPercentile(dmiMembers, 0.9).toFixed(2));

    const posCount = dmiMembers.filter((d) => d >= 0.4).length;
    const negCount = dmiMembers.filter((d) => d <= -0.4).length;
    const neutralCount = dmiMembers.length - posCount - negCount;
    const [positiveIod, neutral, negativeIod] = normalizeThreeProbs(
      posCount,
      neutralCount,
      negCount
    );

    months.push({
      month: mKey,
      label: `${MONTH_NAMES_ID[monthIdx]} ${year}`,
      season: SEASON_NAMES[monthIdx] || "SEA",
      wtioMeanSst,
      setioMeanSst,
      wtioAnomaly,
      setioAnomaly,
      meanDmi,
      medianDmi,
      minDmi,
      maxDmi,
      p10Dmi,
      p25Dmi,
      p75Dmi,
      p90Dmi,
      dmiMembers,
      probability: { positiveIod, neutral, negativeIod },
    });
  }

  if (months.length === 0) return null;

  let peakMonth = "";
  let peakDmi = 0;
  let maxAbs = -1;
  for (const m of months) {
    if (Math.abs(m.meanDmi) > maxAbs) {
      maxAbs = Math.abs(m.meanDmi);
      peakDmi = m.meanDmi;
      peakMonth = m.label;
    }
  }

  const dominantPhase =
    peakDmi >= 0.4 ? "IOD Positif" : peakDmi <= -0.4 ? "IOD Negatif" : "Netral";

  const now = new Date();
  const issuedDate = formatIssuedDateId(now);
  const firstMonth = months[0];
  const lastMonth = months[months.length - 1];
  const dataPeriod = `${firstMonth.month} s/d ${lastMonth.month}`;

  const outlookDiscussion = `Model ensemble musiman laut-atmosfer (${commonMembers.length} anggota fisik pada rata-rata ${WTIO_GRID_POINTS.length} titik laut WTIO vs ${SETIO_GRID_POINTS.length} titik laut SETIO, dikoreksi terhadap siklus klimatologi bulanan 1991–2020) memproyeksikan fase dominan ${dominantPhase} dengan puncak rata-rata DMI ${peakDmi > 0 ? "+" : ""}${peakDmi.toFixed(2)}°C pada ${peakMonth}.`;

  const dynamicDiscussion = `Probabilitas fase IOD dihitung langsung dari sebaran ${commonMembers.length} anggota ensemble terhadap ambang batas ±0.40°C dengan penjangkaran DMI observasi awal${observedDmi !== null ? ` (${observedDmi >= 0 ? "+" : ""}${observedDmi.toFixed(2)}°C)` : ""}. Peluang pada ${firstMonth.label}: IOD Positif ${firstMonth.probability.positiveIod}%, Netral ${firstMonth.probability.neutral}%, IOD Negatif ${firstMonth.probability.negativeIod}%.`;

  return {
    sourceStatus: "live",
    isFallback: false,
    lastUpdated: issuedDate,
    dataPeriod,
    cacheLayer: "origin",
    sourceNote: `Proyeksi DMI multi-titik laut murni (${WTIO_GRID_POINTS.length} WTIO vs ${SETIO_GRID_POINTS.length} SETIO) dengan klimatologi 12 bulan 1991–2020 dan penjangkaran observasi terkini.`,
    baseDate: now.toISOString().substring(0, 10),
    source: "Model Prakiraan Musiman Laut-Atmosfer Global (Ensemble 51 Anggota)",
    model: "Ensemble Musiman Coupled 51 Anggota (WTIO vs SETIO DMI)",
    wtioCoords: WTIO_CENTER,
    setioCoords: SETIO_CENTER,
    wtioGridPoints: WTIO_GRID_POINTS,
    setioGridPoints: SETIO_GRID_POINTS,
    anchorObservedDmi: observedDmi,
    months,
    summary: {
      dominantPhase,
      peakMonth,
      peakDmi,
      outlookDiscussion,
    },
    officialConsensus: {
      source: "Konsensus Probabilitas Ensemble 51 Anggota (Ambang ±0.40°C)",
      issuedDate,
      status: `Proyeksi Fase Dominan: ${dominantPhase}`,
      discussion: dynamicDiscussion,
      seasons: months.slice(0, 6).map((m) => ({
        season: `${m.season} ${m.label.split(" ")[1] || ""}`.trim(),
        positiveProb: m.probability.positiveIod,
        neutralProb: m.probability.neutral,
        negativeProb: m.probability.negativeIod,
      })),
    },
  };
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const refresh =
    searchParams.get("refresh") === "true" ||
    searchParams.has("_t") ||
    searchParams.has("force");

  const cacheKey = "climate:iod:forecast:v2";
  const staleKey = "climate:stale:iod:forecast:v2";

  try {
    const { value, layer } = await getRuntimeCached<IodForecastData | null>(
      cacheKey,
      {
        ttlSeconds: FORECAST_TTL_SEC,
        tags: ["climate", "climate-iod-forecast"],
        bypass: refresh,
        name: "iod-forecast",
      },
      computeLiveIodForecast
    );

    if (value) {
      if (layer === "origin") {
        await saveStaleIodForecast(staleKey, value);
      }
      const payload: IodForecastData = { ...value, cacheLayer: layer };
      return NextResponse.json(payload, {
        headers: buildCacheHeaders({
          sMaxAge: FORECAST_TTL_SEC,
          swr: 86400,
          tags: ["climate", "climate-iod-forecast"],
          isRefresh: refresh,
          xCache: layer,
        }),
      });
    }
  } catch (err) {
    console.warn("[iod-forecast] Live compute failed:", err);
  }

  const stale = await readStaleIodForecast(staleKey);
  if (stale) {
    const payload: IodForecastData = {
      ...stale,
      sourceStatus: "stale-cache",
      isFallback: true,
      cacheLayer: "stale-cache",
      sourceNote:
        "Menampilkan hasil prakiraan ensemble IOD terakhir yang tersimpan karena layanan model musiman sedang tidak merespons.",
    };
    return NextResponse.json(payload, {
      headers: buildCacheHeaders({
        sMaxAge: 600,
        swr: 3600,
        tags: ["climate", "climate-iod-forecast"],
        isRefresh: true,
        xCache: "stale-cache",
      }),
    });
  }

  return NextResponse.json(
    {
      error: "Data prakiraan musiman IOD sementara tidak tersedia.",
      sourceStatus: "unavailable",
      isFallback: true,
      lastUpdated: "Tidak tersedia",
      dataPeriod: "—",
      months: [],
    },
    { status: 503 }
  );
}
