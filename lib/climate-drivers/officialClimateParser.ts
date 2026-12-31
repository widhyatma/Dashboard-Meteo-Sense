// lib/climate-drivers/officialClimateParser.ts
import {
  fetchCanonicalEnso,
  fetchCanonicalIod,
  fetchCanonicalMjo,
  MAX_MJO_HISTORY_DAYS,
  EnsoHistoryRecord,
  IodHistoryRecord,
  MjoHistoryRecord,
} from "./liveClimateFetcher";
import { ClimateSourceMetadata, ClimateSourceStatus } from "./types";

/**
 * Thin facade over the Single Source of Truth in `liveClimateFetcher.ts`.
 * Preserves unified & history response shapes while eliminating duplicate fetchers,
 * duplicate in-memory caches, and hardcoded fallbacks.
 */

export type EnsoHistoryPoint = EnsoHistoryRecord;
export type IodHistoryPoint = IodHistoryRecord;
export type MjoHistoryPoint = MjoHistoryRecord;

export interface Nino34Point {
  year: number;
  month: number;
  sst: number | null;
  anomaly: number | null;
}

export interface EnsoParsedOutput extends ClimateSourceMetadata {
  latest_nino34_anomaly: number | null;
  latest_oni: number | null;
  latest_soi: number | null;
  status: string;
  time_series: Nino34Point[];
}

export interface MjoPhasePoint {
  date: string;
  rmm1: number | null;
  rmm2: number | null;
  phase: number | null;
  amplitude: number | null;
}

export interface MjoParsedOutput extends ClimateSourceMetadata {
  latest_phase: number | null;
  latest_amplitude: number | null;
  phase_diagram_data: MjoPhasePoint[];
}

export interface IodDmiPoint {
  year: number;
  month: number;
  dmi: number | null;
}

export interface IodParsedOutput extends ClimateSourceMetadata {
  latest_dmi: number | null;
  status: "Positive" | "Negative" | "Neutral" | "Unavailable";
  time_series: IodDmiPoint[];
}

export interface UnifiedClimateData extends ClimateSourceMetadata {
  updated_at: string;
  enso: EnsoParsedOutput;
  mjo: MjoParsedOutput;
  iod: IodParsedOutput;
}

export async function parseEnsoData(forceRefresh = false): Promise<EnsoParsedOutput> {
  const bundle = await fetchCanonicalEnso(forceRefresh);
  const recent12 = bundle.history.slice(-12);

  return {
    sourceStatus: bundle.enso.sourceStatus,
    isFallback: bundle.enso.isFallback,
    lastUpdated: bundle.enso.lastUpdated,
    dataPeriod: bundle.enso.dataPeriod,
    cacheLayer: bundle.enso.cacheLayer,
    sourceNote: bundle.enso.sourceNote,
    latest_nino34_anomaly: bundle.enso.nino34,
    latest_oni: bundle.enso.oni,
    latest_soi: bundle.enso.soi,
    status: bundle.enso.status,
    time_series: recent12.map((r) => ({
      year: r.year,
      month: r.month,
      sst: r.sst ?? null,
      anomaly: r.nino34,
    })),
  };
}

export async function parseMjoData(forceRefresh = false): Promise<MjoParsedOutput> {
  const bundle = await fetchCanonicalMjo(forceRefresh);
  const recent30 = bundle.historyAsc.slice(-30);

  return {
    sourceStatus: bundle.mjo.sourceStatus,
    isFallback: bundle.mjo.isFallback,
    lastUpdated: bundle.mjo.lastUpdated,
    dataPeriod: bundle.mjo.dataPeriod,
    cacheLayer: bundle.mjo.cacheLayer,
    sourceNote: bundle.mjo.sourceNote,
    latest_phase: bundle.mjo.phase,
    latest_amplitude: bundle.mjo.amplitude,
    phase_diagram_data: recent30.map((r) => ({
      date: r.date,
      rmm1: r.rmm1,
      rmm2: r.rmm2,
      phase: r.phase,
      amplitude: r.amplitude,
    })),
  };
}

export async function parseIodData(forceRefresh = false): Promise<IodParsedOutput> {
  const bundle = await fetchCanonicalIod(forceRefresh);
  const recent12 = bundle.iod.historicalDmi.slice(-12);

  return {
    sourceStatus: bundle.iod.sourceStatus,
    isFallback: bundle.iod.isFallback,
    lastUpdated: bundle.iod.lastUpdated,
    dataPeriod: bundle.iod.dataPeriod,
    cacheLayer: bundle.iod.cacheLayer,
    sourceNote: bundle.iod.sourceNote,
    latest_dmi: bundle.iod.dmi,
    status: bundle.iod.status,
    time_series: recent12.map((p) => {
      const [yStr, mStr] = p.date.split("-");
      return {
        year: Number.parseInt(yStr, 10),
        month: Number.parseInt(mStr, 10),
        dmi: p.dmi,
      };
    }),
  };
}

