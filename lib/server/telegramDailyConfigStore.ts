// lib/server/telegramDailyConfigStore.ts
// Server-only Firestore storage for automated 07:05 WIB Telegram daily weather report config & idempotency guard.

import { getAdminFirestore } from "@/lib/firebaseAdmin";
import { filterPhysicalDevices, isReanalysisNode } from "@/lib/nodeRole";
import { parsePositiveInt } from "@/lib/server/telegramBot";
import type {
  TelegramDailyReportConfig,
  TelegramDailyReportStatus,
  TelegramDailyStationOption,
  TelegramObservationMode,
} from "@/lib/telegramTypes";

const COLLECTION_NAME = "private_telegram_config";
const DOC_ID = "daily_report";

export const DEFAULT_DAILY_REPORT_CONFIG: TelegramDailyReportConfig = {
  enabled: true,
  sensorId: "id-05",
  observationMode: "utc",
  includeForecast: true,
  forecastAdm4: "33.05.05.2009",
  useCalibration: true,
  targetChatId: "",
  targetThreadId: null,
  updatedAt: null,
  updatedBy: null,
};

export const DEFAULT_DAILY_REPORT_STATUS: TelegramDailyReportStatus = {
  lastSentDateWib: null,
  lastReportDate: null,
  lastRunAt: null,
  lastStatus: null,
  lastMessageId: null,
  lastSensorId: null,
  lastError: null,
};

function assertServerSide(): void {
  if (typeof window !== "undefined") {
    throw new Error("lib/server/telegramDailyConfigStore hanya boleh dijalankan di server.");
  }
}

function normalizeObservationMode(raw: unknown): TelegramObservationMode {
  return raw === "calendar" ? "calendar" : "utc";
}

export interface DailyReportStoredState {
  config: TelegramDailyReportConfig;
  status: TelegramDailyReportStatus;
}

export async function getDailyReportState(): Promise<DailyReportStoredState> {
  assertServerSide();
  const db = getAdminFirestore();
  const snap = await db.collection(COLLECTION_NAME).doc(DOC_ID).get();

  if (!snap.exists) {
    return {
      config: { ...DEFAULT_DAILY_REPORT_CONFIG },
      status: { ...DEFAULT_DAILY_REPORT_STATUS },
    };
  }

  const data = (snap.data() || {}) as Record<string, unknown>;
  const rawConfig = (data.config || {}) as Record<string, unknown>;
  const rawStatus = (data.status || {}) as Record<string, unknown>;

  const rawSensorId =
    typeof rawConfig.sensorId === "string" && rawConfig.sensorId.trim()
      ? rawConfig.sensorId.trim()
      : DEFAULT_DAILY_REPORT_CONFIG.sensorId;

  const safeSensorId = isReanalysisNode(rawSensorId)
    ? DEFAULT_DAILY_REPORT_CONFIG.sensorId
    : rawSensorId;

  const config: TelegramDailyReportConfig = {
    enabled:
      typeof rawConfig.enabled === "boolean"
        ? rawConfig.enabled
        : DEFAULT_DAILY_REPORT_CONFIG.enabled,
    sensorId: safeSensorId,
    observationMode: normalizeObservationMode(rawConfig.observationMode),
    includeForecast:
      typeof rawConfig.includeForecast === "boolean"
        ? rawConfig.includeForecast
        : DEFAULT_DAILY_REPORT_CONFIG.includeForecast,
    forecastAdm4:
      typeof rawConfig.forecastAdm4 === "string" && rawConfig.forecastAdm4.trim()
        ? rawConfig.forecastAdm4.trim()
        : DEFAULT_DAILY_REPORT_CONFIG.forecastAdm4,
    useCalibration:
      typeof rawConfig.useCalibration === "boolean"
        ? rawConfig.useCalibration
        : DEFAULT_DAILY_REPORT_CONFIG.useCalibration,
    targetChatId:
      typeof rawConfig.targetChatId === "string" ? rawConfig.targetChatId.trim() : "",
    targetThreadId: parsePositiveInt(rawConfig.targetThreadId),
    updatedAt: typeof rawConfig.updatedAt === "string" ? rawConfig.updatedAt : null,
    updatedBy: typeof rawConfig.updatedBy === "string" ? rawConfig.updatedBy : null,
  };

  const validStatus =
    rawStatus.lastStatus === "sent" ||
    rawStatus.lastStatus === "skipped" ||
    rawStatus.lastStatus === "failed"
      ? rawStatus.lastStatus
      : null;

  const status: TelegramDailyReportStatus = {
    lastSentDateWib:
      typeof rawStatus.lastSentDateWib === "string" ? rawStatus.lastSentDateWib : null,
    lastReportDate:
      typeof rawStatus.lastReportDate === "string" ? rawStatus.lastReportDate : null,
    lastRunAt: typeof rawStatus.lastRunAt === "string" ? rawStatus.lastRunAt : null,
    lastStatus: validStatus,
    lastMessageId:
      typeof rawStatus.lastMessageId === "number" && Number.isFinite(rawStatus.lastMessageId)
        ? rawStatus.lastMessageId
        : null,
    lastSensorId:
      typeof rawStatus.lastSensorId === "string" ? rawStatus.lastSensorId : null,
    lastError: typeof rawStatus.lastError === "string" ? rawStatus.lastError : null,
  };

  return { config, status };
}

