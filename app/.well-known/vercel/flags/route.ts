import { NextRequest } from "next/server"
import { createFlagsDiscoveryEndpoint } from "flags/next"
import { getProviderData } from "@flags-sdk/vercel"
import { enableWeatherNext3Flag } from "@/lib/flags"

const discoveryHandler = createFlagsDiscoveryEndpoint(async () => {
  return getProviderData({ enableWeatherNext3Flag })
})

/**
 * Endpoint Flags Explorer untuk Vercel Toolbar.
 * Dinonaktifkan di Production agar fitur tetap eksklusif di Preview / Development.
 */
export async function GET(request: NextRequest) {
  if (process.env.VERCEL_ENV === "production") {
    return new Response(null, { status: 404 })
  }

  return discoveryHandler(request)
}
