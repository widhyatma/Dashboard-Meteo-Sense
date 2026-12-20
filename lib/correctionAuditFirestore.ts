// lib/correctionAuditFirestore.ts
// Cloud Firestore service for Correction Audit Logs (collection: correction_audit_logs).
// 100% compatible with Vercel Serverless & browser Firebase Web SDK.

import {
  addDoc,
  collection,
  doc,
  getDocs,
  limit as fsLimit,
  orderBy,
  query,
  updateDoc,
  where,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { db } from "@/lib/ConfigFirebase";
import {
  type SensorCorrectionAuditLog,
  type CorrectionActionCategory,
  type VariableStatsSummary,
  type AuditSampleDiff,
  sanitizeForFirestore,
  generateAuditCode,
  inferActionCategory,
} from "@/lib/correctionAuditHelpers";

export {
  type SensorCorrectionAuditLog,
  type CorrectionActionCategory,
  type VariableStatsSummary,
  type AuditSampleDiff,
  sanitizeForFirestore,
  generateAuditCode,
  inferActionCategory,
  computeStatsSummary,
  pickRepresentativeSampleDiffs,
  formatAuditTime,
  formatAuditRangeLabel,
  formatAuditParameters,
  epochSecondsToWibParts,
  FIELD_LABELS_ID,
  FIELD_UNITS,
  ACTION_CATEGORY_LABELS,
} from "@/lib/correctionAuditHelpers";

export const CORRECTION_AUDIT_COLLECTION = "correction_audit_logs";

export interface LogCorrectionResult {
  id: string;
  auditCode: string;
  timestamp: number;
}

export interface FetchAuditLogsOptions {
  sensorId?: string;
  limitCount?: number;
}

function normalizeAuditDoc(docSnap: QueryDocumentSnapshot): SensorCorrectionAuditLog {
  const data = docSnap.data() as Partial<SensorCorrectionAuditLog>;
  const field = typeof data.field === "string" && data.field ? data.field : "temperature";
  const ts = typeof data.timestamp === "number" && Number.isFinite(data.timestamp) ? data.timestamp : 0;
  const affectedFields =
    Array.isArray(data.affectedFields) && data.affectedFields.length > 0
      ? data.affectedFields.filter((f): f is string => typeof f === "string" && f.length > 0)
      : [field];

  return {
    id: docSnap.id,
    auditCode:
      data.auditCode ||
      generateAuditCode(ts, data.migratedFromRtdb ? "LEG" : "AUD", docSnap.id),
    timestamp: ts,
    sensorId: typeof data.sensorId === "string" ? data.sensorId : "unknown",
    actionCategory:
      data.actionCategory ||
      inferActionCategory(data.method || "", field, data.parameters || {}),
    field,
    affectedFields,
    fieldCounts:
      data.fieldCounts && typeof data.fieldCounts === "object" ? data.fieldCounts : undefined,
    method: typeof data.method === "string" ? data.method : "unknown",
    parameters:
      data.parameters && typeof data.parameters === "object" ? data.parameters : {},
    range: {
      start: Number(data.range?.start ?? 0),
      end: Number(data.range?.end ?? 0),
      startDateFormatted: data.range?.startDateFormatted,
      endDateFormatted: data.range?.endDateFormatted,
    },
    pointCount: Number(data.pointCount ?? 0),
    totalCheckedCount:
      typeof data.totalCheckedCount === "number" && Number.isFinite(data.totalCheckedCount)
        ? data.totalCheckedCount
        : undefined,
    statsSummary:
      data.statsSummary && typeof data.statsSummary === "object" ? data.statsSummary : undefined,
    sampleDiffs: Array.isArray(data.sampleDiffs) ? data.sampleDiffs.slice(0, 25) : undefined,
    notes: typeof data.notes === "string" ? data.notes : undefined,
    appliedBy: typeof data.appliedBy === "string" ? data.appliedBy : "Admin Operator",
    appliedAt: typeof data.appliedAt === "string" ? data.appliedAt : new Date(ts || Date.now()).toISOString(),
    reviewNote: typeof data.reviewNote === "string" ? data.reviewNote : undefined,
    reviewedAt: typeof data.reviewedAt === "string" ? data.reviewedAt : undefined,
    reviewedBy: typeof data.reviewedBy === "string" ? data.reviewedBy : undefined,
    migratedFromRtdb: data.migratedFromRtdb === true ? true : undefined,
  };
}

/**
 * Menyimpan rekaman audit koreksi data baru ke Cloud Firestore (correction_audit_logs).
 * Membersihkan seluruh undefined/NaN/Infinity secara rekursif sebelum addDoc.
 */
export async function logSensorCorrection(
  log: SensorCorrectionAuditLog
): Promise<LogCorrectionResult> {
  const ts =
    typeof log.timestamp === "number" && Number.isFinite(log.timestamp) && log.timestamp > 0
      ? Math.floor(log.timestamp)
      : Date.now();
  const auditCode = log.auditCode || generateAuditCode(ts, "AUD");
  const affectedFields =
    Array.isArray(log.affectedFields) && log.affectedFields.length > 0
      ? Array.from(new Set(log.affectedFields.filter(Boolean)))
      : [log.field];
  const actionCategory: CorrectionActionCategory =
    log.actionCategory || inferActionCategory(log.method, log.field, log.parameters);

  const payload = sanitizeForFirestore({
    auditCode,
    timestamp: ts,
    sensorId: log.sensorId,
    actionCategory,
    field: log.field,
    affectedFields,
    fieldCounts: log.fieldCounts,
    method: log.method,
    parameters: log.parameters || {},
    range: log.range,
    pointCount: log.pointCount,
    totalCheckedCount: log.totalCheckedCount,
    statsSummary: log.statsSummary,
    sampleDiffs: Array.isArray(log.sampleDiffs) ? log.sampleDiffs.slice(0, 25) : undefined,
    notes: log.notes?.trim() || undefined,
    appliedBy: log.appliedBy || "Admin Operator",
    appliedAt: log.appliedAt || new Date(ts).toISOString(),
  });

  const colRef = collection(db, CORRECTION_AUDIT_COLLECTION);
  const docRef = await addDoc(colRef, payload);

  return {
    id: docRef.id,
    auditCode,
    timestamp: ts,
  };
}

/**
 * Mengambil histori log koreksi data dari Cloud Firestore (correction_audit_logs).
 * Mendukung signature objek baru maupun signature posisi lama (sensorId, limitCount).
 */
export async function fetchSensorCorrectionLogs(
  optionsOrSensorId?: FetchAuditLogsOptions | string,
  legacyLimitCount?: number
): Promise<SensorCorrectionAuditLog[]> {
  const options: FetchAuditLogsOptions =
    typeof optionsOrSensorId === "string"
      ? { sensorId: optionsOrSensorId, limitCount: legacyLimitCount ?? 100 }
      : optionsOrSensorId || {};

  const targetSensorId = (options.sensorId || "").trim();
  const limitCount = Math.min(500, Math.max(1, options.limitCount ?? 100));
  const filterByStation = targetSensorId.length > 0 && targetSensorId !== "all";
  const colRef = collection(db, CORRECTION_AUDIT_COLLECTION);

  try {
    const q = filterByStation
      ? query(
          colRef,
          where("sensorId", "==", targetSensorId),
          orderBy("timestamp", "desc"),
          fsLimit(limitCount)
        )
      : query(colRef, orderBy("timestamp", "desc"), fsLimit(limitCount));

    const snap = await getDocs(q);
    return snap.docs.map(normalizeAuditDoc);
  } catch (err: any) {
    const code = err?.code || "";
    const msg = String(err?.message || "");
    const needsIndexFallback =
      filterByStation &&
      (code === "failed-precondition" ||
        msg.toLowerCase().includes("index") ||
        msg.toLowerCase().includes("requires an index"));

    if (needsIndexFallback) {
      console.info(
        `[correctionAuditFirestore] Composite index (sensorId + timestamp) belum aktif. Menggunakan fallback query in-memory untuk '${targetSensorId}'.`
      );
      const fallbackSnap = await getDocs(
        query(colRef, orderBy("timestamp", "desc"), fsLimit(Math.max(limitCount * 3, 250)))
      );
      return fallbackSnap.docs
        .map(normalizeAuditDoc)
        .filter((item) => item.sensorId === targetSensorId)
        .slice(0, limitCount);
    }

    throw err;
  }
}

/**
 * Menulis catatan tinjauan ulang (reviewNote, reviewedAt, reviewedBy) tanpa mengubah bukti inti audit.
 */
export async function updateSensorCorrectionReviewNote(
  logId: string,
  payload: { reviewNote: string; reviewedBy: string }
): Promise<{ reviewNote: string; reviewedAt: string; reviewedBy: string }> {
  if (!logId || !logId.trim()) {
    throw new Error("ID dokumen audit tidak valid.");
  }
  const cleanNote = payload.reviewNote.trim();
  const cleanReviewer = payload.reviewedBy.trim() || "Admin Operator";
  const reviewedAt = new Date().toISOString();

  const docRef = doc(db, CORRECTION_AUDIT_COLLECTION, logId);
  const updateBody = sanitizeForFirestore({
    reviewNote: cleanNote,
    reviewedAt,
    reviewedBy: cleanReviewer,
  });

  await updateDoc(docRef, updateBody);
  return {
    reviewNote: cleanNote,
    reviewedAt,
    reviewedBy: cleanReviewer,
  };
}
