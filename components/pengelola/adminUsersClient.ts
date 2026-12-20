// components/pengelola/adminUsersClient.ts
// Client-side fetch helpers for /api/admin/users/** (never imports firebase-admin).

"use client";

import type { User } from "firebase/auth";
import type {
  AdminUserRecord,
  AdminUsersErrorResponse,
  AdminUsersListResponse,
  CreateAdminUserPayload,
  UpdateAdminUserPayload,
} from "@/lib/adminUsersTypes";

export class AdminUsersApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly missingEnvVars?: string[];

  constructor(
    message: string,
    status: number,
    code?: string,
    missingEnvVars?: string[]
  ) {
    super(message);
    this.name = "AdminUsersApiError";
    this.status = status;
    this.code = code;
    this.missingEnvVars = missingEnvVars;
  }
}

async function buildAuthHeaders(user: User, hasBody = false): Promise<HeadersInit> {
  const token = await user.getIdToken();
  return {
    Authorization: `Bearer ${token}`,
    ...(hasBody ? { "Content-Type": "application/json" } : {}),
  };
}

async function parseApiResponse<T>(res: Response): Promise<T> {
  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  if (!res.ok) {
    const errPayload = (payload || {}) as Partial<AdminUsersErrorResponse>;
    throw new AdminUsersApiError(
      errPayload.error || `Permintaan gagal (HTTP ${res.status}).`,
      res.status,
      errPayload.code,
      Array.isArray(errPayload.missingEnvVars) ? errPayload.missingEnvVars : undefined
    );
  }

  return payload as T;
}

export async function fetchAdminUsers(user: User): Promise<AdminUsersListResponse> {
  const res = await fetch("/api/admin/users", {
    method: "GET",
    headers: await buildAuthHeaders(user),
    cache: "no-store",
  });
  return parseApiResponse<AdminUsersListResponse>(res);
}

export async function createAdminUserRequest(
  user: User,
  payload: CreateAdminUserPayload
): Promise<{ ok: true; user: AdminUserRecord }> {
  const res = await fetch("/api/admin/users", {
    method: "POST",
    headers: await buildAuthHeaders(user, true),
    body: JSON.stringify(payload),
  });
  return parseApiResponse<{ ok: true; user: AdminUserRecord }>(res);
}

export async function updateAdminUserRequest(
  user: User,
  uid: string,
  payload: UpdateAdminUserPayload
): Promise<{ ok: true; user: AdminUserRecord; revokedSessions?: boolean }> {
  const res = await fetch(`/api/admin/users/${encodeURIComponent(uid)}`, {
    method: "PATCH",
    headers: await buildAuthHeaders(user, true),
    body: JSON.stringify(payload),
  });
  return parseApiResponse<{ ok: true; user: AdminUserRecord; revokedSessions?: boolean }>(res);
}

export async function deleteAdminUserRequest(
  user: User,
  uid: string
): Promise<{ ok: true; deletedUid: string }> {
  const res = await fetch(`/api/admin/users/${encodeURIComponent(uid)}`, {
    method: "DELETE",
    headers: await buildAuthHeaders(user),
  });
  return parseApiResponse<{ ok: true; deletedUid: string }>(res);
}

export function generateSecurePassword(length = 12): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnopqrstuvwxyz";
  const digits = "23456789";
  const symbols = "!@#$%&*_-";
  const all = upper + lower + digits + symbols;

  const bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);

  const chars = [
    upper[bytes[0] % upper.length],
    lower[bytes[1] % lower.length],
    digits[bytes[2] % digits.length],
    symbols[bytes[3] % symbols.length],
  ];

  for (let i = 4; i < length; i++) {
    chars.push(all[bytes[i] % all.length]);
  }

  // Shuffle deterministically with remaining random values
  for (let i = chars.length - 1; i > 0; i--) {
    const j = bytes[i] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}
