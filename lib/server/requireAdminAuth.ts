// lib/server/requireAdminAuth.ts
// Strict server-side Firebase Admin token & dual-layer Admin role verification.

import "server-only";
import { NextResponse } from "next/server";
import {
  getAdminAuth,
  getAdminFirestore,
  isFirebaseAdminConfigError,
  redactPemSecrets,
} from "@/lib/firebaseAdmin";
import type { UserRole } from "@/lib/adminUsersTypes";

export interface AuthenticatedAdmin {
  uid: string;
  email: string;
  role: "Admin";
}

export type RequireAdminAuthResult =
  | { ok: true; admin: AuthenticatedAdmin }
  | { ok: false; response: NextResponse };

function assertServerSide(): void {
  if (typeof window !== "undefined") {
    throw new Error("lib/server/requireAdminAuth hanya boleh dijalankan di server.");
  }
}

function readCookieValue(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const eqIndex = part.indexOf("=");
    if (eqIndex === -1) continue;
    const key = part.slice(0, eqIndex).trim();
    if (key === name) {
      const rawVal = part.slice(eqIndex + 1).trim();
      try {
        return decodeURIComponent(rawVal) || null;
      } catch {
        return rawVal || null;
      }
    }
  }
  return null;
}

function extractIdToken(request: Request): string | null {
  const authHeader = request.headers.get("authorization");
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice("Bearer ".length).trim();
    if (token) return token;
  }

  return readCookieValue(request.headers.get("cookie"), "firebaseIdToken");
}

function errorResponse(
  status: number,
  error: string,
  extra?: { code?: string; missingEnvVars?: string[] }
): NextResponse {
  return NextResponse.json(
    {
      ok: false,
      error,
      ...(extra?.code ? { code: extra.code } : {}),
      ...(extra?.missingEnvVars ? { missingEnvVars: extra.missingEnvVars } : {}),
    },
    { status }
  );
}

export interface RequireAdminAuthOptions {
  forbiddenMessage?: string;
}

/**
 * Verifies caller Firebase ID Token (checkRevoked = true) and checks Admin role via
 * Custom Claim (`decodedToken.role === "Admin"`) OR Firestore `users/{uid}.role === "Admin"`.
 */
export async function requireAdminAuth(
  request: Request,
  options?: RequireAdminAuthOptions
): Promise<RequireAdminAuthResult> {
  assertServerSide();

  const token = extractIdToken(request);
  if (!token) {
    return {
      ok: false,
      response: errorResponse(
        401,
        "Autentikasi diperlukan. Sertakan Bearer Firebase ID token atau login ulang.",
        { code: "missing_token" }
      ),
    };
  }

  let adminAuth;
  try {
    adminAuth = getAdminAuth();
  } catch (err) {
    if (isFirebaseAdminConfigError(err)) {
      return {
        ok: false,
        response: errorResponse(503, err.message, {
          code: "admin_sdk_unconfigured",
          missingEnvVars: err.missingEnvVars,
        }),
      };
    }

    const safeMessage =
      err instanceof Error ? redactPemSecrets(err.message) : "Gagal menginisialisasi Firebase Admin SDK.";
    console.error("[requireAdminAuth] Firebase Admin init error:", safeMessage);
    return {
      ok: false,
      response: errorResponse(
        503,
        "Konfigurasi Firebase Admin server belum valid.",
        {
          code: "admin_sdk_unconfigured",
          missingEnvVars: [
            "FIREBASE_PROJECT_ID",
            "FIREBASE_CLIENT_EMAIL",
            "FIREBASE_PRIVATE_KEY",
          ],
        }
      ),
    };
  }

  let decoded: { uid: string; email?: string; role?: unknown };
  try {
    decoded = (await adminAuth.verifyIdToken(token, true)) as {
      uid: string;
      email?: string;
      role?: unknown;
    };
  } catch (err) {
    const code = (err as { code?: string })?.code || "invalid_token";
    console.warn("[requireAdminAuth] verifyIdToken failed:", code);
    const message =
      code === "auth/id-token-revoked"
        ? "Sesi Anda telah dicabut. Silakan login kembali."
        : code === "auth/id-token-expired"
        ? "Sesi Anda telah kedaluwarsa. Silakan muat ulang atau login kembali."
        : "Firebase ID token tidak valid.";
    return {
      ok: false,
      response: errorResponse(401, message, { code }),
    };
  }

  const claimRole = decoded.role === "Admin" ? ("Admin" as UserRole) : null;
  let isAdmin = claimRole === "Admin";

  if (!isAdmin) {
    try {
      const userDoc = await getAdminFirestore().collection("users").doc(decoded.uid).get();
      if (userDoc.exists && userDoc.data()?.role === "Admin") {
        isAdmin = true;
      }
    } catch (err) {
      console.warn("[requireAdminAuth] Firestore role check error:", err);
    }
  }

  if (!isAdmin) {
    return {
      ok: false,
      response: errorResponse(
        403,
        options?.forbiddenMessage ||
          "Akses ditolak: hanya Administrator yang diizinkan mengelola pengguna.",
        { code: "forbidden" }
      ),
    };
  }

  return {
    ok: true,
    admin: {
      uid: decoded.uid,
      email: (decoded.email || "").trim().toLowerCase(),
      role: "Admin",
    },
  };
}
