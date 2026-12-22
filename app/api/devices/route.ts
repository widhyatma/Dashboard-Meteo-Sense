import { NextResponse } from "next/server";
import { getAdminCachedDevicesFromFirestore } from "@/lib/server/adminDeviceCache";
import { requireAuthenticatedOrCron } from "@/lib/server/nodeHealthAuth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const authResult = await requireAuthenticatedOrCron(request);
  if (!authResult.ok) {
    return authResult.response;
  }

  const { searchParams } = new URL(request.url);
  const requestedUserId = searchParams.get("userId");
  const userId =
    requestedUserId || (authResult.mode === "firebase" ? authResult.uid : null);
  const forceRefresh = searchParams.get("refresh") === "true";

  if (!userId) {
    return NextResponse.json({ error: "userId is required" }, { status: 400 });
  }

  if (
    authResult.mode === "firebase" &&
    !authResult.isAdmin &&
    requestedUserId &&
    requestedUserId !== authResult.uid
  ) {
    return NextResponse.json(
      { error: "Forbidden: tidak diizinkan membaca perangkat pengguna lain." },
      { status: 403 }
    );
  }

  try {
    const devices = await getAdminCachedDevicesFromFirestore(forceRefresh);
    const cacheHeaders = {
      "Cache-Control": forceRefresh
        ? "no-store, no-cache, must-revalidate"
        : "private, max-age=30, stale-while-revalidate=60",
    };
    if (authResult.isAdmin) {
      return NextResponse.json(devices, { headers: cacheHeaders });
    }

    const scoped = devices
      .filter((d) => !d.userId || d.userId === userId)
      .map(({ authToken: _omitted, ...safeDevice }) => safeDevice);
    return NextResponse.json(scoped, { headers: cacheHeaders });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Gagal memuat daftar perangkat.";
    console.error("Error in GET /api/devices:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
