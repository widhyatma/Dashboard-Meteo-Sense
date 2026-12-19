// app/api/monsoon-indices/route.ts
import { NextRequest, NextResponse } from "next/server";

export const revalidate = 21600; // 6 hours cache

export type MonsoonModelKey = "ecmwf_ifs025" | "gfs_seamless";

interface MonsoonModelConfig {
  id: MonsoonModelKey;
  label: string;
  forecastDays: number;
  pastDays: number;
  dataSource: string;
}

const DEFAULT_MODEL: MonsoonModelKey = "ecmwf_ifs025";

const MODEL_CONFIGS: Record<MonsoonModelKey, MonsoonModelConfig> = {
  ecmwf_ifs025: {
    id: "ecmwf_ifs025",
    label: "IFS 0.25°",
    forecastDays: 15,
    pastDays: 30,
    dataSource:
      "ECMWF IFS 0.25° Pressure-Level Analysis & 15-Day Forecast (via Open-Meteo Multi-Point Spatial Mean)",
  },
  gfs_seamless: {
    id: "gfs_seamless",
    label: "GFS Seamless",
    forecastDays: 16,
    pastDays: 30,
    dataSource:
      "NOAA GFS Seamless Pressure-Level Analysis & 16-Day Forecast (via Open-Meteo Multi-Point Spatial Mean)",
  },
};

const MODEL_ALIASES: Record<string, MonsoonModelKey> = {
  ecmwf: "ecmwf_ifs025",
  ecmwf_ifs025: "ecmwf_ifs025",
  ifs: "ecmwf_ifs025",
  gfs: "gfs_seamless",
  gfs_seamless: "gfs_seamless",
};

function resolveModelParam(raw: string | null): MonsoonModelKey | null {
  if (!raw || !raw.trim()) return DEFAULT_MODEL;
  return MODEL_ALIASES[raw.trim().toLowerCase()] ?? null;
}

export interface MonsoonDailyPoint {
  date: string;
  ausmi: number; // m/s — Australian-Indonesian Monsoon Index (U850)
  wnpmi: number; // m/s — Western North Pacific Monsoon Index (U850 shear)
  scsmi: number; // m/s — South China Sea Monsoon Index (U850)
  csi: number; // m/s — Cold Surge Index SCS (V925)
  cens: number; // m/s — Cross-Equatorial Northerly Surge (V925)
  wyi: number; // m/s — Webster-Yang Index (U850 - U200)
  sasmi: number; // m/s — South Asian Summer Monsoon Index (V850 - V200)
  easmi: number; // m/s — East Asian Summer Monsoon Index (U850 shear)
  imi: number; // m/s — Indian Monsoon Index (U850 shear)
  eawmi: number; // m/s — East Asian Winter Monsoon Index (U300 shear)
  wci: number; // m/s — Walker Circulation Wind Shear Proxy (U200 - U850)
}

export interface MonsoonIndexMetric {
  value: number;
  unit: "m/s";
  status: string;
  description: string;
  isActive?: boolean;
}

export interface IndonesiaMonsoonSummary {
  monsoonRegime: "Muson Barat (Baratan)" | "Muson Timur (Timuran)" | "Transisi / Netral";
  surgeStatus:
  | "Seruakan Lintas Ekuator Aktif"
  | "Seruakan Dingin SCS Aktif"
  | "Waspada Seruakan"
  | "Normal";
  isSurgeActive: boolean;
  isCensActive: boolean;
  indonesiaImpact: string;
  ausmi: number;
  csi: number;
  cens: number;
  eawmi: number;
}

export interface MonsoonIndicesResponse {
  lastUpdated: string;
  referenceDate: string;
  model: MonsoonModelKey;
  modelLabel: string;
  pastDays: number;
  forecastDays: number;
  dataSource: string;
  current: {
    ausmi: MonsoonIndexMetric;
    wnpmi: MonsoonIndexMetric;
    scsmi: MonsoonIndexMetric;
    csi: MonsoonIndexMetric & { isSurgeActive: boolean };
    cens: MonsoonIndexMetric & { isCensActive: boolean };
    wyi: MonsoonIndexMetric;
    sasmi: MonsoonIndexMetric;
    easmi: MonsoonIndexMetric;
    imi: MonsoonIndexMetric;
    eawmi: MonsoonIndexMetric;
    wci: MonsoonIndexMetric;
    indonesiaSummary: IndonesiaMonsoonSummary;
  };
  timeSeries: MonsoonDailyPoint[];
}

