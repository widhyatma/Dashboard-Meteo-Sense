import { NextResponse } from "next/server";
import { z } from "zod";
import {
  CORRECTION_AUDIT_COLLECTION,
  fetchSensorCorrectionLogs,
  generateAuditCode,
  inferActionCategory,
  sanitizeForFirestore,
  type CorrectionActionCategory,
  type LogCorrectionResult,
} from "@/lib/correctionAuditFirestore";
import {
  getAdminFirestore,
  getAdminOAuthAccessToken,
  getAdminRtdbBaseUrl,
  isFirebaseAdminConfigError,
  redactPemSecrets,
} from "@/lib/firebaseAdmin";
import { isReanalysisNode } from "@/lib/nodeRole";
import { requireAdminAuth } from "@/lib/server/requireAdminAuth";
import { invalidateRuntimeCache } from "@/lib/server/vercelCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SENSOR_ID_REGEX = /^[a-zA-Z0-9_-]{2,40}$/;
const STATUS_VALUE_REGEX =
  /^(imputed_[a-z0-9_-]{1,32}|corrected_[a-z0-9_-]{1,32}|IMPUTED|CORRECTED|VALID|SUSPECT)$/i;

const MIN_VALID_EPOCH_SEC = 1577836800; // 2020-01-01T00:00:00Z
const MAX_FUTURE_SKEW_SEC = 300; // +5m clock skew tolerance
const MAX_FIELD_UPDATES_PER_REQUEST = 500;
const MAX_GAP_NODES_PER_REQUEST = 250;
const MAX_RTDB_PATHS_PER_REQUEST = 1500;
const FULL_DIFF_CHUNK_SIZE = 500;

/**
 * Daftar putih (allowlist) field meteorologi & batas fisik atmosfer absolut yang diizinkan
 * untuk penulisan koreksi / imputasi ke Firebase RTDB (mendukung stasiun dataran rendah s/d pegunungan).
 * Field metadata mentah/sistem (mis. rx_ts, ingestedAt, raw_*) otomatis ditolak.
 */
const NUMERIC_FIELD_BOUNDS: Record<string, { min: number; max: number }> = {
  temperature: { min: -20, max: 70 },
  humidity: { min: 0, max: 100 },
  pressure: { min: 450, max: 1100 },
  dew: { min: -30, max: 50 },
  dewpoint: { min: -30, max: 50 },
  rainfall: { min: 0, max: 2000 },
  rainrate: { min: 0, max: 500 },
  soil_temp: { min: -10, max: 80 },
  lux: { min: 0, max: 250000 },
  volt: { min: 0, max: 30 },
  windSpeed: { min: 0, max: 120 },
  wind_speed: { min: 0, max: 120 },
  windDirection: { min: 0, max: 360 },
  wind_dir: { min: 0, max: 360 },
  tips: { min: 0, max: 100000 },
};

function validateEpochSeconds(ts: number): string | null {
  if (!Number.isFinite(ts) || !Number.isInteger(ts)) {
    return `Timestamp harus berupa bilangan bulat detik Unix (${ts}).`;
  }
  const maxAllowed = Math.floor(Date.now() / 1000) + MAX_FUTURE_SKEW_SEC;
  if (ts < MIN_VALID_EPOCH_SEC || ts > maxAllowed) {
    return `Timestamp ${ts} di luar rentang waktu operasional yang valid.`;
  }
  return null;
}

function validateFieldAndValue(
  field: string,
  value: unknown
): { ok: true; sanitized: number | string } | { ok: false; error: string } {
  if (field === "status") {
    if (typeof value !== "string" || !STATUS_VALUE_REGEX.test(value.trim())) {
      return { ok: false, error: `Nilai status tidak valid: ${String(value)}` };
    }
    return { ok: true, sanitized: value.trim() };
  }

  if (field === "qc_flag") {
    if (
      typeof value !== "number" ||
      !Number.isInteger(value) ||
      value < 0 ||
      value > 3
    ) {
      return { ok: false, error: `Nilai qc_flag harus bilangan bulat 0..3 (${String(value)}).` };
    }
    return { ok: true, sanitized: value };
  }

  if (field === "timestamp") {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return { ok: false, error: "Field timestamp harus berupa angka finit." };
    }
    const sec = Math.floor(value);
    const tsErr = validateEpochSeconds(sec);
    if (tsErr) return { ok: false, error: tsErr };
    return { ok: true, sanitized: sec };
  }

  const bounds = NUMERIC_FIELD_BOUNDS[field];
  if (!bounds) {
    return {
      ok: false,
      error: `Field '${field}' tidak diizinkan atau dilindungi dari penulisan langsung.`,
    };
  }

  if (typeof value !== "number" || !Number.isFinite(value)) {
    return {
      ok: false,
      error: `Nilai field '${field}' harus berupa angka finit.`,
    };
  }

  if (value < bounds.min || value > bounds.max) {
    return {
      ok: false,
      error: `Nilai '${field}' (${value}) di luar batas fisika yang diizinkan [${bounds.min}, ${bounds.max}].`,
    };
  }

  return { ok: true, sanitized: value };
}

