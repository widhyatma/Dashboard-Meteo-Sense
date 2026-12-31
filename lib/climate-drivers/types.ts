// lib/climate-drivers/types.ts

export type ClimateSourceStatus = "live" | "stale-cache" | "unavailable";

export interface ClimateSourceMetadata {
  sourceStatus: ClimateSourceStatus;
  isFallback: boolean;
  lastUpdated: string;
  dataPeriod: string;
  cacheLayer?: "vercel-runtime" | "local-memory" | "origin" | "stale-cache" | "none";
  sourceNote?: string;
}

export type EnsoStatusType =
  | "El Niño Sangat Kuat"
  | "El Niño Kuat"
  | "El Niño Sedang"
  | "El Niño Lemah"
  | "Netral"
  | "La Niña Lemah"
  | "La Niña Sedang"
  | "La Niña Kuat"
  | "La Niña Sangat Kuat"
  | "El Niño"
  | "La Niña"
  | "Neutral"
  | "Tidak Tersedia";

export type IodStatusType = "Positive" | "Negative" | "Neutral" | "Unavailable";
export type MjoStatusType = "Active" | "Inactive" | "Unavailable";
export type ConvectionState = "Enhanced" | "Suppressed" | "Neutral";

export interface EnsoData extends ClimateSourceMetadata {
  status: EnsoStatusType;
  oni: number | null; // Oceanic Niño Index 3-month running mean (°C)
  nino12: number | null; // SST Anomaly in Niño 1+2 region (°C)
  nino3: number | null; // SST Anomaly in Niño 3 region (°C)
  nino34: number | null; // SST Anomaly in Niño 3.4 region (°C)
  nino4: number | null; // SST Anomaly in Niño 4 region (°C)
  soi: number | null; // Southern Oscillation Index
  dataSource: string;
  sourceUrl: string;
  summary: string;
  historicalOni: Array<{ date: string; oni: number; anomaly: number }>;
  historicalNino12: Array<{ date: string; value: number }>;
  historicalNino3: Array<{ date: string; value: number }>;
  historicalNino34: Array<{ date: string; value: number }>;
  historicalNino4: Array<{ date: string; value: number }>;
  historicalSoi: Array<{ date: string; value: number }>;
  interpretation: {
    whatIsIt: string;
    indonesiaImpact: string;
    phaseDifference: string;
    currentAssessment: string;
  };
}

export interface MjoData extends ClimateSourceMetadata {
  phase: number | null; // 1 to 8
  amplitude: number | null;
  status: MjoStatusType;
  convectionOverMC: ConvectionState; // Maritime Continent (Phase 4-5)
  dataSource: string;
  sourceUrl: string;
  summary: string;
  rmm1: number | null;
  rmm2: number | null;
  phaseDiagram: Array<{ rmm1: number; rmm2: number; phase: number; date: string; amplitude?: number }>;
  historicalAmplitude: Array<{ date: string; amplitude: number; phase: number }>;
  phaseTimeline: Array<{ date: string; phase: number; amplitude: number }>;
  interpretation: {
    whatIsIt: string;
    phaseMeanings: Array<{ phase: number; name: string; impact: string }>;
    indonesiaImpact: string;
    currentAssessment: string;
  };
}

export interface IodData extends ClimateSourceMetadata {
  dmi: number | null; // Dipole Mode Index (°C)
  wtioAnomaly?: number | null;
  setioAnomaly?: number | null;
  status: IodStatusType;
  dataSource: string;
  sourceUrl: string;
  summary: string;
  historicalDmi: Array<{ date: string; dmi: number }>;
  historicalPeriods: Array<{ date: string; dmi: number; type: "Positive" | "Negative" | "Neutral" }>;
  interpretation: {
    whatIsIt: string;
    positiveIod: string;
    negativeIod: string;
    indonesiaImpact: string;
    currentAssessment: string;
  };
}

export interface ClimateDriversSummary extends ClimateSourceMetadata {
  enso: {
    status: EnsoStatusType;
    oni: number | null;
    nino34?: number | null;
    description: string;
    dataSource: string;
    sourceStatus: ClimateSourceStatus;
    isFallback: boolean;
    dataPeriod: string;
  };
  mjo: {
    phase: number | null;
    amplitude: number | null;
    status: MjoStatusType;
    convectionOverMC: ConvectionState;
    description: string;
    dataSource: string;
    sourceStatus: ClimateSourceStatus;
    isFallback: boolean;
    dataPeriod: string;
  };
  iod: {
    dmi: number | null;
    status: IodStatusType;
    description: string;
    dataSource: string;
    sourceStatus: ClimateSourceStatus;
    isFallback: boolean;
    dataPeriod: string;
  };
}

