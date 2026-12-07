import test from "node:test";
import assert from "node:assert/strict";
import type { AwsRawRecord, AwsReferenceRecord } from "../types";
import { recalculateRhMagnus } from "../thermodynamics";
import { runAwsQcPipeline, runChunkedAwsQcPipeline } from "../pipeline";

// Base day: 2026-12-05 00:00:00 WIB = 2026-12-04 17:00:00 UTC
const DAY_BASE_MS = Date.parse("2026-12-04T17:00:00Z");

function buildSyntheticDay(opts?: {
  nightOffsetT?: number;
  solarPeakC?: number;
  dewHeatBiasC?: number;
  pressureDriftHpa?: number;
  cloudDip?: boolean;
  coldPoolDropC?: number;
  longGapStartMin?: number;
  longGapEndMin?: number;
  duplicateMinute?: number;
}): { raw: AwsRawRecord[]; neighbor: AwsReferenceRecord[]; era5: AwsReferenceRecord[] } {
  const nightOffsetT = opts?.nightOffsetT ?? 0.3;
  const solarPeakC = opts?.solarPeakC ?? 3.2;
  const dewHeatBiasC = opts?.dewHeatBiasC ?? 0.8;
  const pressureDriftHpa = opts?.pressureDriftHpa ?? 0.25;
  const cloudDip = opts?.cloudDip ?? false;
  const coldPoolDropC = opts?.coldPoolDropC ?? 0;

  const raw: AwsRawRecord[] = [];
  const neighbor: AwsReferenceRecord[] = [];
  const era5: AwsReferenceRecord[] = [];

  for (let m = 0; m < 1440; m += 5) {
    const tsMs = DAY_BASE_MS + m * 60_000;
    const hourFrac = m / 60;

    // Smooth tropical diurnal ambient curves
    const refT = 26.5 + 4.0 * Math.sin(((hourFrac - 8) / 24) * 2 * Math.PI);
    const refTd = 22.8 + 0.8 * Math.sin(((hourFrac - 10) / 24) * 2 * Math.PI);
    const refP = 1010.5 + 1.2 * Math.cos(((hourFrac - 10) / 12) * 2 * Math.PI);
    const refRh = recalculateRhMagnus(refT, refTd, 10, 100);

    neighbor.push({
      timestampMs: tsMs,
      temperature: Number(refT.toFixed(2)),
      dew: Number(refTd.toFixed(2)),
      humidity: Number(refRh.toFixed(2)),
      pressure: Number(refP.toFixed(2)),
    });

    if (m % 60 === 0) {
      era5.push({
        timestampMs: tsMs,
        temperature: Number((refT - 0.1).toFixed(2)),
        dew: Number((refTd - 0.1).toFixed(2)),
        humidity: Number(refRh.toFixed(2)),
        pressure: Number(refP.toFixed(2)),
      });
    }

    // Omit rows inside long gap if requested
    if (
      opts?.longGapStartMin !== undefined &&
      opts?.longGapEndMin !== undefined &&
      m >= opts.longGapStartMin &&
      m <= opts.longGapEndMin
    ) {
      continue;
    }

    // Midday radiative overheating bump between 11:00 and 15:00 WIB
    let heatExcess = 0;
    if (hourFrac >= 11 && hourFrac <= 15) {
      const u = (hourFrac - 11) / 4;
      heatExcess = solarPeakC * Math.sin(Math.PI * u);
      if (cloudDip && hourFrac >= 12.6 && hourFrac <= 12.8) {
        // Brief 12-min cloud dip dropping below theta_low (0.36) while staying >= 0.15
        heatExcess = 0.2;
      }
    }

    // Convective nocturnal cold-pool drop at 01:00-01:45 WIB
    let coldPool = 0;
    if (coldPoolDropC !== 0 && hourFrac >= 1.0 && hourFrac <= 1.75) {
      coldPool = coldPoolDropC;
    }

    const tRaw = refT + nightOffsetT + heatExcess + coldPool;
    const tdRaw = refTd + (heatExcess > 0 ? dewHeatBiasC * (heatExcess / Math.max(0.1, solarPeakC)) : 0);
    const pRaw =
      refP + (heatExcess > 0 ? pressureDriftHpa * (heatExcess / Math.max(0.1, solarPeakC)) : 0);
    const rhRaw = recalculateRhMagnus(tRaw, tdRaw, 10, 100);

    const rec: AwsRawRecord = {
      timestampMs: tsMs,
      temperature: Number(tRaw.toFixed(2)),
      dew: Number(tdRaw.toFixed(2)),
      humidity: Number(rhRaw.toFixed(2)),
      pressure: Number(pRaw.toFixed(2)),
      rainfall: 0,
      windSpeed: 1.5,
      solarRadiation: hourFrac >= 6 && hourFrac <= 18 ? 600 : 0,
    };
    raw.push(rec);

    if (opts?.duplicateMinute === m) {
      raw.push({ ...rec });
    }
  }

  return { raw, neighbor, era5 };
}

