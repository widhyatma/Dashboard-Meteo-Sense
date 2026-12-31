// lib/sensorRangeNormalization.ts
// Shared client + server timestamp normalization for /api/sensors?action=range
// Ensures Vercel Edge CDN URLs and Runtime Cache keys align identically within 2-minute live buckets.

export const LIVE_RANGE_BUCKET_SECONDS = 120;
export const LIVE_RANGE_BUCKET_MS = LIVE_RANGE_BUCKET_SECONDS * 1000;
const HISTORICAL_SAFETY_BUFFER_MS = 15 * 60 * 1000;

/**
 * Returns true if the requested end timestamp (ms) is strictly before today (UTC)
 * minus a 15-minute safety buffer, matching lib/server/vercelCache.ts isHistoricalEndMs().
 */
export function isHistoricalRangeEndMs(
  endMs: number,
  nowMs: number = Date.now()
): boolean {
  const now = new Date(nowMs);
  const startOfTodayUtc = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
    0,
    0,
    0,
    0
  );
  return endMs < startOfTodayUtc - HISTORICAL_SAFETY_BUFFER_MS;
}

/**
 * Rounds a live/running end timestamp UP to the next 120-second boundary so all requests
 * within the same 2-minute window share an identical URL and never clip fresh readings.
 */
export function alignLiveRangeEndMs(nowMs: number = Date.now()): number {
  const safeNow = Math.floor(nowMs);
  return Math.ceil(safeNow / LIVE_RANGE_BUCKET_MS) * LIVE_RANGE_BUCKET_MS;
}

/**
 * Computes a bucket-aligned rolling window [startMs, endMs] that is 100% identical
 * for every call within the same 120-second window while always covering [nowMs - rangeMs, nowMs].
 */
export function alignLiveRangeWindow(
  rangeMs: number,
  nowMs: number = Date.now()
): { startMs: number; endMs: number } {
  const safeRangeMs = Math.max(LIVE_RANGE_BUCKET_MS, Math.floor(rangeMs));
  const endMs = alignLiveRangeEndMs(nowMs);
  const bucketFloorMs = endMs - LIVE_RANGE_BUCKET_MS;
  const startMs =
    Math.floor((bucketFloorMs - safeRangeMs) / LIVE_RANGE_BUCKET_MS) *
    LIVE_RANGE_BUCKET_MS;
  return { startMs, endMs };
}

/**
 * Normalizes [startMs, endMs] deterministically for both client request URLs and server cache keys:
 * - Live / current-day ranges: snap startMs down and endMs up to 120-second boundaries.
 * - Historical ranges: snap both bounds to exact Unix seconds (matching RTDB second keys,
 *   unifying 23:59:59.000 and 23:59:59.999 end-of-day timestamps).
 */
export function normalizeSensorRangeTimestamps(
  startMs: number,
  endMs: number,
  options?: { nowMs?: number }
): { startMs: number; endMs: number; historical: boolean } {
  const nowMs = options?.nowMs ?? Date.now();
  const safeStart = Math.floor(startMs);
  const safeEnd = Math.floor(endMs);
  const historical = isHistoricalRangeEndMs(safeEnd, nowMs);

  if (historical) {
    return {
      startMs: Math.floor(safeStart / 1000) * 1000,
      endMs: Math.floor(safeEnd / 1000) * 1000,
      historical: true,
    };
  }

  return {
    startMs: Math.floor(safeStart / LIVE_RANGE_BUCKET_MS) * LIVE_RANGE_BUCKET_MS,
    endMs: Math.ceil(safeEnd / LIVE_RANGE_BUCKET_MS) * LIVE_RANGE_BUCKET_MS,
    historical: false,
  };
}
