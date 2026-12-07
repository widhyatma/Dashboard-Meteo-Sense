import {
  AwsQcConfig,
  AwsQcPipelineResult,
  AwsQcReferenceInput,
  AwsQcRow,
  AwsRawRecord,
  BeforeAfterStats,
  CoreWeatherVar,
  QcFlag,
  ResolvedAwsQcConfig,
  VarSummaryStats,
  resolveAwsQcConfig,
} from "./types";
import { auditAndNormalizeTimestamps } from "./timestampQc";
import { runPhysicalAndTemporalQc } from "./physicalTemporalQc";
import { selectTieredReference } from "./referenceResolver";
import { applySolarOverheatingCorrection } from "./solarOverheating";

const CORE_VARS: CoreWeatherVar[] = ["temperature", "dew", "humidity", "pressure"];

function summarizeValues(vals: ReadonlyArray<number | null>): VarSummaryStats {
  let count = 0;
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i];
    if (v !== null && Number.isFinite(v)) {
      count++;
      if (v < min) min = v;
      if (v > max) max = v;
      sum += v;
    }
  }
  if (count === 0) {
    return { count: 0, min: null, max: null, mean: null, diurnalRange: null };
  }
  return {
    count,
    min: Number(min.toFixed(2)),
    max: Number(max.toFixed(2)),
    mean: Number((sum / count).toFixed(2)),
    diurnalRange: Number((max - min).toFixed(2)),
  };
}

function computeStatsBeforeAfter(
  rows: ReadonlyArray<AwsQcRow>
): Record<CoreWeatherVar, BeforeAfterStats> {
  const result = {} as Record<CoreWeatherVar, BeforeAfterStats>;
  for (let v = 0; v < CORE_VARS.length; v++) {
    const key = CORE_VARS[v];
    result[key] = {
      before: summarizeValues(rows.map((r) => r.raw[key])),
      after: summarizeValues(rows.map((r) => r.clean[key])),
    };
  }
  return result;
}

function computeFlagBreakdown(rows: ReadonlyArray<AwsQcRow>): {
  flagCounts: Record<QcFlag, number>;
  flagPercentages: Record<QcFlag, number>;
} {
  const flagCounts: Record<QcFlag, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };
  for (let i = 0; i < rows.length; i++) {
    flagCounts[rows[i].qcFlag]++;
  }
  const denom = Math.max(1, rows.length);
  const flagPercentages: Record<QcFlag, number> = {
    0: Number(((flagCounts[0] / denom) * 100).toFixed(1)),
    1: Number(((flagCounts[1] / denom) * 100).toFixed(1)),
    2: Number(((flagCounts[2] / denom) * 100).toFixed(1)),
    3: Number(((flagCounts[3] / denom) * 100).toFixed(1)),
  };
  return { flagCounts, flagPercentages };
}

/**
 * Pure single-pass AWS QC and 4-variable radiative overheating correction pipeline.
 */
