// components/prakirawan/telegramClient.ts
// Client-side fetch helpers for /api/telegram/** (never imports server modules or secrets).

"use client";

import type { User } from "firebase/auth";
import type {
  TelegramDailyReportConfig,
  TelegramDailyReportConfigResponse,
  TelegramDailyReportRunRequest,
  TelegramDailyReportRunResponse,
  TelegramErrorResponse,
  TelegramStatusResponse,
  TelegramTestRequest,
  TelegramTestSuccessResponse,
} from "@/lib/telegramTypes";

export class TelegramApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly telegramErrorCode?: number;

  constructor(
    message: string,
    status: number,
    code?: string,
    telegramErrorCode?: number
  ) {
    super(message);
    this.name = "TelegramApiError";
    this.status = status;
    this.code = code;
    this.telegramErrorCode = telegramErrorCode;
  }
}

async function buildAuthHeaders(user: User, hasJsonBody = false): Promise<HeadersInit> {
  const token = await user.getIdToken();
  return {
    Authorization: `Bearer ${token}`,
    ...(hasJsonBody ? { "Content-Type": "application/json" } : {}),
  };
}

async function parseResponse<T>(res: Response): Promise<T> {
  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  if (!res.ok) {
    const err = (payload || {}) as Partial<TelegramErrorResponse>;
    throw new TelegramApiError(
      err.error || `Permintaan gagal (HTTP ${res.status}).`,
      res.status,
      err.code,
      err.telegramErrorCode
    );
  }

  return payload as T;
}

export async function fetchTelegramStatus(
  user: User,
  verify = false
): Promise<TelegramStatusResponse> {
  const query = verify ? "?verify=1" : "";
  const res = await fetch(`/api/telegram/status${query}`, {
    method: "GET",
    headers: await buildAuthHeaders(user),
    cache: "no-store",
  });
  return parseResponse<TelegramStatusResponse>(res);
}

export async function sendTelegramTestMessage(
  user: User,
  payload: TelegramTestRequest
): Promise<TelegramTestSuccessResponse> {
  const res = await fetch("/api/telegram/test", {
    method: "POST",
    headers: await buildAuthHeaders(user, true),
    body: JSON.stringify(payload),
  });
  return parseResponse<TelegramTestSuccessResponse>(res);
}

export async function fetchDailyReportConfig(
  user: User
): Promise<TelegramDailyReportConfigResponse> {
  const res = await fetch("/api/telegram/daily-report/config", {
    method: "GET",
    headers: await buildAuthHeaders(user),
    cache: "no-store",
  });
  return parseResponse<TelegramDailyReportConfigResponse>(res);
}

export async function saveDailyReportConfig(
  user: User,
  payload: Partial<Omit<TelegramDailyReportConfig, "targetThreadId">> & {
    targetThreadId?: number | string | null;
  }
): Promise<TelegramDailyReportConfigResponse> {
  const res = await fetch("/api/telegram/daily-report/config", {
    method: "PUT",
    headers: await buildAuthHeaders(user, true),
    body: JSON.stringify(payload),
  });
  return parseResponse<TelegramDailyReportConfigResponse>(res);
}

export async function runDailyReport(
  user: User,
  payload: TelegramDailyReportRunRequest
): Promise<TelegramDailyReportRunResponse> {
  const res = await fetch("/api/telegram/daily-report", {
    method: "POST",
    headers: await buildAuthHeaders(user, true),
    body: JSON.stringify(payload),
  });
  return parseResponse<TelegramDailyReportRunResponse>(res);
}
