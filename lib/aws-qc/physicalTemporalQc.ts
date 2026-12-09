import {
  AwsQcRow,
  AwsRawRecord,
  ExtendedWeatherVar,
  ResolvedAwsQcConfig,
} from "./types";
import { elevationPressureBounds, enforceDewPointBound } from "./thermodynamics";
import { formatUtcTime, formatWibTime, getWibClock, toFiniteOrNull } from "./timestampQc";

const SPIKE_BASE_PER_MIN: Partial<Record<ExtendedWeatherVar, number>> = {
  temperature: 2.5,
  dew: 2.5,
  humidity: 15.0,
  pressure: 2.0,
  windSpeed: 12.0,
};

const TROPICAL_SUSPECT_BOUNDS: Partial<Record<ExtendedWeatherVar, [number, number]>> = {
  temperature: [14.0, 41.0],
  dew: [10.0, 32.0],
};

function pushUnique(arr: string[], tag: string): void {
  if (arr.indexOf(tag) === -1) arr.push(tag);
}

function getHardBounds(
  config: ResolvedAwsQcConfig
): Record<ExtendedWeatherVar, [number, number]> {
  const [pMin, pMax] = elevationPressureBounds(
    config.elevationM,
    config.pressureToleranceHpa
  );
  return {
    temperature: [-10, 55],
    dew: [-15, 45],
    humidity: [0, 100],
    pressure: [pMin, pMax],
    rainfall: [0, 1000],
    windSpeed: [0, 75],
    solarRadiation: [0, 1500],
  };
}

function isNightSolarWindow(hour: number, _minute: number): boolean {
  return hour >= 19 || hour < 5;
}

function buildActiveRainMask(rows: ReadonlyArray<AwsQcRow>): boolean[] {
  const n = rows.length;
  const mask = new Array<boolean>(n).fill(false);
  let prevRain: number | null = null;
  for (let i = 0; i < n; i++) {
    const rr = rows[i].rainrate ?? null;
    const curRain = rows[i].raw.rainfall;
    const hasRate = rr !== null && rr > 0;
    const hasInc =
      curRain !== null && prevRain !== null && curRain > prevRain + 1e-6;
    if (hasRate || hasInc) {
      mask[i] = true;
    }
    if (curRain !== null) {
      prevRain = curRain;
    }
  }
  return mask;
}

/**
 * Runs physical range, tropical plausibility, rate-of-change spike, flatline,
 * night solar mask, and thermodynamic Td<=T checks without interpolating long gaps.
 */
