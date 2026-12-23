// lib/telegramTypes.ts
// Client-safe TypeScript contracts for Telegram Bot status, test messaging, daily report config, and error handling.
// Never import Node.js built-ins or server secrets here.

export type TelegramParseMode = "plain" | "HTML";

export type TelegramObservationMode = "utc" | "calendar";

export interface TelegramConfigPresence {
  botToken: boolean;
  chatId: boolean;
  threadId: boolean;
  webhookSecret: boolean;
  cronSecret?: boolean;
}

export interface TelegramBotVerification {
  verified: boolean;
  botUsername: string | null;
  botName: string | null;
  webhookUrl: string | null;
  pendingUpdateCount: number | null;
  lastErrorMessage: string | null;
  error: string | null;
  checkedAt: string;
}

export interface TelegramStatusResponse {
  ok: true;
  configured: TelegramConfigPresence;
  verification?: TelegramBotVerification;
}

export interface TelegramTestRequest {
  message: string;
  parseMode?: TelegramParseMode;
  chatId?: string;
  messageThreadId?: number | string | null;
}

export interface TelegramTestSuccessResponse {
  ok: true;
  messageId: number;
  chatIdUsed: string;
  messageThreadIdUsed: number | null;
  sentAt: string;
}

export interface TelegramErrorResponse {
  ok: false;
  error: string;
  code?: string;
  telegramErrorCode?: number;
  missingEnvVars?: string[];
}

// --- Daily Automated Weather Report (07:05 WIB via cron-job.org) ---

export interface TelegramDailyReportConfig {
  enabled: boolean;
  sensorId: string;
  observationMode: TelegramObservationMode;
  includeForecast: boolean;
  forecastAdm4: string;
  useCalibration: boolean;
  targetChatId: string;
  targetThreadId: number | null;
  updatedAt?: string | null;
  updatedBy?: string | null;
}

export interface TelegramDailyReportStatus {
  lastSentDateWib: string | null;
  lastReportDate: string | null;
  lastRunAt: string | null;
  lastStatus: "sent" | "skipped" | "failed" | null;
  lastMessageId: number | null;
  lastSensorId: string | null;
  lastError: string | null;
}

export interface TelegramDailyStationOption {
  id: string;
  name: string;
  location: string;
}

export interface TelegramDailyReportConfigResponse {
  ok: true;
  config: TelegramDailyReportConfig;
  status: TelegramDailyReportStatus;
  cronSecretConfigured: boolean;
  stations: TelegramDailyStationOption[];
}

export interface TelegramDailyReportRunRequest {
  dryRun?: boolean;
  force?: boolean;
  date?: string; // YYYY-MM-DD optional override for manual test/preview
  sensorId?: string;
  observationMode?: TelegramObservationMode;
  includeForecast?: boolean;
  useCalibration?: boolean;
  targetChatId?: string;
  targetThreadId?: number | string | null;
}

export interface TelegramDailyReportStatsSummary {
  sampleCount: number;
  temperatureAvg: number | null;
  temperatureMin: number | null;
  temperatureMax: number | null;
  humidityAvg: number | null;
  humidityMin: number | null;
  humidityMax: number | null;
  pressureAvg: number | null;
  pressureMin: number | null;
  pressureMax: number | null;
  rainfallTot: number;
  rainfallCategory: string;
}

export interface TelegramDailyReportRunResponse {
  ok: true;
  dryRun: boolean;
  skipped?: boolean;
  reason?: string;
  reportDate: string;
  sensorId: string;
  sensorName: string;
  observationMode: TelegramObservationMode;
  caption?: string;
  imageDataUrl?: string;
  imageByteLength?: number;
  stats?: TelegramDailyReportStatsSummary | null;
  messageId?: number | null;
  chatIdUsed?: string | null;
  messageThreadIdUsed?: number | null;
  sentAt?: string | null;
}
