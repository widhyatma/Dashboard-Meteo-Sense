import { MetadataRoute } from "next"

function resolveBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/+$/, "")
  if (configured) return configured
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`
  return "https://meteo.jeris.web.id"
}

export default function sitemap(): MetadataRoute.Sitemap {
  if (process.env.VERCEL_ENV !== "production") {
    return []
  }

  const baseUrl = resolveBaseUrl()

  return [
    {
      url: baseUrl,
      lastModified: new Date(),
    },
  ]
}