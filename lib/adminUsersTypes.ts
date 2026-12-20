// lib/adminUsersTypes.ts
// Safe shared types and deterministic date formatting helpers (client & server).

export type UserRole = "Admin" | "User";

export interface AdminUserRecord {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  claimRole: UserRole | null;
  firestoreRole: UserRole | null;
  hasCustomClaim: boolean;
  claimSynced: boolean;
  disabled: boolean;
  emailVerified: boolean;
  providers: string[];
  createdAt: string | null;
  lastSignInAt: string | null;
  hasFirestoreDoc: boolean;
}

export interface AdminUsersSummary {
  total: number;
  adminCount: number;
  activeCount: number;
  disabledCount: number;
  unsyncedClaimCount: number;
}

export interface AdminUsersListResponse {
  ok: true;
  users: AdminUserRecord[];
  summary: AdminUsersSummary;
}

export interface CreateAdminUserPayload {
  email: string;
  password: string;
  displayName?: string;
  role: UserRole;
}

export interface UpdateAdminUserPayload {
  displayName?: string;
  email?: string;
  password?: string;
  disabled?: boolean;
  role?: UserRole;
  syncClaimOnly?: boolean;
}

export interface AdminUsersErrorResponse {
  ok: false;
  error: string;
  code?: string;
  missingEnvVars?: string[];
}

export interface DualFormattedTimestamp {
  wib: string;
  utc: string;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatDateUtcParts(date: Date): string {
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())} ${pad2(
    date.getUTCHours()
  )}:${pad2(date.getUTCMinutes())} UTC`;
}

function formatDateWibParts(date: Date): string {
  const wib = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  return `${wib.getUTCFullYear()}-${pad2(wib.getUTCMonth() + 1)}-${pad2(wib.getUTCDate())} ${pad2(
    wib.getUTCHours()
  )}:${pad2(wib.getUTCMinutes())} WIB`;
}

/**
 * Deterministically formats an ISO/epoch timestamp into both WIB and UTC strings
 * without relying on browser locale/timezone (prevents React hydration mismatch).
 */
export function formatAuthTimestampDual(
  value: string | number | null | undefined
): DualFormattedTimestamp | null {
  if (value === null || value === undefined || value === "") return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return {
    wib: formatDateWibParts(date),
    utc: formatDateUtcParts(date),
  };
}