export function runAwsQcPipeline(
  rawRecords: ReadonlyArray<AwsRawRecord>,
  refInput: AwsQcReferenceInput,
  configInput: AwsQcConfig
): AwsQcPipelineResult {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const config: ResolvedAwsQcConfig = resolveAwsQcConfig(configInput);

  // 1. Timestamp normalization, deduplication, and short vs long gap audit
  const tsAudit = auditAndNormalizeTimestamps(rawRecords, config);

  // 2. Physical bounds, tropical suspect, spike, flatline, night solar, Td <= T
  const rows = runPhysicalAndTemporalQc(
    tsAudit.records,
    tsAudit.longGapBeforeIdx,
    tsAudit.longGapAfterIdx,
    config
  );

  // 3. Tiered reference alignment (Neighbor AWS > ERA5 Open-Meteo)
  const timestamps = rows.map((r) => r.timestampMs);
  const refSel = selectTieredReference(
    timestamps,
    refInput.neighborRecords,
    refInput.neighborLabel || "Stasiun AWS Tetangga",
    refInput.era5Records,
    refInput.era5Label || "ERA5 Open-Meteo",
    config.maxRefInterpGapMins * 60_000
  );

  for (let i = 0; i < rows.length; i++) {
    rows[i].reference = refSel.aligned[i];
  }

  // 4. Night baseline + Hysteresis solar detection + 4-variable reconstruction
  const solarRes =
    refSel.source !== "none"
      ? applySolarOverheatingCorrection(
          rows,
          refSel.tierFlag,
          tsAudit.longGapBeforeIdx,
          config
        )
      : {
          baselineNightOffsets: { temperature: 0, dew: 0, pressure: 0 },
          windows: [],
          pressureGateTriggered: false,
          pressureMaxDeviationHpa: 0,
          maxBoundaryStepJumpC: 0,
        };

  const { flagCounts, flagPercentages } = computeFlagBreakdown(rows);
  const statsBeforeAfter = computeStatsBeforeAfter(rows);
  const t1 = typeof performance !== "undefined" ? performance.now() : Date.now();

  return {
    stationId: config.stationId,
    referenceSource: refSel.source,
    referenceLabel: refSel.label,
    config,
    timestampReport: tsAudit.report,
    baselineNightOffsets: solarRes.baselineNightOffsets,
    windows: solarRes.windows,
    pressureGateTriggered: solarRes.pressureGateTriggered,
    pressureMaxDeviationHpa: solarRes.pressureMaxDeviationHpa,
    maxBoundaryStepJumpC: solarRes.maxBoundaryStepJumpC,
    flagCounts,
    flagPercentages,
    statsBeforeAfter,
    rows,
    chunkCount: 1,
    computeMs: Number((t1 - t0).toFixed(2)),
  };
}

export interface ChunkedRunOptions {
  chunkDays?: number;
  haloHours?: number;
  onProgress?: (pct: number, label: string) => void;
}

/**
 * Executes AWS QC in daily or weekly chunks with nocturnal halo padding (default 6h)
 * so multi-week datasets stay responsive and preserve 22:00-05:00 WIB baselines.
 */