export async function saveDailyReportConfig(
  nextConfig: Partial<TelegramDailyReportConfig>,
  updatedBy: string
): Promise<DailyReportStoredState> {
  assertServerSide();
  const current = await getDailyReportState();

  const candidateSensorId =
    typeof nextConfig.sensorId === "string" && nextConfig.sensorId.trim()
      ? nextConfig.sensorId.trim()
      : current.config.sensorId;

  if (isReanalysisNode(candidateSensorId)) {
    throw new Error("Node reanalisis (id-11) tidak dapat dipilih sebagai sumber Laporan Harian AWS.");
  }

  const mergedConfig: TelegramDailyReportConfig = {
    enabled:
      typeof nextConfig.enabled === "boolean" ? nextConfig.enabled : current.config.enabled,
    sensorId: candidateSensorId,
    observationMode: nextConfig.observationMode
      ? normalizeObservationMode(nextConfig.observationMode)
      : current.config.observationMode,
    includeForecast:
      typeof nextConfig.includeForecast === "boolean"
        ? nextConfig.includeForecast
        : current.config.includeForecast,
    forecastAdm4:
      typeof nextConfig.forecastAdm4 === "string" && nextConfig.forecastAdm4.trim()
        ? nextConfig.forecastAdm4.trim()
        : current.config.forecastAdm4,
    useCalibration:
      typeof nextConfig.useCalibration === "boolean"
        ? nextConfig.useCalibration
        : current.config.useCalibration,
    targetChatId:
      typeof nextConfig.targetChatId === "string"
        ? nextConfig.targetChatId.trim()
        : current.config.targetChatId,
    targetThreadId:
      nextConfig.targetThreadId === null
        ? null
        : nextConfig.targetThreadId !== undefined
        ? parsePositiveInt(nextConfig.targetThreadId)
        : current.config.targetThreadId,
    updatedAt: new Date().toISOString(),
    updatedBy: updatedBy || "Admin",
  };

  const db = getAdminFirestore();
  await db
    .collection(COLLECTION_NAME)
    .doc(DOC_ID)
    .set(
      {
        config: mergedConfig,
      },
      { merge: true }
    );

  return {
    config: mergedConfig,
    status: current.status,
  };
}

export async function recordDailyReportRun(
  patch: Partial<TelegramDailyReportStatus>
): Promise<void> {
  assertServerSide();
  const db = getAdminFirestore();
  const cleanPatch: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (v !== undefined) {
      cleanPatch[k] = v;
    }
  }
  await db
    .collection(COLLECTION_NAME)
    .doc(DOC_ID)
    .set(
      {
        status: cleanPatch,
      },
      { merge: true }
    );
}

export async function listPhysicalStationsForTelegram(): Promise<TelegramDailyStationOption[]> {
  assertServerSide();
  const db = getAdminFirestore();
  const snap = await db.collection("devices").get();

  const rawDevices = snap.docs.map((docSnap) => {
    const d = (docSnap.data() || {}) as Record<string, unknown>;
    const token =
      typeof d.authToken === "string" && d.authToken.trim()
        ? d.authToken.trim()
        : docSnap.id;
    return {
      id: token,
      authToken: token,
      nodeType: typeof d.nodeType === "string" ? d.nodeType : undefined,
      hiddenFromDashboard: d.hiddenFromDashboard === true,
      name:
        typeof d.name === "string" && d.name.trim()
          ? d.name.trim()
          : token.toUpperCase(),
      location:
        typeof d.location === "string" && d.location.trim()
          ? d.location.trim()
          : "",
    };
  });

  const physical = filterPhysicalDevices(rawDevices);

  // Deduplicate by canonical sensor ID (authToken) and sort naturally
  const byId = new Map<string, TelegramDailyStationOption>();
  for (const dev of physical) {
    if (!byId.has(dev.id)) {
      byId.set(dev.id, {
        id: dev.id,
        name: dev.name,
        location: dev.location,
      });
    }
  }

  return Array.from(byId.values()).sort((a, b) =>
    a.id.localeCompare(b.id, "id", { numeric: true })
  );
}