type Coord = readonly [lat: number, lon: number];

interface OpenMeteoHourly {
  time?: string[];
  wind_speed_925hPa?: (number | null)[];
  wind_direction_925hPa?: (number | null)[];
  wind_speed_850hPa?: (number | null)[];
  wind_direction_850hPa?: (number | null)[];
  wind_speed_300hPa?: (number | null)[];
  wind_direction_300hPa?: (number | null)[];
  wind_speed_200hPa?: (number | null)[];
  wind_direction_200hPa?: (number | null)[];
}

interface OpenMeteoLocationResponse {
  latitude: number;
  longitude: number;
  hourly?: OpenMeteoHourly;
}

// --- Definisi Kotak Sampel Multi-Titik per Indeks ---

const REGIONS_850 = {
  // AUSMI: 5°S–15°S, 110°E–130°E (Kajikawa et al., 2010)
  ausmi: [
    [-7.5, 115.0],
    [-7.5, 125.0],
    [-12.5, 115.0],
    [-12.5, 125.0],
  ],
  // WNPMI Selatan: 5°N–15°N, 100°E–130°E (Wang & Fan, 1999)
  wnpmiTrop: [
    [7.5, 105.0],
    [7.5, 125.0],
    [12.5, 105.0],
    [12.5, 125.0],
  ],
  // WNPMI Utara: 20°N–30°N, 110°E–140°E (Wang & Fan, 1999)
  wnpmiSub: [
    [22.5, 115.0],
    [22.5, 135.0],
    [27.5, 115.0],
    [27.5, 135.0],
  ],
  // SCSMI: 5°N–15°N, 110°E–120°E (Wang et al., 2004)
  scsmi: [
    [7.5, 112.5],
    [7.5, 117.5],
    [12.5, 112.5],
    [12.5, 117.5],
  ],
  // EASMI Selatan: 10°N–20°N, 100°E–150°E (Zhang et al., 2003)
  easmiSouth: [
    [12.5, 115.0],
    [12.5, 140.0],
    [17.5, 115.0],
    [17.5, 140.0],
  ],
  // EASMI Utara: 25°N–35°N, 100°E–150°E (Zhang et al., 2003)
  easmiNorth: [
    [27.5, 115.0],
    [27.5, 140.0],
    [32.5, 115.0],
    [32.5, 140.0],
  ],
  // IMI Selatan: 5°N–15°N, 40°E–80°E (Wang & Fan, 1999)
  imiSouth: [
    [7.5, 50.0],
    [7.5, 70.0],
    [12.5, 50.0],
    [12.5, 70.0],
  ],
  // IMI Utara: 20°N–30°N, 70°E–90°E (Wang & Fan, 1999)
  imiNorth: [
    [22.5, 75.0],
    [22.5, 85.0],
    [27.5, 75.0],
    [27.5, 85.0],
  ],
} as const satisfies Record<string, readonly Coord[]>;

const REGIONS_925 = {
  // CSI (South China Sea Cold Surge): 10°N–15°N, 110°E–115°E (Chang et al., 2005)
  csi: [
    [10.0, 110.0],
    [10.0, 115.0],
    [15.0, 110.0],
    [15.0, 115.0],
  ],
  // CENS (Cross-Equatorial Northerly Surge): 5°S–0°, 105°E–115°E (Hattori et al., 2011)
  cens: [
    [-1.0, 107.5],
    [-1.0, 112.5],
    [-4.0, 107.5],
    [-4.0, 112.5],
  ],
} as const satisfies Record<string, readonly Coord[]>;

const REGIONS_850_200 = {
  // WYI (Webster-Yang): 0°–20°N, 40°E–110°E (Webster & Yang, 1992)
  wyi: [
    [5.0, 55.0],
    [5.0, 75.0],
    [5.0, 95.0],
    [15.0, 55.0],
    [15.0, 75.0],
    [15.0, 95.0],
  ],
  // SASMI (Goswami et al., 1999): 10°N–30°N, 70°E–110°E
  sasmi: [
    [15.0, 80.0],
    [15.0, 100.0],
    [25.0, 80.0],
    [25.0, 100.0],
  ],
  // WCI (Walker Circulation Wind Shear Proxy): 5°S–5°N, 150°E–170°W
  wci: [
    [-2.5, 160.0],
    [-2.5, -175.0],
    [2.5, 160.0],
    [2.5, -175.0],
  ],
} as const satisfies Record<string, readonly Coord[]>;