test("Scenario 1: clear-sky radiative overheating, Magnus RH, decoupled pressure gate & neighbor->ERA5 fallback", () => {
  // 1a. Pressure drift 0.25 hPa < 0.6 hPa -> pressure untouched, neighbor AWS flag=1
  const { raw, neighbor, era5 } = buildSyntheticDay({
    solarPeakC: 3.2,
    dewHeatBiasC: 0.8,
    pressureDriftHpa: 0.25,
  });
  const resNeighbor = runAwsQcPipeline(
    raw,
    { neighborRecords: neighbor, neighborLabel: "AWS id-03", era5Records: era5 },
    { stationId: "id-05", thetaHighC: 0.8, pressureDriftThresholdHpa: 0.6, nowMs: DAY_BASE_MS + 2 * 86400_000 }
  );

  assert.equal(resNeighbor.referenceSource, "neighbor_aws");
  assert.equal(resNeighbor.windows.length, 1);
  assert.equal(resNeighbor.pressureGateTriggered, false);
  assert.ok(resNeighbor.flagCounts[1] > 20, "expected neighbor-corrected points with qc_flag=1");

  // Verify T reduced, Td <= T, and RH matches WMO Magnus (17.625, 243.04) within [10, 100]
  const solarRows = resNeighbor.rows.filter((r) => r.inSolarWindow && r.qcFlag === 1);
  assert.ok(solarRows.length > 10);
  for (const r of solarRows) {
    assert.ok(r.clean.temperature! < r.raw.temperature!, "clean T must remove solar heating excess");
    assert.ok(r.clean.dew! <= r.clean.temperature!, "Td must satisfy Td <= T");
    const expectedRh = recalculateRhMagnus(r.clean.temperature!, r.clean.dew!, 10, 100);
    assert.ok(Math.abs(r.clean.humidity! - expectedRh) <= 0.1, "RH must match WMO Magnus formula");
    assert.equal(r.clean.pressure, r.raw.pressure, "Pressure must not be altered below 0.6 hPa gate");
  }

  // 1b. Pressure drift 1.1 hPa >= 0.6 hPa -> pressure gate triggers
  const driftDay = buildSyntheticDay({ solarPeakC: 3.0, pressureDriftHpa: 1.1 });
  const resDrift = runAwsQcPipeline(
    driftDay.raw,
    { neighborRecords: driftDay.neighbor, era5Records: driftDay.era5 },
    { stationId: "id-05", thetaHighC: 0.8, pressureDriftThresholdHpa: 0.6, nowMs: DAY_BASE_MS + 2 * 86400_000 }
  );
  assert.equal(resDrift.pressureGateTriggered, true);
  assert.ok(resDrift.pressureMaxDeviationHpa >= 1.0);
  assert.ok(resDrift.windows[0].correctedVars.includes("P"));

  // 1c. No neighbor AWS -> falls back to ERA5 Open-Meteo with qc_flag=2
  const resEra5 = runAwsQcPipeline(
    raw,
    { neighborRecords: [], era5Records: era5, era5Label: "ERA5 Open-Meteo" },
    { stationId: "id-05", thetaHighC: 0.8, nowMs: DAY_BASE_MS + 2 * 86400_000 }
  );
  assert.equal(resEra5.referenceSource, "era5_openmeteo");
  assert.ok(resEra5.flagCounts[2] > 20, "expected ERA5-corrected points with qc_flag=2");
});

