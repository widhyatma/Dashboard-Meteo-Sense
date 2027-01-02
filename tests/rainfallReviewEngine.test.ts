// tests/rainfallReviewEngine.test.ts
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { SensorDate } from "../lib/FetchingSensorData";
import type { ReferenceGuidePoint } from "../app/api/weather/reference-guide/route";
import {
  analyzeRainfallReview,
  classifyDailyRainIntensity,
} from "../lib/rainfall-qc/rainfallReviewEngine";

function makeRec(
  isoUtc: string,
  rainfall: number | null,
  rainrate: number | null = 0
): SensorDate {
  const ts = Date.parse(isoUtc);
  return {
    timestamp: ts,
    temperature: 27,
    humidity: 85,
    pressure: 1010,
    dew: 24,
    volt: 4.1,
    lux: 0,
    soil_temp: 26,
    rainfall: rainfall as unknown as number,
    rainrate: rainrate as unknown as number,
    dateFormatted: "",
    timeFormatted: "",
  };
}

describe("Rainfall Review & QC Engine (Pure TS / Vercel-Safe)", () => {
  it("mendeteksi dan memperbaiki transient zero-drop di luar 00:00 UTC serta menghilangkan hujan hantu", () => {
    const records: SensorDate[] = [
      makeRec("2026-12-20T03:00:00Z", 10.0, 4.0),
      makeRec("2026-12-20T03:05:00Z", 12.0, 6.0),
      makeRec("2026-12-20T03:10:00Z", 0.0, 0.0), // drop semu #1
      makeRec("2026-12-20T03:15:00Z", 0.0, 0.0), // drop semu #2
      makeRec("2026-12-20T03:20:00Z", 15.0, 9.0), // pulih ke plateau + naik 3 mm
      makeRec("2026-12-20T03:25:00Z", 16.0, 3.0),
    ];

    const res = analyzeRainfallReview({
      rawRecords: records,
      mode: "repair_anomalies",
      refMode: "none",
      nowMs: Date.parse("2026-12-20T04:00:00Z"),
    });

    assert.equal(res.summary.transientDropCount, 2);
    assert.equal(res.summary.repairedRecords, 2);
    // Mentah tanpa perbaikan drop menghitung pemulihan 0 -> 15 mm (+15 mm) selain 10->12 (+2) & 15->16 (+1) = 18 mm
    // Setelah perbaikan drop linear (12 -> 13 -> 14 -> 15), akumulasi sesungguhnya hanya 10 -> 16 = 6.0 mm
    assert.equal(res.summary.totalBeforeMm, 18.0);
    assert.equal(res.summary.totalAfterMm, 6.0);
    assert.equal(res.summary.ghostRainReducedMm, 12.0);
    assert.equal(res.points[2].rainfallAfter, 13.0);
    assert.equal(res.points[3].rainfallAfter, 14.0);
    assert.ok(res.points[2].flags.includes("TRANSIENT_ZERO_DROP"));
  });

  it("menghormati reset counter harian sah pada 00:00 UTC (07:00 WIB) tanpa menandai sebagai drop semu", () => {
    const records: SensorDate[] = [
      makeRec("2026-12-20T23:55:00Z", 24.4, 2.0),
      makeRec("2026-12-21T00:00:00Z", 0.0, 0.0), // reset sah 00:00 UTC
      makeRec("2026-12-21T00:05:00Z", 0.6, 3.6),
      makeRec("2026-12-21T00:10:00Z", 1.2, 3.6),
    ];

    const res = analyzeRainfallReview({
      rawRecords: records,
      mode: "repair_anomalies",
      refMode: "none",
      nowMs: Date.parse("2026-12-21T01:00:00Z"),
    });

    assert.equal(res.summary.utcResetCount, 1);
    assert.equal(res.summary.transientDropCount, 0);
    assert.equal(res.summary.flaggedRecords, 0);
    assert.ok(res.points[1].flags.includes("UTC_DAILY_RESET_VALID"));
    assert.equal(res.summary.totalAfterMm, 1.2);
  });

  it("menangani null, nilai sentinel 9999, nilai negatif, lonjakan ekstrem, dan status TTU (< 0.1 mm)", () => {
    const records: SensorDate[] = [
      makeRec("2026-12-20T05:00:00Z", 2.0, 0.0),
      makeRec("2026-12-20T05:05:00Z", 2.05, 0.2), // delta 0.05 mm -> TTU
      makeRec("2026-12-20T05:10:00Z", null, 0.0), // missing null
      makeRec("2026-12-20T05:15:00Z", 9999, 0.0), // sentinel
      makeRec("2026-12-20T05:20:00Z", -2.5, -1.0), // negatif
      makeRec("2026-12-20T05:25:00Z", 2.05, 0.0),
      makeRec("2026-12-20T05:30:00Z", 85.0, 10.0), // lonjakan ekstrem +82.95 mm
      makeRec("2026-12-20T05:35:00Z", 2.05, 0.0), // kembali ke plateau
    ];

    const res = analyzeRainfallReview({
      rawRecords: records,
      mode: "repair_anomalies",
      refMode: "none",
      nowMs: Date.parse("2026-12-20T06:00:00Z"),
    });

    assert.ok(res.points[1].flags.includes("TRACE_TTU"));
    assert.equal(res.points[1].isTraceTtu, true);
    assert.ok(res.points[2].flags.includes("MISSING_NULL"));
    assert.ok(res.points[3].flags.includes("SENTINEL_ERROR"));
    assert.equal(res.points[3].rainfallAfter, null);
    assert.ok(res.points[4].flags.includes("NEGATIVE_VALUE"));
    assert.equal(res.points[4].rainfallAfter, 0);
    assert.equal(res.points[4].rainrateAfter, 0);
    assert.ok(res.points[6].flags.includes("EXTREME_SPIKE"));
    assert.equal(res.points[6].rainfallAfter, 2.05);
    assert.equal(classifyDailyRainIntensity(0.05, true), "TTU (Trace)");
  });

  it("mengagregasi total curah hujan per jam dengan SUM (bukan MEAN) dan menghitung metrik evaluasi vs referensi", () => {
    // 3 jam berurutan (WIB 13:00, 14:00, 15:00 -> UTC 06:00, 07:00, 08:00)
    const records: SensorDate[] = [
      // Jam 13 WIB: 0 -> 1 -> 2 -> 4 (SUM = 4.0 mm, bukan MEAN!)
      makeRec("2026-12-20T06:00:00Z", 0.0, 0.0),
      makeRec("2026-12-20T06:20:00Z", 1.0, 3.0),
      makeRec("2026-12-20T06:40:00Z", 2.0, 3.0),
      makeRec("2026-12-20T06:55:00Z", 4.0, 8.0),
      // Jam 14 WIB: 4 -> 10 (SUM = 6.0 mm)
      makeRec("2026-12-20T07:30:00Z", 10.0, 12.0),
      // Jam 15 WIB: tetap 10 (SUM = 0.0 mm)
      makeRec("2026-12-20T08:30:00Z", 10.0, 0.0),
    ];

    const refPoints: ReferenceGuidePoint[] = [
      { timestamp: Date.parse("2026-12-20T06:00:00Z"), timeFormatted: "13:00", dateFormatted: "", rainfall: 3.0 },
      { timestamp: Date.parse("2026-12-20T07:00:00Z"), timeFormatted: "14:00", dateFormatted: "", rainfall: 7.0 },
      { timestamp: Date.parse("2026-12-20T08:00:00Z"), timeFormatted: "15:00", dateFormatted: "", rainfall: 0.0 },
    ];

    const res = analyzeRainfallReview({
      rawRecords: records,
      mode: "repair_anomalies",
      refMode: "reference_model",
      referenceGuidePoints: refPoints,
      referenceModelLabel: "Model Prakiraan Global",
      nowMs: Date.parse("2026-12-20T09:00:00Z"),
    });

    assert.equal(res.hourly.length, 3);
    assert.equal(res.hourly[0].sumAfterMm, 4.0);
    assert.equal(res.hourly[1].sumAfterMm, 6.0);
    assert.equal(res.hourly[2].sumAfterMm, 0.0);
    assert.equal(res.summary.totalAfterMm, 10.0);

    // Evaluasi: obs=[4, 6, 0], ref=[3, 7, 0] -> bias=0, MAE=(1+1+0)/3=0.67, hit=2, correctNegative=1
    assert.equal(res.referenceMetrics.available, true);
    assert.equal(res.referenceMetrics.pairedHours, 3);
    assert.equal(res.referenceMetrics.refTotalMm, 10.0);
    assert.equal(res.referenceMetrics.biasTotalMm, 0.0);
    assert.equal(res.referenceMetrics.maeMmPerHour, 0.67);
    assert.equal(res.referenceMetrics.hit, 2);
    assert.equal(res.referenceMetrics.correctNegative, 1);
    assert.ok(res.referenceMetrics.pearsonR !== null && res.referenceMetrics.pearsonR > 0.9);
  });

  it("mendeteksi peringatan data basi (stale) dan mendukung mode simulasi reset_zero kalibrasi", () => {
    const records: SensorDate[] = [
      makeRec("2026-12-20T01:00:00Z", 1.5, 2.0),
      makeRec("2026-12-20T01:10:00Z", 2.5, 3.0),
    ];

    const res = analyzeRainfallReview({
      rawRecords: records,
      mode: "reset_zero",
      refMode: "none",
      rangeEndMs: Date.parse("2026-12-20T08:00:00Z"),
      nowMs: Date.parse("2026-12-20T08:00:00Z"),
      staleThresholdMinutes: 180,
    });

    assert.equal(res.staleStatus.isStale, true);
    assert.ok(res.staleStatus.lagMinutes !== null && res.staleStatus.lagMinutes > 300);
    assert.equal(res.summary.totalAfterMm, 0.0);
    assert.equal(res.summary.repairedRecords, 2);
    assert.ok(res.points[0].flags.includes("CALIBRATION_ZERO_RESET"));
  });
});
