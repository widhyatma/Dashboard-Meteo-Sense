// app/api/reanalysis/geocode/route.ts
import { NextResponse } from "next/server";
import { buildCacheHeaders } from "@/lib/server/vercelCache";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const name = searchParams.get("name");

  if (!name) {
    return NextResponse.json({ error: "name parameter is required" }, { status: 400 });
  }

  try {
    const response = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=10&language=id&format=json`
    );

    if (!response.ok) {
      throw new Error(`Open-Meteo Geocoding responded with ${response.status}`);
    }

    const data = await response.json();
    return NextResponse.json(data, {
      headers: buildCacheHeaders({
        sMaxAge: 3600,
        swr: 86400,
        tags: ["reanalysis-geocode"],
      }),
    });
  } catch (error: any) {
    console.error("Error in GET /api/reanalysis/geocode:", error);
    return NextResponse.json({ error: error.message || "Internal Server Error" }, { status: 500 });
  }
}
