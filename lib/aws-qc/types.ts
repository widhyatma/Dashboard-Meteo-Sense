export type QcFlag = 0 | 1 | 2 | 3;

export type CoreWeatherVar = "temperature" | "dew" | "humidity" | "pressure";

export type ExtendedWeatherVar =
  | CoreWeatherVar
  | "rainfall"
  | "windSpeed"
  | "solarRadiation";

export interface AwsRawRecord {
  timestampMs: number;
  temperature?: number | null;
  dew?: number | null;
  humidity?: number | null;
  pressure?: number | null;
  rainfall?: number | null;
  rainrate?: number | null;
  windSpeed?: number | null;
  windGust?: number | null;
  solarRadiation?: number | null;
}

export interface AwsReferenceRecord {
  timestampMs: number;
  temperature?: number | null;
  dew?: number | null;
  humidity?: number | null;
  pressure?: number | null;
}

export interface AwsQcConfig {
  stationId: string;
  elevationM?: number;
  pressureToleranceHpa?: number;
  shortGapMaxMins?: number;
  expectedCadenceSec?: number;
  thetaHighC?: number;
  thetaLowC?: number;
  era5ThetaHighFloorC?: number;
  shoulderMinExcessC?: number;
  maxCloudBridgeMins?: number;
  minSolarWindowMins?: number;
  dewDriftThresholdC?: number;
  era5DewDriftFloorC?: number;
  pressureDriftThresholdHpa?: number;
  rainProtectCooldownMins?: number;
  rhClampRange?: [number, number];
  maxRefInterpGapMins?: number;
  flatlineSteps?: number;
  nowMs?: number;
}

export interface ResolvedAwsQcConfig {
  stationId: string;
  elevationM: number;
  pressureToleranceHpa: number;
  shortGapMaxMins: number;
  expectedCadenceSec: number;
  thetaHighC: number;
  thetaLowC: number;
  era5ThetaHighFloorC: number;
  shoulderMinExcessC: number;
  maxCloudBridgeMins: number;
  minSolarWindowMins: number;
  dewDriftThresholdC: number;
  era5DewDriftFloorC: number;
  pressureDriftThresholdHpa: number;
  rainProtectCooldownMins: number;
  rhClampRange: [number, number];
  maxRefInterpGapMins: number;
  flatlineSteps: number;
  nowMs: number;
}

export interface LongGapWindow {
  startMs: number;
  endMs: number;
  gapMins: number;
  missingSteps: number;
  startWib: string;
  endWib: string;
}

export interface TimestampAuditReport {
  rawRows: number;
  validRows: number;
  duplicateCount: number;
  invalidOrFutureCount: number;
  clockJitterCount: number;
  maxJitterSec: number;
  medianIntervalSec: number;
  shortGapCount: number;
  shortGapMissingSteps: number;
  longGapCount: number;
  longGapMissingSteps: number;
  longGapWindows: LongGapWindow[];
}

export interface WeatherValuesSnapshot {
  temperature: number | null;
  dew: number | null;
  humidity: number | null;
  pressure: number | null;
  rainfall: number | null;
  windSpeed: number | null;
  solarRadiation: number | null;
}

export interface ReferenceValuesSnapshot {
  temperature: number | null;
  dew: number | null;
  humidity: number | null;
  pressure: number | null;
}

export interface AwsQcRow {
  timestampMs: number;
  unixTs: number;
  utcTime: string;
  wibTime: string;
  raw: WeatherValuesSnapshot;
  clean: WeatherValuesSnapshot;
  reference: ReferenceValuesSnapshot;
  rainrate?: number | null;
  windGust?: number | null;
  excessDeltaT: number | null;
  inSolarWindow: boolean;
  qcFlag: QcFlag;
  qcReasons: string[];
}

export interface AnomalyWindow {
  startIdx: number;
  endIdx: number;
  anchorStartIdx: number;
  anchorEndIdx: number;
  startMs: number;
  endMs: number;
  startWib: string;
  endWib: string;
  durationMins: number;
  maxExcessC: number;
  meanExcessC: number;
  correctedVars: string[];
  pressureGateTriggered: boolean;
  pressureMaxDevHpa: number;
  edgeJumpStartC: number;
  edgeJumpEndC: number;
}

