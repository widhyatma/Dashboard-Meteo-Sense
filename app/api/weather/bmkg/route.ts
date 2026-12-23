import { NextRequest, NextResponse } from "next/server";
import {
  BMKG_ADM4_CODE_PATTERN,
  buildBmkgForecastUrl,
  resolveBmkgWeatherDesc,
} from "@/lib/bmkgWeatherCodes";

const DEFAULT_ADM4 = "33.05.05.2009";
const REVALIDATE_SECONDS = 600;
const FETCH_TIMEOUT_MS = 8_000;

interface BmkgLocation {
  adm1: string;
  adm2: string;
  adm3: string;
  adm4: string;
  provinsi: string;
  kotkab: string;
  kecamatan: string;
  desa: string;
  lat: number;
  lon: number;
  timezone: string;
  type?: string;
}

interface BmkgForecastItem {
  datetime?: string;
  utc_datetime: string;
  local_datetime: string;
  t: number;
  tcc: number;
  tp?: number | null;
  weather: number;
  weather_desc: string;
  weather_desc_en: string;
  wd_deg?: number | null;
  wd: string;
  wd_to?: string;
  ws: number;
  hu: number;
  vs?: number | null;
  vs_text: string | null;
  time_index?: string;
  analysis_date: string;
  image?: string;
}

interface BmkgApiResponse {
  lokasi?: BmkgLocation;
  data?: Array<{
    lokasi: BmkgLocation;
    cuaca: BmkgForecastItem[][];
  }>;
}

function normalizeIconUrl(rawUrl?: string): string {
  if (!rawUrl) return "";
  try {
    return new URL(rawUrl).toString();
  } catch {
    return rawUrl;
  }
}

function errorResponse(message: string, status: number, extraHeaders?: HeadersInit) {
  return NextResponse.json(
    { error: message },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
        ...extraHeaders,
      },
    },
  );
}

function normalizeBmkgPayload(raw: BmkgApiResponse) {
  const entry = raw.data?.[0];
  if (!entry || !Array.isArray(entry.cuaca)) {
    return null;
  }

  const daily = entry.cuaca.map((dayGroup) =>
    dayGroup.map((item) => {
      const resolvedDesc = resolveBmkgWeatherDesc(
        item.weather,
        item.weather_desc,
        item.weather_desc_en,
      );
      return {
        ...item,
        weather_desc: resolvedDesc.id,
        weather_desc_en: resolvedDesc.en,
        image: normalizeIconUrl(item.image),
      };
    }),
  );

  const hourly = daily.flat();

  return {
    location: {
      ...entry.lokasi,
      timezone: raw.lokasi?.timezone ?? entry.lokasi.timezone,
      utcOffset: entry.lokasi.timezone,
    },
    analysisDate: hourly[0]?.analysis_date ?? null,
    current: hourly[0] ?? null,
    daily,
    hourly,
  };
}

export async function GET(request: NextRequest) {
  const adm4 = (request.nextUrl.searchParams.get("adm4") ?? DEFAULT_ADM4).trim();
  const returnRaw = request.nextUrl.searchParams.get("raw") === "1";

  if (!BMKG_ADM4_CODE_PATTERN.test(adm4)) {
    return errorResponse("Kode wilayah ADM4 tidak valid. Format: XX.XX.XX.XXXX", 400);
  }

  const upstreamUrl = buildBmkgForecastUrl(adm4);

  try {
    const response = await fetch(upstreamUrl, {
      headers: {
        Accept: "application/json",
        "User-Agent": "MeteoSense-Dashboard/4.0",
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      next: {
        revalidate: REVALIDATE_SECONDS,
        tags: [`bmkg-forecast-${adm4}`],
      },
    });

    if (!response.ok) {
      if (response.status === 404) {
        return errorResponse("BMKG belum menyediakan prakiraan untuk desa yang dipilih.", 404);
      }

      if (response.status === 429) {
        const retryAfter = response.headers.get("retry-after");
        return errorResponse(
          "Layanan BMKG sedang membatasi permintaan. Silakan coba kembali sesaat lagi.",
          429,
          retryAfter ? { "Retry-After": retryAfter } : undefined,
        );
      }

      const safeStatus = response.status >= 500 ? 502 : response.status;
      return errorResponse(`BMKG mengembalikan status ${response.status}.`, safeStatus);
    }

    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.includes("application/json")) {
      return errorResponse("Format respons BMKG tidak valid (bukan JSON).", 502);
    }

    const rawData = (await response.json()) as BmkgApiResponse;
    const normalized = normalizeBmkgPayload(rawData);

    if (!normalized) {
      return errorResponse("Data prakiraan cuaca BMKG kosong untuk wilayah ini.", 404);
    }

    return NextResponse.json(returnRaw ? rawData : normalized, {
      headers: {
        "Cache-Control": `public, s-maxage=${REVALIDATE_SECONDS}, stale-while-revalidate=${REVALIDATE_SECONDS * 2}`,
      },
    });
  } catch (error) {
    if (error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError")) {
      console.error(`BMKG forecast timeout for adm4=${adm4}`);
      return errorResponse("Permintaan ke server BMKG melewati batas waktu.", 504);
    }

    console.error(`BMKG forecast proxy error for adm4=${adm4}:`, error);
    return errorResponse("Tidak dapat menghubungi layanan prakiraan BMKG.", 502);
  }
}