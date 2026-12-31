// app/api/climate-drivers/enso/forecast/route.ts
import { NextRequest, NextResponse } from "next/server";
import { getCache } from "@vercel/functions";
import { EnsoForecastData, EnsoForecastMonth } from "@/lib/climate-drivers/types";
import {
  fetchCanonicalEnso,
  DEFAULT_NINO_CLIMATOLOGY_1991_2020,
} from "@/lib/climate-drivers/liveClimateFetcher";
import { getRuntimeCached, buildCacheHeaders } from "@/lib/server/vercelCache";

export const dynamic = "force-dynamic";

const SEASONAL_API_BASE = "https://seasonal-api.open-meteo.com/v1/seasonal";
const FORECAST_TTL_SEC = 12 * 3600; // 12h
const STALE_TTL_SEC = 7 * 24 * 3600; // 7d
const IS_VERCEL = process.env.VERCEL === "1";
const localStaleForecasts = new Map<string, EnsoForecastData>();

type NinoRegionKey = "nino34" | "nino3" | "nino4" | "nino12";

interface RegionGridConfig {
  name: string;
  center: { lat: number; lon: number };
  /** Pure ocean grid points distributed evenly inside the official Niño box */
  gridPoints: Array<{ lat: number; lon: number }>;
}

const REGIONS: Record<NinoRegionKey, RegionGridConfig> = {
  nino34: {
    name: "Niño 3.4 (Pasifik Tengah-Timur: 5°LU–5°LS, 170°BB–120°BB)",
    center: { lat: 0.0, lon: -145.0 },
    gridPoints: [
      { lat: -3, lon: -165 },
      { lat: -3, lon: -145 },
      { lat: -3, lon: -125 },
      { lat: 3, lon: -165 },
      { lat: 3, lon: -145 },
      { lat: 3, lon: -125 },
    ],
  },
  nino3: {
    name: "Niño 3 (Pasifik Timur Ekuator: 5°LU–5°LS, 150°BB–90°BB)",
    center: { lat: 0.0, lon: -120.0 },
    gridPoints: [
      { lat: -3, lon: -145 },
      { lat: -3, lon: -120 },
      { lat: -3, lon: -95 },
      { lat: 3, lon: -145 },
      { lat: 3, lon: -120 },
      { lat: 3, lon: -95 },
    ],
  },
  nino4: {
    name: "Niño 4 (Pasifik Barat-Tengah: 5°LU–5°LS, 160°BT–150°BB)",
    center: { lat: 0.0, lon: -175.0 },
    gridPoints: [
      { lat: -3, lon: 165 },
      { lat: -3, lon: 178 },
      { lat: -3, lon: -165 },
      { lat: 3, lon: 165 },
      { lat: 3, lon: 178 },
      { lat: 3, lon: -165 },
    ],
  },
  nino12: {
    name: "Niño 1+2 (Pesisir Pasifik Timur: 0°–10°LS, 90°BB–80°BB)",
    center: { lat: -5.0, lon: -85.0 },
    gridPoints: [
      { lat: -2, lon: -88 },
      { lat: -2, lon: -83 },
      { lat: -6, lon: -88 },
      { lat: -6, lon: -83 },
      { lat: -9, lon: -86 },
    ],
  },
};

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

