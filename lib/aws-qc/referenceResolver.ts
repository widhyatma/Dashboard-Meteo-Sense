import {
  AwsReferenceRecord,
  CoreWeatherVar,
  ReferenceTierSource,
  ReferenceValuesSnapshot,
} from "./types";
import { getWibClock, toFiniteOrNull } from "./timestampQc";

function normalizeRefSeries(
  records?: ReadonlyArray<AwsReferenceRecord>
): AwsReferenceRecord[] {
  if (!records || records.length === 0) return [];
  const valid: AwsReferenceRecord[] = [];
  for (let i = 0; i < records.length; i++) {
    const ts = toFiniteOrNull(records[i]?.timestampMs);
    if (ts === null || ts <= 0) continue;
    valid.push({
      timestampMs: Math.round(ts),
      temperature: toFiniteOrNull(records[i].temperature),
      dew: toFiniteOrNull(records[i].dew),
      humidity: toFiniteOrNull(records[i].humidity),
      pressure: toFiniteOrNull(records[i].pressure),
    });
  }
  valid.sort((a, b) => a.timestampMs - b.timestampMs);
  const deduped: AwsReferenceRecord[] = [];
  for (let i = 0; i < valid.length; i++) {
    if (deduped.length > 0 && deduped[deduped.length - 1].timestampMs === valid[i].timestampMs) {
      deduped[deduped.length - 1] = valid[i];
    } else {
      deduped.push(valid[i]);
    }
  }
  return deduped;
}

/**
 * Aligns reference records onto target timestamps via bounded time interpolation.
 * Returns null outside reference coverage or across internal gaps > maxInterpGapMs.
 */
export function alignReferenceSeries(
  targetTimestampsMs: ReadonlyArray<number>,
  refRecords: ReadonlyArray<AwsReferenceRecord>,
  maxInterpGapMs: number = 90 * 60_000
): ReferenceValuesSnapshot[] {
  const sorted = normalizeRefSeries(refRecords);
  const n = targetTimestampsMs.length;
  const out: ReferenceValuesSnapshot[] = new Array(n);

  if (sorted.length === 0) {
    for (let i = 0; i < n; i++) {
      out[i] = { temperature: null, dew: null, humidity: null, pressure: null };
    }
    return out;
  }

  const vars: CoreWeatherVar[] = ["temperature", "dew", "humidity", "pressure"];
  const byVar: Record<CoreWeatherVar, Array<{ ts: number; val: number }>> = {
    temperature: [],
    dew: [],
    humidity: [],
    pressure: [],
  };

  for (let i = 0; i < sorted.length; i++) {
    const r = sorted[i];
    for (let v = 0; v < vars.length; v++) {
      const k = vars[v];
      const val = r[k];
      if (val !== null && val !== undefined && Number.isFinite(val)) {
        byVar[k].push({ ts: r.timestampMs, val });
      }
    }
  }

  const interpVar = (
    pts: ReadonlyArray<{ ts: number; val: number }>,
    ts: number
  ): number | null => {
    const len = pts.length;
    if (len === 0) return null;
    if (ts < pts[0].ts || ts > pts[len - 1].ts) return null;

    let lo = 0;
    let hi = len - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (pts[mid].ts === ts) return pts[mid].val;
      if (pts[mid].ts < ts) {
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    const left = pts[Math.max(0, lo - 1)];
    const right = pts[Math.min(len - 1, lo)];
    if (!left || !right) return null;
    const dt = right.ts - left.ts;
    if (dt <= 0) return left.val;
    if (dt > maxInterpGapMs) return null;
    const ratio = (ts - left.ts) / dt;
    return left.val + ratio * (right.val - left.val);
  };

  for (let i = 0; i < n; i++) {
    const ts = targetTimestampsMs[i];
    out[i] = {
      temperature: interpVar(byVar.temperature, ts),
      dew: interpVar(byVar.dew, ts),
      humidity: interpVar(byVar.humidity, ts),
      pressure: interpVar(byVar.pressure, ts),
    };
  }

  return out;
}

export interface TieredReferenceSelection {
  source: ReferenceTierSource;
  label: string;
  tierFlag: 1 | 2 | 0;
  aligned: ReferenceValuesSnapshot[];
}

/**
 * Selects tiered reference:
 * Tier 1: Neighbor AWS station (qc_flag = 1) when >= 60% of daytime target points match.
 * Tier 2: ERA5 / Open-Meteo fallback (qc_flag = 2).
 */
export function selectTieredReference(
  targetTimestampsMs: ReadonlyArray<number>,
  neighborRecords?: ReadonlyArray<AwsReferenceRecord>,
  neighborLabel: string = "Stasiun AWS Tetangga",
  era5Records?: ReadonlyArray<AwsReferenceRecord>,
  era5Label: string = "ERA5 Open-Meteo",
  maxInterpGapMs: number = 90 * 60_000
): TieredReferenceSelection {
  const n = targetTimestampsMs.length;
  let daytimeCount = 0;
  const isDaytime = new Array<boolean>(n);
  for (let i = 0; i < n; i++) {
    const h = getWibClock(targetTimestampsMs[i]).hourFrac;
    const day = h >= 7 && h <= 18;
    isDaytime[i] = day;
    if (day) daytimeCount++;
  }

  const measureCoverage = (aligned: ReferenceValuesSnapshot[]): number => {
    if (n === 0) return 0;
    let matched = 0;
    let denom = 0;
    for (let i = 0; i < n; i++) {
      if (daytimeCount > 0 && !isDaytime[i]) continue;
      denom++;
      if (aligned[i].temperature !== null) matched++;
    }
    return denom > 0 ? matched / denom : 0;
  };

  if (neighborRecords && neighborRecords.length > 0) {
    const alignedNeighbor = alignReferenceSeries(
      targetTimestampsMs,
      neighborRecords,
      maxInterpGapMs
    );
    if (measureCoverage(alignedNeighbor) >= 0.6) {
      return {
        source: "neighbor_aws",
        label: neighborLabel,
        tierFlag: 1,
        aligned: alignedNeighbor,
      };
    }
  }

  if (era5Records && era5Records.length > 0) {
    const alignedEra5 = alignReferenceSeries(
      targetTimestampsMs,
      era5Records,
      Math.max(maxInterpGapMs, 120 * 60_000)
    );
    if (measureCoverage(alignedEra5) > 0) {
      return {
        source: "era5_openmeteo",
        label: era5Label,
        tierFlag: 2,
        aligned: alignedEra5,
      };
    }
  }

  return {
    source: "none",
    label: "Acuan Tidak Tersedia",
    tierFlag: 0,
    aligned: targetTimestampsMs.map(() => ({
      temperature: null,
      dew: null,
      humidity: null,
      pressure: null,
    })),
  };
}
