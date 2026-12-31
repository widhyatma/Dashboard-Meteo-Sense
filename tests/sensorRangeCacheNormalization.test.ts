import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  LIVE_RANGE_BUCKET_MS,
  alignLiveRangeEndMs,
  alignLiveRangeWindow,
  normalizeSensorRangeTimestamps,
} from "../lib/sensorRangeNormalization.ts";

describe("/api/sensors range timestamp normalization & 120s cache alignment", () => {
  it("produces identical URLs and cache keys for any two requests within the same 120s live bucket", () => {
    const t1 = Date.parse("2026-12-31T04:24:10.123Z");
    const t2 = Date.parse("2026-12-31T04:25:58.987Z");

    for (const minutes of [15, 30, 60, 360, 1440, 10080]) {
      const rangeMs = minutes * 60_000;
      const w1 = alignLiveRangeWindow(rangeMs, t1);
      const w2 = alignLiveRangeWindow(rangeMs, t2);

      // Identical client rolling window
      assert.equal(w1.startMs, w2.startMs, `startMs mismatch for ${minutes}m`);
      assert.equal(w1.endMs, w2.endMs, `endMs mismatch for ${minutes}m`);

      // Always covers full requested [t - rangeMs, t] without clipping fresh readings
      assert.ok(w1.startMs <= t1 - rangeMs, `left edge clipped for ${minutes}m at t1`);
      assert.ok(w1.endMs >= t1, `right edge clipped for ${minutes}m at t1`);
      assert.ok(w2.startMs <= t2 - rangeMs, `left edge clipped for ${minutes}m at t2`);
      assert.ok(w2.endMs >= t2, `right edge clipped for ${minutes}m at t2`);

      // Identical after server-side normalization (idempotent)
      const s1 = normalizeSensorRangeTimestamps(w1.startMs, w1.endMs, { nowMs: t1 });
      const s2 = normalizeSensorRangeTimestamps(w2.startMs, w2.endMs, { nowMs: t2 });
      assert.equal(s1.historical, false);
      assert.equal(s2.historical, false);
      assert.equal(s1.startMs, w1.startMs);
      assert.equal(s1.endMs, w1.endMs);
      assert.equal(s1.startMs, s2.startMs);
      assert.equal(s1.endMs, s2.endMs);
      assert.equal(s1.startMs % LIVE_RANGE_BUCKET_MS, 0);
      assert.equal(s1.endMs % LIVE_RANGE_BUCKET_MS, 0);
    }
  });

  it("moves cleanly to the next 120s bucket after crossing the 2-minute boundary", () => {
    const beforeBoundary = Date.parse("2026-12-31T04:25:59.999Z");
    const afterBoundary = Date.parse("2026-12-31T04:26:00.001Z");

    const end1 = alignLiveRangeEndMs(beforeBoundary);
    const end2 = alignLiveRangeEndMs(afterBoundary);
    assert.equal(end2 - end1, LIVE_RANGE_BUCKET_MS);
  });

  it("unifies historical end-of-day timestamps (.000 ms vs .999 ms) to exact Unix seconds", () => {
    const nowMs = Date.parse("2026-12-31T04:25:00.000Z");
    const startA = Date.parse("2026-12-20T00:00:00.000+07:00");
    const endA = Date.parse("2026-12-20T23:59:59.000+07:00");
    const endB = Date.parse("2026-12-20T23:59:59.999+07:00");

    const normA = normalizeSensorRangeTimestamps(startA, endA, { nowMs });
    const normB = normalizeSensorRangeTimestamps(startA, endB, { nowMs });

    assert.equal(normA.historical, true);
    assert.equal(normB.historical, true);
    assert.equal(normA.startMs, normB.startMs);
    assert.equal(normA.endMs, normB.endMs);
    assert.equal(normA.endMs % 1000, 0);
  });
});
