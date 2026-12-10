// lib/aws-qc/solarOverheating.ts
import {
  AnomalyWindow,
  AwsQcRow,
  ResolvedAwsQcConfig,
} from "./types";
import {
  dewPointFromTempRhMagnus,
  enforceDewPointBound,
  recalculateRhMagnus,
} from "./thermodynamics";
import { formatWibTime, getWibClock } from "./timestampQc";

type BlendVarKey = "temperature" | "dew" | "pressure";

function pushUnique(arr: string[], tag: string): void {
  if (arr.indexOf(tag) === -1) arr.push(tag);
}

function medianOfSorted(sorted: ReadonlyArray<number>): number {
  const len = sorted.length;
  if (len === 0) return 0;
  const mid = Math.floor(len / 2);
  return len % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function robustMedianWithIqr(values: ReadonlyArray<number>): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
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

/**
 * Computes robust nighttime baseline offset (22:00-05:00 WIB) using median
 * with 3xIQR outlier guard to resist convective rain / cold-pool drops.
 */
export function computeRobustNightBaseline(
  rows: ReadonlyArray<AwsQcRow>,
  varKey: BlendVarKey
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
  return robustMedianWithIqr(base);
}

function computeDerivedDewNightBaseline(
  rows: ReadonlyArray<AwsQcRow>,
  derivedDew: ReadonlyArray<number | null>
): number {
  const nightDiffs: number[] = [];
  const allDiffs: number[] = [];

  for (let i = 0; i < rows.length; i++) {
    const td = derivedDew[i];
    const refTd = rows[i].reference.dew;
    if (td === null || refTd === null) continue;
    const diff = td - refTd;
    allDiffs.push(diff);
    const { hour } = getWibClock(rows[i].timestampMs);
    if (hour >= 22 || hour <= 5) {
      nightDiffs.push(diff);
    }
  }
  const base = nightDiffs.length > 0 ? nightDiffs : allDiffs;
  return robustMedianWithIqr(base);
}

/**
 * Marks indices protected by active precipitation (rainrate > 0 or positive cumulative
 * rainfall increment) plus a short post-rain cooldown so convective cold-pool cooling
 * is not misclassified as daytime solar radiative overheating.
 */
function buildRainProtectedMask(
  rows: ReadonlyArray<AwsQcRow>,
  cooldownMins: number
): boolean[] {
  const n = rows.length;
  const mask = new Array<boolean>(n).fill(false);
  const cooldownMs = Math.max(0, cooldownMins) * 60_000;
  let prevRain: number | null = null;
  let lastRainMs = -Infinity;

  for (let i = 0; i < n; i++) {
    const rr = rows[i].rainrate ?? null;
    const curRain = rows[i].raw.rainfall;
    const hasRate = rr !== null && rr > 0;
    const hasInc =
      curRain !== null && prevRain !== null && curRain > prevRain + 1e-6;
    if (hasRate || hasInc) {
      mask[i] = true;
      lastRainMs = rows[i].timestampMs;
    } else if (
      cooldownMs > 0 &&
      rows[i].timestampMs - lastRainMs >= 0 &&
      rows[i].timestampMs - lastRainMs <= cooldownMs
    ) {
      mask[i] = true;
    }
    if (curRain !== null) {
      prevRain = curRain;
    }
  }
  return mask;
}

interface RawWindowIndices {
  startIdx: number;
  endIdx: number;
}

/**
 * Detects daytime (07:00-18:00 WIB) radiative overheating windows using
 * tier-aware dual-threshold hysteresis, rain-protected cloud-dip bridging,
 * and bounded shoulder relaxation.
 */
export function detectSolarOverheatingWindows(
  rows: AwsQcRow[],
  baselineNightT: number,
  longGapBeforeIdx: Set<number>,
  config: ResolvedAwsQcConfig,
  tierFlag: 0 | 1 | 2 = 1,
  rainProtectedMask?: ReadonlyArray<boolean>
): RawWindowIndices[] {
  const n = rows.length;
  const hystActive = new Array<boolean>(n).fill(false);
  const rainMask =
    rainProtectedMask ?? buildRainProtectedMask(rows, config.rainProtectCooldownMins);

  const effThetaHigh =
    tierFlag === 2
      ? Math.max(config.thetaHighC, config.era5ThetaHighFloorC)
      : config.thetaHighC;
  const effThetaLow =
    tierFlag === 2
      ? Math.min(effThetaHigh, Math.max(config.thetaLowC, Number((effThetaHigh * 0.45).toFixed(3))))
      : config.thetaLowC;
  const shoulderMinC = Math.max(0.05, config.shoulderMinExcessC);

  let active = false;
  for (let i = 0; i < n; i++) {
    const tVal = rows[i].clean.temperature;
    const refT = rows[i].reference.temperature;
    if (tVal !== null && refT !== null) {
      rows[i].excessDeltaT = Number((tVal - refT - baselineNightT).toFixed(3));
    } else {
      rows[i].excessDeltaT = null;
    }

    if (longGapBeforeIdx.has(i) || rainMask[i]) {
      active = false;
      continue;
    }

    const { hourFrac } = getWibClock(rows[i].timestampMs);
    const ex = rows[i].excessDeltaT;
    if (hourFrac < 7 || hourFrac > 18 || ex === null) {
      active = false;
      continue;
    }

    if (!active) {
      if (ex >= effThetaHigh) {
        active = true;
        hystActive[i] = true;
      }
    } else {
      if (ex >= effThetaLow) {
        hystActive[i] = true;
      } else {
        active = false;
      }
    }
  }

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
        if (longGapBeforeIdx.has(k) || rainMask[k]) {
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

  const minDurMs = config.minSolarWindowMins * 60_000;
  const relaxed: RawWindowIndices[] = [];
  for (let s = 0; s < merged.length; s++) {
    let startIdx = merged[s].startIdx;
    let endIdx = merged[s].endIdx;
    const durMs = rows[endIdx].timestampMs - rows[startIdx].timestampMs;
    if (durMs < minDurMs) continue;

    while (startIdx > 0 && !longGapBeforeIdx.has(startIdx)) {
      const prevIdx = startIdx - 1;
      if (rainMask[prevIdx]) break;
      const h = getWibClock(rows[prevIdx].timestampMs).hourFrac;
      const ex = rows[prevIdx].excessDeltaT;
      if (h < 6.75 || h > 18.25 || ex === null || ex <= shoulderMinC) break;
      startIdx = prevIdx;
    }

    while (endIdx < n - 1 && !longGapBeforeIdx.has(endIdx + 1)) {
      const nextIdx = endIdx + 1;
      if (rainMask[nextIdx]) break;
      const h = getWibClock(rows[nextIdx].timestampMs).hourFrac;
      const ex = rows[nextIdx].excessDeltaT;
      if (h < 6.75 || h > 18.25 || ex === null || ex <= shoulderMinC) break;
      endIdx = nextIdx;
    }

    const prevWin = relaxed.length > 0 ? relaxed[relaxed.length - 1] : null;
    const touchesPrev = prevWin !== null && startIdx <= prevWin.endIdx + 1;
    const separatedByLongGap =
      prevWin !== null &&
      startIdx === prevWin.endIdx + 1 &&
      longGapBeforeIdx.has(startIdx);

    if (prevWin !== null && touchesPrev && !separatedByLongGap) {
      prevWin.endIdx = Math.max(prevWin.endIdx, endIdx);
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
  modifiedIndices: Set<number>;
}

function computeHighFreqResiduals(
  rows: ReadonlyArray<AwsQcRow>,
  anchorStartIdx: number,
  anchorEndIdx: number,
  varKey: BlendVarKey,
  longGapBeforeIdx: Set<number>,
  halfWindowMins = 22,
  maxAbsHf = 0.8
): Map<number, number> {
  const n = rows.length;
  const halfMs = Math.max(1, halfWindowMins) * 60_000;
  const out = new Map<number, number>();

  for (let i = anchorStartIdx + 1; i < anchorEndIdx; i++) {
    const vI = rows[i].raw[varKey];
    if (vI === null || vI === undefined) continue;
    const tI = rows[i].timestampMs;
    let acc = vI;
    let cnt = 1;

    for (let j = i - 1; j >= 0 && !longGapBeforeIdx.has(j + 1); j--) {
      if (tI - rows[j].timestampMs > halfMs) break;
      const vj = rows[j].raw[varKey];
      if (vj !== null && vj !== undefined) {
        acc += vj;
        cnt++;
      }
    }
    for (let j = i + 1; j < n && !longGapBeforeIdx.has(j); j++) {
      if (rows[j].timestampMs - tI > halfMs) break;
      const vj = rows[j].raw[varKey];
      if (vj !== null && vj !== undefined) {
        acc += vj;
        cnt++;
      }
    }

    const trendI = acc / cnt;
    const hf = Math.max(-maxAbsHf, Math.min(maxAbsHf, vI - trendI));
    out.set(i, hf);
  }
  return out;
}

function blendCosineHermiteColumn(
  rows: AwsQcRow[],
  startIdx: number,
  endIdx: number,
  varKey: BlendVarKey,
  baselineOffset: number,
  longGapBeforeIdx: Set<number>,
  maxClampSeries?: ReadonlyArray<number | null>,
  allowedBounds?: { minModIdx: number; maxModIdx: number },
  preserveHf = false,
  maxHfAbs = 0.8
): BlendColumnResult | null {
  const n = rows.length;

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

  const minMod = allowedBounds ? allowedBounds.minModIdx : anchorStartIdx + 1;
  const maxMod = allowedBounds ? allowedBounds.maxModIdx : anchorEndIdx - 1;
  const modifiedIndices = new Set<number>();
  const hfMap = preserveHf
    ? computeHighFreqResiduals(
        rows,
        anchorStartIdx,
        anchorEndIdx,
        varKey,
        longGapBeforeIdx,
        22,
        maxHfAbs
      )
    : null;

  let modifiedCount = 0;
  for (let i = anchorStartIdx + 1; i < anchorEndIdx; i++) {
    if (i < minMod || i > maxMod) continue;
    if (rows[i].raw[varKey] === null || rows[i].clean[varKey] === null) continue;
    const refI = rows[i].reference[varKey];
    if (refI === null) continue;

    const tau = Math.min(1, Math.max(0, (rows[i].timestampMs - tA) / spanMs));
    const w = (1 - Math.cos(Math.PI * tau)) / 2;
    const resBlend = Math.min(
      resMax,
      Math.max(resMin, (1 - w) * deltaA + w * deltaB)
    );
    let candBase = refI + baselineOffset + resBlend;
    candBase = Math.min(envHigh, Math.max(envLow, candBase));
    let candidate = candBase;
    if (hfMap && hfMap.has(i)) {
      const taper = Math.min(1, tau / 0.08, (1 - tau) / 0.08);
      candidate = candBase + taper * hfMap.get(i)!;
    }

    if (maxClampSeries && maxClampSeries[i] !== null && maxClampSeries[i] !== undefined) {
      candidate = enforceDewPointBound(maxClampSeries[i]!, candidate);
    }

    const rounded = Number(candidate.toFixed(2));
    if (Math.abs(rounded - rows[i].clean[varKey]!) > 1e-9) {
      rows[i].clean[varKey] = rounded;
      modifiedIndices.add(i);
      modifiedCount++;
    }
  }

  let edgeJumpStart = 0;
  let edgeJumpEnd = 0;
  if (modifiedIndices.size > 0) {
    let firstModIdx = Infinity;
    let lastModIdx = -Infinity;
    modifiedIndices.forEach((idx) => {
      if (idx < firstModIdx) firstModIdx = idx;
      if (idx > lastModIdx) lastModIdx = idx;
    });

    const leftIdx =
      firstModIdx > 0 &&
        !longGapBeforeIdx.has(firstModIdx) &&
        rows[firstModIdx - 1].clean[varKey] !== null &&
        rows[firstModIdx - 1].reference[varKey] !== null
        ? firstModIdx - 1
        : anchorStartIdx;
    const rightIdx =
      lastModIdx < n - 1 &&
        !longGapBeforeIdx.has(lastModIdx + 1) &&
        rows[lastModIdx + 1].clean[varKey] !== null &&
        rows[lastModIdx + 1].reference[varKey] !== null
        ? lastModIdx + 1
        : anchorEndIdx;

    const yFirst = rows[firstModIdx].clean[varKey];
    const refFirst = rows[firstModIdx].reference[varKey];
    const yLeft = rows[leftIdx].clean[varKey];
    const refLeft = rows[leftIdx].reference[varKey];
    if (yFirst !== null && refFirst !== null && yLeft !== null && refLeft !== null) {
      edgeJumpStart = Math.abs((yFirst - yLeft) - (refFirst - refLeft));
    }

    const yLast = rows[lastModIdx].clean[varKey];
    const refLast = rows[lastModIdx].reference[varKey];
    const yRight = rows[rightIdx].clean[varKey];
    const refRight = rows[rightIdx].reference[varKey];
    if (yLast !== null && refLast !== null && yRight !== null && refRight !== null) {
      edgeJumpEnd = Math.abs((yRight - yLast) - (refRight - refLast));
    }
  }

  return {
    anchorStartIdx,
    anchorEndIdx,
    edgeJumpStart: Number(edgeJumpStart.toFixed(6)),
    edgeJumpEnd: Number(edgeJumpEnd.toFixed(6)),
    modifiedCount,
    modifiedIndices,
  };
}

/**
 * Blends an in-memory derived dew-point array (when raw.dew is null)
 * across [anchorStartIdx..anchorEndIdx] for RH recalculation without fabricating clean.dew.
 * Falls back to baseline-shifted reference if an exterior anchor is unavailable so drifted
 * raw-derived dew points are not silently reused when the dew gate has triggered.
 */
function blendDerivedDewSeries(
  rows: ReadonlyArray<AwsQcRow>,
  derivedDew: ReadonlyArray<number | null>,
  anchorStartIdx: number,
  anchorEndIdx: number,
  baselineOffset: number
): Map<number, number> {
  const out = new Map<number, number>();
  if (
    anchorStartIdx < 0 ||
    anchorEndIdx >= rows.length ||
    anchorEndIdx <= anchorStartIdx
  ) {
    return out;
  }

  const yA = derivedDew[anchorStartIdx];
  const yB = derivedDew[anchorEndIdx];
  const refA = rows[anchorStartIdx].reference.dew;
  const refB = rows[anchorEndIdx].reference.dew;
  const tA = rows[anchorStartIdx].timestampMs;
  const tB = rows[anchorEndIdx].timestampMs;
  const spanMs = tB - tA;

  if (
    yA === null ||
    yB === null ||
    refA === null ||
    refB === null ||
    spanMs <= 0
  ) {
    for (let i = anchorStartIdx + 1; i < anchorEndIdx; i++) {
      const refI = rows[i].reference.dew;
      if (refI !== null) {
        out.set(i, refI + baselineOffset);
      }
    }
    return out;
  }

  const deltaA = yA - (refA + baselineOffset);
  const deltaB = yB - (refB + baselineOffset);
  const resMin = Math.min(deltaA, deltaB);
  const resMax = Math.max(deltaA, deltaB);

  let nomMin = Infinity;
  let nomMax = -Infinity;
  for (let i = anchorStartIdx; i <= anchorEndIdx; i++) {
    const refI = rows[i].reference.dew;
    if (refI !== null) {
      const nom = refI + baselineOffset;
      if (nom < nomMin) nomMin = nom;
      if (nom > nomMax) nomMax = nom;
    }
  }
  const envLow = Math.min(yA, yB, nomMin + resMin);
  const envHigh = Math.max(yA, yB, nomMax + resMax);

  for (let i = anchorStartIdx + 1; i < anchorEndIdx; i++) {
    const refI = rows[i].reference.dew;
    if (refI === null) continue;
    const tau = Math.min(1, Math.max(0, (rows[i].timestampMs - tA) / spanMs));
    const w = (1 - Math.cos(Math.PI * tau)) / 2;
    const resBlend = Math.min(resMax, Math.max(resMin, (1 - w) * deltaA + w * deltaB));
    const cand = Math.min(envHigh, Math.max(envLow, refI + baselineOffset + resBlend));
    out.set(i, cand);
  }
  return out;
}

function centeredSmoothExcess(
  rows: ReadonlyArray<AwsQcRow>,
  varKey: BlendVarKey | null,
  baselineOffset: number,
  longGapBeforeIdx: Set<number>,
  idx: number,
  halfWindowMins = 20,
  rawSeries?: ReadonlyArray<number | null>
): number | null {
  const n = rows.length;
  const halfMs = Math.max(1, halfWindowMins) * 60_000;

  const getExcess = (k: number): number | null => {
    const rv = rawSeries ? rawSeries[k] : rows[k].raw[varKey!];
    const refKey: BlendVarKey = varKey ?? "dew";
    const rf = rows[k].reference[refKey];
    if (rv === null || rv === undefined || rf === null || rf === undefined) return null;
    return rv - (rf + baselineOffset);
  };

  const eI = getExcess(idx);
  if (eI === null) return null;
  const tI = rows[idx].timestampMs;
  let acc = eI;
  let cnt = 1;

  for (let j = idx - 1; j >= 0 && !longGapBeforeIdx.has(j + 1); j--) {
    if (tI - rows[j].timestampMs > halfMs) break;
    const ej = getExcess(j);
    if (ej !== null) {
      acc += ej;
      cnt++;
    }
  }
  for (let j = idx + 1; j < n && !longGapBeforeIdx.has(j); j++) {
    if (rows[j].timestampMs - tI > halfMs) break;
    const ej = getExcess(j);
    if (ej !== null) {
      acc += ej;
      cnt++;
    }
  }
  return acc / cnt;
}

function solarDayWeight(hourFracWib: number): number {
  if (hourFracWib <= 6.5 || hourFracWib >= 18.5) return 0;
  if (hourFracWib < 7.5) return 0.5 * (1 - Math.cos(Math.PI * (hourFracWib - 6.5)));
  if (hourFracWib > 17.5) return 0.5 * (1 - Math.cos(Math.PI * (18.5 - hourFracWib)));
  return 1;
}

function applyTier2SmoothExcessSubtraction(
  rows: AwsQcRow[],
  rawWindows: ReadonlyArray<RawWindowIndices>,
  rainMask: ReadonlyArray<boolean>,
  longGapBeforeIdx: Set<number>,
  config: ResolvedAwsQcConfig,
  baseT: number,
  baseDew: number,
  baseP: number,
  needsDerivedDew: boolean,
  derivedDew: ReadonlyArray<number | null>,
  baseDerivedDew: number
): SolarOverheatingResult {
  const n = rows.length;
  const effThetaHigh = Math.max(config.thetaHighC, config.era5ThetaHighFloorC);
  const effDewGate = Math.max(config.dewDriftThresholdC, config.era5DewDriftFloorC);
  const pGate = config.pressureDriftThresholdHpa;
  const [rhMin, rhMax] = config.rhClampRange;

  const windows: AnomalyWindow[] = [];
  let anyPressureGate = false;
  let globalPressureMaxDev = 0;

  for (let wIdx = 0; wIdx < rawWindows.length; wIdx++) {
    const { startIdx, endIdx } = rawWindows[wIdx];
    const anchorStartIdx =
      startIdx > 0 && !longGapBeforeIdx.has(startIdx) && !rainMask[startIdx - 1]
        ? startIdx - 1
        : startIdx;
    const anchorEndIdx =
      endIdx < n - 1 && !longGapBeforeIdx.has(endIdx + 1) && !rainMask[endIdx + 1]
        ? endIdx + 1
        : endIdx;
    const tA = rows[anchorStartIdx].timestampMs;
    const tB = rows[anchorEndIdx].timestampMs;
    const spanMs = Math.max(1, tB - tA);

    const correctedVars: string[] = [];
    const tModSet = new Set<number>();
    const tdModSet = new Set<number>();
    const pModSet = new Set<number>();
    const rhModSet = new Set<number>();
    let winMaxPDev = 0;
    const exVals: number[] = [];

    for (let i = startIdx; i <= endIdx; i++) {
      rows[i].inSolarWindow = true;
      if (rows[i].excessDeltaT !== null) exVals.push(rows[i].excessDeltaT!);
      if (rainMask[i]) continue;

      const tRaw = rows[i].raw.temperature;
      if (tRaw === null) continue;
      const exT = centeredSmoothExcess(rows, "temperature", baseT, longGapBeforeIdx, i);
      if (exT === null) continue;

      const hFrac = getWibClock(rows[i].timestampMs).hourFrac;
      const solarW = solarDayWeight(hFrac);
      const tau = Math.min(1, Math.max(0, (rows[i].timestampMs - tA) / spanMs));
      const taper = spanMs > 0 ? Math.min(1, tau / 0.06, (1 - tau) / 0.06) : 1;

      const biasT = solarW * taper * Math.max(0, exT - effThetaHigh);
      if (biasT < 0.01) continue;

      const pRaw = rows[i].raw.pressure;
      const pRef = rows[i].reference.pressure;
      const effPGate = Math.max(pGate, 2.0);
      if (pRaw !== null && pRef !== null) {
        const pDev = Math.abs(pRaw - (pRef + baseP));
        if (pDev > winMaxPDev) winMaxPDev = pDev;
        const exP = centeredSmoothExcess(rows, "pressure", baseP, longGapBeforeIdx, i);
        if (exP !== null && Math.abs(exP) >= effPGate) {
          const signP = exP >= 0 ? 1 : -1;
          const biasP = solarW * taper * signP * Math.max(0, Math.abs(exP) - effPGate);
          if (Math.abs(biasP) >= 0.01) {
            const pClean = Number((pRaw - biasP).toFixed(2));
            if (rows[i].clean.pressure === null || Math.abs(pClean - rows[i].clean.pressure!) > 1e-9) {
              rows[i].clean.pressure = pClean;
              pModSet.add(i);
            }
          }
        }
      }

      const tClean = Number((tRaw - biasT).toFixed(2));
      if (rows[i].clean.temperature === null || Math.abs(tClean - rows[i].clean.temperature!) > 1e-9) {
        rows[i].clean.temperature = tClean;
        tModSet.add(i);
      }

      const tdRaw = rows[i].raw.dew;
      const rhRaw = rows[i].raw.humidity;
      const rhValid = rhRaw !== null && rhRaw >= 1 && rhRaw <= 100;

      if (tdRaw !== null) {
        const exTd = centeredSmoothExcess(rows, "dew", baseDew, longGapBeforeIdx, i);
        const biasTd = exTd !== null ? solarW * taper * Math.max(0, exTd - effDewGate) : 0;
        let tdCand = enforceDewPointBound(tClean, tdRaw - biasTd);
        if (rhValid) {
          let rhCand = recalculateRhMagnus(tClean, tdCand, rhMin, rhMax);
          if (tClean < tRaw && rhCand < rhRaw!) {
            rhCand = Math.min(rhMax, Math.max(rhMin, rhRaw!));
            const tdFromRh = dewPointFromTempRhMagnus(tClean, rhCand);
            if (tdFromRh !== null) {
              tdCand = Math.min(tClean, tdFromRh);
            }
          }
        }
        const tdRounded = Number(tdCand.toFixed(2));
        if (rows[i].clean.dew === null || Math.abs(tdRounded - rows[i].clean.dew!) > 1e-9) {
          rows[i].clean.dew = tdRounded;
          tdModSet.add(i);
        }

        if (rhValid) {
          let rhFinal = Number(recalculateRhMagnus(tClean, tdRounded, rhMin, rhMax).toFixed(2));
          if (tClean < tRaw && rhFinal < rhRaw!) {
            rhFinal = Number(Math.min(rhMax, Math.max(rhMin, rhRaw!)).toFixed(2));
          }
          if (rows[i].clean.humidity === null || Math.abs(rhFinal - rows[i].clean.humidity!) > 1e-9) {
            rows[i].clean.humidity = rhFinal;
            rhModSet.add(i);
          }
        }
      } else if (needsDerivedDew && derivedDew[i] !== null && rhValid) {
        const exTd = centeredSmoothExcess(rows, null, baseDerivedDew, longGapBeforeIdx, i, 20, derivedDew);
        const biasTd = exTd !== null ? solarW * taper * Math.max(0, exTd - effDewGate) : 0;
        const tdTmp = enforceDewPointBound(tClean, derivedDew[i]! - biasTd);
        let rhFinal = Number(recalculateRhMagnus(tClean, tdTmp, rhMin, rhMax).toFixed(2));
        if (tClean < tRaw && rhFinal < rhRaw!) {
          rhFinal = Number(Math.min(rhMax, Math.max(rhMin, rhRaw!)).toFixed(2));
        }
        if (rows[i].clean.humidity === null || Math.abs(rhFinal - rows[i].clean.humidity!) > 1e-9) {
          rows[i].clean.humidity = rhFinal;
          rhModSet.add(i);
        }
      }
    }

    if (winMaxPDev > globalPressureMaxDev) globalPressureMaxDev = winMaxPDev;
    if (tModSet.size === 0 && pModSet.size === 0) continue;

    if (tModSet.size > 0) correctedVars.push("T");
    if (tdModSet.size > 0) correctedVars.push("Td");
    if (pModSet.size > 0) {
      correctedVars.push("P");
      anyPressureGate = true;
    }
    if (rhModSet.size > 0) correctedVars.push("RH");

    const reasonTag = `SOLAR_OVERHEATING:${correctedVars.join("+")}`;
    const allMod = new Set<number>([...tModSet, ...tdModSet, ...pModSet, ...rhModSet]);
    allMod.forEach((idx) => {
      rows[idx].qcFlag = 2;
      if (!rows[idx].qcReasons.includes(reasonTag)) {
        rows[idx].qcReasons.push(reasonTag);
      }
    });

    const durMins = Math.round((rows[endIdx].timestampMs - rows[startIdx].timestampMs) / 60_000);
    const maxEx = exVals.length > 0 ? Math.max(...exVals) : 0;
    const meanEx = exVals.length > 0 ? exVals.reduce((a, b) => a + b, 0) / exVals.length : 0;
    windows.push({
      startIdx,
      endIdx,
      anchorStartIdx,
      anchorEndIdx,
      startMs: rows[startIdx].timestampMs,
      endMs: rows[endIdx].timestampMs,
      startWib: formatWibTime(rows[startIdx].timestampMs),
      endWib: formatWibTime(rows[endIdx].timestampMs),
      durationMins: durMins,
      maxExcessC: Number(maxEx.toFixed(2)),
      meanExcessC: Number(meanEx.toFixed(2)),
      correctedVars,
      pressureGateTriggered: pModSet.size > 0,
      pressureMaxDevHpa: Number(winMaxPDev.toFixed(3)),
      edgeJumpStartC: 0,
      edgeJumpEndC: 0,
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
    maxBoundaryStepJumpC: 0,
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
 * Coupled 4-variable radiative overheating detection and surgical reconstruction:
 * temperature, gated dew (<= temperature), decoupled pressure,
 * and WMO August-Roche-Magnus humidity (with gated inverse-Magnus fallback
 * when raw dew is null) clamped to [10%, 100%].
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

  const rainProtectedMask = buildRainProtectedMask(rows, config.rainProtectCooldownMins);
  const rawWindows = detectSolarOverheatingWindows(
    rows,
    baseT,
    longGapBeforeIdx,
    config,
    tierFlag,
    rainProtectedMask
  );

  // Derive temporary dew point from Stage-2 validated clean (T, RH) before Stage-3 mutates clean.temperature
  const needsDerivedDew =
    rawWindows.length > 0 &&
    rows.some(
      (r) =>
        r.raw.dew === null &&
        r.clean.temperature !== null &&
        r.clean.humidity !== null &&
        r.clean.humidity >= 1 &&
        r.clean.humidity <= 100
    );
  const derivedDew: (number | null)[] = needsDerivedDew
    ? rows.map((r) => {
      const t = r.clean.temperature;
      const rh = r.clean.humidity;
      if (t === null || rh === null || rh < 1 || rh > 100) return null;
      const td = dewPointFromTempRhMagnus(t, rh);
      return Number.isFinite(td) ? td : null;
    })
    : [];
  const baseDerivedDew = needsDerivedDew
    ? computeDerivedDewNightBaseline(rows, derivedDew)
    : 0;

  if (tierFlag === 2) {
    return applyTier2SmoothExcessSubtraction(
      rows,
      rawWindows,
      rainProtectedMask,
      longGapBeforeIdx,
      config,
      baseT,
      baseDew,
      baseP,
      needsDerivedDew,
      derivedDew,
      baseDerivedDew
    );
  }

  const effDewGate = config.dewDriftThresholdC;

  const windows: AnomalyWindow[] = [];
  let anyPressureGate = false;
  let globalPressureMaxDev = 0;
  let maxBoundaryJump = 0;

  const preserveHf = false;

  for (let wIdx = 0; wIdx < rawWindows.length; wIdx++) {
    const { startIdx, endIdx } = rawWindows[wIdx];
    const correctedVars: string[] = [];

    const blendT = blendCosineHermiteColumn(
      rows,
      startIdx,
      endIdx,
      "temperature",
      baseT,
      longGapBeforeIdx,
      undefined,
      undefined,
      preserveHf,
      0.8
    );
    if (!blendT) continue;

    if (blendT.modifiedCount > 0) {
      correctedVars.push("T");
    }
    maxBoundaryJump = Math.max(
      maxBoundaryJump,
      blendT.edgeJumpStart,
      blendT.edgeJumpEnd
    );

    const interiorBounds = {
      minModIdx: blendT.anchorStartIdx + 1,
      maxModIdx: blendT.anchorEndIdx - 1,
    };
    const windowModifiedIndices = new Set<number>(Array.from(blendT.modifiedIndices));

    const cleanTempSnapshot: (number | null)[] = rows.map((r) => r.clean.temperature);

    // Gated dew point reconstruction against nighttime-baseline-relative excess drift
    let winMaxDewDev = 0;
    for (let i = interiorBounds.minModIdx; i <= interiorBounds.maxModIdx; i++) {
      const tdCur = rows[i].clean.dew;
      const tdRef = rows[i].reference.dew;
      if (tdCur !== null && tdRef !== null) {
        const dev = Math.abs(tdCur - (tdRef + baseDew));
        if (dev > winMaxDewDev) winMaxDewDev = dev;
      }
    }

    const dewModifiedIndices = new Set<number>();
    if (winMaxDewDev >= effDewGate) {
      const blendDew = blendCosineHermiteColumn(
        rows,
        startIdx,
        endIdx,
        "dew",
        baseDew,
        longGapBeforeIdx,
        cleanTempSnapshot,
        interiorBounds,
        preserveHf,
        0.8
      );
      if (blendDew && blendDew.modifiedCount > 0) {
        Array.from(blendDew.modifiedIndices).forEach((idx) => {
          dewModifiedIndices.add(idx);
          windowModifiedIndices.add(idx);
        });
      }
    } else {
      for (let i = interiorBounds.minModIdx; i <= interiorBounds.maxModIdx; i++) {
        const tC = rows[i].clean.temperature;
        const tdC = rows[i].clean.dew;
        if (tC !== null && tdC !== null && tdC > tC) {
          const clamped = Number(enforceDewPointBound(tC, tdC).toFixed(2));
          if (Math.abs(clamped - tdC) > 1e-9) {
            rows[i].clean.dew = clamped;
            dewModifiedIndices.add(i);
            windowModifiedIndices.add(i);
          }
        }
      }
    }
    if (dewModifiedIndices.size > 0) {
      correctedVars.push("Td");
    }

    // Decoupled barometric thermal-drift gate
    let winMaxPDev = 0;
    for (let i = interiorBounds.minModIdx; i <= interiorBounds.maxModIdx; i++) {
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
        longGapBeforeIdx,
        undefined,
        interiorBounds,
        preserveHf,
        0.4
      );
      if (blendP && blendP.modifiedCount > 0) {
        pressureGateTriggered = true;
        anyPressureGate = true;
        correctedVars.push("P");
        Array.from(blendP.modifiedIndices).forEach((idx) => windowModifiedIndices.add(idx));
      }
    }

    // Gated inverse-Magnus Td_temp when raw.dew is null
    let derivedDewBlended: Map<number, number> | null = null;
    if (needsDerivedDew) {
      let winDerivedDewDev = 0;
      for (let i = interiorBounds.minModIdx; i <= interiorBounds.maxModIdx; i++) {
        if (rows[i].raw.dew !== null) continue;
        const tdTmp = derivedDew[i];
        const tdRef = rows[i].reference.dew;
        if (tdTmp !== null && tdRef !== null) {
          const dev = Math.abs(tdTmp - (tdRef + baseDerivedDew));
          if (dev > winDerivedDewDev) winDerivedDewDev = dev;
        }
      }
      if (winDerivedDewDev >= effDewGate) {
        derivedDewBlended = blendDerivedDewSeries(
          rows,
          derivedDew,
          blendT.anchorStartIdx,
          blendT.anchorEndIdx,
          baseDerivedDew
        );
      }
    }

    // Recalculate RH via WMO Magnus ONLY where T or Td was actually modified
    let rhUpdated = false;
    const [rhMin, rhMax] = config.rhClampRange;
    for (let i = interiorBounds.minModIdx; i <= interiorBounds.maxModIdx; i++) {
      const rawRh = rows[i].raw.humidity;
      if (rawRh === null || rawRh < 1 || rawRh > 100) continue;
      if (!blendT.modifiedIndices.has(i) && !dewModifiedIndices.has(i)) continue;
      const tC = rows[i].clean.temperature;
      if (tC === null) continue;

      let tdForRh: number | null = rows[i].clean.dew;
      if (tdForRh === null && needsDerivedDew) {
        const blendedTmp = derivedDewBlended?.get(i);
        const rawTmp = derivedDew[i];
        const chosenTmp = blendedTmp !== undefined ? blendedTmp : rawTmp;
        if (chosenTmp !== null && chosenTmp !== undefined) {
          tdForRh = enforceDewPointBound(tC, chosenTmp);
        }
      }
      if (tdForRh === null) continue;

      const rhNew = recalculateRhMagnus(tC, tdForRh, rhMin, rhMax);
      if (Number.isFinite(rhNew)) {
        const roundedRh = Number(rhNew.toFixed(2));
        if (Math.abs(roundedRh - (rows[i].clean.humidity ?? rawRh)) > 1e-9) {
          rows[i].clean.humidity = roundedRh;
          windowModifiedIndices.add(i);
          rhUpdated = true;
        }
      }
    }
    if (rhUpdated) correctedVars.push("RH");

    let maxEx = -Infinity;
    let sumEx = 0;
    let cntEx = 0;
    for (let i = startIdx; i <= endIdx; i++) {
      rows[i].inSolarWindow = true;
      const ex = rows[i].excessDeltaT;
      if (ex !== null) {
        if (ex > maxEx) maxEx = ex;
        sumEx += ex;
        cntEx++;
      }
    }
    if (correctedVars.length > 0) {
      const reasonTag = `SOLAR_OVERHEATING:${correctedVars.join("+")}`;
      Array.from(windowModifiedIndices).forEach((idx) => {
        if (tierFlag === 1) {
          rows[idx].qcFlag = 1;
        }
        pushUnique(rows[idx].qcReasons, reasonTag);
      });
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