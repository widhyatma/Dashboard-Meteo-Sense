// lib/correctionAuditHelpers.ts
// Pure, framework-agnostic types and deterministic helpers for Correction Audit Logs.

export type CorrectionActionCategory =
  | "batch_correction"
  | "gap_imputation"
  | "solar_qc"
  | "anomaly_fix";

export interface VariableStatsSummary {
  rawMin: number | null;
  rawMean: number | null;
  rawMax: number | null;
  correctedMin: number | null;
  correctedMean: number | null;
  correctedMax: number | null;
  meanDelta: number | null;
}

export interface AuditSampleDiff {
  timestamp: number;
  field: string;
  rawVal: number | null;
  correctedVal: number | null;
  diff: number | null;
  reason?: string;
}

export interface SensorCorrectionAuditLog {
  id?: string;
  auditCode?: string;
  timestamp: number;
  sensorId: string;
  actionCategory?: CorrectionActionCategory;
  field: string;
  affectedFields?: string[];
  fieldCounts?: Record<string, number>;
  method: "offset" | "drift" | "clamp" | "scale" | "interpolate" | string;
  parameters: Record<string, any>;
  range: {
    start: number;
    end: number;
    startDateFormatted?: string;
    endDateFormatted?: string;
  };
  pointCount: number;
  totalCheckedCount?: number;
  statsSummary?: Record<string, VariableStatsSummary>;
  sampleDiffs?: AuditSampleDiff[];
  notes?: string;
  appliedBy: string;
  appliedAt: string;
  reviewNote?: string;
  reviewedAt?: string;
  reviewedBy?: string;
  migratedFromRtdb?: boolean;
}

export interface FormattedAuditParam {
  key: string;
  label: string;
  value: string;
}

export interface FormattedAuditTime {
  utc: string;
  wib: string;
  utcDate: string;
  wibDate: string;
}

export const FIELD_LABELS_ID: Record<string, string> = {
  temperature: "Suhu Udara",
  humidity: "Kelembapan Relatif (RH)",
  pressure: "Tekanan Udara",
  dew: "Titik Embun",
  dewpoint: "Titik Embun",
  rainfall: "Curah Hujan",
  rainrate: "Laju Hujan",
  lux: "Radiasi / Lux",
  soil_temp: "Suhu Tanah",
  volt: "Tegangan Baterai",
  windSpeed: "Kecepatan Angin",
  wind_speed: "Kecepatan Angin",
};

export const FIELD_UNITS: Record<string, string> = {
  temperature: "°C",
  humidity: "%",
  pressure: "hPa",
  dew: "°C",
  dewpoint: "°C",
  rainfall: "mm",
  rainrate: "mm/jam",
  lux: "lux",
  soil_temp: "°C",
  volt: "V",
  windSpeed: "m/s",
  wind_speed: "m/s",
};

export const ACTION_CATEGORY_LABELS: Record<CorrectionActionCategory, string> = {
  batch_correction: "Koreksi Batch",
  gap_imputation: "Imputasi Celah",
  solar_qc: "Solar QC",
  anomaly_fix: "Perbaikan Anomali",
};

/**
 * Menghapus semua nilai undefined, NaN, dan Infinity secara rekursif sebelum penulisan Firestore.
 * Mempertahankan angka 0, boolean false, null, dan string kosong.
 */
export function sanitizeForFirestore<T>(value: T): T {
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === "number") {
    return (Number.isFinite(value) ? value : undefined) as unknown as T;
  }
  if (Array.isArray(value)) {
    const cleanedArr: unknown[] = [];
    for (const item of value) {
      if (item === undefined) continue;
      if (typeof item === "number" && !Number.isFinite(item)) continue;
      const sanitizedItem = sanitizeForFirestore(item);
      if (sanitizedItem !== undefined) {
        cleanedArr.push(sanitizedItem);
      }
    }
    return cleanedArr as unknown as T;
  }
  if (typeof value === "object") {
    if (value instanceof Date) {
      return value;
    }
    const cleaned: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      if (typeof v === "number" && !Number.isFinite(v)) continue;
      const sanitized = sanitizeForFirestore(v);
      if (sanitized !== undefined) {
        cleaned[k] = sanitized;
      }
    }
    return cleaned as T;
  }
  return value;
}

function hashToBase36Four(seed: string): string {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).toUpperCase().padStart(4, "0").slice(-4);
}

/**
 * Menghasilkan kode audit deterministik format AUD-YYYYMMDD-XXXX (UTC) atau LEG-YYYYMMDD-XXXX.
 */
