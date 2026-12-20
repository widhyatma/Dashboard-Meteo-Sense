import test from "node:test";
import assert from "node:assert/strict";
import {
  sanitizeForFirestore,
  generateAuditCode,
  inferActionCategory,
  computeStatsSummary,
  pickRepresentativeSampleDiffs,
  formatAuditTime,
  formatAuditParameters,
  type AuditSampleDiff,
} from "../lib/correctionAuditHelpers";

test("sanitizeForFirestore recursively removes undefined, NaN, and Infinity while preserving 0, false, null, and empty string", () => {
  const input = {
    a: 0,
    b: false,
    c: "",
    d: null,
    e: undefined,
    f: Number.NaN,
    g: Number.POSITIVE_INFINITY,
    h: Number.NEGATIVE_INFINITY,
    nested: {
      ok: 12.5,
      bad: undefined,
      nan: Number.NaN,
    },
    arr: [1, undefined, Number.NaN, Number.POSITIVE_INFINITY, 0, { keep: "yes", drop: undefined }],
  };

  const cleaned = sanitizeForFirestore(input) as Record<string, any>;
  assert.equal(cleaned.a, 0);
  assert.equal(cleaned.b, false);
  assert.equal(cleaned.c, "");
  assert.equal(cleaned.d, null);
  assert.equal("e" in cleaned, false);
  assert.equal("f" in cleaned, false);
  assert.equal("g" in cleaned, false);
  assert.equal("h" in cleaned, false);
  assert.deepEqual(cleaned.nested, { ok: 12.5 });
  assert.deepEqual(cleaned.arr, [1, 0, { keep: "yes" }]);
});

test("generateAuditCode produces deterministic UTC AUD/LEG formatted codes", () => {
  const ts = Date.UTC(2026, 11, 20, 3, 15, 0);
  const legCode1 = generateAuditCode(ts, "LEG", "legacy_id-05_1700000000");
  const legCode2 = generateAuditCode(ts, "LEG", "legacy_id-05_1700000000");
  assert.match(legCode1, /^LEG-20261220-[0-9A-Z]{4}$/);
  assert.equal(legCode1, legCode2);

  const audCode = generateAuditCode(ts, "AUD");
  assert.match(audCode, /^AUD-20261220-[0-9A-Z]{4}$/);
});

test("inferActionCategory classifies gap imputation, solar qc, anomaly fix, and batch correction", () => {
  assert.equal(inferActionCategory("GAP_IMPUTATION_AUTO_HYBRID", "temperature", {}), "gap_imputation");
  assert.equal(
    inferActionCategory("interpolate", "temperature", { interpolationSubMethod: "solar_cosine_hermite" }),
    "solar_qc"
  );
  assert.equal(inferActionCategory("offset", "pressure", { onlyAnomalies: true }), "anomaly_fix");
  assert.equal(inferActionCategory("offset", "pressure", {}), "batch_correction");
});

test("computeStatsSummary calculates raw/corrected min, mean, max, and meanDelta per variable", () => {
  const summary = computeStatsSummary(
    {
      temperature: [
        { raw: 30, corrected: 28 },
        { raw: 32, corrected: 29 },
        { raw: 34, corrected: 30 },
      ],
      humidity: [
        { raw: 60, corrected: 70 },
        { raw: 62, corrected: 72 },
      ],
    },
    { temperature: 2, humidity: 1 }
  );

  assert.deepEqual(summary.temperature, {
    rawMin: 30,
    rawMean: 32,
    rawMax: 34,
    correctedMin: 28,
    correctedMean: 29,
    correctedMax: 30,
    meanDelta: -3,
  });
  assert.deepEqual(summary.humidity, {
    rawMin: 60,
    rawMean: 61,
    rawMax: 62,
    correctedMin: 70,
    correctedMean: 71,
    correctedMax: 72,
    meanDelta: 10,
  });
});

test("pickRepresentativeSampleDiffs caps at 25 and preserves extreme diffs and bounds", () => {
  const baseTs = Date.UTC(2026, 11, 19, 0, 0, 0);
  const candidates: AuditSampleDiff[] = Array.from({ length: 120 }, (_, i) => ({
    timestamp: baseTs + i * 60_000,
    field: "temperature",
    rawVal: 28 + (i === 42 ? 10 : 0.1),
    correctedVal: 28,
    diff: i === 42 ? -10 : -0.1,
    reason: i === 42 ? "peak" : "normal",
  }));

  const picked = pickRepresentativeSampleDiffs(candidates, 25);
  assert.equal(picked.length, 25);
  assert.ok(picked.some((p) => p.diff === -10), "peak |diff| must be preserved");
  assert.equal(picked[0].timestamp, baseTs, "first timestamp must be preserved");
  assert.equal(picked[picked.length - 1].timestamp, baseTs + 119 * 60_000, "last timestamp must be preserved");
});

test("formatAuditTime returns deterministic UTC and WIB strings", () => {
  const ts = Date.UTC(2026, 11, 20, 0, 30, 15);
  const formatted = formatAuditTime(ts);
  assert.equal(formatted.utc, "2026-12-20 00:30:15 UTC");
  assert.equal(formatted.wib, "2026-12-20 07:30:15 WIB");
  assert.equal(formatted.utcDate, "2026-12-20");
  assert.equal(formatted.wibDate, "2026-12-20");
});

test("formatAuditParameters produces human-readable label/value pairs", () => {
  const params = formatAuditParameters({
    field: "temperature",
    parameters: {
      offsetValue: -1.2,
      syncRhRecovery: true,
      rhRecoveredCount: 45,
      dewRecoveredCount: 12,
      pressureRecoveredCount: 8,
      interpolationSubMethod: "solar_cosine_hermite",
    },
  });

  const byKey = new Map(params.map((p) => [p.key, p.value]));
  assert.equal(byKey.get("offsetValue"), "-1.20 °C");
  assert.equal(byKey.get("syncRhRecovery"), "Aktif");
  assert.equal(byKey.get("rhRecoveredCount"), "45 titik");
  assert.equal(byKey.get("dewRecoveredCount"), "12 titik");
  assert.equal(byKey.get("pressureRecoveredCount"), "8 titik");
  assert.equal(byKey.get("interpolationSubMethod"), "Solar-Cosine Hermite");
});
