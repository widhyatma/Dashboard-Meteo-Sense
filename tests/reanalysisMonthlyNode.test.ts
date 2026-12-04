import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isReanalysisNode, filterPhysicalDevices } from "../lib/nodeRole";
import {
  listUtcMonthsInRange,
  parseMonthlyDocPoints,
  type ReanalysisMonthlyDocument,
} from "../lib/reanalysis/reanalysisMonthlyParser";

describe("ID-11 Reanalysis Isolation & Firestore Single-Collection Store", () => {
  it("should identify reanalysis nodes and exclude them from physical device lists", () => {
    assert.equal(isReanalysisNode("id-11"), true);
    assert.equal(isReanalysisNode("ID-11"), true);
    assert.equal(isReanalysisNode("id-01"), false);
    assert.equal(
      isReanalysisNode({ id: "custom-era", nodeType: "reanalysis" }),
      true
    );
    assert.equal(
      isReanalysisNode({ id: "hidden-node", hiddenFromDashboard: true }),
      true
    );

    const mixed = [
      { id: "id-01", authToken: "id-01", name: "AWS 1" },
      { id: "id-05", authToken: "id-05", name: "AWS 5", nodeType: "aws_sensor" as const },
      { id: "id-11", authToken: "id-11", name: "MetSen Reanalisis", nodeType: "reanalysis" as const, hiddenFromDashboard: true },
    ];
    const physical = filterPhysicalDevices(mixed);
    assert.equal(physical.length, 2);
    assert.deepEqual(
      physical.map((d) => d.id),
      ["id-01", "id-05"]
    );
  });

  it("should list overlapping UTC YYYY-MM documents and parse parallel arrays safely", () => {
    const startMs = Date.UTC(2026, 9, 28, 12, 0, 0); // 2026-10-28
    const endMs = Date.UTC(2026, 11, 4, 0, 0, 0); // 2026-12-04
    const months = listUtcMonthsInRange(startMs, endMs);
    assert.deepEqual(months, ["2026-10", "2026-11", "2026-12"]);

    const mockDoc: ReanalysisMonthlyDocument = {
      version: 1,
      month: "2026-11",
      lat: -7.736756,
      lon: 109.646881,
      source: "GEE ERA5-Land + GPM IMERG V07 (EQM)",
      resolutionMinutes: 30,
      count: 3,
      updatedAtMs: 1796000000000,
      t: [1793491200, 1793493000, 1793494800],
      ta: [26.5, 27.1, 28.0],
      rh: [88.0, 85.2, 81.5],
      p: [1011.2, 1011.4, 1011.5],
      td: [24.3, 24.4, 24.5],
      r: [0.0, 0.4, 0.4],
      rr: [0.0, 0.8, 0.0],
      ws: [2.1, 2.4, 2.8],
      wd: [140, 145, 150],
      sr: [0.0, 120.5, 310.0],
    };

    const sliced = parseMonthlyDocPoints(mockDoc, 1793493000, 1793494800);
    assert.equal(sliced.length, 2);
    assert.equal(sliced[0].temperature, 27.1);
    assert.equal(sliced[0].windDirection, 145);
    assert.equal(sliced[1].solarRadiation, 310.0);

    // Uji kompatibilitas v2 (t0 + dt + idx delta grid tanpa array epoch panjang)
    const v2Doc: ReanalysisMonthlyDocument = {
      ...mockDoc,
      version: 2,
      t: undefined,
      t0: 1793491200,
      dt: 1800,
      idx: [0, 1, 2],
    };
    const v2Sliced = parseMonthlyDocPoints(v2Doc, 1793493000, 1793494800);
    assert.equal(v2Sliced.length, 2);
    assert.equal(v2Sliced[0].tsSec, 1793493000);
    assert.equal(v2Sliced[1].tsSec, 1793494800);
  });
});