export function generateAuditCode(
  timestampMs: number,
  prefix: "AUD" | "LEG" = "AUD",
  entropySeed?: string
): string {
  const safeMs = Number.isFinite(timestampMs) && timestampMs > 0 ? timestampMs : Date.now();
  const d = new Date(safeMs);
  const yyyy = String(d.getUTCFullYear());
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");

  let suffix: string;
  if (entropySeed) {
    suffix = hashToBase36Four(entropySeed);
  } else {
    const rand = Math.floor(Math.random() * 1679616)
      .toString(36)
      .toUpperCase()
      .padStart(4, "0")
      .slice(-4);
    suffix = rand;
  }
  return `${prefix}-${yyyy}${mm}${dd}-${suffix}`;
}

/**
 * Menurunkan kategori aksi audit untuk log baru maupun log legacy hasil migrasi.
 */
export function inferActionCategory(
  method: string,
  field: string,
  parameters?: Record<string, any>
): CorrectionActionCategory {
  const m = String(method || "").toUpperCase();
  if (m.includes("GAP_IMPUTATION") || m.includes("IMPUTATION") || parameters?.gapMethod) {
    return "gap_imputation";
  }
  if (
    m.includes("SOLAR") ||
    parameters?.interpolationSubMethod === "solar_cosine_hermite" ||
    (field === "temperature" && (parameters?.solarThreshold != null || parameters?.syncRhRecovery))
  ) {
    return "solar_qc";
  }
  if (parameters?.onlyAnomalies === true || m.includes("ANOMALY")) {
    return "anomaly_fix";
  }
  return "batch_correction";
}

function roundStat(value: number | null, decimals = 2): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

/**
 * Menghitung statistik ringkas before vs after per variabel dari pasangan nilai.
 */
export function computeStatsSummary(
  pairsByField: Record<string, Array<{ raw: number | null; corrected: number | null }>>,
  decimalsByField: Record<string, number> = {}
): Record<string, VariableStatsSummary> {
  const summary: Record<string, VariableStatsSummary> = {};

  for (const [field, pairs] of Object.entries(pairsByField)) {
    const rawVals: number[] = [];
    const corrVals: number[] = [];
    const deltas: number[] = [];

    for (const pair of pairs) {
      const hasRaw = typeof pair.raw === "number" && Number.isFinite(pair.raw);
      const hasCorr = typeof pair.corrected === "number" && Number.isFinite(pair.corrected);
      if (hasRaw) rawVals.push(pair.raw as number);
      if (hasCorr) corrVals.push(pair.corrected as number);
      if (hasRaw && hasCorr) deltas.push((pair.corrected as number) - (pair.raw as number));
    }

    if (rawVals.length === 0 && corrVals.length === 0) continue;

    const dec = decimalsByField[field] ?? (field === "humidity" ? 1 : field === "lux" ? 0 : 2);
    const rawMin = rawVals.length > 0 ? Math.min(...rawVals) : null;
    const rawMax = rawVals.length > 0 ? Math.max(...rawVals) : null;
    const rawMean =
      rawVals.length > 0 ? rawVals.reduce((acc, v) => acc + v, 0) / rawVals.length : null;

    const correctedMin = corrVals.length > 0 ? Math.min(...corrVals) : null;
    const correctedMax = corrVals.length > 0 ? Math.max(...corrVals) : null;
    const correctedMean =
      corrVals.length > 0 ? corrVals.reduce((acc, v) => acc + v, 0) / corrVals.length : null;

    const meanDelta =
      deltas.length > 0
        ? deltas.reduce((acc, v) => acc + v, 0) / deltas.length
        : rawMean !== null && correctedMean !== null
          ? correctedMean - rawMean
          : null;

    summary[field] = {
      rawMin: roundStat(rawMin, dec),
      rawMean: roundStat(rawMean, dec),
      rawMax: roundStat(rawMax, dec),
      correctedMin: roundStat(correctedMin, dec),
      correctedMean: roundStat(correctedMean, dec),
      correctedMax: roundStat(correctedMax, dec),
      meanDelta: roundStat(meanDelta, dec),
    };
  }

  return summary;
}

/**
 * Memilih hingga maxSamples (default 25) sampel paling representatif:
 * menggabungkan ekstrem selisih absolut terbesar + sampel merata sepanjang rentang waktu.
 */
