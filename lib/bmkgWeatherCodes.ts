// lib/bmkgWeatherCodes.ts
// Spesifikasi resmi endpoint prakiraan cuaca publik BMKG:
// https://www.bmkg.go.id/publik/cuaca/{kode_wilayah_tingkat_iv}
// Kode wilayah administrasi tingkat IV (kelurahan/desa) mengacu pada
// Keputusan Menteri Dalam Negeri Nomor 100.1.1-6117 Tahun 2022 (format: XX.XX.XX.XXXX).

export const BMKG_FORECAST_BASE_URL = "https://www.bmkg.go.id/publik/cuaca";
export const BMKG_ADM4_CODE_PATTERN = /^\d{2}(?:\.\d{2}){2}\.\d{4}$/;

export interface BmkgWeatherCodeEntry {
  id: string;
  en: string;
}

export const BMKG_WEATHER_CODES: Readonly<Record<number, BmkgWeatherCodeEntry>> = {
  0: { id: "Cerah", en: "Sunny" },
  1: { id: "Cerah", en: "Sunny" },
  2: { id: "Cerah Berawan", en: "Partly Cloudy" },
  3: { id: "Berawan", en: "Mostly Cloudy" },
  4: { id: "Berawan Tebal", en: "Overcast" },
  10: { id: "Udara Kabur", en: "Mist/Haze" },
  17: { id: "Petir", en: "Thunder" },
  45: { id: "Kabut/Asap", en: "Fog/Smoke" },
  60: { id: "Hujan Ringan", en: "Light Rain" },
  61: { id: "Hujan Ringan", en: "Light Rain" },
  63: { id: "Hujan Sedang", en: "Moderate Rain" },
  65: { id: "Hujan Lebat", en: "Heavy Rain" },
  95: { id: "Hujan Petir", en: "Thunderstorm" },
  96: { id: "Hujan Petir", en: "Thunderstorm" },
  99: { id: "Hujan Petir", en: "Thunderstorm" },
};

export function isValidBmkgAdm4Code(code: string | null | undefined): boolean {
  return typeof code === "string" && BMKG_ADM4_CODE_PATTERN.test(code.trim());
}

export function buildBmkgForecastUrl(adm4: string): string {
  return `${BMKG_FORECAST_BASE_URL}/${encodeURIComponent(adm4.trim())}`;
}

export function resolveBmkgWeatherDesc(
  code: number | string | null | undefined,
  descId?: string | null,
  descEn?: string | null
): BmkgWeatherCodeEntry {
  const numericCode =
    typeof code === "number"
      ? code
      : typeof code === "string" && code.trim() !== ""
        ? Number(code)
        : NaN;
  const mapped = Number.isFinite(numericCode)
    ? BMKG_WEATHER_CODES[numericCode]
    : undefined;

  const cleanId = typeof descId === "string" ? descId.trim() : "";
  const cleanEn = typeof descEn === "string" ? descEn.trim() : "";

  return {
    id: cleanId || mapped?.id || "Tidak diketahui",
    en: cleanEn || mapped?.en || "Unknown",
  };
}
