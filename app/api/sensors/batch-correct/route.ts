import { NextResponse } from "next/server";
import {
  CORRECTION_AUDIT_COLLECTION,
  fetchSensorCorrectionLogs,
} from "@/lib/correctionAuditFirestore";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const rawSensorId = (searchParams.get("sensorId") || "").trim();
  const limitRaw = Number.parseInt(searchParams.get("limit") || "100", 10);
  const limitCount = Number.isFinite(limitRaw) ? Math.min(500, Math.max(1, limitRaw)) : 100;

  try {
    // Opsi B: allow read: if true pada correction_audit_logs, dibaca langsung lewat Web SDK db
    const logs = await fetchSensorCorrectionLogs({
      sensorId: rawSensorId || "all",
      limitCount,
    });

    return NextResponse.json({
      source: "firestore",
      collection: CORRECTION_AUDIT_COLLECTION,
      logs,
    });
  } catch (error: any) {
    console.error("Error in GET /api/sensors/batch-correct:", error);
    return NextResponse.json(
      { error: error?.message || "Gagal mengambil log audit dari Firestore." },
      { status: 500 }
    );
  }
}

export async function POST() {
  return NextResponse.json(
    {
      error:
        "Direct server-side batch writes are disabled because Firebase RTDB writes require authenticated Admin client credentials.",
    },
    { status: 403 }
  );
}