export function pickRepresentativeSampleDiffs(
  candidates: AuditSampleDiff[],
  maxSamples = 25
): AuditSampleDiff[] {
  if (candidates.length <= maxSamples) {
    return [...candidates].sort((a, b) => a.timestamp - b.timestamp || a.field.localeCompare(b.field));
  }

  const pickedIndices = new Set<number>();

  // 1. Ambil hingga 8 titik ekstrem berdasarkan |diff| terbesar
  const peakQuota = Math.min(8, Math.floor(maxSamples / 3));
  const byAbsDiff = candidates
    .map((item, idx) => ({ idx, absDiff: item.diff != null && Number.isFinite(item.diff) ? Math.abs(item.diff) : -1 }))
    .filter((entry) => entry.absDiff > 0)
    .sort((a, b) => b.absDiff - a.absDiff);

  for (const entry of byAbsDiff) {
    if (pickedIndices.size >= peakQuota) break;
    pickedIndices.add(entry.idx);
  }

  // 2. Pastikan titik pertama dan terakhir tercakup
  pickedIndices.add(0);
  pickedIndices.add(candidates.length - 1);

  // 3. Lengkapi secara merata (stratified) sepanjang urutan kronologis
  const sortedByTime = candidates
    .map((item, idx) => ({ idx, ts: item.timestamp }))
    .sort((a, b) => a.ts - b.ts);

  const remaining = maxSamples - pickedIndices.size;
  if (remaining > 0) {
    const step = (sortedByTime.length - 1) / Math.max(1, remaining + 1);
    for (let k = 1; k <= remaining; k++) {
      const pickPos = Math.min(sortedByTime.length - 1, Math.round(k * step));
      pickedIndices.add(sortedByTime[pickPos].idx);
    }
  }

  // Jika masih kurang akibat tabrakan indeks, isi berurutan
  for (let i = 0; i < sortedByTime.length && pickedIndices.size < maxSamples; i++) {
    pickedIndices.add(sortedByTime[i].idx);
  }

  return Array.from(pickedIndices)
    .map((idx) => candidates[idx])
    .sort((a, b) => a.timestamp - b.timestamp || a.field.localeCompare(b.field))
    .slice(0, maxSamples);
}

/**
 * Mengonversi epoch ms / detik / ISO string menjadi tampilan UTC dan WIB deterministik
 * (bebas hydration mismatch lintas zona waktu browser/server).
 */
export function formatAuditTime(input: number | string | null | undefined): FormattedAuditTime {
  if (input === null || input === undefined || input === "") {
    return { utc: "-", wib: "-", utcDate: "-", wibDate: "-" };
  }

  let ms: number;
  if (typeof input === "number") {
    // Jika masih dalam detik (< 1e11), ubah ke milidetik
    ms = input < 1e11 ? input * 1000 : input;
  } else {
    const parsed = Date.parse(input);
    if (!Number.isFinite(parsed)) {
      // Fallback jika sudah berbentuk "yyyy-MM-dd HH:mm:ss WIB"
      const cleaned = input.replace(/\s*WIB$/i, "").trim().replace(" ", "T");
      const wibParsed = Date.parse(`${cleaned}+07:00`);
      if (!Number.isFinite(wibParsed)) {
        return { utc: String(input), wib: String(input), utcDate: "-", wibDate: "-" };
      }
      ms = wibParsed;
    } else {
      ms = parsed;
    }
  }

  if (!Number.isFinite(ms) || ms <= 0) {
    return { utc: "-", wib: "-", utcDate: "-", wibDate: "-" };
  }

  const fmtUtc = new Date(ms);
  const pad2 = (n: number) => String(n).padStart(2, "0");

  const utcDate = `${fmtUtc.getUTCFullYear()}-${pad2(fmtUtc.getUTCMonth() + 1)}-${pad2(fmtUtc.getUTCDate())}`;
  const utc = `${utcDate} ${pad2(fmtUtc.getUTCHours())}:${pad2(fmtUtc.getUTCMinutes())}:${pad2(fmtUtc.getUTCSeconds())} UTC`;

  const wibMs = ms + 7 * 3600 * 1000;
  const fmtWib = new Date(wibMs);
  const wibDate = `${fmtWib.getUTCFullYear()}-${pad2(fmtWib.getUTCMonth() + 1)}-${pad2(fmtWib.getUTCDate())}`;
  const wib = `${wibDate} ${pad2(fmtWib.getUTCHours())}:${pad2(fmtWib.getUTCMinutes())}:${pad2(fmtWib.getUTCSeconds())} WIB`;

  return { utc, wib, utcDate, wibDate };
}

/**
 * Mengubah epoch detik/ms pada log.range menjadi tampilan UTC & WIB deterministik (tanpa detik).
 */
export function formatAuditRangeLabel(range?: { start?: number; end?: number }): {
  utc: string;
  wib: string;
} {
  if (!range || !Number.isFinite(range.start) || !Number.isFinite(range.end)) {
    return { utc: "-", wib: "-" };
  }
  const start = formatAuditTime(range.start);
  const end = formatAuditTime(range.end);
  const trimSec = (s: string) => s.replace(/:\d{2} (UTC|WIB)$/, " $1");
  return {
    utc: `${trimSec(start.utc)} – ${trimSec(end.utc)}`,
    wib: `${trimSec(start.wib)} – ${trimSec(end.wib)}`,
  };
}

/**
 * Mengubah timestamp menjadi YYYY-MM-DD HH:mm untuk input range WIB di editor.
 */