async function saveStaleForecast(key: string, data: EnsoForecastData): Promise<void> {
  localStaleForecasts.set(key, data);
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

async function readStaleForecast(key: string): Promise<EnsoForecastData | null> {
  if (IS_VERCEL) {
    try {
      const cached = (await getCache({ namespace: "meteo" }).get(key)) as EnsoForecastData | null;
      if (cached) return cached;
    } catch {
      // Fallback to local
    }
  }
  return localStaleForecasts.get(key) || null;
}

async function computeLiveEnsoForecast(regionKey: NinoRegionKey): Promise<EnsoForecastData | null> {
  const config = REGIONS[regionKey];

  // 1. Pull live observed anomaly & 1991-2020 12-month SST climatology from canonical ENSO fetcher
  const canonicalEnso = await fetchCanonicalEnso(false);
  const clim12 =
    canonicalEnso.climatology1991_2020[regionKey] || DEFAULT_NINO_CLIMATOLOGY_1991_2020[regionKey];

  let observedAnomaly: number | null = null;
  if (regionKey === "nino34") observedAnomaly = canonicalEnso.enso.nino34;
  else if (regionKey === "nino3") observedAnomaly = canonicalEnso.enso.nino3;
  else if (regionKey === "nino4") observedAnomaly = canonicalEnso.enso.nino4;
  else if (regionKey === "nino12") observedAnomaly = canonicalEnso.enso.nino12;

  // 2. Single batch multi-point fetch to Seasonal API (daily mean SST across all 51 ensemble members)
  const lats = config.gridPoints.map((p) => p.lat).join(",");
  const lons = config.gridPoints.map((p) => p.lon).join(",");
  const apiUrl = `${SEASONAL_API_BASE}?latitude=${lats}&longitude=${lons}&daily=sea_surface_temperature_mean&timezone=UTC`;

  const response = await fetch(apiUrl, {
    cache: "no-store",
    headers: { "User-Agent": "MeteoSense-Dashboard/2.2 (+https://meteo.jeris.web.id)" },
    signal: AbortSignal.timeout(12000),
  });

  if (!response.ok) {
    throw new Error(`Seasonal API HTTP ${response.status}`);
  }

  const rawJson = await response.json();
  const locations: Array<{ daily?: Record<string, unknown> }> = Array.isArray(rawJson)
    ? rawJson
    : [rawJson];

  const firstDaily = locations[0]?.daily as Record<string, unknown> | undefined;
  const times = Array.isArray(firstDaily?.time) ? (firstDaily!.time as string[]) : [];
  if (times.length === 0) return null;

  // Identify all available ensemble member keys (control + 50 perturbed = 51 members)
  const memberKeys: string[] = [];
  if (Array.isArray(firstDaily?.sea_surface_temperature_mean)) {
    memberKeys.push("sea_surface_temperature_mean");
  }
  for (let i = 1; i <= 50; i++) {
    const key = `sea_surface_temperature_mean_member${String(i).padStart(2, "0")}`;
    if (Array.isArray(firstDaily?.[key])) {
      memberKeys.push(key);
    }
  }
  if (memberKeys.length === 0) return null;

  // 3. Spatially average across all valid ocean grid points per day & member, grouped by YYYY-MM
  const monthlyBuckets: Record<string, Record<string, number[]>> = {};

  for (let tIdx = 0; tIdx < times.length; tIdx++) {
    const monthKey = times[tIdx].substring(0, 7);
    if (!monthlyBuckets[monthKey]) {
      monthlyBuckets[monthKey] = {};
      for (const k of memberKeys) monthlyBuckets[monthKey][k] = [];
    }

    for (const k of memberKeys) {
      let spatialSum = 0;
      let spatialCnt = 0;
      for (const loc of locations) {
        const series = loc.daily?.[k] as Array<number | null> | undefined;
        const val = series?.[tIdx];
        if (typeof val === "number" && Number.isFinite(val)) {
          spatialSum += val;
          spatialCnt += 1;
        }
      }
      if (spatialCnt > 0) {
        monthlyBuckets[monthKey][k].push(spatialSum / spatialCnt);
      }
    }
  }

  const sortedMonthKeys = Object.keys(monthlyBuckets).sort();
  if (sortedMonthKeys.length === 0) return null;

  // 4. Compute raw anomalies using 12-month 1991-2020 climatology, then anchor initial lead month bias
  const monthlyMemberSst: Record<string, number[]> = {};
  for (const mKey of sortedMonthKeys) {
    const bucket = monthlyBuckets[mKey];
    const memberAverages: number[] = [];
    for (const k of memberKeys) {
      const arr = bucket[k];
      if (arr && arr.length > 0) {
        memberAverages.push(arr.reduce((a, b) => a + b, 0) / arr.length);
      }
    }
    if (memberAverages.length > 0) {
      monthlyMemberSst[mKey] = memberAverages;
    }
  }

  const validMonths = Object.keys(monthlyMemberSst).sort();
  if (validMonths.length === 0) return null;

  // Bias anchoring at lead month 0 against observed live anomaly
  let modelBiasOffset = 0;
  if (observedAnomaly !== null) {
    const firstKey = validMonths[0];
    const firstMonthIdx = Number.parseInt(firstKey.split("-")[1], 10) - 1;
    const firstClim = clim12[firstMonthIdx] ?? clim12[0];
    const firstMeanSst =
      monthlyMemberSst[firstKey].reduce((a, b) => a + b, 0) / monthlyMemberSst[firstKey].length;
    const rawFirstAnom = firstMeanSst - firstClim;
    modelBiasOffset = rawFirstAnom - observedAnomaly;
  }

  // 5. Build monthly ensemble distribution & dynamic phase probabilities (±0.5°C threshold)
  const months: EnsoForecastMonth[] = [];

  for (const mKey of validMonths) {
    const [yearStr, monthStr] = mKey.split("-");
    const year = Number.parseInt(yearStr, 10);
    const monthIdx = Number.parseInt(monthStr, 10) - 1;
    const climMonth = clim12[monthIdx] ?? clim12[0];

    const ssts = monthlyMemberSst[mKey];
    const anomalies = ssts.map((sst) =>
      Number((sst - climMonth - modelBiasOffset).toFixed(2))
    );

    const meanSst = Number((ssts.reduce((a, b) => a + b, 0) / ssts.length).toFixed(2));
    const meanAnomaly = Number(
      (anomalies.reduce((a, b) => a + b, 0) / anomalies.length).toFixed(2)
    );
    const medianAnomaly = Number(getPercentile(anomalies, 0.5).toFixed(2));
    const minAnomaly = Number(Math.min(...anomalies).toFixed(2));
    const maxAnomaly = Number(Math.max(...anomalies).toFixed(2));
    const p10Anomaly = Number(getPercentile(anomalies, 0.1).toFixed(2));
    const p25Anomaly = Number(getPercentile(anomalies, 0.25).toFixed(2));
    const p75Anomaly = Number(getPercentile(anomalies, 0.75).toFixed(2));
    const p90Anomaly = Number(getPercentile(anomalies, 0.9).toFixed(2));

    const elNinoCount = anomalies.filter((a) => a >= 0.5).length;
    const laNinaCount = anomalies.filter((a) => a <= -0.5).length;
    const neutralCount = anomalies.length - elNinoCount - laNinaCount;
    const [elNino, neutral, laNina] = normalizeThreeProbs(elNinoCount, neutralCount, laNinaCount);

    months.push({
      month: mKey,
      label: `${MONTH_NAMES_ID[monthIdx]} ${year}`,
      season: SEASON_NAMES[monthIdx] || "SEA",
      meanSst,
      meanAnomaly,
      medianAnomaly,
      minAnomaly,
      maxAnomaly,
      p10Anomaly,
      p25Anomaly,
      p75Anomaly,
      p90Anomaly,
      members: anomalies,
      probability: { elNino, neutral, laNina },
    });
  }

  // 6. Dynamic summary & probability consensus (derived strictly from 51 ensemble members)
  let peakMonth = "";
  let peakAnomaly = 0;
  let maxAbs = -1;
  for (const m of months) {
    if (Math.abs(m.meanAnomaly) > maxAbs) {
      maxAbs = Math.abs(m.meanAnomaly);
      peakAnomaly = m.meanAnomaly;
      peakMonth = m.label;
    }
  }

  const dominantPhase =
    peakAnomaly >= 0.5 ? "El Niño" : peakAnomaly <= -0.5 ? "La Niña" : "Netral";

  const now = new Date();
  const issuedDate = formatIssuedDateId(now);
  const firstMonth = months[0];
  const lastMonth = months[months.length - 1];
  const dataPeriod = `${firstMonth.month} s/d ${lastMonth.month}`;

  const outlookDiscussion = `Ensemble dinamik laut-atmosfer (${memberKeys.length} anggota fisik pada rata-rata ${config.gridPoints.length} titik grid laut zona ${config.name}, dikalibrasi terhadap normal klimatologi 1991–2020) memproyeksikan fase dominan ${dominantPhase} dengan puncak rata-rata anomali ${peakAnomaly > 0 ? "+" : ""}${peakAnomaly.toFixed(2)}°C pada ${peakMonth}.`;

  const dynamicDiscussion = `Distribusi probabilitas dihitung langsung dari ${memberKeys.length} trayektori ensemble dengan ambang batas ±0.50°C dan penjangkaran bias awal${observedAnomaly !== null ? ` (${observedAnomaly >= 0 ? "+" : ""}${observedAnomaly.toFixed(2)}°C)` : ""}. Peluang pada periode ${firstMonth.label}: El Niño ${firstMonth.probability.elNino}%, Netral ${firstMonth.probability.neutral}%, La Niña ${firstMonth.probability.laNina}%.`;

  return {
    sourceStatus: "live",
    isFallback: false,
    lastUpdated: issuedDate,
    dataPeriod,
    cacheLayer: "origin",
    sourceNote: `Proyeksi multi-titik grid laut (${config.gridPoints.length} titik) dengan koreksi siklus musiman 1991–2020 dan penjangkaran observasi terkini.`,
    region: regionKey,
    regionName: config.name,
    coordinates: config.center,
    gridPoints: config.gridPoints,
    anchorObservedAnomaly: observedAnomaly,
    baseDate: now.toISOString().substring(0, 10),
    source: "Model Prakiraan Musiman Laut-Atmosfer Global (Ensemble 51 Anggota)",
    model: "SEAS5 Coupled Ocean-Atmosphere (51 Members)",
    selectedModel: "seas5",
    availableModels: [
      {
        id: "seas5",
        name: "Ensemble Musiman Coupled 51 Anggota",
        institution: "Model Sirkulasi Laut-Atmosfer Global",
        flag: "",
        membersCount: memberKeys.length,
      },
    ],
    months,
    summary: {
      dominantPhase,
      peakMonth,
      peakAnomaly,
      outlookDiscussion,
    },
    officialConsensus: {
      source: "Konsensus Probabilitas Ensemble 51 Anggota (Ambang ±0.50°C)",
      issuedDate,
      status: `Proyeksi Fase Dominan: ${dominantPhase}`,
      discussion: dynamicDiscussion,
      seasons: months.slice(0, 6).map((m) => ({
        season: `${m.season} ${m.label.split(" ")[1] || ""}`.trim(),
        elNinoProb: m.probability.elNino,
        neutralProb: m.probability.neutral,
        laNinaProb: m.probability.laNina,
      })),
    },
  };
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const rawRegion = (searchParams.get("region") || "nino34").toLowerCase();
  const regionKey: NinoRegionKey =
    rawRegion === "nino3" || rawRegion === "nino4" || rawRegion === "nino12" ? rawRegion : "nino34";
  const refresh =
    searchParams.get("refresh") === "true" ||
    searchParams.has("_t") ||
    searchParams.has("force");

  const cacheKey = `climate:enso:forecast:v2:${regionKey}`;
  const staleKey = `climate:stale:enso:forecast:v2:${regionKey}`;

  try {
    const { value, layer } = await getRuntimeCached<EnsoForecastData | null>(
      cacheKey,
      {
        ttlSeconds: FORECAST_TTL_SEC,
        tags: ["climate", "climate-enso-forecast"],
        bypass: refresh,
        name: `enso-forecast-${regionKey}`,
      },
      () => computeLiveEnsoForecast(regionKey)
    );

    if (value) {
      if (layer === "origin") {
        await saveStaleForecast(staleKey, value);
      }
      const payload: EnsoForecastData = { ...value, cacheLayer: layer };
      return NextResponse.json(payload, {
        headers: buildCacheHeaders({
          sMaxAge: FORECAST_TTL_SEC,
          swr: 86400,
          tags: ["climate", "climate-enso-forecast"],
          isRefresh: refresh,
          xCache: layer,
        }),
      });
    }
  } catch (err) {
    console.warn(`[enso-forecast] Live compute failed for ${regionKey}:`, err);
  }

  // Try stale cache before declaring unavailable (ZERO synthetic linear fallback!)
  const stale = await readStaleForecast(staleKey);
  if (stale) {
    const payload: EnsoForecastData = {
      ...stale,
      sourceStatus: "stale-cache",
      isFallback: true,
      cacheLayer: "stale-cache",
      sourceNote:
        "Menampilkan hasil prakiraan ensemble terakhir yang tersimpan karena layanan model musiman sedang tidak merespons.",
    };
    return NextResponse.json(payload, {
      headers: buildCacheHeaders({
        sMaxAge: 600,
        swr: 3600,
        tags: ["climate", "climate-enso-forecast"],
        isRefresh: true,
        xCache: "stale-cache",
      }),
    });
  }

  return NextResponse.json(
    {
      error: "Data prakiraan musiman ENSO sementara tidak tersedia.",
      sourceStatus: "unavailable",
      isFallback: true,
      lastUpdated: "Tidak tersedia",
      dataPeriod: "—",
      region: regionKey,
      months: [],
    },
    { status: 503 }
  );
}