const auditLogInputSchema = z
  .object({
    timestamp: z.number().int().positive().optional(),
    actionCategory: z
      .enum(["batch_correction", "gap_imputation", "solar_qc", "anomaly_fix"])
      .optional(),
    field: z.string().trim().min(1).max(60),
    affectedFields: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
    fieldCounts: z.record(z.string(), z.number().finite().nonnegative()).optional(),
    method: z.string().trim().min(1).max(100),
    parameters: z.record(z.string(), z.unknown()).optional(),
    range: z.object({
      start: z.number().finite(),
      end: z.number().finite(),
      startDateFormatted: z.string().max(80).optional(),
      endDateFormatted: z.string().max(80).optional(),
    }),
    pointCount: z.number().int().nonnegative(),
    totalCheckedCount: z.number().int().nonnegative().optional(),
    statsSummary: z.record(z.string(), z.unknown()).optional(),
    sampleDiffs: z.array(z.record(z.string(), z.unknown())).max(25).optional(),
    fullDiffs: z
      .array(
        z.object({
          ts: z.number().finite(),
          f: z.string().trim().min(1).max(40),
          raw: z.number().finite().nullable(),
          clean: z.number().finite().nullable(),
        })
      )
      .max(15000)
      .optional(),
    notes: z.string().max(2000).optional(),
  })
  .optional();

const baseRequestFields = {
  sensorId: z.string().trim().regex(SENSOR_ID_REGEX, "Format sensorId tidak valid."),
  invalidateCache: z.boolean().optional(),
  auditLog: auditLogInputSchema,
};

const batchRequestSchema = z.discriminatedUnion("mode", [
  z.object({
    ...baseRequestFields,
    mode: z.literal("field_updates"),
    updates: z
      .array(
        z.object({
          timestampInSeconds: z.number().int(),
          field: z.string().trim().min(1).max(40),
          newValue: z.union([z.number().finite(), z.string().max(64)]),
        })
      )
      .min(1)
      .max(MAX_FIELD_UPDATES_PER_REQUEST),
    recordFlags: z
      .array(
        z.object({
          timestampInSeconds: z.number().int(),
          status: z.string().trim().min(1).max(64),
          qc_flag: z.number().int().min(0).max(3),
        })
      )
      .max(MAX_FIELD_UPDATES_PER_REQUEST)
      .optional(),
  }),
  z.object({
    ...baseRequestFields,
    mode: z.literal("gap_nodes"),
    nodes: z
      .array(
        z.object({
          timestampInSeconds: z.number().int(),
          fields: z.record(z.string(), z.union([z.number().finite(), z.string().max(64), z.boolean()])),
        })
      )
      .min(1)
      .max(MAX_GAP_NODES_PER_REQUEST),
  }),
  z.object({
    ...baseRequestFields,
    mode: z.literal("edit_record"),
    timestampInSeconds: z.number().int(),
    fields: z.record(z.string(), z.union([z.number().finite(), z.string().max(64)])),
  }),
  z.object({
    ...baseRequestFields,
    mode: z.literal("delete_record"),
    timestampInSeconds: z.number().int(),
  }),
  z.object({
    ...baseRequestFields,
    mode: z.literal("delete_all"),
    confirmDeleteAll: z.literal(true),
  }),
]);

async function patchRtdbMultiPath(updates: Record<string, number | string>): Promise<void> {
  const baseUrl = getAdminRtdbBaseUrl();
  const accessToken = await getAdminOAuthAccessToken();
  const url = `${baseUrl}/.json?print=silent`;

  const res = await fetch(url, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(updates),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(
      `RTDB multi-path PATCH gagal (HTTP ${res.status}): ${redactPemSecrets(errText).slice(0, 200)}`
    );
  }
}

