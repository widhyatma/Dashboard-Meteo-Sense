import {
  AwsRawRecord,
  LongGapWindow,
  ResolvedAwsQcConfig,
  TimestampAuditReport,
} from "./types";

const WIB_OFFSET_MS = 7 * 3600 * 1000;

export function toFiniteOrNull(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  const n = typeof val === "number" ? val : Number(val);
  return Number.isFinite(n) ? n : null;
}

/** Deterministic UTC timestamp formatting (YYYY-MM-DD HH:MM:SS UTC). */
export function formatUtcTime(tsMs: number): string {
  const d = new Date(tsMs);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mi = String(d.getUTCMinutes()).padStart(2, "0");
  const ss = String(d.getUTCSeconds()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss} UTC`;
}

/** Deterministic WIB (UTC+7) timestamp formatting independent of host OS timezone. */
export function formatWibTime(tsMs: number): string {
  const d = new Date(tsMs + WIB_OFFSET_MS);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mi = String(d.getUTCMinutes()).padStart(2, "0");
  const ss = String(d.getUTCSeconds()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss} WIB`;
}

/** Extracts WIB hour, minute, and fractional hour [0, 24) from UTC epoch ms. */
export function getWibClock(tsMs: number): {
  hour: number;
  minute: number;
  hourFrac: number;
  utcDay: number;
} {
  const d = new Date(tsMs + WIB_OFFSET_MS);
  const hour = d.getUTCHours();
  const minute = d.getUTCMinutes();
  const second = d.getUTCSeconds();
  return {
    hour,
    minute,
    hourFrac: hour + minute / 60 + second / 3600,
    utcDay: Math.floor(tsMs / 86400000),
  };
}

export interface NormalizedTimestampOutput {
  records: AwsRawRecord[];
  longGapBeforeIdx: Set<number>;
  longGapAfterIdx: Set<number>;
  report: TimestampAuditReport;
}

/**
 * Normalizes timestamps chronologically, drops invalid/future entries, deduplicates
 * identical timestamps (keep last), and partitions short vs long gaps.
 */
export function auditAndNormalizeTimestamps(
  rawRecords: ReadonlyArray<AwsRawRecord>,
  config: ResolvedAwsQcConfig
): NormalizedTimestampOutput {
  const rawRows = rawRecords.length;
  const maxAllowedMs = config.nowMs + 60_000;
  let invalidOrFutureCount = 0;

  const validList: AwsRawRecord[] = [];
  for (let i = 0; i < rawRecords.length; i++) {
    const rec = rawRecords[i];
    const ts = toFiniteOrNull(rec?.timestampMs);
    if (ts === null || ts <= 0 || ts > maxAllowedMs) {
      invalidOrFutureCount++;
      continue;
    }
    validList.push({
      timestampMs: Math.round(ts),
      temperature: toFiniteOrNull(rec.temperature),
      dew: toFiniteOrNull(rec.dew),
      humidity: toFiniteOrNull(rec.humidity),
      pressure: toFiniteOrNull(rec.pressure),
      rainfall: toFiniteOrNull(rec.rainfall),
      rainrate: toFiniteOrNull(rec.rainrate),
      windSpeed: toFiniteOrNull(rec.windSpeed),
      windGust: toFiniteOrNull(rec.windGust),
      solarRadiation: toFiniteOrNull(rec.solarRadiation),
    });
  }

  // Stable sort by timestampMs then deduplicate keeping the latest occurrence
  const indexed = validList.map((rec, order) => ({ rec, order }));
  indexed.sort((a, b) =>
    a.rec.timestampMs !== b.rec.timestampMs
      ? a.rec.timestampMs - b.rec.timestampMs
      : a.order - b.order
  );

  const deduped: AwsRawRecord[] = [];
  let duplicateCount = 0;
  for (let i = 0; i < indexed.length; i++) {
    const cur = indexed[i].rec;
    if (deduped.length > 0 && deduped[deduped.length - 1].timestampMs === cur.timestampMs) {
      deduped[deduped.length - 1] = cur;
      duplicateCount++;
    } else {
      deduped.push(cur);
    }
  }

  const longGapBeforeIdx = new Set<number>();
  const longGapAfterIdx = new Set<number>();
  const longGapWindows: LongGapWindow[] = [];

  let clockJitterCount = 0;
  let maxJitterSec = 0;
  let shortGapCount = 0;
  let shortGapMissingSteps = 0;
  let longGapCount = 0;
  let longGapMissingSteps = 0;
  let medianIntervalSec = config.expectedCadenceSec;

  if (deduped.length >= 2) {
    const diffsSec: number[] = [];
    for (let i = 1; i < deduped.length; i++) {
      const dtSec = (deduped[i].timestampMs - deduped[i - 1].timestampMs) / 1000;
      if (dtSec > 0) diffsSec.push(dtSec);
    }
    if (diffsSec.length > 0) {
      const sortedDiffs = diffsSec.slice().sort((a, b) => a - b);
      const mid = Math.floor(sortedDiffs.length / 2);
      medianIntervalSec =
        sortedDiffs.length % 2 === 1
          ? sortedDiffs[mid]
          : (sortedDiffs[mid - 1] + sortedDiffs[mid]) / 2;
    }

    const stepSec = Math.max(1, config.expectedCadenceSec);
    const shortThreshSec = config.shortGapMaxMins * 60;

    for (let i = 1; i < deduped.length; i++) {
      const gapSec = (deduped[i].timestampMs - deduped[i - 1].timestampMs) / 1000;
      if (gapSec <= stepSec + 5) {
        const jitter = Math.abs(gapSec - stepSec);
        if (jitter > 5 && jitter < stepSec) {
          clockJitterCount++;
          if (jitter > maxJitterSec) maxJitterSec = jitter;
        }
        continue;
      }
      if (gapSec < 1.5 * stepSec) {
        const jitter = Math.abs(gapSec - stepSec);
        clockJitterCount++;
        if (jitter > maxJitterSec) maxJitterSec = jitter;
        continue;
      }

      const missingSteps = Math.max(1, Math.round(gapSec / stepSec) - 1);
      if (gapSec <= shortThreshSec) {
        shortGapCount++;
        shortGapMissingSteps += missingSteps;
      } else {
        longGapCount++;
        longGapMissingSteps += missingSteps;
        longGapAfterIdx.add(i - 1);
        longGapBeforeIdx.add(i);
        const startMs = deduped[i - 1].timestampMs;
        const endMs = deduped[i].timestampMs;
        longGapWindows.push({
          startMs,
          endMs,
          gapMins: Number((gapSec / 60).toFixed(1)),
          missingSteps,
          startWib: formatWibTime(startMs),
          endWib: formatWibTime(endMs),
        });
      }
    }
  }

  return {
    records: deduped,
    longGapBeforeIdx,
    longGapAfterIdx,
    report: {
      rawRows,
      validRows: deduped.length,
      duplicateCount,
      invalidOrFutureCount,
      clockJitterCount,
      maxJitterSec: Number(maxJitterSec.toFixed(1)),
      medianIntervalSec: Number(medianIntervalSec.toFixed(1)),
      shortGapCount,
      shortGapMissingSteps,
      longGapCount,
      longGapMissingSteps,
      longGapWindows,
    },
  };
}
