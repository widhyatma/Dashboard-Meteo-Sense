// lib/server/adminUsersMapper.ts
// Server-only helpers for normalizing Firebase Auth UserRecord + Firestore users/{uid}.

import type { UserRecord } from "firebase-admin/auth";
import type { AdminUserRecord, AdminUsersSummary, UserRole } from "@/lib/adminUsersTypes";

export function normalizeRole(raw: unknown): UserRole | null {
  if (raw === "Admin" || raw === "User") return raw;
  return null;
}

export function normalizeTimestampToIso(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof (raw as { toDate?: unknown }).toDate === "function") {
    const d = (raw as { toDate: () => Date }).toDate();
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : raw.toISOString();
  }
  if (typeof raw === "number" && Number.isFinite(raw)) {
    const d = new Date(raw < 1e12 ? raw * 1000 : raw);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof raw === "object") {
    const obj = raw as { seconds?: unknown; _seconds?: unknown };
    const sec =
      typeof obj.seconds === "number"
        ? obj.seconds
        : typeof obj._seconds === "number"
        ? obj._seconds
        : null;
    if (sec !== null && Number.isFinite(sec)) {
      const d = new Date(sec * 1000);
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    }
  }
  if (typeof raw === "string") {
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  return null;
}

export function mapAuthAndFirestoreUser(
  userRecord: UserRecord,
  fsData?: Record<string, unknown> | null
): AdminUserRecord {
  const claimRole = normalizeRole(userRecord.customClaims?.role);
  const firestoreRole = normalizeRole(fsData?.role);
  const role: UserRole = claimRole || firestoreRole || "User";
  const hasCustomClaim = claimRole !== null;
  const claimSynced = hasCustomClaim && claimRole === role && (!firestoreRole || firestoreRole === role);

  const fsDisplayName =
    typeof fsData?.displayName === "string" ? fsData.displayName.trim() : "";
  const authDisplayName = (userRecord.displayName || "").trim();
  const email = (userRecord.email || (typeof fsData?.email === "string" ? fsData.email : "")).trim();
  const displayName = authDisplayName || fsDisplayName || (email ? email.split("@")[0] : userRecord.uid);

  const providers = Array.from(
    new Set(
      (userRecord.providerData || [])
        .map((p) => p.providerId)
        .filter((id): id is string => Boolean(id))
    )
  );
  if (providers.length === 0 && email) {
    providers.push("password");
  }

  const createdAt =
    normalizeTimestampToIso(userRecord.metadata?.creationTime) ||
    normalizeTimestampToIso(fsData?.createdAt);
  const lastSignInAt =
    normalizeTimestampToIso(userRecord.metadata?.lastSignInTime) ||
    normalizeTimestampToIso(fsData?.lastLoginAt);

  return {
    uid: userRecord.uid,
    email,
    displayName,
    role,
    claimRole,
    firestoreRole,
    hasCustomClaim,
    claimSynced,
    disabled: Boolean(userRecord.disabled),
    emailVerified: Boolean(userRecord.emailVerified),
    providers,
    createdAt,
    lastSignInAt,
    hasFirestoreDoc: Boolean(fsData),
  };
}

export function buildUsersSummary(users: AdminUserRecord[]): AdminUsersSummary {
  let adminCount = 0;
  let activeCount = 0;
  let disabledCount = 0;
  let unsyncedClaimCount = 0;

  for (const u of users) {
    if (u.role === "Admin") adminCount += 1;
    if (u.disabled) disabledCount += 1;
    else activeCount += 1;
    if (!u.claimSynced) unsyncedClaimCount += 1;
  }

  return {
    total: users.length,
    adminCount,
    activeCount,
    disabledCount,
    unsyncedClaimCount,
  };
}

export function mapFirebaseAuthAdminError(err: unknown): { status: number; message: string; code: string } {
  const code = (err as { code?: string })?.code || "unknown_error";
  switch (code) {
    case "auth/email-already-exists":
      return { status: 409, message: "Alamat email sudah terdaftar pada akun lain.", code };
    case "auth/invalid-email":
      return { status: 400, message: "Format alamat email tidak valid.", code };
    case "auth/invalid-password":
      return { status: 400, message: "Password tidak valid. Minimal 6 karakter.", code };
    case "auth/user-not-found":
      return { status: 404, message: "Akun pengguna tidak ditemukan di Firebase Authentication.", code };
    case "auth/invalid-uid":
      return { status: 400, message: "Format UID pengguna tidak valid.", code };
    case "auth/invalid-display-name":
      return { status: 400, message: "Nama tampilan tidak valid.", code };
    case "auth/too-many-requests":
      return { status: 429, message: "Terlalu banyak permintaan ke Firebase Auth. Coba beberapa saat lagi.", code };
    default:
      return { status: 500, message: "Terjadi kesalahan server saat mengakses Firebase Authentication.", code };
  }
}
