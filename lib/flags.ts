import { flag } from "flags/next"
import { vercelAdapter } from "@flags-sdk/vercel"

/**
 * Vercel Flags (Hobby free tier: 10.000 flag requests/bulan, 150 overrides/bulan).
 * Dibatasi ketat hanya untuk environment non-production (preview / development)
 * agar trafik Production tidak pernah mengonsumsi kuota flag request.
 */
export function isPreviewFlagsEnabled(): boolean {
  return process.env.VERCEL_ENV !== "production"
}

export const enableWeatherNext3Flag = flag<boolean>({
  key: "enable-weathernext3",
  description:
    "Toggle eksperimental overlay WeatherNext 3 pada /api/weather/consensus (khusus Preview/Dev)",
  defaultValue: false,
  options: [
    { value: false, label: "Nonaktif" },
    { value: true, label: "Aktif" },
  ],
  adapter: vercelAdapter,
})

/**
 * Evaluasi aman:
 * - Production: tidak memanggil Vercel Flags (0 kuota), fallback ke env statis.
 * - Preview / Development: membaca Vercel Flags + override Flags Explorer,
 *   dengan fallback aman jika kredensial lokal belum ditarik.
 */
export async function getWeatherNext3Flag(): Promise<boolean> {
  if (!isPreviewFlagsEnabled()) {
    return process.env.ENABLE_WEATHERNEXT3 === "true"
  }

  try {
    return await enableWeatherNext3Flag()
  } catch {
    return process.env.ENABLE_WEATHERNEXT3 === "true"
  }
}