const REGIONS_300 = {
  // EAWMI Selatan: 27.5°N–37.5°N, 110°E–170°E (Jhun & Lee, 2004)
  eawmiSouth: [
    [30.0, 125.0],
    [30.0, 155.0],
    [35.0, 125.0],
    [35.0, 155.0],
  ],
  // EAWMI Utara: 50°N–60°N, 80°E–140°E (Jhun & Lee, 2004)
  eawmiNorth: [
    [52.5, 95.0],
    [52.5, 125.0],
    [57.5, 95.0],
    [57.5, 125.0],
  ],
} as const satisfies Record<string, readonly Coord[]>;

// --- Network & Math Helpers ---

async function fetchJsonWithRetry<T>(
  url: string,
  retries = 2,
  timeoutMs = 15000
): Promise<T> {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        next: { revalidate: 21600 },
        headers: { "User-Agent": "MeteoSense-Dashboard/2.0" },
      });
      if (!res.ok) {
        const err = new Error(`HTTP ${res.status}: ${res.statusText}`);
        if (res.status === 429 && attempt < retries) {
          await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
          continue;
        }
        throw err;
      }
      return (await res.json()) as T;
    } catch (err) {
      if (attempt === retries) throw err;
      await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error("Gagal mengambil data Open-Meteo setelah percobaan ulang");
}

async function fetchMultiPointBatch<T extends Record<string, readonly Coord[]>>(
  regions: T,
  hourlyVars: string,
  modelConfig: MonsoonModelConfig
): Promise<Record<keyof T, OpenMeteoHourly[]>> {
  const keys = Object.keys(regions) as (keyof T)[];
  const lats: number[] = [];
  const lons: number[] = [];

  for (const key of keys) {
    for (const [lat, lon] of regions[key]) {
      lats.push(lat);
      lons.push(lon);
    }
  }

  const url =
    `https://api.open-meteo.com/v1/forecast` +
    `?latitude=${lats.join(",")}` +
    `&longitude=${lons.join(",")}` +
    `&hourly=${hourlyVars}` +
    `&models=${modelConfig.id}` +
    `&wind_speed_unit=ms` +
    `&past_days=${modelConfig.pastDays}` +
    `&forecast_days=${modelConfig.forecastDays}` +
    `&timezone=Asia%2FJakarta`;

  const raw = await fetchJsonWithRetry<OpenMeteoLocationResponse | OpenMeteoLocationResponse[]>(url);
  const list = Array.isArray(raw) ? raw : [raw];

  if (list.length !== lats.length) {
    throw new Error(`Jumlah lokasi Open-Meteo tidak cocok (${list.length} vs ${lats.length})`);
  }

  const result = {} as Record<keyof T, OpenMeteoHourly[]>;
  let cursor = 0;

  for (const key of keys) {
    const count = regions[key].length;
    const slice = list.slice(cursor, cursor + count).map((item) => item?.hourly ?? {});
    result[key] = slice;
    cursor += count;
  }

  return result;
}

const DEG_TO_RAD = Math.PI / 180;

const isValidNum = (v: number | null | undefined): v is number =>
  typeof v === "number" && Number.isFinite(v);

function toU(speed: number | null | undefined, dirDeg: number | null | undefined): number | null {
  if (!isValidNum(speed) || !isValidNum(dirDeg)) return null;
  return -speed * Math.sin(dirDeg * DEG_TO_RAD);
}

function toV(speed: number | null | undefined, dirDeg: number | null | undefined): number | null {
  if (!isValidNum(speed) || !isValidNum(dirDeg)) return null;
  return -speed * Math.cos(dirDeg * DEG_TO_RAD);
}

