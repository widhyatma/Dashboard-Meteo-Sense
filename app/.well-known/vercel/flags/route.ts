import { NextRequest } from "next/server"
import { createFlagsDiscoveryEndpoint } from "flags/next"
import { getProviderData } from "@flags-sdk/vercel"
import * as flags from "@/lib/flags"

const discoveryHandler = createFlagsDiscoveryEndpoint(async () => {
  return getProviderData(flags)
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