test("Scenario 2: partly cloudy midday dip stays 1 unified window via hysteresis + 20-min bridge", () => {
  const { raw, neighbor, era5 } = buildSyntheticDay({
    solarPeakC: 2.8,
    cloudDip: true,
  });
  const res = runAwsQcPipeline(
    raw,
    { neighborRecords: neighbor, era5Records: era5 },
    {
      stationId: "id-05",
      thetaHighC: 0.8,
      thetaLowC: 0.36,
      maxCloudBridgeMins: 20,
      nowMs: DAY_BASE_MS + 2 * 86400_000,
    }
  );
  assert.equal(res.windows.length, 1, "12-min cloud dip must be bridged into a single window");
  assert.ok(res.windows[0].durationMins >= 180);
});

test("Scenario 3: nocturnal rain cold-pool does not corrupt 22:00-05:00 WIB median night baseline", () => {
  const { raw, neighbor, era5 } = buildSyntheticDay({
    nightOffsetT: 0.3,
    coldPoolDropC: -3.5,
  });
  const res = runAwsQcPipeline(
    raw,
    { neighborRecords: neighbor, era5Records: era5 },
    { stationId: "id-05", thetaHighC: 0.8, nowMs: DAY_BASE_MS + 2 * 86400_000 }
  );
  assert.ok(
    Math.abs(res.baselineNightOffsets.temperature - 0.3) <= 0.05,
    `Expected median night baseline near +0.30°C, got ${res.baselineNightOffsets.temperature}`
  );
});

test("Scenario 4: exact zero boundary step-jump (Delta=0.00), deduplication, long-gap preservation & raw immutability", () => {
  const { raw, neighbor, era5 } = buildSyntheticDay({
    solarPeakC: 3.1,
    longGapStartMin: 420, // 07:00 WIB
    longGapEndMin: 465,   // 07:45 WIB (45-min long gap > 15 min)
    duplicateMinute: 600,
  });
  // Inject an explicit null sample inside the series to verify raw/clean preserve null
  const nullIdx = 5;
  raw[nullIdx] = { ...raw[nullIdx], temperature: null, dew: null };
  const rawSnapshot = JSON.stringify(raw);

  const res = runChunkedAwsQcPipeline(
    raw,
    { neighborRecords: neighbor, era5Records: era5 },
    {
      stationId: "id-05",
      shortGapMaxMins: 15,
      thetaHighC: 0.8,
      nowMs: DAY_BASE_MS + 2 * 86400_000,
    },
    { chunkDays: 1 }
  );

  // Raw input must never be mutated
  assert.equal(JSON.stringify(raw), rawSnapshot);
  assert.equal(res.timestampReport.duplicateCount, 1);
  assert.equal(res.timestampReport.longGapCount, 1);
  assert.ok(res.windows.length >= 1);

  // Exact zero step-jump at window boundary anchors
  assert.equal(res.maxBoundaryStepJumpC, 0);
  for (const w of res.windows) {
    assert.equal(w.edgeJumpStartC, 0);
    assert.equal(w.edgeJumpEndC, 0);
    const aRow = res.rows[w.anchorStartIdx];
    const bRow = res.rows[w.anchorEndIdx];
    assert.equal(aRow.clean.temperature, aRow.raw.temperature);
    assert.equal(bRow.clean.temperature, bRow.raw.temperature);
  }

  // Originally null sample must stay null (never fabricated to 0)
  const missingRow = res.rows.find((r) => r.timestampMs === raw[nullIdx].timestampMs);
  assert.ok(missingRow);
  assert.equal(missingRow.raw.temperature, null);
  assert.equal(missingRow.clean.temperature, null);
});
