import { NextResponse } from "next/server";
import { listPublicPwsLinks } from "@/lib/pws-sync/configStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Mengembalikan daftar tautan stasiun PWS publik (Windy & Weather Underground)
 * tanpa pernah menyertakan stationKey, password, bias, atau metadata sensitif.
 */
export async function GET() {
  try {
    const links = await listPublicPwsLinks();
    return NextResponse.json(
      { ok: true, links },
      {
        status: 200,
        headers: {
          "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600",
        },
      }
    );
  } catch {
    return NextResponse.json(
      { ok: true, links: [] },
      {
        status: 200,
        headers: {
          "Cache-Control": "public, s-maxage=60",
        },
      }
    );
  }
}
