// lib/climate-drivers/climateData.ts
import {
  EnsoData,
  MjoData,
  IodData,
  ClimateDriversSummary,
  MonsoonData,
} from "./types";

/**
 * Neutral scientific product metadata (free of agency claims).
 */
export const SCIENTIFIC_PRODUCTS = {
  ENSO: {
    name: "Indeks Anomali SST Pasifik Ekuator (ONI, Niño 1+2/3/3.4/4 & SOI)",
    product: "Oceanic Niño Index (ONI) & Anomali SST 4 Wilayah Niño",
  },
  MJO: {
    name: "Indeks Osilasi Madden-Julian Multivariat Harian (RMM1 & RMM2)",
    product: "Real-time Multivariate MJO (RMM1 & RMM2)",
  },
  IOD: {
    name: "Indeks Dipol Samudra Hindia (Dipole Mode Index / DMI)",
    product: "Dipole Mode Index (WTIO − SETIO)",
  },
} as const;

export const MJO_PHASE_MEANINGS: Array<{ phase: number; name: string; impact: string }> = [
  { phase: 1, name: "Samudra Hindia Barat / Afrika", impact: "Konveksi di Indonesia cenderung melemah (suppressed)." },
  { phase: 2, name: "Samudra Hindia Barat-Tengah", impact: "Awan konvektif mulai tumbuh di Samudra Hindia barat Sumatra." },
  { phase: 3, name: "Samudra Hindia Timur", impact: "Peningkatan curah hujan mulai terjadi di Sumatra bagian utara dan barat." },
  { phase: 4, name: "Benua Maritim Indonesia Barat", impact: "Peningkatan konveksi kuat di Sumatra, Jawa, Kalimantan, dan Selat Makassar." },
  { phase: 5, name: "Benua Maritim Indonesia Timur", impact: "Peningkatan konveksi kuat di Sulawesi, Maluku, Nusa Tenggara, dan Papua." },
  { phase: 6, name: "Pasifik Barat", impact: "Aktivitas konveksi utama bergeser ke Samudra Pasifik bagian barat." },
  { phase: 7, name: "Pasifik Tengah", impact: "Aktivitas konveksi di wilayah Indonesia cenderung berkurang." },
  { phase: 8, name: "Belahan Barat & Afrika", impact: "Fase konveksi lemah di wilayah Indonesia." },
];

export const MJO_PHASE_TIMELINE_BASE: Array<{ date: string; phase: number; amplitude: number }> = [
  { date: "Fase 1 (Samudra Hindia Barat)", phase: 1, amplitude: 0 },
  { date: "Fase 2 (Samudra Hindia Tengah)", phase: 2, amplitude: 0 },
  { date: "Fase 3 (Samudra Hindia Timur)", phase: 3, amplitude: 0 },
  { date: "Fase 4 (Benua Maritim Barat)", phase: 4, amplitude: 0 },
  { date: "Fase 5 (Benua Maritim Timur)", phase: 5, amplitude: 0 },
  { date: "Fase 6 (Pasifik Barat)", phase: 6, amplitude: 0 },
  { date: "Fase 7 (Pasifik Tengah)", phase: 7, amplitude: 0 },
  { date: "Fase 8 (Belahan Barat & Afrika)", phase: 8, amplitude: 0 },
];

/**
 * Classifies ENSO intensity into 9 categories using standard ±0.5°C thresholds:
 * - El Niño: Sangat Kuat (>= 2.0), Kuat (>= 1.5), Sedang (>= 1.0), Lemah (>= 0.5)
 * - Netral: (-0.5 < anomaly < 0.5)
 * - La Niña: Lemah (<= -0.5), Sedang (<= -1.0), Kuat (<= -1.5), Sangat Kuat (<= -2.0)
 */
export function getEnsoCategory(anomaly: number): string {
  if (anomaly >= 2.0) return "El Niño Sangat Kuat";
  if (anomaly >= 1.5) return "El Niño Kuat";
  if (anomaly >= 1.0) return "El Niño Sedang";
  if (anomaly >= 0.5) return "El Niño Lemah";
  if (anomaly <= -2.0) return "La Niña Sangat Kuat";
  if (anomaly <= -1.5) return "La Niña Kuat";
  if (anomaly <= -1.0) return "La Niña Sedang";
  if (anomaly <= -0.5) return "La Niña Lemah";
  return "Netral";
}

/**
 * Returns representative hex colors for ENSO intensity levels.
 */
export function getEnsoColor(anomaly: number): string {
  if (anomaly >= 2.0) return "#7f1d1d";
  if (anomaly >= 1.5) return "#dc2626";
  if (anomaly >= 1.0) return "#ef4444";
  if (anomaly >= 0.5) return "#f97316";
  if (anomaly <= -2.0) return "#1e3a8a";
  if (anomaly <= -1.5) return "#1d4ed8";
  if (anomaly <= -1.0) return "#2563eb";
  if (anomaly <= -0.5) return "#0284c7";
  return "#10b981";
}