export function runPhysicalAndTemporalQc(
  records: ReadonlyArray<AwsRawRecord>,
  longGapBeforeIdx: Set<number>,
  longGapAfterIdx: Set<number>,
  config: ResolvedAwsQcConfig
): AwsQcRow[] {
  const n = records.length;
  const hardBounds = getHardBounds(config);
  const allVars: ExtendedWeatherVar[] = [
    "temperature",
    "dew",
    "humidity",
    "pressure",
    "rainfall",
    "windSpeed",
    "solarRadiation",
  ];

  const rows: AwsQcRow[] = new Array(n);
  const badMask: Record<ExtendedWeatherVar, boolean[]> = {
    temperature: new Array(n).fill(false),
    dew: new Array(n).fill(false),
    humidity: new Array(n).fill(false),
    pressure: new Array(n).fill(false),
    rainfall: new Array(n).fill(false),
    windSpeed: new Array(n).fill(false),
    solarRadiation: new Array(n).fill(false),
  };

  for (let i = 0; i < n; i++) {
    const rec = records[i];
    const snap = {
      temperature: toFiniteOrNull(rec.temperature),
      dew: toFiniteOrNull(rec.dew),
      humidity: toFiniteOrNull(rec.humidity),
      pressure: toFiniteOrNull(rec.pressure),
      rainfall: toFiniteOrNull(rec.rainfall),
      windSpeed: toFiniteOrNull(rec.windSpeed),
      solarRadiation: toFiniteOrNull(rec.solarRadiation),
    };
    const reasons: string[] = [];
    if (longGapBeforeIdx.has(i) || longGapAfterIdx.has(i)) {
      pushUnique(reasons, "GAP_LONG_PRESERVED");
    }
    rows[i] = {
      timestampMs: rec.timestampMs,
      unixTs: Math.floor(rec.timestampMs / 1000),
      utcTime: formatUtcTime(rec.timestampMs),
      wibTime: formatWibTime(rec.timestampMs),
      raw: { ...snap },
      clean: { ...snap },
      reference: { temperature: null, dew: null, humidity: null, pressure: null },
      rainrate: toFiniteOrNull(rec.rainrate),
      windGust: toFiniteOrNull(rec.windGust),
      excessDeltaT: null,
      inSolarWindow: false,
      qcFlag: 0,
      qcReasons: reasons,
    };
  }

  const activeRainMask = buildActiveRainMask(rows);

  for (let vIdx = 0; vIdx < allVars.length; vIdx++) {
    const varKey = allVars[vIdx];
    const [vmin, vmax] = hardBounds[varKey];
    const suspectBounds = TROPICAL_SUSPECT_BOUNDS[varKey];

    // 1. Absolute physical range + tropical suspect + night solar mask
    for (let i = 0; i < n; i++) {
      const val = rows[i].clean[varKey];
      if (val === null) continue;

      if (val < vmin || val > vmax) {
        badMask[varKey][i] = true;
        rows[i].clean[varKey] = null;
        rows[i].qcFlag = 3;
        pushUnique(rows[i].qcReasons, `WMO_RANGE:${varKey}`);
        continue;
      }

      if (varKey === "solarRadiation" && val > 0) {
        const clk = getWibClock(rows[i].timestampMs);
        if (isNightSolarWindow(clk.hour, clk.minute)) {
          rows[i].clean.solarRadiation = 0;
          rows[i].qcFlag = 3;
          pushUnique(rows[i].qcReasons, "NIGHT_SOLAR_NONZERO");
        }
      }

      if (suspectBounds && (val < suspectBounds[0] || val > suspectBounds[1])) {
        rows[i].qcFlag = 3;
        pushUnique(rows[i].qcReasons, `SUSPECT_TROPICAL:${varKey}`);
      }
    }

    // 2. Rate-of-change spike detection (skipping long gaps and 00:00 UTC rain resets)
    const baseSpike = SPIKE_BASE_PER_MIN[varKey];
    if (baseSpike !== undefined && n >= 3) {
      for (let i = 1; i < n - 1; i++) {
        if (longGapBeforeIdx.has(i) || longGapAfterIdx.has(i)) continue;
        const prev = rows[i - 1].clean[varKey];
        const cur = rows[i].clean[varKey];
        const next = rows[i + 1].clean[varKey];
        if (prev === null || cur === null || next === null) continue;

        const dtPrevMin = Math.max(
          1,
          (rows[i].timestampMs - rows[i - 1].timestampMs) / 60_000
        );
        const dtNextMin = Math.max(
          1,
          (rows[i + 1].timestampMs - rows[i].timestampMs) / 60_000
        );
        if (dtPrevMin > config.shortGapMaxMins || dtNextMin > config.shortGapMaxMins) {
          continue;
        }
        const rainRelax =
          activeRainMask[i] && (varKey === "temperature" || varKey === "humidity")
            ? 1.5
            : 1.0;
        const tolPrev = baseSpike * rainRelax * Math.sqrt(Math.min(dtPrevMin, 15));
        const tolNext = baseSpike * rainRelax * Math.sqrt(Math.min(dtNextMin, 15));
        const dPrev = cur - prev;
        const dNext = next - cur;
        const isReversalSpike = dPrev * dNext < 0;
        const wg = rows[i].windGust ?? null;
        const corroboratedWindGust =
          varKey === "windSpeed" &&
          ((wg !== null && wg >= cur * 0.85) ||
            (activeRainMask[i] && cur <= 30));
        if (
          isReversalSpike &&
          !corroboratedWindGust &&
          Math.abs(dPrev) > tolPrev &&
          Math.abs(dNext) > tolNext
        ) {
          badMask[varKey][i] = true;
          rows[i].clean[varKey] = null;
          rows[i].qcFlag = 3;
          pushUnique(rows[i].qcReasons, `SPIKE:${varKey}`);
        }
      }
    }

    // 3. Flatline detection (exclude natural zeros on wind/solar and cumulative rain)
    if (varKey !== "rainfall" && n >= config.flatlineSteps) {
      let streak = 1;
      for (let i = 1; i < n; i++) {
        const cur = rows[i].clean[varKey];
        const prev = rows[i - 1].clean[varKey];
        const isNaturalZero =
          (varKey === "windSpeed" && cur === 0) ||
          (varKey === "solarRadiation" && cur === 0) ||
          (varKey === "humidity" && cur !== null && cur >= 99);
        if (
          cur !== null &&
          prev !== null &&
          cur === prev &&
          !isNaturalZero &&
          !longGapBeforeIdx.has(i)
        ) {
          streak++;
          if (streak >= config.flatlineSteps) {
            rows[i].qcFlag = 3;
            pushUnique(rows[i].qcReasons, `FLATLINE:${varKey}`);
          }
        } else {
          streak = 1;
        }
      }
    }

    // 4. Short-gap linear bridge ONLY for isolated flagged bad outliers (never across long gaps or originally missing nulls)
    const maxShortMs = config.shortGapMaxMins * 60_000;
    let i = 0;
    while (i < n) {
      if (!badMask[varKey][i]) {
        i++;
        continue;
      }
      const runStart = i;
      while (i < n && badMask[varKey][i]) i++;
      const runEnd = i - 1;
      const leftIdx = runStart - 1;
      const rightIdx = runEnd + 1;
      if (leftIdx < 0 || rightIdx >= n) continue;

      let crossesLongGap = false;
      for (let k = runStart; k <= rightIdx; k++) {
        if (longGapBeforeIdx.has(k)) {
          crossesLongGap = true;
          break;
        }
      }
      if (crossesLongGap) continue;

      const leftVal = rows[leftIdx].clean[varKey];
      const rightVal = rows[rightIdx].clean[varKey];
      const spanMs = rows[rightIdx].timestampMs - rows[leftIdx].timestampMs;
      if (leftVal === null || rightVal === null || spanMs <= 0 || spanMs > maxShortMs) {
        continue;
      }

      for (let k = runStart; k <= runEnd; k++) {
        const alpha = (rows[k].timestampMs - rows[leftIdx].timestampMs) / spanMs;
        const interp = leftVal + alpha * (rightVal - leftVal);
        const clamped = Math.min(vmax, Math.max(vmin, interp));
        rows[k].clean[varKey] = Number(clamped.toFixed(2));
      }
    }
  }

  // 5. Thermodynamic inversion check: Td <= T
  for (let i = 0; i < n; i++) {
    const t = rows[i].clean.temperature;
    const td = rows[i].clean.dew;
    if (t !== null && td !== null && td - t > 0.01) {
      rows[i].clean.dew = Number(enforceDewPointBound(t, td).toFixed(2));
      rows[i].qcFlag = 3;
      pushUnique(rows[i].qcReasons, "THERMO_INVERSION:Td>T");
    }
  }

  return rows;
}
