import type { NodeType, ReanalysisNodeMetadata } from "@/lib/nodeRole";
import { getAdminFirestore } from "@/lib/pws-sync/firebaseAdmin";

export interface AdminCachedDeviceRecord {
  id: string;
  name: string;
  location: string;
  registrationDate: string;
  coordinates: { lat: number; lng: number };
  userId: string;
  authToken?: string;
  nodeType?: NodeType;
  hiddenFromDashboard?: boolean;
  reanalysisMeta?: ReanalysisNodeMetadata;
}

const DEVICES_CACHE_TTL_MS = 15 * 60 * 1000;
let cachedDevices: AdminCachedDeviceRecord[] | null = null;
let cachedAt = 0;
let inFlightFetch: Promise<AdminCachedDeviceRecord[]> | null = null;

function assertServerSide(): void {
  if (typeof window !== "undefined") {
    throw new Error("lib/server/adminDeviceCache hanya boleh dijalankan di server.");
  }
}

function formatServerDate(date: Date): string {
  return date.toLocaleString("id-ID", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

function formatServerRegistrationDate(raw: unknown): string {
  if (raw == null) return "—";

  let parsed: Date | null = null;
  if (typeof (raw as { toDate?: unknown }).toDate === "function") {
    parsed = (raw as { toDate: () => Date }).toDate();
  } else if (raw instanceof Date) {
    parsed = raw;
  } else if (typeof raw === "number" && Number.isFinite(raw)) {
    parsed = new Date(raw < 1e12 ? raw * 1000 : raw);
  } else if (typeof raw === "object") {
    const obj = raw as { seconds?: unknown; _seconds?: unknown };
    const sec =
      typeof obj.seconds === "number"
        ? obj.seconds
        : typeof obj._seconds === "number"
        ? obj._seconds
        : null;
    if (sec !== null && Number.isFinite(sec)) {
      parsed = new Date(sec * 1000);
    }
  } else if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return "—";
    const d = new Date(trimmed);
    if (!Number.isNaN(d.getTime())) {
      parsed = d;
    } else {
      return trimmed;
    }
  }

  if (!parsed || Number.isNaN(parsed.getTime())) return "—";
  return formatServerDate(parsed);
}

export function invalidateAdminDevicesCache(): void {
  cachedDevices = null;
  cachedAt = 0;
}

/**
 * Mengambil daftar perangkat dari Firestore memakai Firebase Admin SDK
 * dengan cache in-memory 15 menit (khusus API route server-side).
 */
export async function getAdminCachedDevicesFromFirestore(
  forceRefresh = false
): Promise<AdminCachedDeviceRecord[]> {
  assertServerSide();

  const now = Date.now();
  if (!forceRefresh && cachedDevices && now - cachedAt < DEVICES_CACHE_TTL_MS) {
    return cachedDevices;
  }
  if (!forceRefresh && inFlightFetch) {
    return inFlightFetch;
  }

  inFlightFetch = (async () => {
    try {
      const snap = await getAdminFirestore().collection("devices").get();
      const list: AdminCachedDeviceRecord[] = snap.docs.map((docSnap) => {
        const data = docSnap.data() ?? {};
        const coords =
          data.coordinates &&
          typeof data.coordinates.lat === "number" &&
          typeof data.coordinates.lng === "number"
            ? { lat: data.coordinates.lat, lng: data.coordinates.lng }
            : { lat: 0.0, lng: 0.0 };

        return {
          id: docSnap.id,
          name: typeof data.name === "string" && data.name.trim() ? data.name : docSnap.id,
          location:
            typeof data.location === "string" && data.location.trim()
              ? data.location
              : "Lokasi AWS",
          registrationDate: formatServerRegistrationDate(
            data.registrationDate ?? data.createdAt
          ),
          coordinates: coords,
          userId: typeof data.userId === "string" ? data.userId : "",
          authToken: typeof data.authToken === "string" ? data.authToken : undefined,
          nodeType: data.nodeType as NodeType | undefined,
          hiddenFromDashboard:
            typeof data.hiddenFromDashboard === "boolean"
              ? data.hiddenFromDashboard
              : undefined,
          reanalysisMeta: data.reanalysisMeta as ReanalysisNodeMetadata | undefined,
        };
      });

      cachedDevices = list;
      cachedAt = Date.now();
      return list;
    } finally {
      inFlightFetch = null;
    }
  })();

  return inFlightFetch;
}