export interface EnsoForecastMonth {
  month: string;
  label: string;
  season: string;
  meanSst: number;
  meanAnomaly: number;
  medianAnomaly: number;
  minAnomaly: number;
  maxAnomaly: number;
  p10Anomaly: number;
  p25Anomaly: number;
  p75Anomaly: number;
  p90Anomaly: number;
  members: number[];
  probability: {
    elNino: number;
    neutral: number;
    laNina: number;
  };
}

export interface GlobalModelTrajectory {
  modelId: string;
  modelName: string;
  institution: string;
  country: string;
  flag: string;
  color: string;
  membersCount: number;
  trajectory: number[]; // monthly mean anomalies
}

export interface EnsoForecastData extends ClimateSourceMetadata {
  region: "nino34" | "nino3" | "nino4" | "nino12";
  regionName: string;
  coordinates: { lat: number; lon: number };
  gridPoints?: Array<{ lat: number; lon: number }>;
  anchorObservedAnomaly?: number | null;
  baseDate: string;
  source: string;
  model: string;
  selectedModel?: string;
  availableModels?: Array<{
    id: string;
    name: string;
    institution: string;
    flag: string;
    membersCount: number;
  }>;
  allModelsComparison?: GlobalModelTrajectory[];
  months: EnsoForecastMonth[];
  summary: {
    dominantPhase: string;
    peakMonth: string;
    peakAnomaly: number | null;
    outlookDiscussion: string;
  };
  officialConsensus: {
    source: string;
    issuedDate: string;
    status: string;
    discussion: string;
    seasons: Array<{
      season: string;
      elNinoProb: number;
      neutralProb: number;
      laNinaProb: number;
    }>;
  };
}

export interface IodForecastMonth {
  month: string;
  label: string;
  season: string;
  wtioMeanSst: number;
  setioMeanSst: number;
  wtioAnomaly: number;
  setioAnomaly: number;
  meanDmi: number;
  medianDmi: number;
  minDmi: number;
  maxDmi: number;
  p10Dmi: number;
  p25Dmi: number;
  p75Dmi: number;
  p90Dmi: number;
  dmiMembers: number[];
  probability: {
    positiveIod: number;
    neutral: number;
    negativeIod: number;
  };
}

export interface IodForecastData extends ClimateSourceMetadata {
  baseDate: string;
  source: string;
  model: string;
  wtioCoords: { lat: number; lon: number };
  setioCoords: { lat: number; lon: number };
  wtioGridPoints?: Array<{ lat: number; lon: number }>;
  setioGridPoints?: Array<{ lat: number; lon: number }>;
  anchorObservedDmi?: number | null;
  months: IodForecastMonth[];
  summary: {
    dominantPhase: string;
    peakMonth: string;
    peakDmi: number | null;
    outlookDiscussion: string;
  };
  officialConsensus: {
    source: string;
    issuedDate: string;
    status: string;
    discussion: string;
    seasons: Array<{
      season: string;
      positiveProb: number;
      neutralProb: number;
      negativeProb: number;
    }>;
  };
}

export type MonsoonStatusType =
  | "Monsun Barat (Musim Hujan)"
  | "Monsun Timur (Musim Kemarau)"
  | "Pancaroba / Transisi";

export interface MonsoonDataPoint {
  date: string;
  zonalWind: number;
  meridionalWind: number;
  windSpeed: number;
  windSpeedMs: number;
  windDirection: number;
  status: MonsoonStatusType;
}

export interface MonsoonData {
  status: MonsoonStatusType;
  currentZonalWind: number;
  currentWindSpeedMs: number;
  currentWindDirection: number;
  directionName: string;
  seasonType: "Musim Kemarau" | "Musim Hujan" | "Pancaroba";
  lastUpdated: string;
  dataSource: string;
  sourceUrl: string;
  summary: string;
  historical: MonsoonDataPoint[];
  forecast16Days: MonsoonDataPoint[];
  seasonalForecast: Array<{
    month: string;
    label: string;
    meanZonalWind: number;
    status: MonsoonStatusType;
    dominantDirection: string;
  }>;
  interpretation: {
    whatIsIt: string;
    indonesiaImpact: string;
    westMonsoon: string;
    eastMonsoon: string;
    transitionSeason: string;
    currentAssessment: string;
  };
}

export interface EcmwfMjoTimeOption {
  value: string; // misal: "202609130000"
  iso: string; // misal: "2026-09-13T00:00:00Z"
  label: string; // misal: "Sun 13 Sep 2026"
}

export interface EcmwfMjoData {
  success: boolean;
  product: string;
  title: string;
  description: string;
  imageUrl: string | null;
  baseTime: string;
  availableTimes: EcmwfMjoTimeOption[];
  copyright: string;
  licence: string;
  sourceUrl: string;
  isFallback?: boolean;
  error?: string;
}
