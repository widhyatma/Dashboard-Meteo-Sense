import { shiftWibDateStr } from "@/components/koreksi-data/types";

/**
 * Token warna bersama untuk Heatmap Kelengkapan Data di `/dashboard/koreksi-data`
 * dan `/dashboard/data` agar visual, legenda, serta tooltip 100% konsisten.
 */
export const HEATMAP_STATUS_COLORS = {
  complete: "#10b981", // emerald-500 (100% / Data Asli Valid)
  nearComplete: "#34d399", // emerald-400 (90–99%)
  partial: "#f59e0b", // amber-500 (50–89% / Parsial)
  lowPartial: "#fb923c", // orange-400 (1–49%)
  missing: "#f43f5e", // rose-500 (0% / Data Hilang)
  imputedValid: "#3b82f6", // blue-500 (Imputasi Wajar)
  imputedSuspect: "#d946ef", // fuchsia-500 (Imputasi Suspect QC)
  futureBadge: "#94a3b8", // slate-400 (Dot tooltip Future)
  inactiveDark: "rgba(71, 85, 105, 0.32)",
  inactiveLight: "rgba(203, 213, 225, 0.45)",
} as const;

export const HOURS_24 = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));
export const MINUTES_60 = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, "0"));
export const MINUTE_MS = 60 * 1000;
export const HOUR_MS = 60 * MINUTE_MS;

export function snapMinute(tsMs: number): number {
  return Math.round(tsMs / MINUTE_MS) * MINUTE_MS;
}

export function listWibDatesInRange(
  startDateStr: string,
  endDateStr: string,
  maxDays: number = 62
): string[] {
  if (!startDateStr || !endDateStr) return [];
  const dates: string[] = [];
  let cursor = startDateStr;
  let guard = 0;
  while (cursor <= endDateStr && guard < maxDays) {
    dates.push(cursor);
    cursor = shiftWibDateStr(cursor, 1);
    guard++;
  }
  return dates;
}