function meanOrNull(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

function round2(value: number): number {
  return Number(value.toFixed(2));
}

function spatialWindMean(
  locations: OpenMeteoHourly[],
  hourIdx: number,
  speedKey: keyof OpenMeteoHourly,
  dirKey: keyof OpenMeteoHourly,
  component: "u" | "v"
): number | null {
  const vals: number[] = [];
  for (const loc of locations) {
    const spdArr = loc[speedKey] as (number | null)[] | undefined;
    const dirArr = loc[dirKey] as (number | null)[] | undefined;
    const val =
      component === "u"
        ? toU(spdArr?.[hourIdx], dirArr?.[hourIdx])
        : toV(spdArr?.[hourIdx], dirArr?.[hourIdx]);
    if (val !== null) vals.push(val);
  }
  return meanOrNull(vals);
}

function spatialVerticalShearMean(
  locations: OpenMeteoHourly[],
  hourIdx: number,
  component: "u" | "v",
  mode: "850-200" | "200-850"
): number | null {
  const vals: number[] = [];
  for (const loc of locations) {
    const c850 =
      component === "u"
        ? toU(loc.wind_speed_850hPa?.[hourIdx], loc.wind_direction_850hPa?.[hourIdx])
        : toV(loc.wind_speed_850hPa?.[hourIdx], loc.wind_direction_850hPa?.[hourIdx]);
    const c200 =
      component === "u"
        ? toU(loc.wind_speed_200hPa?.[hourIdx], loc.wind_direction_200hPa?.[hourIdx])
        : toV(loc.wind_speed_200hPa?.[hourIdx], loc.wind_direction_200hPa?.[hourIdx]);

    if (c850 !== null && c200 !== null) {
      vals.push(mode === "850-200" ? c850 - c200 : c200 - c850);
    }
  }
  return meanOrNull(vals);
}

// --- Route Handler ---

export async function GET(req: NextRequest) {
  const rawModel = req.nextUrl.searchParams.get("model");
  const modelKey = resolveModelParam(rawModel);

  if (!modelKey) {
    return NextResponse.json(
      {
        error: `Model '${rawModel}' tidak didukung.`,
        details: "Gunakan model=ecmwf_ifs025 atau model=gfs_seamless.",
      },
      { status: 400 }
    );
  }

  const modelConfig = MODEL_CONFIGS[modelKey];

  try {
    const [batch850, batch925, batch850_200, batch300] = await Promise.all([
      fetchMultiPointBatch(REGIONS_850, "wind_speed_850hPa,wind_direction_850hPa", modelConfig),
      fetchMultiPointBatch(REGIONS_925, "wind_speed_925hPa,wind_direction_925hPa", modelConfig),
      fetchMultiPointBatch(
        REGIONS_850_200,
        "wind_speed_850hPa,wind_direction_850hPa,wind_speed_200hPa,wind_direction_200hPa",
        modelConfig
      ),
      fetchMultiPointBatch(REGIONS_300, "wind_speed_300hPa,wind_direction_300hPa", modelConfig),
    ]);

    const times = batch850.ausmi[0]?.time;
    if (!times || times.length === 0) {
      throw new Error("Deret waktu angin monsun Open-Meteo tidak tersedia");
    }

    type DailyBucket = {
      ausmi: number[];
      wnpmi: number[];
      scsmi: number[];
      csi: number[];
      cens: number[];
      wyi: number[];
      sasmi: number[];
      easmi: number[];
      imi: number[];
      eawmi: number[];
      wci: number[];
    };

    const dailyBuckets = new Map<string, DailyBucket>();

    for (let i = 0; i < times.length; i++) {
      const day = times[i].slice(0, 10);
      let b = dailyBuckets.get(day);
      if (!b) {
        b = {
          ausmi: [],
          wnpmi: [],
          scsmi: [],
          csi: [],
          cens: [],
          wyi: [],
          sasmi: [],
          easmi: [],
          imi: [],
          eawmi: [],
          wci: [],
        };
        dailyBuckets.set(day, b);
      }

      // 1. AUSMI: U850 (5°S–15°S, 110°E–130°E)
      const uAus = spatialWindMean(batch850.ausmi, i, "wind_speed_850hPa", "wind_direction_850hPa", "u");
      if (uAus !== null) b.ausmi.push(uAus);

      // 2. WNPMI: U850(5–15°N, 100–130°E) - U850(20–30°N, 110–140°E)
      const uWnpTrop = spatialWindMean(batch850.wnpmiTrop, i, "wind_speed_850hPa", "wind_direction_850hPa", "u");
      const uWnpSub = spatialWindMean(batch850.wnpmiSub, i, "wind_speed_850hPa", "wind_direction_850hPa", "u");
      if (uWnpTrop !== null && uWnpSub !== null) b.wnpmi.push(uWnpTrop - uWnpSub);

      // 3. SCSMI: U850 (5–15°N, 110–120°E)
      const uScs = spatialWindMean(batch850.scsmi, i, "wind_speed_850hPa", "wind_direction_850hPa", "u");
      if (uScs !== null) b.scsmi.push(uScs);

      // 4. CSI: V925 (10–15°N, 110–115°E)
      const vCsi = spatialWindMean(batch925.csi, i, "wind_speed_925hPa", "wind_direction_925hPa", "v");
      if (vCsi !== null) b.csi.push(vCsi);

      // 5. CENS: V925 (5°S–0°, 105–115°E)
      const vCens = spatialWindMean(batch925.cens, i, "wind_speed_925hPa", "wind_direction_925hPa", "v");
      if (vCens !== null) b.cens.push(vCens);

      // 6. WYI: U850 - U200 (0–20°N, 40–110°E)
      const wyiVal = spatialVerticalShearMean(batch850_200.wyi, i, "u", "850-200");
      if (wyiVal !== null) b.wyi.push(wyiVal);

      // 7. SASMI: V850 - V200 (10–30°N, 70–110°E)
      const sasmiVal = spatialVerticalShearMean(batch850_200.sasmi, i, "v", "850-200");
      if (sasmiVal !== null) b.sasmi.push(sasmiVal);

      // 8. EASMI: U850(10–20°N, 100–150°E) - U850(25–35°N, 100–150°E)
      const uEasS = spatialWindMean(batch850.easmiSouth, i, "wind_speed_850hPa", "wind_direction_850hPa", "u");
      const uEasN = spatialWindMean(batch850.easmiNorth, i, "wind_speed_850hPa", "wind_direction_850hPa", "u");
      if (uEasS !== null && uEasN !== null) b.easmi.push(uEasS - uEasN);

      // 9. IMI: U850(5–15°N, 40–80°E) - U850(20–30°N, 70–90°E)
      const uImiS = spatialWindMean(batch850.imiSouth, i, "wind_speed_850hPa", "wind_direction_850hPa", "u");
      const uImiN = spatialWindMean(batch850.imiNorth, i, "wind_speed_850hPa", "wind_direction_850hPa", "u");
      if (uImiS !== null && uImiN !== null) b.imi.push(uImiS - uImiN);

      // 10. EAWMI: U300(27.5–37.5°N, 110–170°E) - U300(50–60°N, 80–140°E)
      const uEawS = spatialWindMean(batch300.eawmiSouth, i, "wind_speed_300hPa", "wind_direction_300hPa", "u");
      const uEawN = spatialWindMean(batch300.eawmiNorth, i, "wind_speed_300hPa", "wind_direction_300hPa", "u");
      if (uEawS !== null && uEawN !== null) b.eawmi.push(uEawS - uEawN);

      // 11. WCI: U200 - U850 (5°S–5°N, 150°E–170°W) — positif = Walker kuat (basah di Indonesia)
      const wciVal = spatialVerticalShearMean(batch850_200.wci, i, "u", "200-850");
      if (wciVal !== null) b.wci.push(wciVal);
    }

    const dailyMean = (arr: number[]) => (arr.length > 0 ? round2(arr.reduce((a, c) => a + c, 0) / arr.length) : 0);

    const timePoints: MonsoonDailyPoint[] = [];

    for (const [date, b] of dailyBuckets.entries()) {
      // Pastikan hari memiliki minimal 12 jam observasi/prakiraan valid pada indeks inti
      if (b.ausmi.length < 12 || b.wnpmi.length < 12 || b.csi.length < 12 || b.cens.length < 12) {
        continue;
      }

      timePoints.push({
        date,
        ausmi: dailyMean(b.ausmi),
        wnpmi: dailyMean(b.wnpmi),
        scsmi: dailyMean(b.scsmi),
        csi: dailyMean(b.csi),
        cens: dailyMean(b.cens),
        wyi: dailyMean(b.wyi),
        sasmi: dailyMean(b.sasmi),
        easmi: dailyMean(b.easmi),
        imi: dailyMean(b.imi),
        eawmi: dailyMean(b.eawmi),
        wci: dailyMean(b.wci),
      });
    }

    if (timePoints.length === 0) {
      throw new Error("Tidak ada hari dengan data valid yang cukup untuk menghitung indeks monsun");
    }

    // Tanggal hari ini dalam WIB (Asia/Jakarta) — mencegah geser tanggal saat 00:00–06:59 WIB di server UTC
    const now = new Date();
    const todayWib = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(now);
    const todayIndex = timePoints.findIndex((t) => t.date >= todayWib);
    const current =
      todayIndex >= 0 ? timePoints[todayIndex] : timePoints[timePoints.length - 1];

    const isCsiActive = current.csi <= -8.0;
    const isCensActive = current.cens <= -5.0;

    const monsoonRegime: IndonesiaMonsoonSummary["monsoonRegime"] =
      current.ausmi > 2.0
        ? "Muson Barat (Baratan)"
        : current.ausmi < -2.0
          ? "Muson Timur (Timuran)"
          : "Transisi / Netral";

    let surgeStatus: IndonesiaMonsoonSummary["surgeStatus"] = "Normal";
    let indonesiaImpact =
      "Tidak terdeteksi seruakan dingin signifikan dari Asia; curah hujan lebih dipengaruhi dinamika monsun regional dan konveksi lokal.";

    if (isCensActive) {
      surgeStatus = "Seruakan Lintas Ekuator Aktif";
      indonesiaImpact =
        "Aliran utara 925 hPa menembus ekuator menuju Laut Jawa (CENS aktif). Meningkatkan potensi hujan lebat di Sumatra bagian selatan, Jawa bagian barat–tengah, dan Kalimantan bagian selatan.";
    } else if (isCsiActive) {
      surgeStatus = "Seruakan Dingin SCS Aktif";
      indonesiaImpact =
        "Seruakan dingin menguat di Laut Cina Selatan (CSI aktif). Pantau potensi perluasan massa udara ke Selat Karimata dan wilayah Indonesia bagian barat.";
    } else if (current.csi <= -5.0 || current.cens <= -3.0) {
      surgeStatus = "Waspada Seruakan";
      indonesiaImpact =
        "Aliran utara di Laut Cina Selatan/Selat Karimata mulai menguat. Potensi peningkatan pertumbuhan awan konvektif di Sumatra bagian timur dan Kalimantan Barat.";
    }

    const result: MonsoonIndicesResponse = {
      lastUpdated: now.toLocaleDateString("id-ID", {
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "Asia/Jakarta",
      }),
      referenceDate: current.date,
      model: modelConfig.id,
      modelLabel: modelConfig.label,
      pastDays: modelConfig.pastDays,
      forecastDays: modelConfig.forecastDays,
      dataSource: modelConfig.dataSource,
      current: {
        ausmi: {
          value: current.ausmi,
          unit: "m/s",
          status: current.ausmi > 2.0 ? "Baratan Aktif" : current.ausmi < -2.0 ? "Timuran Aktif" : "Netral",
          description:
            "Rata-rata spasial U850 (5°–15°S, 110°–130°E; Kajikawa et al., 2010). Nilai positif menandakan dominasi Muson Barat (musim hujan Jawa–Nusa Tenggara), nilai negatif menandakan Muson Timur.",
        },
        wnpmi: {
          value: current.wnpmi,
          unit: "m/s",
          status: current.wnpmi > 2.0 ? "Positif" : current.wnpmi < -2.0 ? "Negatif" : "Netral",
          description:
            "Shear horizontal U850 Pasifik Barat Laut (Wang & Fan, 1999). Saat positif kuat pada musim panas BBU, tarikan massa udara memperkuat angin timuran di Indonesia selatan.",
        },
        scsmi: {
          value: current.scsmi,
          unit: "m/s",
          status: current.scsmi > 2.0 ? "Baratan" : current.scsmi < -2.0 ? "Timuran" : "Netral",
          description:
            "Rata-rata spasial U850 di Laut Cina Selatan (5°–15°N, 110°–120°E; Wang et al., 2004). Indikator utama onset dan intensitas Monsun Musim Panas Asia Tenggara.",
        },
        csi: {
          value: current.csi,
          unit: "m/s",
          status: isCsiActive ? "Seruakan Aktif" : current.csi <= -5.0 ? "Waspada" : "Tenang",
          isSurgeActive: isCsiActive,
          isActive: isCsiActive,
          description:
            "Rata-rata spasial V925 di Laut Cina Selatan (10°–15°N, 110°–115°E; Chang et al., 2005). Nilai negatif tajam (≤ -8 m/s) menandakan seruakan dingin Siberia aktif di Laut Cina Selatan.",
        },
        cens: {
          value: current.cens,
          unit: "m/s",
          status: isCensActive ? "CENS Aktif" : current.cens <= -3.0 ? "Waspada" : "Tenang",
          isCensActive,
          isActive: isCensActive,
          description:
            "Rata-rata spasial V925 lintas ekuator (5°S–0°, 105°–115°E; Hattori et al., 2011). Nilai ≤ -5 m/s mengindikasikan seruakan utara berhasil menembus Laut Jawa dan memicu hujan intens di Jawa–Sumatra selatan.",
        },
        wyi: {
          value: current.wyi,
          unit: "m/s",
          status: current.wyi > 5.0 ? "Positif" : current.wyi < -2.0 ? "Negatif" : "Netral",
          description:
            "Indeks Webster–Yang (U850 − U200 di 0°–20°N, 40°–110°E) yang mengukur kekuatan sirkulasi monsun Asia skala benua antara troposfer bawah dan atas.",
        },
        sasmi: {
          value: current.sasmi,
          unit: "m/s",
          status: current.sasmi > 2.0 ? "Positif" : current.sasmi < -2.0 ? "Negatif" : "Netral",
          description:
            "Indeks Monsun Asia Selatan (V850 − V200 di 10°–30°N, 70°–110°E; Goswami et al., 1999) yang mencerminkan sirkulasi meridional Hadley regional dan suplai konveksi Teluk Benggala.",
        },
        easmi: {
          value: current.easmi,
          unit: "m/s",
          status: current.easmi > 2.0 ? "Positif" : current.easmi < -2.0 ? "Negatif" : "Netral",
          description:
            "Shear horizontal U850 Monsun Musim Panas Asia Timur (10°–20°N minus 25°–35°N, 100°–150°E; Zhang et al., 2003) terkait dinamika palung monsun dan front Meiyu/Baiu.",
        },
        imi: {
          value: current.imi,
          unit: "m/s",
          status: current.imi > 2.0 ? "Positif" : current.imi < -2.0 ? "Negatif" : "Netral",
          description:
            "Indian Monsoon Index (U850 selatan minus utara; Wang & Fan, 1999). Pasangan resmi WNPMI untuk memantau kekuatan jet baratan Laut Arab dan monsun India.",
        },
        eawmi: {
          value: current.eawmi,
          unit: "m/s",
          status:
            current.eawmi > 25.0
              ? "Monsun Dingin Kuat"
              : current.eawmi > 10.0
                ? "Aktif"
                : "Lemah",
          description:
            "Shear horizontal U300 Asia Timur (27,5°–37,5°N minus 50°–60°N; Jhun & Lee, 2004). Mengukur intensitas jet subtropis pendorong Monsun Musim Dingin Asia Timur dan seruakan dingin (Nov–Mar).",
        },
        wci: {
          value: current.wci,
          unit: "m/s",
          status:
            current.wci > 8.0
              ? "Walker Kuat"
              : current.wci < -2.0
                ? "Walker Melemah"
                : "Netral",
          description:
            "Proksi shear vertikal Sirkulasi Walker (U200 − U850 di 5°S–5°N, 150°E–170°W). Nilai positif kuat mencerminkan angin pasat timuran mantap (cenderung basah di Indonesia); nilai rendah/negatif menandakan pelemahan Walker.",
        },
        indonesiaSummary: {
          monsoonRegime,
          surgeStatus,
          isSurgeActive: isCsiActive || isCensActive,
          isCensActive,
          indonesiaImpact,
          ausmi: current.ausmi,
          csi: current.csi,
          cens: current.cens,
          eawmi: current.eawmi,
        },
      },
      timeSeries: timePoints,
    };

    return NextResponse.json(result, {
      headers: {
        "Cache-Control": "public, s-maxage=21600, stale-while-revalidate=43200",
      },
    });
  } catch (error: any) {
    console.error("Error fetching Monsoon Indices:", error);
    return NextResponse.json(
      {
        error: "Gagal memproses data Indeks Monsun & Sirkulasi Regional",
        details: error?.message,
      },
      { status: 500 }
    );
  }
}