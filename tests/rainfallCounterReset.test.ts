// tests/rainfallCounterReset.test.ts
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { computeRainDeltas } from "../lib/climatology/aggregateHourly";
import { aggregateDaily } from "../lib/climatology/aggregateDaily";
import { aggregateHourly, aggregateDailyUTC } from "../lib/weatherUtils";
import { computeCumulativeRainDeltaStep } from "../lib/rainCounterUtils";
import { SensorDate } from "../lib/FetchingSensorData";

describe("Rainfall Counter Reset & Sensor Jitter Protection", () => {
  const baseTimestamp = 1756339200000; // 2025-08-28 00:00:00 UTC

  function createReading(offsetSeconds: number, rainfall: number, rainrate: number = 0): SensorDate {
    return {
      timestamp: baseTimestamp + offsetSeconds * 1000,
      temperature: 25.0,
      humidity: 80,
      pressure: 1010,
      dew: 21.0,
      rainfall,
      rainrate,
      timeFormatted: "00:00",
      dateFormatted: "28/08/2025",
    };
  }

  describe("computeRainDeltas (Climatology Engine)", () => {
    it("accumulates normal continuous rainfall correctly", () => {
      const records: SensorDate[] = [
        createReading(0, 10.0),
        createReading(60, 10.2),
        createReading(120, 10.8),
        createReading(180, 11.4),
      ];

      const withDeltas = computeRainDeltas(records);
      const totalRain = withDeltas.reduce((acc, r) => acc + r.rainDelta, 0);

      // (10.2 - 10.0) + (10.8 - 10.2) + (11.4 - 10.8) = 1.4 mm
      assert.equal(Math.round(totalRain * 100) / 100, 1.4);
    });

    it("rejects small micro-jitter drops and does not add the full cumulative total", () => {
      // Station id-05 bug scenario: reading drops by 0.28 mm from 45.5422 to 45.2628
      const records: SensorDate[] = [
        createReading(0, 45.5422),
        createReading(60, 45.2628), // micro-drop (-0.2794 mm)
        createReading(120, 45.2628),
      ];

      const withDeltas = computeRainDeltas(records);
      const totalRain = withDeltas.reduce((acc, r) => acc + r.rainDelta, 0);

      // Must be 0 mm, NOT 45.26 mm!
      assert.equal(totalRain, 0);
      assert.equal(withDeltas[1].rainDelta, 0);
    });

    it("prevents jitter bounce-back from repeatedly adding fake rain", () => {
      // Fluctuates: 45.54 -> 45.26 -> 45.54 -> 45.26 -> 45.54 (noise around 1 tip)
      const records: SensorDate[] = [
        createReading(0, 45.54),
        createReading(60, 45.26), // noise drop
        createReading(120, 45.54), // bounce back to original
        createReading(180, 45.26), // noise drop
        createReading(240, 45.54), // bounce back to original
      ];

      const withDeltas = computeRainDeltas(records);
      const totalRain = withDeltas.reduce((acc, r) => acc + r.rainDelta, 0);

      // Without protection, this would add 45.26 twice or 0.28 twice.
      // With protection, total rain should be 0 mm!
      assert.equal(totalRain, 0);
    });

    it("correctly identifies a legitimate daily counter reset to zero or near-zero", () => {
      // Synoptic day reset: counter at 45.5 mm drops to 0.0 mm, then receives 0.5 mm new rain
      const records: SensorDate[] = [
        createReading(0, 45.5),
        createReading(60, 0.0), // daily reset to 0
        createReading(120, 0.5), // new day rain
      ];

      const withDeltas = computeRainDeltas(records);
      const totalRain = withDeltas.reduce((acc, r) => acc + r.rainDelta, 0);

      assert.equal(withDeltas[1].rainDelta, 0); // reset to 0
      assert.equal(withDeltas[2].rainDelta, 0.5); // 0.5 mm new rain
      assert.equal(totalRain, 0.5);
    });

    it("rejects large anomalous negative drops without treating them as resets", () => {
      // Sensor glitch: drops from 80 mm to 40 mm (diff = -40 mm, still > 5 mm)
      const records: SensorDate[] = [
        createReading(0, 80.0),
        createReading(60, 40.0), // glitch drop
        createReading(120, 40.5), // 0.5 mm real rain after glitch
      ];

      const withDeltas = computeRainDeltas(records);
      assert.equal(withDeltas[1].rainDelta, 0); // must NOT add 40 mm!
      assert.equal(withDeltas[2].rainDelta, 0.5);
    });

    it("filters out spurious spikes (> 50 mm in single reading)", () => {
      const records: SensorDate[] = [
        createReading(0, 10.0),
        createReading(60, 85.0), // +75 mm glitch in 1 minute
        createReading(120, 85.2),
      ];

      const withDeltas = computeRainDeltas(records);
      assert.equal(withDeltas[1].rainDelta, 0); // spike ignored
    });
  });

  describe("aggregateDaily (Climatology Daily Accumulation)", () => {
    it("accumulates realistic daily rainfall even when frequent sensor jitter occurs", () => {
      // Generate 60 readings with slight jitter oscillating around 45 mm
      const records: SensorDate[] = [];
      for (let i = 0; i < 60; i++) {
        // oscillates between 45.26 and 45.54 every minute
        const rf = i % 2 === 0 ? 45.54 : 45.26;
        records.push(createReading(i * 60, rf));
      }

      const daily = aggregateDaily(records);
      assert.equal(daily.length, 1);
      // Under buggy logic, this accumulated 45.26 * 30 = ~1,357 mm!
      // Under fixed logic, total accumulation must be 0 mm.
      assert.equal(daily[0].rainfallAccumulation, 0);
    });
  });

  describe("weatherUtils aggregateHourly & aggregateDailyUTC (Reporting Module)", () => {
    it("prevents false rain accumulation during micro-jitter in weather reporting", () => {
      const records: SensorDate[] = [
        createReading(0, 45.54),
        createReading(60, 45.26), // jitter drop
        createReading(120, 45.26),
      ];

      const hourly = aggregateHourly(records);
      assert.equal(hourly.length, 1);
      assert.equal(hourly[0].rainfallTot, 0);

      const dailyUTC = aggregateDailyUTC(records);
      assert.equal(dailyUTC.length, 1);
      assert.equal(dailyUTC[0].rainfallTot, 0);
    });
  });

  describe("UTC Midnight Reset vs Intra-Day Jitter (id-05 Dec 2026 regression)", () => {
    function makeAt(iso: string, rainfall: number, rainrate: number = 0): SensorDate {
      return {
        timestamp: Date.parse(iso),
        temperature: 25.0,
        humidity: 80,
        pressure: 1010,
        dew: 21.0,
        rainfall,
        rainrate,
        volt: 12.0,
        lux: 0,
        soil_temp: 24.0,
        timeFormatted: "00:00",
        dateFormatted: iso.slice(0, 10),
      };
    }

    it("resets cleanly at 00:00 UTC when previous day ended with <= 1.0 mm (0.3215 -> 0 -> 11.574)", () => {
      const records: SensorDate[] = [
        makeAt("2026-12-19T23:59:27Z", 0.3215),
        makeAt("2026-12-20T00:00:27Z", 0),
        makeAt("2026-12-20T22:24:25Z", 0.643),
        makeAt("2026-12-20T23:55:25Z", 11.574),
      ];

      const climDaily = aggregateDaily(records);
      const repDaily = aggregateDailyUTC(records);

      const climDec20 = climDaily.find((d) => d.timeKey === "2026-12-20");
      const repDec20 = repDaily.find((d) => d.date === "2026-12-20");

      assert.ok(climDec20);
      assert.ok(repDec20);
      assert.equal(climDec20.rainfallAccumulation, 11.57);
      assert.equal(repDec20.rainfallTot, 11.57);
    });

    it("does not carry <= 1.0 mm plateau across consecutive UTC midnights (Dec 14-17 sequence)", () => {
      const records: SensorDate[] = [
        makeAt("2026-12-14T23:59:35Z", 0.9645),
        makeAt("2026-12-15T00:00:35Z", 0),
        makeAt("2026-12-15T12:00:00Z", 0.643),
        makeAt("2026-12-16T00:00:34Z", 0),
        makeAt("2026-12-17T00:00:32Z", 0),
        makeAt("2026-12-17T11:36:31Z", 2.2505),
      ];

      const climDaily = aggregateDaily(records);
      const repDaily = aggregateDailyUTC(records);

      assert.equal(climDaily.find((d) => d.timeKey === "2026-12-15")?.rainfallAccumulation, 0.64);
      assert.equal(repDaily.find((d) => d.date === "2026-12-15")?.rainfallTot, 0.64);
      assert.equal(climDaily.find((d) => d.timeKey === "2026-12-16")?.rainfallAccumulation, 0);
      assert.equal(climDaily.find((d) => d.timeKey === "2026-12-17")?.rainfallAccumulation, 2.25);
      assert.equal(repDaily.find((d) => d.date === "2026-12-17")?.rainfallTot, 2.25);
    });

    it("handles reset + rain tip inside the 00:00 UTC reset minute (0.9645 -> 0.3215)", () => {
      const records: SensorDate[] = [
        makeAt("2026-12-19T23:59:27Z", 0.9645),
        makeAt("2026-12-20T00:00:27Z", 0.3215),
        makeAt("2026-12-20T00:05:27Z", 0.643),
      ];

      const repDaily = aggregateDailyUTC(records);
      assert.equal(repDaily.find((d) => d.date === "2026-12-20")?.rainfallTot, 0.64);
    });

    it("does not fabricate phantom rain when counter does not reset across midnight (0.3215 -> 0.3215)", () => {
      const records: SensorDate[] = [
        makeAt("2026-12-19T23:59:27Z", 0.3215),
        makeAt("2026-12-20T00:00:27Z", 0.3215),
      ];

      const repDaily = aggregateDailyUTC(records);
      assert.equal(repDaily.find((d) => d.date === "2026-12-20")?.rainfallTot, 0);
    });

    it("keeps intra-day micro-jitter and small transient zero-drop suppressed", () => {
      const records: SensorDate[] = [
        makeAt("2026-12-20T14:10:00Z", 0.643),
        makeAt("2026-12-20T14:11:00Z", 0),
        makeAt("2026-12-20T14:12:00Z", 0.643),
      ];

      const withDeltas = computeRainDeltas(records);
      assert.equal(withDeltas[1].rainDelta, 0);
      assert.equal(withDeltas[2].rainDelta, 0);

      // Direct parity check with computeCumulativeRainDeltaStep
      const stepInputs = records.map((r) => ({ tsMs: r.timestamp, rainfall: r.rainfall, rainrate: r.rainrate }));
      let prev: number | null = null;
      stepInputs.forEach((it, idx) => {
        const dt = idx > 0 ? (it.tsMs - stepInputs[idx - 1].tsMs) / 1000 : 0;
        const res = computeCumulativeRainDeltaStep(stepInputs, idx, prev, dt);
        assert.equal(res.delta, withDeltas[idx].rainDelta);
        prev = res.nextPrevValidRainfall;
      });
    });

    it("still suppresses large intra-day transient zero-drop recovering within 30 minutes", () => {
      const records: SensorDate[] = [
        makeAt("2026-12-20T14:10:00Z", 10.0),
        makeAt("2026-12-20T14:11:00Z", 0),
        makeAt("2026-12-20T14:12:00Z", 10.0),
      ];

      const withDeltas = computeRainDeltas(records);
      assert.equal(withDeltas[1].rainDelta, 0);
      assert.equal(withDeltas[2].rainDelta, 0);
    });
  });
});
