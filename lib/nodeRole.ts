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

export const KEBUMEN_REANALYSIS_COORDS = {
  lat: -7.736756249999999,
  lng: 109.64688125,
};
