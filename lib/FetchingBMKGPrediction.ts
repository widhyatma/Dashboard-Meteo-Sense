import { resolveBmkgWeatherDesc } from "@/lib/bmkgWeatherCodes";

export interface BMKGOutputData {
  tanggal: string;
  suhu: number | null;
  tutupanAwan: number | null;
  curahHujan: number | null;
  kodeCuaca: number | null;
  weather_desc: string;
  weather_desc_en: string;
  derajatAngin: number | null;
  asalAngin: string;
  tujuAngin: string;
  kecepatanAngin: number | null;
  kelembapan: number | null;
  visual: number | null; // dalam km
  visualText: string | null;
  time_index: string;
  analysis_date: string;
  image: string;
  utc_datetime: string;
  local_datetime: string;
}

const DEFAULT_ADM4 = "33.05.05.2009"; // Jerukagung, Klirong, Kebumen

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function normalizeIconUrl(rawUrl: unknown): string {
  if (typeof rawUrl !== "string" || !rawUrl) return "";
  try {
    return new URL(rawUrl).toString();
  } catch {
    return encodeURI(rawUrl);
  }
}

function extractRawForecasts(json: unknown): Record<string, unknown>[] {
  if (!json || typeof json !== "object") return [];
  const payload = json as Record<string, unknown>;

  // Format API route versi baru: { location, current, daily, hourly }
  if (Array.isArray(payload.hourly)) {
    return payload.hourly.filter(
      (item): item is Record<string, unknown> =>
        Boolean(item) && typeof item === "object",
    );
  }

  // Format mentah BMKG: { lokasi, data: [{ lokasi, cuaca: [[...]] }] }
  if (Array.isArray(payload.data)) {
    return payload.data
      .flat(Infinity)
      .flatMap((entry) => {
        if (entry && typeof entry === "object" && "cuaca" in entry) {
          const cuaca = (entry as { cuaca?: unknown }).cuaca;
          return Array.isArray(cuaca) ? cuaca.flat(Infinity) : [];
        }
        return [];
      })
      .filter(
        (item): item is Record<string, unknown> =>
          Boolean(item) && typeof item === "object",
      );
  }

  return [];
}

export async function fetchBMKGData(
  areaCode: string = DEFAULT_ADM4,
  options?: { signal?: AbortSignal },
): Promise<BMKGOutputData[]> {
  try {
    const response = await fetch(
      `/api/weather/bmkg?adm4=${encodeURIComponent(areaCode)}`,
      { signal: options?.signal },
    );

    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new Error(body?.error || `HTTP error! status: ${response.status}`);
    }

    const json: unknown = await response.json();
    const rawForecasts = extractRawForecasts(json);

    if (rawForecasts.length === 0) {
      throw new Error("Struktur respons prakiraan BMKG tidak valid atau kosong.");
    }

    return rawForecasts.map((item) => {
      const rawVs = toNullableNumber(item.vs);
      // BMKG mengembalikan jarak pandang (vs) dalam meter (mis. 10000), konversi ke km
      const visualKm = rawVs !== null && rawVs > 100 ? rawVs / 1000 : rawVs;
      const kodeCuaca = toNullableNumber(item.weather);
      const resolvedDesc = resolveBmkgWeatherDesc(
        kodeCuaca,
        typeof item.weather_desc === "string" ? item.weather_desc : undefined,
        typeof item.weather_desc_en === "string" ? item.weather_desc_en : undefined,
      );

      return {
        tanggal: String(item.datetime ?? item.utc_datetime ?? ""),
        suhu: toNullableNumber(item.t),
        tutupanAwan: toNullableNumber(item.tcc),
        curahHujan: toNullableNumber(item.tp),
        kodeCuaca,
        weather_desc: resolvedDesc.id,
        weather_desc_en: resolvedDesc.en,
        derajatAngin: toNullableNumber(item.wd_deg),
        asalAngin: String(item.wd ?? ""),
        tujuAngin: String(item.wd_to ?? ""),
        kecepatanAngin: toNullableNumber(item.ws),
        kelembapan: toNullableNumber(item.hu),
        visual: visualKm,
        visualText:
          typeof item.vs_text === "string" && item.vs_text.trim() !== ""
            ? item.vs_text
            : null,
        time_index: String(item.time_index ?? ""),
        analysis_date: String(item.analysis_date ?? ""),
        image: normalizeIconUrl(item.image),
        utc_datetime: String(item.utc_datetime ?? ""),
        local_datetime: String(item.local_datetime ?? ""),
      };
    });
  } catch (error: unknown) {
    // Jangan log error jika request sengaja dibatalkan saat user ganti desa
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }

    console.error(
      "Error fetching BMKG data:",
      error instanceof Error ? error.message : error,
    );
    throw error instanceof Error
      ? error
      : new Error("Gagal memuat data prakiraan BMKG.");
  }
}