export function buildEnsoInterpretation(currentAssessment: string): EnsoData["interpretation"] {
  return {
    whatIsIt:
      "ENSO (El Niño-Southern Oscillation) adalah fenomena interaksi laut-atmosfer berkala di Samudra Pasifik Ekuator yang ditandai variasi anomali suhu permukaan laut (SST) pada empat kotak pemantauan (Niño 1+2, 3, 3.4, dan 4) serta perbedaan tekanan udara permukaan (SOI).",
    indonesiaImpact:
      "Di Indonesia, fase El Niño umumnya menurunkan suplai uap air sehingga curah hujan berkurang dan risiko kekeringan meningkat, sedangkan fase La Niña meningkatkan curah hujan serta potensi hidrometeorologi basah. Pada fase Netral, variasi curah hujan lebih didominasi oleh monsun dan faktor lokal.",
    phaseDifference:
      "• El Niño (ONI ≥ +0.5°C): Pemanasan Pasifik tengah-timur menggeser pusat konveksi menjauhi Indonesia sehingga curah hujan berkurang.\n• La Niña (ONI ≤ -0.5°C): Pendinginan Pasifik tengah-timur memperkuat angin pasat timur dan suplai uap air menuju Indonesia.\n• Netral (-0.5°C < ONI < +0.5°C): Sirkulasi Walker berada dalam kisaran normal klimatologis.",
    currentAssessment,
  };
}

export function buildIodInterpretation(currentAssessment: string): IodData["interpretation"] {
  return {
    whatIsIt:
      "IOD (Indian Ocean Dipole) adalah osilasi anomali suhu permukaan laut antara Samudra Hindia Barat tropis (WTIO: 10°LS–10°LU, 50°BT–70°BT) dan Samudra Hindia Timur tenggara (SETIO: 10°LS–0°LS, 90°BT–110°BT) yang dinyatakan melalui Dipole Mode Index (DMI = anomali WTIO − anomali SETIO).",
    positiveIod:
      "IOD Positif (DMI ≥ +0.40°C): Perairan barat Sumatra dan selatan Jawa lebih dingin dari normal klimatologis. Penguapan berkurang sehingga suplai uap air menurun dan curah hujan di Indonesia bagian barat cenderung tertekan.",
    negativeIod:
      "IOD Negatif (DMI ≤ -0.40°C): Perairan Samudra Hindia timur dekat Indonesia lebih hangat dari normal klimatologis. Penguapan meningkat dan mendukung pertumbuhan awan hujan di Indonesia bagian barat hingga selatan.",
    indonesiaImpact:
      "Pengaruh IOD paling kuat pada pertengahan hingga akhir tahun (Juni–November), khususnya di wilayah Sumatra, Jawa, Bali, dan Nusa Tenggara.",
    currentAssessment,
  };
}

export function buildMjoInterpretation(currentAssessment: string): MjoData["interpretation"] {
  return {
    whatIsIt:
      "MJO (Madden-Julian Oscillation) adalah gelombang atmosfer intraseasonal berskala planet (periode 30–60 hari) berupa gugusan awan konvektif besar yang merambat ke arah timur melintasi sabuk tropis, dipantau melalui indeks multivariat RMM1 dan RMM2.",
    phaseMeanings: MJO_PHASE_MEANINGS,
    indonesiaImpact:
      "Saat MJO aktif (amplitudo ≥ 1.0) dan melintasi Fase 4 serta Fase 5 (Benua Maritim), suplai uap air dan divergensi lapisan atas meningkat tajam sehingga memperkuat pembentukan awan konvektif dan curah hujan di wilayah Indonesia.",
    currentAssessment,
  };
}

/**
 * Empty / unavailable builders — strictly NO fabricated or stale hardcoded values.
 */
export function createUnavailableEnsoData(reason?: string): EnsoData {
  return {
    sourceStatus: "unavailable",
    isFallback: true,
    lastUpdated: "Tidak tersedia",
    dataPeriod: "—",
    cacheLayer: "none",
    sourceNote: reason || "Sumber observasi ENSO sementara tidak dapat dijangkau.",
    status: "Tidak Tersedia",
    oni: null,
    nino12: null,
    nino3: null,
    nino34: null,
    nino4: null,
    soi: null,
    dataSource: SCIENTIFIC_PRODUCTS.ENSO.name,
    sourceUrl: "",
    summary: "Data observasi ENSO sementara tidak tersedia karena koneksi ke sumber primer terganggu.",
    historicalOni: [],
    historicalNino12: [],
    historicalNino3: [],
    historicalNino34: [],
    historicalNino4: [],
    historicalSoi: [],
    interpretation: buildEnsoInterpretation(
      "Data observasi ENSO terbaru belum dapat dimuat dari sumber primer. Silakan coba muat ulang beberapa saat lagi."
    ),
  };
}