export async function getUnifiedClimateData(forceRefresh = false): Promise<UnifiedClimateData> {
  const [enso, mjo, iod] = await Promise.all([
    parseEnsoData(forceRefresh),
    parseMjoData(forceRefresh),
    parseIodData(forceRefresh),
  ]);

  const statuses: ClimateSourceStatus[] = [enso.sourceStatus, mjo.sourceStatus, iod.sourceStatus];
  const sourceStatus: ClimateSourceStatus = statuses.every((s) => s === "unavailable")
    ? "unavailable"
    : statuses.some((s) => s !== "live")
    ? "stale-cache"
    : "live";

  const timestampUTC = new Date().toISOString().replace("T", " ").substring(0, 19) + " UTC";

  return {
    sourceStatus,
    isFallback: enso.isFallback || mjo.isFallback || iod.isFallback,
    lastUpdated: timestampUTC,
    dataPeriod: `ENSO ${enso.dataPeriod} · IOD ${iod.dataPeriod} · MJO ${mjo.dataPeriod}`,
    updated_at: timestampUTC,
    enso,
    mjo,
    iod,
  };
}

/**
 * ENSO History Parser — uses single source of truth with true 3-month ONI & SOI joined by YYYY-MM.
 */
export async function parseEnsoHistory(
  limitYears = 5,
  forceRefresh = false
): Promise<
  ClimateSourceMetadata & {
    data: EnsoHistoryPoint[];
    yearsLoaded: number;
    totalRecords: number;
    hasMore: boolean;
  }
> {
  const bundle = await fetchCanonicalEnso(forceRefresh);
  const recordsNeeded = Math.max(1, limitYears) * 12;
  const reversed = [...bundle.history].reverse();
  const sliced = reversed.slice(0, recordsNeeded);

  return {
    sourceStatus: bundle.enso.sourceStatus,
    isFallback: bundle.enso.isFallback,
    lastUpdated: bundle.enso.lastUpdated,
    dataPeriod: bundle.enso.dataPeriod,
    cacheLayer: bundle.enso.cacheLayer,
    sourceNote: bundle.enso.sourceNote,
    data: sliced,
    yearsLoaded: limitYears,
    totalRecords: bundle.history.length,
    hasMore: recordsNeeded < bundle.history.length,
  };
}

/**
 * IOD History Parser — weekly when primary feed responds, seamlessly backed by monthly archive.
 */
export async function parseIodHistory(
  limitYears = 5,
  forceRefresh = false
): Promise<
  ClimateSourceMetadata & {
    data: IodHistoryPoint[];
    yearsLoaded: number;
    totalRecords: number;
    hasMore: boolean;
  }
> {
  const bundle = await fetchCanonicalIod(forceRefresh);
  const isWeeklySeries = bundle.history.length > 0 && bundle.history[0].dateStr.length === 10;
  const recordsPerYear = isWeeklySeries ? 52 : 12;
  const recordsNeeded = Math.max(1, limitYears) * recordsPerYear;
  const reversed = [...bundle.history].reverse();
  const sliced = reversed.slice(0, recordsNeeded);

  return {
    sourceStatus: bundle.iod.sourceStatus,
    isFallback: bundle.iod.isFallback,
    lastUpdated: bundle.iod.lastUpdated,
    dataPeriod: bundle.iod.dataPeriod,
    cacheLayer: bundle.iod.cacheLayer,
    sourceNote: bundle.iod.sourceNote,
    data: sliced,
    yearsLoaded: limitYears,
    totalRecords: bundle.history.length,
    hasMore: recordsNeeded < bundle.history.length,
  };
}

/**
 * MJO History Parser — trimmed to max 5 years (1,825 daily records) in compact runtime cache.
 */
export async function parseMjoHistory(
  limitDays: number = MAX_MJO_HISTORY_DAYS,
  forceRefresh = false
): Promise<
  ClimateSourceMetadata & {
    data: MjoHistoryPoint[];
    daysLoaded: number;
    totalRecords: number;
    hasMore: boolean;
  }
> {
  const bundle = await fetchCanonicalMjo(forceRefresh);
  const clampedDays = Math.min(Math.max(30, limitDays), MAX_MJO_HISTORY_DAYS);
  const reversed = [...bundle.historyAsc].reverse();
  const sliced = reversed.slice(0, clampedDays);

  return {
    sourceStatus: bundle.mjo.sourceStatus,
    isFallback: bundle.mjo.isFallback,
    lastUpdated: bundle.mjo.lastUpdated,
    dataPeriod: bundle.mjo.dataPeriod,
    cacheLayer: bundle.mjo.cacheLayer,
    sourceNote: bundle.mjo.sourceNote,
    data: sliced,
    daysLoaded: sliced.length,
    totalRecords: bundle.historyAsc.length,
    hasMore: clampedDays < bundle.historyAsc.length,
  };
}