async function deleteRtdbPath(relativePath: string): Promise<void> {
  const baseUrl = getAdminRtdbBaseUrl();
  const accessToken = await getAdminOAuthAccessToken();
  const cleanPath = relativePath.replace(/^\/+|\/+$/g, "");
  const url = `${baseUrl}/${cleanPath}.json?print=silent`;

  const res = await fetch(url, {
    method: "DELETE",
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(
      `RTDB DELETE gagal (HTTP ${res.status}): ${redactPemSecrets(errText).slice(0, 200)}`
    );
  }
}

async function writeServerAuditLog(
  sensorId: string,
  admin: { uid: string; email: string },
  auditInput: NonNullable<z.infer<typeof auditLogInputSchema>>
): Promise<LogCorrectionResult> {
  const ts =
    typeof auditInput.timestamp === "number" && Number.isFinite(auditInput.timestamp) && auditInput.timestamp > 0
      ? Math.floor(auditInput.timestamp)
      : Date.now();
  const auditCode = generateAuditCode(ts, "AUD");
  const affectedFields =
    Array.isArray(auditInput.affectedFields) && auditInput.affectedFields.length > 0
      ? Array.from(new Set(auditInput.affectedFields.filter(Boolean)))
      : [auditInput.field];
  const actionCategory: CorrectionActionCategory =
    auditInput.actionCategory ||
    inferActionCategory(auditInput.method, auditInput.field, auditInput.parameters || {});

  // Identitas pelaku diambil mutlak dari token Admin terverifikasi di server (tidak percaya body client)
  const verifiedActor = admin.email || admin.uid;
  const fullDiffs = Array.isArray(auditInput.fullDiffs) ? auditInput.fullDiffs : [];

  const payload = sanitizeForFirestore({
    auditCode,
    timestamp: ts,
    sensorId,
    actionCategory,
    field: auditInput.field,
    affectedFields,
    fieldCounts: auditInput.fieldCounts,
    method: auditInput.method,
    parameters: auditInput.parameters || {},
    range: auditInput.range,
    pointCount: auditInput.pointCount,
    totalCheckedCount: auditInput.totalCheckedCount,
    statsSummary: auditInput.statsSummary,
    sampleDiffs: Array.isArray(auditInput.sampleDiffs) ? auditInput.sampleDiffs.slice(0, 25) : undefined,
    hasFullDiffBackup: fullDiffs.length > 0 ? true : undefined,
    fullDiffCount: fullDiffs.length > 0 ? fullDiffs.length : undefined,
    notes: auditInput.notes?.trim() || undefined,
    appliedBy: verifiedActor,
    appliedByUid: admin.uid,
    appliedAt: new Date(ts).toISOString(),
  });

  const adminDb = getAdminFirestore();
  const docRef = await adminDb.collection(CORRECTION_AUDIT_COLLECTION).add(payload);

  // Simpan cadangan penuh nilai asli pra-koreksi ke subkoleksi terpartisi (non-destruktif & aman < 1 MiB)
  if (fullDiffs.length > 0) {
    const batch = adminDb.batch();
    let chunkIndex = 0;
    for (let i = 0; i < fullDiffs.length; i += FULL_DIFF_CHUNK_SIZE) {
      const slice = fullDiffs.slice(i, i + FULL_DIFF_CHUNK_SIZE);
      const chunkDoc = docRef.collection("diff_chunks").doc(String(chunkIndex));
      batch.set(
        chunkDoc,
        sanitizeForFirestore({
          chunkIndex,
          count: slice.length,
          createdAt: ts,
          items: slice,
        })
      );
      chunkIndex++;
    }
    await batch.commit();
  }

  return {
    id: docRef.id,
    auditCode,
    timestamp: ts,
  };
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const rawSensorId = (searchParams.get("sensorId") || "").trim();
  const limitRaw = Number.parseInt(searchParams.get("limit") || "100", 10);
  const limitCount = Number.isFinite(limitRaw) ? Math.min(500, Math.max(1, limitRaw)) : 100;

  try {
    // Opsi B: allow read: if true pada correction_audit_logs, dibaca langsung lewat Web SDK db
    const logs = await fetchSensorCorrectionLogs({
      sensorId: rawSensorId || "all",
      limitCount,
    });

    return NextResponse.json({
      source: "firestore",
      collection: CORRECTION_AUDIT_COLLECTION,
      logs,
    });
  } catch (error: any) {
    console.error("Error in GET /api/sensors/batch-correct:", error);
    return NextResponse.json(
      { error: error?.message || "Gagal mengambil log audit dari Firestore." },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const authResult = await requireAdminAuth(request, {
    forbiddenMessage: "Hanya Admin yang diizinkan memodifikasi data sensor di Firebase RTDB.",
  });
  if (!authResult.ok) {
    return authResult.response;
  }

  try {
    const rawBody = await request.json().catch(() => null);
    if (!rawBody || typeof rawBody !== "object") {
      return NextResponse.json(
        { ok: false, error: "Payload JSON tidak valid." },
        { status: 400 }
      );
    }

    const parsed = batchRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: "Validasi payload koreksi batch gagal.",
          issues: parsed.error.issues.slice(0, 10).map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        },
        { status: 400 }
      );
    }

    const body = parsed.data;
    const { sensorId } = body;

    // Blokir keras modifikasi terhadap node reanalisis terproteksi (id-11)
    if (isReanalysisNode(sensorId)) {
      return NextResponse.json(
        {
          ok: false,
          error: `Node terproteksi '${sensorId}' (reanalisis) tidak boleh dimodifikasi.`,
          code: "protected_node",
        },
        { status: 403 }
      );
    }

    let updatedCount = 0;

    if (body.mode === "field_updates") {
      const multiUpdates: Record<string, number | string> = {};
      const touchedTimestamps = new Set<number>();
      const explicitStatusTimestamps = new Set<number>();

      for (const item of body.updates) {
        const tsErr = validateEpochSeconds(item.timestampInSeconds);
        if (tsErr) {
          return NextResponse.json({ ok: false, error: tsErr }, { status: 400 });
        }
        const fieldCheck = validateFieldAndValue(item.field, item.newValue);
        if (!fieldCheck.ok) {
          return NextResponse.json({ ok: false, error: fieldCheck.error }, { status: 400 });
        }
        multiUpdates[
          `auto_weather_stat/${sensorId}/data/${item.timestampInSeconds}/${item.field}`
        ] = fieldCheck.sanitized;
        touchedTimestamps.add(item.timestampInSeconds);
        if (item.field === "status") {
          explicitStatusTimestamps.add(item.timestampInSeconds);
        }
      }

      if (Array.isArray(body.recordFlags)) {
        for (const rf of body.recordFlags) {
          const tsErr = validateEpochSeconds(rf.timestampInSeconds);
          if (tsErr) {
            return NextResponse.json({ ok: false, error: tsErr }, { status: 400 });
          }
          const stCheck = validateFieldAndValue("status", rf.status);
          if (!stCheck.ok) {
            return NextResponse.json({ ok: false, error: stCheck.error }, { status: 400 });
          }
          const qfCheck = validateFieldAndValue("qc_flag", rf.qc_flag);
          if (!qfCheck.ok) {
            return NextResponse.json({ ok: false, error: qfCheck.error }, { status: 400 });
          }
          multiUpdates[
            `auto_weather_stat/${sensorId}/data/${rf.timestampInSeconds}/status`
          ] = stCheck.sanitized;
          multiUpdates[
            `auto_weather_stat/${sensorId}/data/${rf.timestampInSeconds}/qc_flag`
          ] = qfCheck.sanitized;
          explicitStatusTimestamps.add(rf.timestampInSeconds);
        }
      }

      // Jaminan pelabelan mutu non-destruktif: setiap record yang dikoreksi wajib bertanda status
      for (const tsSec of touchedTimestamps) {
        if (!explicitStatusTimestamps.has(tsSec)) {
          multiUpdates[`auto_weather_stat/${sensorId}/data/${tsSec}/status`] =
            "corrected_point";
        }
      }

      const pathCount = Object.keys(multiUpdates).length;
      if (pathCount > MAX_RTDB_PATHS_PER_REQUEST) {
        return NextResponse.json(
          {
            ok: false,
            error: `Jumlah path (${pathCount}) melebihi batas maksimal ${MAX_RTDB_PATHS_PER_REQUEST} per request.`,
          },
          { status: 400 }
        );
      }

      if (pathCount > 0) {
        await patchRtdbMultiPath(multiUpdates);
      }
      updatedCount = body.updates.length;
    } else if (body.mode === "gap_nodes") {
      const multiUpdates: Record<string, number | string> = {};
      for (const node of body.nodes) {
        const tsErr = validateEpochSeconds(node.timestampInSeconds);
        if (tsErr) {
          return NextResponse.json({ ok: false, error: tsErr }, { status: 400 });
        }
        const entries = Object.entries(node.fields);
        if (entries.length === 0) continue;
        for (const [field, val] of entries) {
          const fieldCheck = validateFieldAndValue(field, val);
          if (!fieldCheck.ok) {
            return NextResponse.json({ ok: false, error: fieldCheck.error }, { status: 400 });
          }
          multiUpdates[
            `auto_weather_stat/${sensorId}/data/${node.timestampInSeconds}/${field}`
          ] = fieldCheck.sanitized;
        }
      }

      const pathCount = Object.keys(multiUpdates).length;
      if (pathCount > MAX_RTDB_PATHS_PER_REQUEST) {
        return NextResponse.json(
          {
            ok: false,
            error: `Jumlah path imputasi (${pathCount}) melebihi batas maksimal ${MAX_RTDB_PATHS_PER_REQUEST} per request.`,
          },
          { status: 400 }
        );
      }

      if (pathCount > 0) {
        await patchRtdbMultiPath(multiUpdates);
      }
      updatedCount = body.nodes.length;
    } else if (body.mode === "edit_record") {
      const tsErr = validateEpochSeconds(body.timestampInSeconds);
      if (tsErr) {
        return NextResponse.json({ ok: false, error: tsErr }, { status: 400 });
      }
      const multiUpdates: Record<string, number | string> = {};
      const entries = Object.entries(body.fields);
      if (entries.length === 0) {
        return NextResponse.json(
          { ok: false, error: "Minimal satu field wajib diisi untuk edit record." },
          { status: 400 }
        );
      }
      for (const [field, val] of entries) {
        const fieldCheck = validateFieldAndValue(field, val);
        if (!fieldCheck.ok) {
          return NextResponse.json({ ok: false, error: fieldCheck.error }, { status: 400 });
        }
        multiUpdates[
          `auto_weather_stat/${sensorId}/data/${body.timestampInSeconds}/${field}`
        ] = fieldCheck.sanitized;
      }
      await patchRtdbMultiPath(multiUpdates);
      updatedCount = 1;
    } else if (body.mode === "delete_record") {
      const tsErr = validateEpochSeconds(body.timestampInSeconds);
      if (tsErr) {
        return NextResponse.json({ ok: false, error: tsErr }, { status: 400 });
      }
      await deleteRtdbPath(`auto_weather_stat/${sensorId}/data/${body.timestampInSeconds}`);
      updatedCount = 1;
    } else if (body.mode === "delete_all") {
      await deleteRtdbPath(`auto_weather_stat/${sensorId}/data`);
      updatedCount = 1;
    }

    // Catat log audit terkoordinasi di sisi server setelah RTDB berhasil ditulis
    let auditResult: LogCorrectionResult | null = null;
    let auditError: string | null = null;
    if (body.auditLog) {
      try {
        auditResult = await writeServerAuditLog(sensorId, authResult.admin, body.auditLog);
      } catch (err) {
        auditError =
          err instanceof Error
            ? redactPemSecrets(err.message)
            : "Gagal menulis log audit di server.";
        console.error("[POST /api/sensors/batch-correct] Audit log write error:", auditError);
      }
    }

    // Invalidasi cache sensor terkait langsung di server
    let cacheInvalidated = false;
    if (body.invalidateCache !== false) {
      try {
        await invalidateRuntimeCache(
          [
            `sensor:${sensorId}`,
            "sensors-latest",
            "sensors-range",
            "sensors-metadata",
            "climatology",
            "analysis-daily",
            "analysis-weekly",
          ],
          `sensors:range:${sensorId}:`
        );
        cacheInvalidated = true;
      } catch (cacheErr) {
        console.warn("[POST /api/sensors/batch-correct] Cache invalidation warning:", cacheErr);
      }
    }

    return NextResponse.json({
      ok: true,
      mode: body.mode,
      sensorId,
      updatedCount,
      cacheInvalidated,
      auditResult,
      ...(auditError ? { auditError } : {}),
    });
  } catch (error: unknown) {
    if (isFirebaseAdminConfigError(error)) {
      return NextResponse.json(
        {
          ok: false,
          error: error.message,
          code: error.code,
          missingEnvVars: error.missingEnvVars,
        },
        { status: 503 }
      );
    }

    const message =
      error instanceof Error
        ? redactPemSecrets(error.message)
        : "Gagal menerapkan pembaruan batch sensor di server.";
    console.error("[POST /api/sensors/batch-correct] Error:", message);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