export function epochSecondsToWibParts(epochSec: number): { dateStr: string; timeStr: string } {
  const ms = epochSec < 1e11 ? epochSec * 1000 : epochSec;
  const wib = new Date(ms + 7 * 3600 * 1000);
  const pad2 = (n: number) => String(n).padStart(2, "0");
  return {
    dateStr: `${wib.getUTCFullYear()}-${pad2(wib.getUTCMonth() + 1)}-${pad2(wib.getUTCDate())}`,
    timeStr: `${pad2(wib.getUTCHours())}:${pad2(wib.getUTCMinutes())}`,
  };
}

const PARAM_LABELS: Record<string, string> = {
  offsetValue: "Offset",
  driftStart: "Drift Awal",
  driftEnd: "Drift Akhir",
  clampMin: "Batas Min",
  clampMax: "Batas Maks",
  scaleFactor: "Faktor Skala",
  interpolationSubMethod: "Metode Interpolasi",
  referenceModel: "Acuan Referensi",
  solarRefSource: "Sumber Referensi",
  historyLookbackDays: "Lookback Histori",
  solarThreshold: "Ambang Surya θ_high",
  pressureDriftThreshold: "Gerbang Tekanan",
  onlyAnomalies: "Hanya Anomali",
  syncRhRecovery: "Pulihkan RH (Magnus)",
  rhRecoveredCount: "Titik RH Dipulihkan",
  syncDewRecovery: "Pulihkan Titik Embun",
  dewRecoveredCount: "Titik Embun Dipulihkan",
  syncPressureRecovery: "Pulihkan Tekanan",
  pressureRecoveredCount: "Titik Tekanan Dipulihkan",
  microGapLimit: "Batas Celah Mikro",
  gapMethod: "Metode Imputasi",
  boundaryBridging: "Boundary Bridging",
  physicsPostProcess: "Filter Fisika Atmosfer",
  totalGapsFilled: "Total Menit Diisi",
  multiVarCompleted: "Multi-Variabel Lengkap",
  companionStation: "Stasiun Pendamping",
};

const SUB_METHOD_LABELS: Record<string, string> = {
  solar_cosine_hermite: "Solar-Cosine Hermite",
  model_guided: "Berpandu Model",
  cubic_pchip: "Cubic PCHIP",
  akima: "Akima Spline",
  time_linear: "Linear Waktu",
  auto_hybrid: "Hibrida Otomatis",
  companion_ridge: "Spatial Ridge",
  self_history: "Histori Stasiun",
  station_aws: "AWS Tetangga",
  model_ecmwf: "Model Atmosfer",
};

/**
 * Memformat objek parameters menjadi pasangan label–nilai yang mudah dibaca manusia.
 */
export function formatAuditParameters(log: {
  field?: string;
  parameters?: Record<string, any>;
}): FormattedAuditParam[] {
  const params = log.parameters;
  if (!params || typeof params !== "object") return [];

  const unit = (log.field && FIELD_UNITS[log.field]) || "";
  const formatted: FormattedAuditParam[] = [];

  for (const [key, rawVal] of Object.entries(params)) {
    if (rawVal === undefined || rawVal === null || rawVal === "") continue;
    const label = PARAM_LABELS[key] || key;

    let displayVal: string;
    if (typeof rawVal === "boolean") {
      displayVal = rawVal ? "Aktif" : "Nonaktif";
    } else if (typeof rawVal === "number") {
      if (key === "offsetValue" || key === "driftStart" || key === "driftEnd") {
        const sign = rawVal > 0 ? "+" : "";
        displayVal = `${sign}${rawVal.toFixed(2)}${unit ? ` ${unit}` : ""}`;
      } else if (key === "clampMin" || key === "clampMax") {
        displayVal = `${rawVal}${unit ? ` ${unit}` : ""}`;
      } else if (key === "scaleFactor") {
        displayVal = `${rawVal}×`;
      } else if (key === "solarThreshold") {
        displayVal = `${rawVal.toFixed(2)} °C`;
      } else if (key === "pressureDriftThreshold") {
        displayVal = `${rawVal.toFixed(2)} hPa`;
      } else if (key === "historyLookbackDays") {
        displayVal = `${rawVal} hari`;
      } else if (key === "microGapLimit" || key === "totalGapsFilled") {
        displayVal = `${rawVal} menit`;
      } else if (
        key === "rhRecoveredCount" ||
        key === "dewRecoveredCount" ||
        key === "pressureRecoveredCount"
      ) {
        displayVal = `${rawVal} titik`;
      } else {
        displayVal = String(rawVal);
      }
    } else if (typeof rawVal === "string") {
      displayVal = SUB_METHOD_LABELS[rawVal] || rawVal;
    } else {
      displayVal = JSON.stringify(rawVal);
    }

    formatted.push({ key, label, value: displayVal });
  }

  return formatted;
}