export interface VarSummaryStats {
  count: number;
  min: number | null;
  max: number | null;
  mean: number | null;
  diurnalRange: number | null;
}

export interface BeforeAfterStats {
  before: VarSummaryStats;
  after: VarSummaryStats;
}

export type ReferenceTierSource = "neighbor_aws" | "era5_openmeteo" | "none";

export interface AwsQcPipelineResult {
  stationId: string;
  referenceSource: ReferenceTierSource;
  referenceLabel: string;
  config: ResolvedAwsQcConfig;
  timestampReport: TimestampAuditReport;
  baselineNightOffsets: {
    temperature: number;
    dew: number;
    pressure: number;
  };
  windows: AnomalyWindow[];
  pressureGateTriggered: boolean;
  pressureMaxDeviationHpa: number;
  maxBoundaryStepJumpC: number;
  flagCounts: Record<QcFlag, number>;
  flagPercentages: Record<QcFlag, number>;
  statsBeforeAfter: Record<CoreWeatherVar, BeforeAfterStats>;
  rows: AwsQcRow[];
  chunkCount: number;
  computeMs: number;
}

export interface AwsQcReferenceInput {
  neighborRecords?: AwsReferenceRecord[];
  neighborLabel?: string;
  era5Records?: AwsReferenceRecord[];
  era5Label?: string;
}

export function resolveAwsQcConfig(config: AwsQcConfig): ResolvedAwsQcConfig {
  const thetaHighC =
    config.thetaHighC !== undefined && Number.isFinite(config.thetaHighC)
      ? Math.max(0.1, config.thetaHighC)
      : 0.8;
  const defaultLow = Math.max(0.25, Number((thetaHighC * 0.45).toFixed(3)));
  const rawLow =
    config.thetaLowC !== undefined && Number.isFinite(config.thetaLowC)
      ? config.thetaLowC
      : defaultLow;
  const thetaLowC = Math.min(thetaHighC, Math.max(0.05, rawLow));

  return {
    stationId: config.stationId || "aws",
    elevationM: config.elevationM ?? 25,
    pressureToleranceHpa: config.pressureToleranceHpa ?? 45,
    shortGapMaxMins: config.shortGapMaxMins ?? 15,
    expectedCadenceSec: config.expectedCadenceSec ?? 60,
    thetaHighC,
    thetaLowC,
    era5ThetaHighFloorC:
      config.era5ThetaHighFloorC !== undefined && Number.isFinite(config.era5ThetaHighFloorC)
        ? Math.max(0.1, config.era5ThetaHighFloorC)
        : 1.8,
    shoulderMinExcessC:
      config.shoulderMinExcessC !== undefined && Number.isFinite(config.shoulderMinExcessC)
        ? Math.max(0.05, config.shoulderMinExcessC)
        : 0.35,
    maxCloudBridgeMins: config.maxCloudBridgeMins ?? 20,
    minSolarWindowMins: config.minSolarWindowMins ?? 10,
    dewDriftThresholdC:
      config.dewDriftThresholdC !== undefined && Number.isFinite(config.dewDriftThresholdC)
        ? Math.max(0.1, config.dewDriftThresholdC)
        : 0.8,
    era5DewDriftFloorC:
      config.era5DewDriftFloorC !== undefined && Number.isFinite(config.era5DewDriftFloorC)
        ? Math.max(0.1, config.era5DewDriftFloorC)
        : 1.1,
    pressureDriftThresholdHpa: config.pressureDriftThresholdHpa ?? 0.6,
    rainProtectCooldownMins:
      config.rainProtectCooldownMins !== undefined && Number.isFinite(config.rainProtectCooldownMins)
        ? Math.max(0, Math.round(config.rainProtectCooldownMins))
        : 15,
    rhClampRange: config.rhClampRange ?? [10, 100],
    maxRefInterpGapMins: config.maxRefInterpGapMins ?? 90,
    flatlineSteps: config.flatlineSteps ?? 12,
    nowMs: config.nowMs ?? Date.now(),
  };
}
