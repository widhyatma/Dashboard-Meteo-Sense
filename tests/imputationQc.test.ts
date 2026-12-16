import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  evaluateImputationGridQc,
  DEFAULT_IMPUTATION_QC_CONFIG,
  QcGridPointInput,
  QcGapSegmentInput,
} from "../components/koreksi-data/imputationQc";

const MINUTE_MS = 60 * 1000;
const DAY_START_WIB_UTC_MS = new Date("2026-05-10T00:00:00+07:00").getTime();

function buildBaselineGrid(
  count: number,
  baseVal: number,
  startMs: number = DAY_START_WIB_UTC_MS,
  jitterFn: (i: number) => number = (i) => Math.sin(i * 0.15) * 0.2
): QcGridPointInput[] {
  return Array.from({ length: count }, (_, i) => {
    const val = Math.round((baseVal + jitterFn(i)) * 100) / 100;
    return {
      timestamp: startMs + i * MINUTE_MS,
      rawVal: val,
      imputedVal: val,
      isOriginal: true,
      isImputed: false,
    };
  });
}

describe("Imputation Automated 4-Check QC", () => {
  it("handles a full day with zero gaps (0 imputed, 0 suspect)", () => {
    const grid = buildBaselineGrid(1440, 27.0);
    const result = evaluateImputationGridQc(grid, [], "temperature");
    assert.equal(result.summary.totalImputed, 0);
    assert.equal(result.summary.validCount, 0);
    assert.equal(result.summary.suspectCount, 0);
    assert.equal(result.byTimestamp.size, 0);
  });

  it("passes a smooth 1-minute gap and a smooth 3-hour (180-min) macro gap as valid", () => {
    const grid = buildBaselineGrid(300, 27.0);
    // 1-minute gap at index 30
    grid[30] = {
      ...grid[30],
      rawVal: null,
      imputedVal: 27.05,
      isOriginal: false,
      isImputed: true,
    };
    // 180-minute macro gap from index 80..259
    for (let i = 80; i <= 259; i++) {
      grid[i] = {
        ...grid[i],
        rawVal: null,
        imputedVal: 27.0 + Math.sin(i * 0.05) * 0.15,
        isOriginal: false,
        isImputed: true,
      };
    }

    const segments: QcGapSegmentInput[] = [
      {
        startIndex: 30,
        endIndex: 30,
        startTs: grid[30].timestamp,
        endTs: grid[30].timestamp,
        durationMinutes: 1,
        valBefore: grid[29].rawVal,
        valAfter: grid[31].rawVal,
      },
      {
        startIndex: 80,
        endIndex: 259,
        startTs: grid[80].timestamp,
        endTs: grid[259].timestamp,
        durationMinutes: 180,
        valBefore: grid[79].rawVal,
        valAfter: grid[260].rawVal,
      },
    ];

    const result = evaluateImputationGridQc(grid, segments, "temperature");
    assert.equal(result.summary.totalImputed, 181);
    assert.equal(result.summary.validCount, 181);
    assert.equal(result.summary.suspectCount, 0);
  });

  it("flags Gross Range Check violations (RH > 100%, Temp < 10°C, Pressure < 900 hPa, Rain < 0)", () => {
    const rhGrid = buildBaselineGrid(60, 80);
    rhGrid[30] = { ...rhGrid[30], rawVal: null, imputedVal: 104.5, isOriginal: false, isImputed: true };
    const rhRes = evaluateImputationGridQc(rhGrid, [], "humidity");
    const rhEval = rhRes.byTimestamp.get(rhGrid[30].timestamp);
    assert.equal(rhEval?.qcStatus, "suspect");
    assert.ok(rhEval?.qcReasons.some((r) => r.includes("Melampaui batas fisis RH > 100%")));

    const pGrid = buildBaselineGrid(60, 1010);
    pGrid[30] = { ...pGrid[30], rawVal: null, imputedVal: 880, isOriginal: false, isImputed: true };
    const pRes = evaluateImputationGridQc(pGrid, [], "pressure");
    assert.equal(pRes.byTimestamp.get(pGrid[30].timestamp)?.qcStatus, "suspect");

    const rainGrid = buildBaselineGrid(60, 0, DAY_START_WIB_UTC_MS, () => 0);
    rainGrid[30] = { ...rainGrid[30], rawVal: null, imputedVal: -0.4, isOriginal: false, isImputed: true };
    const rainRes = evaluateImputationGridQc(rainGrid, [], "rainfall");
    assert.equal(rainRes.byTimestamp.get(rainGrid[30].timestamp)?.qcStatus, "suspect");
  });

  it("flags Step Check violations (temperature jump > 2.0°C/min)", () => {
    const grid = buildBaselineGrid(60, 27.0);
    grid[30] = {
      ...grid[30],
      rawVal: null,
      imputedVal: 31.8, // +4.8°C jump
      isOriginal: false,
      isImputed: true,
    };
    const res = evaluateImputationGridQc(grid, [], "temperature");
    const ev = res.byTimestamp.get(grid[30].timestamp);
    assert.equal(ev?.qcStatus, "suspect");
    assert.ok(ev?.qcReasons.some((r) => r.includes("Lonjakan")));
  });

  it("flags Local MAD Deviation and Short-Gap Overshoot on <= 15-min gaps", () => {
    const grid = buildBaselineGrid(60, 27.0, DAY_START_WIB_UTC_MS, (i) => (i % 2 === 0 ? 0.1 : -0.1));
    // 5-minute gap (28..32) with gradual climb to 29.2 (inside step <= 2.0/min, inside gross range,
    // but far outside local MAD and anchor range [26.9, 27.1])
    const vals = [27.6, 28.4, 29.2, 28.4, 27.6];
    for (let k = 0; k < vals.length; k++) {
      const idx = 28 + k;
      grid[idx] = {
        ...grid[idx],
        rawVal: null,
        imputedVal: vals[k],
        isOriginal: false,
        isImputed: true,
      };
    }
    const seg: QcGapSegmentInput = {
      startIndex: 28,
      endIndex: 32,
      startTs: grid[28].timestamp,
      endTs: grid[32].timestamp,
      durationMinutes: 5,
      valBefore: grid[27].rawVal,
      valAfter: grid[33].rawVal,
    };
    const res = evaluateImputationGridQc(grid, [seg], "temperature");
    const peakEval = res.byTimestamp.get(grid[30].timestamp);
    assert.equal(peakEval?.qcStatus, "suspect");
    assert.ok(peakEval?.qcReasons.some((r) => r.includes("Deviasi lokal ekstrem")));
    assert.ok(peakEval?.qcReasons.some((r) => r.includes("Indikasi overshoot")));
  });

  it("flags Cross-Parameter Check violations (dew > temperature + 0.5 and night lux > 50)", () => {
    // 1) Dewpoint above temperature
    const dewGrid = buildBaselineGrid(60, 24.0);
    dewGrid[30] = {
      ...dewGrid[30],
      rawVal: null,
      imputedVal: 25.0,
      temperature: 24.0,
      isOriginal: false,
      isImputed: true,
    };
    const dewRes = evaluateImputationGridQc(dewGrid, [], "dew");
    const dewEv = dewRes.byTimestamp.get(dewGrid[30].timestamp);
    assert.equal(dewEv?.qcStatus, "suspect");
    assert.ok(dewEv?.qcReasons.some((r) => r.includes("titik embun")));

    // 2) Nighttime lux spike at 22:30 WIB
    const nightStartMs = new Date("2026-05-10T22:00:00+07:00").getTime();
    const luxGrid = buildBaselineGrid(60, 0, nightStartMs, () => 0);
    luxGrid[30] = {
      ...luxGrid[30],
      rawVal: null,
      imputedVal: 180,
      isOriginal: false,
      isImputed: true,
    };
    const luxRes = evaluateImputationGridQc(luxGrid, [], "lux");
    const luxEv = luxRes.byTimestamp.get(luxGrid[30].timestamp);
    assert.equal(luxEv?.qcStatus, "suspect");
    assert.ok(luxEv?.qcReasons.some((r) => r.includes("jam malam")));
    assert.equal(DEFAULT_IMPUTATION_QC_CONFIG.crossParameter.nightMaxLux, 50);
  });
});