export function createUnavailableIodData(reason?: string): IodData {
  return {
    sourceStatus: "unavailable",
    isFallback: true,
    lastUpdated: "Tidak tersedia",
    dataPeriod: "—",
    cacheLayer: "none",
    sourceNote: reason || "Sumber observasi IOD sementara tidak dapat dijangkau.",
    dmi: null,
    wtioAnomaly: null,
    setioAnomaly: null,
    status: "Unavailable",
    dataSource: SCIENTIFIC_PRODUCTS.IOD.name,
    sourceUrl: "",
    summary: "Data observasi IOD (DMI) sementara tidak tersedia karena koneksi ke sumber primer terganggu.",
    historicalDmi: [],
    historicalPeriods: [],
    interpretation: buildIodInterpretation(
      "Data observasi IOD terbaru belum dapat dimuat dari sumber primer. Silakan coba muat ulang beberapa saat lagi."
    ),
  };
}

export function createUnavailableMjoData(reason?: string): MjoData {
  return {
    sourceStatus: "unavailable",
    isFallback: true,
    lastUpdated: "Tidak tersedia",
    dataPeriod: "—",
    cacheLayer: "none",
    sourceNote: reason || "Sumber observasi MJO sementara tidak dapat dijangkau.",
    phase: null,
    amplitude: null,
    status: "Unavailable",
    convectionOverMC: "Neutral",
    dataSource: SCIENTIFIC_PRODUCTS.MJO.name,
    sourceUrl: "",
    summary: "Data observasi MJO harian sementara tidak tersedia karena koneksi ke sumber primer terganggu.",
    rmm1: null,
    rmm2: null,
    phaseDiagram: [],
    historicalAmplitude: [],
    phaseTimeline: MJO_PHASE_TIMELINE_BASE,
    interpretation: buildMjoInterpretation(
      "Data observasi MJO terbaru belum dapat dimuat dari sumber primer. Silakan coba muat ulang beberapa saat lagi."
    ),
  };
}

export function createUnavailableSummary(): ClimateDriversSummary {
  const enso = createUnavailableEnsoData();
  const mjo = createUnavailableMjoData();
  const iod = createUnavailableIodData();

  return {
    sourceStatus: "unavailable",
    isFallback: true,
    lastUpdated: "Tidak tersedia",
    dataPeriod: "—",
    cacheLayer: "none",
    enso: {
      status: enso.status,
      oni: enso.oni,
      nino34: enso.nino34,
      description: enso.summary,
      dataSource: enso.dataSource,
      sourceStatus: enso.sourceStatus,
      isFallback: enso.isFallback,
      dataPeriod: enso.dataPeriod,
    },
    mjo: {
      phase: mjo.phase,
      amplitude: mjo.amplitude,
      status: mjo.status,
      convectionOverMC: mjo.convectionOverMC,
      description: mjo.summary,
      dataSource: mjo.dataSource,
      sourceStatus: mjo.sourceStatus,
      isFallback: mjo.isFallback,
      dataPeriod: mjo.dataPeriod,
    },
    iod: {
      dmi: iod.dmi,
      status: iod.status,
      description: iod.summary,
      dataSource: iod.dataSource,
      sourceStatus: iod.sourceStatus,
      isFallback: iod.isFallback,
      dataPeriod: iod.dataPeriod,
    },
  };
}

// Legacy aliases mapped strictly to non-fabricated unavailable structures
export const getEnsoData = createUnavailableEnsoData;
export const getIodData = createUnavailableIodData;
export const getMjoData = createUnavailableMjoData;
export const getClimateDriversSummary = createUnavailableSummary;

/**
 * Returns empty Monsoon placeholder when API has not loaded yet.
 */
export function getMonsoonData(): MonsoonData {
  return {
    status: "Pancaroba / Transisi",
    currentZonalWind: 0,
    currentWindSpeedMs: 0,
    currentWindDirection: 0,
    directionName: "—",
    seasonType: "Pancaroba",
    lastUpdated: "Memuat...",
    dataSource: "Analisis Angin Zonal Regional 850 hPa",
    sourceUrl: "",
    summary: "Memuat analisis angin monsun regional...",
    historical: [],
    forecast16Days: [],
    seasonalForecast: [],
    interpretation: {
      whatIsIt: "Monsun adalah sirkulasi angin periodik setengah tahunan yang membalik arah antara Benua Asia dan Australia.",
      indonesiaImpact: "Mengendalikan siklus musim hujan (Monsun Barat) dan kemarau (Monsun Timur).",
      westMonsoon: "Monsun Barat (U > +2.0 m/s): Suplai uap air tinggi, pemicu musim hujan.",
      eastMonsoon: "Monsun Timur (U < -2.0 m/s): Udara kering dari Australia, pemicu musim kemarau.",
      transitionSeason: "Masa Pancaroba (|U| <= 2.0 m/s): Peralihan arah angin, rawan cuaca konvektif lokal.",
      currentAssessment: "Menunggu pembaruan data sirkulasi monsun regional.",
    },
  };
}
