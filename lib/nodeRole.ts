export type NodeType = "aws_sensor" | "reanalysis";

export interface ReanalysisNodeMetadata {
  source?: string;
  resolutionMinutes?: number;
  firestoreCollection?: string;
  latestSyncedTs?: number | null;
}

export interface ClassifiableNode {
  id?: string;
  authToken?: string;
  nodeType?: NodeType | string;
  hiddenFromDashboard?: boolean;
}

const REANALYSIS_CANONICAL_IDS = new Set(["id-11"]);

/**
 * Mengidentifikasi apakah sebuah perangkat atau ID stasiun bertipe Data Reanalisis.
 * Node reanalisis tidak ditampilkan sebagai sensor IoT lapangan di Dashboard,
 * melainkan difungsikan sebagai validator sistem melalui koleksi Firestore `reanalysis_monthly`.
 */
export function isReanalysisNode(
  target?: string | ClassifiableNode | null
): boolean {
  if (!target) return false;
  if (typeof target === "string") {
    return REANALYSIS_CANONICAL_IDS.has(target.trim().toLowerCase());
  }
  if (
    typeof target.nodeType === "string" &&
    target.nodeType.trim().toLowerCase() === "reanalysis"
  ) {
    return true;
  }
  if (target.hiddenFromDashboard === true) {
    return true;
  }
  const token = (target.authToken || target.id || "").trim().toLowerCase();
  return REANALYSIS_CANONICAL_IDS.has(token);
}

/**
 * Menyaring daftar perangkat agar hanya menyisakan stasiun sensor fisik AWS
 * untuk tampilan Dashboard, Node Health, Peta, Data Editor, dan target Koreksi/Kalibrasi.
 */
export function filterPhysicalDevices<T extends ClassifiableNode>(
  devices: T[] | null | undefined
): T[] {
  if (!Array.isArray(devices)) return [];
  return devices.filter((device) => !isReanalysisNode(device));
}

export const REANALYSIS_INTERNAL_ID = "id-11";
export const REANALYSIS_DISPLAY_NAME = "AWS Reanalisis";
export const REANALYSIS_SOURCE_LABEL =
  "Gabungan AWS fisik (id-01..id-05) + server eksternal (ERA5-Land, IMERG, GSMaP, CHIRPS, PARDIG)";

/**
 * Mengembalikan label manusiawi yang membedakan stasiun AWS fisik vs AWS Reanalisis.
 * Kunci internal DB/Firestore `id-11` tidak pernah diubah.
 */
export function formatNodeLabel(target?: string | ClassifiableNode | null): string {
  if (!target) return "";
  if (isReanalysisNode(target)) {
    return REANALYSIS_DISPLAY_NAME;
  }
  return typeof target === "string" ? target : (target.authToken || target.id || "");
}

export const KEBUMEN_REANALYSIS_COORDS = {
  lat: -7.67,
  lng: 109.65,
};
