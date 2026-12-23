// lib/telegramTypes.ts
// Client-safe TypeScript contracts for Telegram Bot status, test messaging, and error handling.
// Never import Node.js built-ins or server secrets here.

export type TelegramParseMode = "plain" | "HTML";

export interface TelegramConfigPresence {
  botToken: boolean;
  chatId: boolean;
  threadId: boolean;
  webhookSecret: boolean;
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
