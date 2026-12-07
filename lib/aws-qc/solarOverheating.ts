import {
  AnomalyWindow,
  AwsQcRow,
  CoreWeatherVar,
  ResolvedAwsQcConfig,
} from "./types";
import { enforceDewPointBound, recalculateRhMagnus } from "./thermodynamics";
import { formatWibTime, getWibClock } from "./timestampQc";

function pushUnique(arr: string[], tag: string): void {
  if (arr.indexOf(tag) === -1) arr.push(tag);
}

function medianOfSorted(sorted: ReadonlyArray<number>): number {
  const len = sorted.length;
  if (len === 0) return 0;
  const mid = Math.floor(len / 2);
  return len % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Computes robust nighttime baseline offset (22:00-05:00 WIB) using median
 * with 3xIQR outlier guard to resist convective rain / cold-pool drops.
 */
export function computeRobustNightBaseline(
  rows: ReadonlyArray<AwsQcRow>,
  varKey: "temperature" | "dew" | "pressure"
): number {
  const nightDiffs: number[] = [];
  const allDiffs: number[] = [];

  for (let i = 0; i < rows.length; i++) {
    const targetVal = rows[i].clean[varKey];
    const refVal = rows[i].reference[varKey];
    if (targetVal === null || refVal === null) continue;
    const diff = targetVal - refVal;
    allDiffs.push(diff);
    const { hour } = getWibClock(rows[i].timestampMs);
    if (hour >= 22 || hour <= 5) {
      nightDiffs.push(diff);
    }
  }

  const base = nightDiffs.length > 0 ? nightDiffs : allDiffs;
  if (base.length === 0) return 0;

  const sorted = base.slice().sort((a, b) => a - b);
  let trimmed = sorted;
  if (sorted.length >= 12) {
    const q1 = sorted[Math.floor((sorted.length - 1) * 0.25)];
    const q3 = sorted[Math.floor((sorted.length - 1) * 0.75)];
    const iqr = q3 - q1;
    if (iqr > 1e-6) {
      const low = q1 - 3 * iqr;
      const high = q3 + 3 * iqr;
      const kept = sorted.filter((v) => v >= low && v <= high);
      if (kept.length > 0) trimmed = kept;
    }
  }
  return Number(medianOfSorted(trimmed).toFixed(4));
}

interface RawWindowIndices {
  startIdx: number;
  endIdx: number;
}

/**
 * Detects daytime (07:00-18:00 WIB) radiative overheating windows using
 * dual-threshold hysteresis (theta_high, theta_low), short cloud-dip bridging,
 * and shoulder flank relaxation.
 */
export function detectSolarOverheatingWindows(
  rows: AwsQcRow[],
  baselineNightT: number,
  longGapBeforeIdx: Set<number>,
  config: ResolvedAwsQcConfig
): RawWindowIndices[] {
  const n = rows.length;
  const hystActive = new Array<boolean>(n).fill(false);

  let active = false;
  for (let i = 0; i < n; i++) {
    const tVal = rows[i].clean.temperature;
    const refT = rows[i].reference.temperature;
    if (tVal !== null && refT !== null) {
      rows[i].excessDeltaT = Number((tVal - refT - baselineNightT).toFixed(3));
    } else {
      rows[i].excessDeltaT = null;
    }

    if (longGapBeforeIdx.has(i)) {
      active = false;
    }

    const { hourFrac } = getWibClock(rows[i].timestampMs);
    const ex = rows[i].excessDeltaT;
    if (hourFrac < 7 || hourFrac > 18 || ex === null) {
      active = false;
      continue;
    }

    if (!active) {
      if (ex >= config.thetaHighC) {
        active = true;
        hystActive[i] = true;
      }
    } else {
      if (ex >= config.thetaLowC) {
        hystActive[i] = true;
      } else {
        active = false;
      }
    }
  }

  // Extract contiguous raw segments
  const rawSegs: RawWindowIndices[] = [];
  let segStart = -1;
  for (let i = 0; i < n; i++) {
    if (hystActive[i] && segStart === -1) {
      segStart = i;
    } else if (!hystActive[i] && segStart !== -1) {
      rawSegs.push({ startIdx: segStart, endIdx: i - 1 });
      segStart = -1;
    }
  }
  if (segStart !== -1) {
    rawSegs.push({ startIdx: segStart, endIdx: n - 1 });
  }

  // Bridge brief partly-cloudy dips <= maxCloudBridgeMins if intermediate excess >= 0 and no long gap
  const merged: RawWindowIndices[] = [];
  const maxBridgeMs = config.maxCloudBridgeMins * 60_000;
  for (let s = 0; s < rawSegs.length; s++) {
    const cur = rawSegs[s];
    if (merged.length === 0) {
      merged.push({ ...cur });
      continue;
    }
    const prev = merged[merged.length - 1];
    const gapMs = rows[cur.startIdx].timestampMs - rows[prev.endIdx].timestampMs;
    let canBridge = gapMs >= 0 && gapMs <= maxBridgeMs;
    if (canBridge) {
      for (let k = prev.endIdx + 1; k <= cur.startIdx; k++) {
        if (longGapBeforeIdx.has(k)) {
          canBridge = false;
          break;
        }
        const ex = rows[k].excessDeltaT;
        if (ex === null || ex < 0) {
          canBridge = false;
          break;
        }
      }
    }
    if (canBridge) {
      prev.endIdx = cur.endIdx;
    } else {
      merged.push({ ...cur });
    }
  }

  // Filter short segments and apply shoulder flank relaxation (06:45-18:15 WIB)
  const minDurMs = config.minSolarWindowMins * 60_000;
  const relaxed: RawWindowIndices[] = [];
  for (let s = 0; s < merged.length; s++) {
    let startIdx = merged[s].startIdx;
    let endIdx = merged[s].endIdx;
    const durMs = rows[endIdx].timestampMs - rows[startIdx].timestampMs;
    if (durMs < minDurMs) continue;

    while (startIdx > 0 && !longGapBeforeIdx.has(startIdx)) {
      const prevIdx = startIdx - 1;
      const h = getWibClock(rows[prevIdx].timestampMs).hourFrac;
      const ex = rows[prevIdx].excessDeltaT;
      if (h < 6.75 || h > 18.25 || ex === null || ex <= 0.15) break;
      startIdx = prevIdx;
    }

    while (endIdx < n - 1 && !longGapBeforeIdx.has(endIdx + 1)) {
      const nextIdx = endIdx + 1;
      const h = getWibClock(rows[nextIdx].timestampMs).hourFrac;
      const ex = rows[nextIdx].excessDeltaT;
      if (h < 6.75 || h > 18.25 || ex === null || ex <= 0.15) break;
      endIdx = nextIdx;
    }

    // Merge if shoulder expansion caused overlap with previous window
    if (relaxed.length > 0 && startIdx <= relaxed[relaxed.length - 1].endIdx + 1) {
      relaxed[relaxed.length - 1].endIdx = Math.max(
        relaxed[relaxed.length - 1].endIdx,
        endIdx
      );
    } else {
      relaxed.push({ startIdx, endIdx });
    }
  }

  return relaxed;
}

interface BlendColumnResult {
  anchorStartIdx: number;
  anchorEndIdx: number;
  edgeJumpStart: number;
  edgeJumpEnd: number;
  modifiedCount: number;
}

/**
 * Reconstructs one variable across [startIdx, endIdx] via Cosine-Hermite Residual Blending:
 * - Locks boundary anchors (idxA <= startIdx, idxB >= endIdx) so clean(tA)=yA and clean(tB)=yB (Delta = 0.00).
 * - Uses true-time phase tau = (t - tA) / (tB - tA) and raised-cosine w(tau) = (1 - cos(pi*tau))/2.
 * - Applies monotone residual clamping + physical envelope guard to prevent overshoot.
 */
function blendCosineHermiteColumn(
  rows: AwsQcRow[],
  startIdx: number,
  endIdx: number,
  varKey: "temperature" | "dew" | "pressure",
  baselineOffset: number,
  longGapBeforeIdx: Set<number>,
  maxClampSeries?: ReadonlyArray<number | null>
): BlendColumnResult | null {
  const n = rows.length;

  // Locate valid boundary anchor A immediately outside left flank (without crossing long gap)
  let anchorStartIdx = -1;
  if (startIdx > 0 && !longGapBeforeIdx.has(startIdx)) {
    const cand = startIdx - 1;
    if (rows[cand].clean[varKey] !== null && rows[cand].reference[varKey] !== null) {
      anchorStartIdx = cand;
    }
  }
  if (anchorStartIdx === -1) {
    for (let i = startIdx; i <= endIdx; i++) {
      if (rows[i].clean[varKey] !== null && rows[i].reference[varKey] !== null) {
        anchorStartIdx = i;
        break;
      }
    }
  }

  // Locate valid boundary anchor B immediately outside right flank (without crossing long gap)
  let anchorEndIdx = -1;
  if (endIdx < n - 1 && !longGapBeforeIdx.has(endIdx + 1)) {
    const cand = endIdx + 1;
    if (rows[cand].clean[varKey] !== null && rows[cand].reference[varKey] !== null) {
      anchorEndIdx = cand;
    }
  }
  if (anchorEndIdx === -1) {
    for (let i = endIdx; i >= startIdx; i--) {
      if (rows[i].clean[varKey] !== null && rows[i].reference[varKey] !== null) {
        anchorEndIdx = i;
        break;
      }
    }
  }

  if (anchorStartIdx === -1 || anchorEndIdx === -1 || anchorEndIdx <= anchorStartIdx) {
    return null;
  }

  const tA = rows[anchorStartIdx].timestampMs;
  const tB = rows[anchorEndIdx].timestampMs;
  const spanMs = tB - tA;
  if (spanMs <= 0) return null;

  const yA = rows[anchorStartIdx].clean[varKey]!;
  const yB = rows[anchorEndIdx].clean[varKey]!;
  const refA = rows[anchorStartIdx].reference[varKey]!;
  const refB = rows[anchorEndIdx].reference[varKey]!;

  const deltaA = yA - (refA + baselineOffset);
  const deltaB = yB - (refB + baselineOffset);
  const resMin = Math.min(deltaA, deltaB);
  const resMax = Math.max(deltaA, deltaB);

  // Compute physical nominal envelope across window for overshoot clamping
  let nomMin = Infinity;
  let nomMax = -Infinity;
  for (let i = anchorStartIdx; i <= anchorEndIdx; i++) {
    const refI = rows[i].reference[varKey];
    if (refI !== null) {
      const nom = refI + baselineOffset;
      if (nom < nomMin) nomMin = nom;
      if (nom > nomMax) nomMax = nom;
    }
  }
  const envLow = Math.min(yA, yB, nomMin + resMin);
  const envHigh = Math.max(yA, yB, nomMax + resMax);

  let modifiedCount = 0;
  for (let i = anchorStartIdx; i <= anchorEndIdx; i++) {
    // Preserve boundary anchors verbatim (exact Delta = 0.00)
    if (i === anchorStartIdx || i === anchorEndIdx) continue;
    // Never invent values where raw observation was missing (long gap / null)
    if (rows[i].raw[varKey] === null || rows[i].clean[varKey] === null) continue;
    const refI = rows[i].reference[varKey];
    if (refI === null) continue;

    const tau = Math.min(1, Math.max(0, (rows[i].timestampMs - tA) / spanMs));
    const w = (1 - Math.cos(Math.PI * tau)) / 2;
    const resBlend = Math.min(
      resMax,
      Math.max(resMin, (1 - w) * deltaA + w * deltaB)
    );
    let candidate = refI + baselineOffset + resBlend;
    candidate = Math.min(envHigh, Math.max(envLow, candidate));

    if (maxClampSeries && maxClampSeries[i] !== null && maxClampSeries[i] !== undefined) {
      candidate = enforceDewPointBound(maxClampSeries[i]!, candidate);
    }

    rows[i].clean[varKey] = Number(candidate.toFixed(2));
    modifiedCount++;
  }

  const edgeJumpStart = Math.abs((rows[anchorStartIdx].clean[varKey] ?? yA) - yA);
  const edgeJumpEnd = Math.abs((rows[anchorEndIdx].clean[varKey] ?? yB) - yB);

  return {
    anchorStartIdx,
    anchorEndIdx,
    edgeJumpStart: Number(edgeJumpStart.toFixed(6)),
    edgeJumpEnd: Number(edgeJumpEnd.toFixed(6)),
    modifiedCount,
  };
}

export interface SolarOverheatingResult {
  baselineNightOffsets: {
    temperature: number;
    dew: number;
    pressure: number;
  };
  windows: AnomalyWindow[];
  pressureGateTriggered: boolean;
  pressureMaxDeviationHpa: number;
  maxBoundaryStepJumpC: number;
}

/**
 * Executes coupled 4-variable solar radiative overheating detection and reconstruction:
 * 1. Robust median nighttime baseline (22:00-05:00 WIB) for T, Td, P.
 * 2. Hysteresis + cloud-dip bridged window detection on 07:00-18:00 WIB.
 * 3. Cosine-Hermite reconstruction for T and Td (Td <= T).
 * 4. Decoupled barometric thermal-drift gate for P (>= pressureDriftThresholdHpa).
 * 5. WMO August-Roche-Magnus RH recalculation clamped to [10%, 100%].
 */
export function applySolarOverheatingCorrection(
  rows: AwsQcRow[],
  tierFlag: 0 | 1 | 2,
  longGapBeforeIdx: Set<number>,
  config: ResolvedAwsQcConfig
): SolarOverheatingResult {
  const baseT = computeRobustNightBaseline(rows, "temperature");
  const baseDew = computeRobustNightBaseline(rows, "dew");
  const baseP = computeRobustNightBaseline(rows, "pressure");

  const rawWindows = detectSolarOverheatingWindows(
    rows,
    baseT,
    longGapBeforeIdx,
    config
  );

  const windows: AnomalyWindow[] = [];
  let anyPressureGate = false;
  let globalPressureMaxDev = 0;
  let maxBoundaryJump = 0;

  for (let wIdx = 0; wIdx < rawWindows.length; wIdx++) {
    const { startIdx, endIdx } = rawWindows[wIdx];
    const correctedVars: string[] = [];

    // 1. Temperature reconstruction
    const blendT = blendCosineHermiteColumn(
      rows,
      startIdx,
      endIdx,
      "temperature",
      baseT,
      longGapBeforeIdx
    );
    if (!blendT) continue;

    correctedVars.push("T");
    maxBoundaryJump = Math.max(
      maxBoundaryJump,
      blendT.edgeJumpStart,
      blendT.edgeJumpEnd
    );

    const cleanTempSnapshot: (number | null)[] = rows.map((r) => r.clean.temperature);

    // 2. Dew point reconstruction (enforcing Td <= T_clean)
    const blendDew = blendCosineHermiteColumn(
      rows,
      startIdx,
      endIdx,
      "dew",
      baseDew,
      longGapBeforeIdx,
      cleanTempSnapshot
    );
    if (blendDew && blendDew.modifiedCount > 0) {
      correctedVars.push("Td");
    }

    // 3. Decoupled barometric thermal-drift gate for Pressure
    let winMaxPDev = 0;
    for (let i = startIdx; i <= endIdx; i++) {
      const pCur = rows[i].clean.pressure;
      const pRef = rows[i].reference.pressure;
      if (pCur !== null && pRef !== null) {
        const dev = Math.abs(pCur - (pRef + baseP));
        if (dev > winMaxPDev) winMaxPDev = dev;
      }
    }
    if (winMaxPDev > globalPressureMaxDev) globalPressureMaxDev = winMaxPDev;

    let pressureGateTriggered = false;
    if (winMaxPDev >= config.pressureDriftThresholdHpa) {
      const blendP = blendCosineHermiteColumn(
        rows,
        startIdx,
        endIdx,
        "pressure",
        baseP,
        longGapBeforeIdx
      );
      if (blendP && blendP.modifiedCount > 0) {
        pressureGateTriggered = true;
        anyPressureGate = true;
        correctedVars.push("P");
      }
    }

    // 4. WMO August-Roche-Magnus RH recalculation from T_clean and Td_clean
    let rhUpdated = false;
    const [rhMin, rhMax] = config.rhClampRange;
    for (let i = blendT.anchorStartIdx + 1; i < blendT.anchorEndIdx; i++) {
      if (rows[i].raw.humidity === null) continue;
      const tC = rows[i].clean.temperature;
      const tdC = rows[i].clean.dew;
      if (tC !== null && tdC !== null) {
        const rhNew = recalculateRhMagnus(tC, tdC, rhMin, rhMax);
        if (Number.isFinite(rhNew)) {
          rows[i].clean.humidity = Number(rhNew.toFixed(2));
          rhUpdated = true;
        }
      }
    }
    if (rhUpdated) correctedVars.push("RH");

    // Mark window flags and summarize window excess
    let maxEx = -Infinity;
    let sumEx = 0;
    let cntEx = 0;
    const reasonTag = `SOLAR_OVERHEATING:${correctedVars.join("+")}`;
    for (let i = startIdx; i <= endIdx; i++) {
      rows[i].inSolarWindow = true;
      const ex = rows[i].excessDeltaT;
      if (ex !== null) {
        if (ex > maxEx) maxEx = ex;
        sumEx += ex;
        cntEx++;
      }
      if (i > blendT.anchorStartIdx && i < blendT.anchorEndIdx) {
        if (tierFlag === 1 || tierFlag === 2) {
          rows[i].qcFlag = tierFlag;
        }
        pushUnique(rows[i].qcReasons, reasonTag);
      }
    }

    const durMins = Math.round(
      (rows[endIdx].timestampMs - rows[startIdx].timestampMs) / 60_000
    );
    windows.push({
      startIdx,
      endIdx,
      anchorStartIdx: blendT.anchorStartIdx,
      anchorEndIdx: blendT.anchorEndIdx,
      startMs: rows[startIdx].timestampMs,
      endMs: rows[endIdx].timestampMs,
      startWib: formatWibTime(rows[startIdx].timestampMs),
      endWib: formatWibTime(rows[endIdx].timestampMs),
      durationMins: durMins,
      maxExcessC: Number((cntEx > 0 ? maxEx : 0).toFixed(2)),
      meanExcessC: Number((cntEx > 0 ? sumEx / cntEx : 0).toFixed(2)),
      correctedVars,
      pressureGateTriggered,
      pressureMaxDevHpa: Number(winMaxPDev.toFixed(3)),
      edgeJumpStartC: blendT.edgeJumpStart,
      edgeJumpEndC: blendT.edgeJumpEnd,
    });
  }

  return {
    baselineNightOffsets: {
      temperature: Number(baseT.toFixed(3)),
      dew: Number(baseDew.toFixed(3)),
      pressure: Number(baseP.toFixed(3)),
    },
    windows,
    pressureGateTriggered: anyPressureGate,
    pressureMaxDeviationHpa: Number(globalPressureMaxDev.toFixed(3)),
    maxBoundaryStepJumpC: Number(maxBoundaryJump.toFixed(6)),
  };
}
