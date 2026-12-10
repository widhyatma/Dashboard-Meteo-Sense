import { NextResponse } from "next/server";
import { verifyBearerSecretTimingSafe } from "./crypto";
import { getAdminAuth } from "./firebaseAdmin";

export type PwsErrorStage = "admin_auth" | "config_env" | "windy_upstream";

export interface VerifiedAdminContext {
  uid: string;
  email: string;
}

export type AdminAuthResult =
  | { ok: true; admin: VerifiedAdminContext }
  | { ok: false; response: NextResponse };

function stripSurroundingQuotes(value: string): string {
  return value.replace(/^["']+|["']+$/g, "").trim();
}

export function parseAllowedAdminEmails(raw: string | undefined): Set<string> {
  if (!raw) return new Set();
  return new Set(
    raw
      .split(",")
      .map((item) => stripSurroundingQuotes(item).toLowerCase())
      .filter(Boolean)
  );
}

function pwsAuthErrorResponse(
  status: number,
  stage: PwsErrorStage,
  error: string,
  detail: string
): NextResponse {
  return NextResponse.json(
    {
      ok: false,
      error,
      stage,
      detail,
    },
    { status }
  );
}

/**
 * Verifikasi Admin server-side menggunakan Firebase ID Token + allowlist ADMIN_ALLOWED_EMAILS.
 */
export async function requirePwsAdmin(request: Request): Promise<AdminAuthResult> {
  const authHeader = request.headers.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return {
      ok: false,
      response: pwsAuthErrorResponse(
        401,
        "admin_auth",
        "Autentikasi Bearer Firebase ID token diperlukan.",
        "Header Authorization Bearer tidak ditemukan."
      ),
    };
  }

  const token = authHeader.slice("Bearer ".length).trim();
  if (!token) {
    return {
      ok: false,
      response: pwsAuthErrorResponse(
        401,
        "admin_auth",
        "Firebase ID token kosong.",
        "Bearer token bernilai kosong pada header Authorization."
      ),
    };
  }

  let adminAuth;
  try {
    adminAuth = getAdminAuth();
  } catch (err) {
    const safeMsg =
      err instanceof Error
        ? err.message.replace(/-----BEGIN[\s\S]*?-----END[^-]+-----/g, "[REDACTED_KEY]")
        : "Gagal menginisialisasi Firebase Admin SDK.";
    console.error("[PWS Admin Auth] Firebase Admin init error:", safeMsg);
    return {
      ok: false,
      response: pwsAuthErrorResponse(
        500,
        "config_env",
        "Konfigurasi Firebase Admin server belum valid.",
        safeMsg
      ),
    };
  }

  let decoded: { uid: string; email?: string };
  try {
    decoded = await adminAuth.verifyIdToken(token);
  } catch (err) {
    const errObj = err as { code?: string };
    const code = errObj?.code || "verify_id_token_failed";
    console.warn("[PWS Admin Auth] verifyIdToken rejected:", code);
    return {
      ok: false,
      response: pwsAuthErrorResponse(
        401,
        "admin_auth",
        "Firebase ID token tidak valid atau kedaluwarsa.",
        `Firebase Auth verification failed (${code}).`
      ),
    };
  }

  const email = (decoded.email || "").trim().toLowerCase();
  const allowedEmails = parseAllowedAdminEmails(process.env.ADMIN_ALLOWED_EMAILS);
  if (allowedEmails.size === 0) {
    return {
      ok: false,
      response: pwsAuthErrorResponse(
        403,
        "config_env",
        "Akses ditolak: ADMIN_ALLOWED_EMAILS belum dikonfigurasi di server.",
        "Variabel environment ADMIN_ALLOWED_EMAILS kosong atau belum diisi di .env.local / Vercel."
      ),
    };
  }

  if (!email) {
    return {
      ok: false,
      response: pwsAuthErrorResponse(
        403,
        "admin_auth",
        "Akses ditolak: akun login tidak memiliki klaim email.",
        "Token Firebase Auth tidak menyertakan alamat email untuk dicocokkan dengan ADMIN_ALLOWED_EMAILS."
      ),
    };
  }

  if (!allowedEmails.has(email)) {
    return {
      ok: false,
      response: pwsAuthErrorResponse(
        403,
        "admin_auth",
        "Akses ditolak: email akun tidak terdaftar sebagai Admin PWS.",
        `Akun '${email}' tidak tercantum dalam ADMIN_ALLOWED_EMAILS (${allowedEmails.size} email terdaftar).`
      ),
    };
  }

  return {
    ok: true,
    admin: {
      uid: decoded.uid,
      email,
    },
  };
}

/**
 * Verifikasi Bearer secret untuk endpoint cronjob secara constant-time.
 */
export function requirePwsCronSecret(request: Request): NextResponse | null {
  const expected = process.env.PWS_CRON_SECRET;
  if (!expected || !expected.trim()) {
    return pwsAuthErrorResponse(
      500,
      "config_env",
      "PWS_CRON_SECRET belum dikonfigurasi di server.",
      "Variabel environment PWS_CRON_SECRET kosong atau belum diisi."
    );
  }

  const authorized = verifyBearerSecretTimingSafe(
    request.headers.get("authorization"),
    expected
  );
  if (!authorized) {
    return pwsAuthErrorResponse(
      401,
      "admin_auth",
      "Unauthorized cron request.",
      "Bearer secret tidak cocok dengan PWS_CRON_SECRET."
    );
  }

  return null;
}