export function runChunkedAwsQcPipeline(
  rawRecords: ReadonlyArray<AwsRawRecord>,
  refInput: AwsQcReferenceInput,
  configInput: AwsQcConfig,
  options: ChunkedRunOptions = {}
): AwsQcPipelineResult {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const config = resolveAwsQcConfig(configInput);
  const chunkDays = Math.max(1, options.chunkDays ?? 7);
  const haloMs = Math.max(2, options.haloHours ?? 6) * 3600_000;

  // Pre-normalize full timestamp span first to compute exact global timestamp report
  const globalAudit = auditAndNormalizeTimestamps(rawRecords, config);
  const sorted = globalAudit.records;

  if (sorted.length === 0) {
    return runAwsQcPipeline([], refInput, config);
  }

  const minMs = sorted[0].timestampMs;
  const maxMs = sorted[sorted.length - 1].timestampMs;
  const chunkSpanMs = chunkDays * 86400_000;

  // Single-chunk fast path for <= chunkDays spans
  if (maxMs - minMs <= chunkSpanMs) {
    options.onProgress?.(50, "Menjalankan QC & koreksi 4-variabel...");
    const single = runAwsQcPipeline(sorted, refInput, config);
    options.onProgress?.(100, "Selesai");
    return {
      ...single,
      timestampReport: globalAudit.report,
    };
  }

  const chunkBounds: Array<{ coreStart: number; coreEnd: number }> = [];
  let cursor = minMs;
  while (cursor <= maxMs) {
    const coreEnd = Math.min(maxMs, cursor + chunkSpanMs - 1);
    chunkBounds.push({ coreStart: cursor, coreEnd });
    cursor = coreEnd + 1;
  }

  const stitchedRows: AwsQcRow[] = [];
  const allWindows = [];
  let refSource: AwsQcPipelineResult["referenceSource"] = "none";
  let refLabel = "Acuan Tidak Tersedia";
  let anyPressureGate = false;
  let maxPDev = 0;
  let maxJump = 0;
  let baseTSum = 0;
  let baseDewSum = 0;
  let basePSum = 0;
  let validChunks = 0;

  const filterByRange = <T extends { timestampMs: number }>(
    arr: ReadonlyArray<T> | undefined,
    sMs: number,
    eMs: number
  ): T[] => {
    if (!arr || arr.length === 0) return [];
    const out: T[] = [];
    for (let i = 0; i < arr.length; i++) {
      const ts = arr[i].timestampMs;
      if (ts >= sMs && ts <= eMs) out.push(arr[i]);
    }
    return out;
  };

  for (let cIdx = 0; cIdx < chunkBounds.length; cIdx++) {
    const { coreStart, coreEnd } = chunkBounds[cIdx];
    const pct = Math.round(((cIdx + 0.5) / chunkBounds.length) * 100);
    options.onProgress?.(pct, `Memproses chunk ${cIdx + 1}/${chunkBounds.length}...`);

    const padStart = coreStart - haloMs;
    const padEnd = coreEnd + haloMs;
    const subRaw = filterByRange(sorted, padStart, padEnd);
    if (subRaw.length === 0) continue;

    const subRef: AwsQcReferenceInput = {
      neighborRecords: filterByRange(refInput.neighborRecords, padStart - 3600_000, padEnd + 3600_000),
      neighborLabel: refInput.neighborLabel,
      era5Records: filterByRange(refInput.era5Records, padStart - 3600_000, padEnd + 3600_000),
      era5Label: refInput.era5Label,
    };

    const chunkRes = runAwsQcPipeline(subRaw, subRef, config);
    if (refSource === "none" && chunkRes.referenceSource !== "none") {
      refSource = chunkRes.referenceSource;
      refLabel = chunkRes.referenceLabel;
    } else if (chunkRes.referenceSource === "neighbor_aws") {
      refSource = "neighbor_aws";
      refLabel = chunkRes.referenceLabel;
    }

    if (chunkRes.pressureGateTriggered) anyPressureGate = true;
    if (chunkRes.pressureMaxDeviationHpa > maxPDev) maxPDev = chunkRes.pressureMaxDeviationHpa;
    if (chunkRes.maxBoundaryStepJumpC > maxJump) maxJump = chunkRes.maxBoundaryStepJumpC;
    baseTSum += chunkRes.baselineNightOffsets.temperature;
    baseDewSum += chunkRes.baselineNightOffsets.dew;
    basePSum += chunkRes.baselineNightOffsets.pressure;
    validChunks++;

    const coreOffset = stitchedRows.length;
    for (let i = 0; i < chunkRes.rows.length; i++) {
      const row = chunkRes.rows[i];
      if (row.timestampMs >= coreStart && row.timestampMs <= coreEnd) {
        stitchedRows.push(row);
      }
    }

    for (let w = 0; w < chunkRes.windows.length; w++) {
      const win = chunkRes.windows[w];
      if (win.startMs >= coreStart && win.startMs <= coreEnd) {
        allWindows.push({
          ...win,
          startIdx: coreOffset + Math.max(0, win.startIdx),
          endIdx: coreOffset + Math.max(0, win.endIdx),
        });
      }
    }
  }

  const { flagCounts, flagPercentages } = computeFlagBreakdown(stitchedRows);
  const statsBeforeAfter = computeStatsBeforeAfter(stitchedRows);
  const denomChunks = Math.max(1, validChunks);
  const t1 = typeof performance !== "undefined" ? performance.now() : Date.now();
  options.onProgress?.(100, "Selesai");

  return {
    stationId: config.stationId,
    referenceSource: refSource,
    referenceLabel: refLabel,
    config,
    timestampReport: globalAudit.report,
    baselineNightOffsets: {
      temperature: Number((baseTSum / denomChunks).toFixed(3)),
      dew: Number((baseDewSum / denomChunks).toFixed(3)),
      pressure: Number((basePSum / denomChunks).toFixed(3)),
    },
    windows: allWindows,
    pressureGateTriggered: anyPressureGate,
    pressureMaxDeviationHpa: Number(maxPDev.toFixed(3)),
    maxBoundaryStepJumpC: Number(maxJump.toFixed(6)),
    flagCounts,
    flagPercentages,
    statsBeforeAfter,
    rows: stitchedRows,
    chunkCount: chunkBounds.length,
    computeMs: Number((t1 - t0).toFixed(2)),
  };
}
