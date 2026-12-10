import { NextResponse } from "next/server";
import { parseAllowedAdminEmails } from "@/lib/pws-sync/adminAuth";
import { verifyBearerSecretTimingSafe } from "@/lib/pws-sync/crypto";
import { getAdminAuth, getAdminFirestore } from "@/lib/pws-sync/firebaseAdmin";

export type SystemAuthResult =
  | {
      ok: true;
      mode: "cron";
      isAdmin: true;
      uid?: undefined;
      email?: undefined;
    }
  | {
      ok: true;
      mode: "firebase";
      isAdmin: boolean;
      uid: string;
      email: string;
    }
  | {
      ok: false;
      response: NextResponse;
    };

function assertServerSide(): void {
  if (typeof window !== "undefined") {
    throw new Error("lib/server/nodeHealthAuth hanya boleh dijalankan di server.");
  }
}

function matchesAnyCronSecret(authHeader: string | null): boolean {
  const candidates = [process.env.CRON_SECRET, process.env.PWS_CRON_SECRET];
  for (const secret of candidates) {
    if (secret && secret.trim() && verifyBearerSecretTimingSafe(authHeader, secret)) {
      return true;
    }
  }
  return false;
}

async function resolveIsAdmin(
  uid: string,
  email: string,
  tokenRole: unknown
): Promise<boolean> {
  if (tokenRole === "Admin") {
    return true;
  }

  const allowedEmails = parseAllowedAdminEmails(process.env.ADMIN_ALLOWED_EMAILS);
  if (email && allowedEmails.has(email)) {
    return true;
  }

  try {
    const userDoc = await getAdminFirestore().collection("users").doc(uid).get();
    if (userDoc.exists && userDoc.data()?.role === "Admin") {
      return true;
    }
  } catch (err) {
    console.warn("[SystemAuth] Gagal memeriksa role users/{uid} di Firestore:", err);
  }

  return false;
}

/**
 * Verifikasi Bearer CRON_SECRET / PWS_CRON_SECRET atau Firebase ID Token.
 * Jika requireAdmin = true, hanya Cron atau user Admin terverifikasi yang diizinkan.
 */
async function authenticateSystemRequest(
  request: Request,
  requireAdmin: boolean
): Promise<SystemAuthResult> {
  assertServerSide();

  const authHeader = request.headers.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: "Unauthorized: header Authorization Bearer diperlukan.",
        },
        { status: 401 }
      ),
    };
  }

  if (matchesAnyCronSecret(authHeader)) {
    return { ok: true, mode: "cron", isAdmin: true };
  }

  const token = authHeader.slice("Bearer ".length).trim();
  if (!token) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Unauthorized: Bearer token kosong." },
        { status: 401 }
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
        : "Konfigurasi Firebase Admin server belum lengkap.";
    console.error("[SystemAuth] Firebase Admin init error:", safeMsg);
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Konfigurasi Firebase Admin server belum valid.", details: safeMsg },
        { status: 500 }
      ),
    };
  }

  let decoded: { uid: string; email?: string; role?: unknown };
  try {
    decoded = (await adminAuth.verifyIdToken(token)) as {
      uid: string;
      email?: string;
      role?: unknown;
    };
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Unauthorized: Firebase ID token tidak valid atau kedaluwarsa." },
        { status: 401 }
      ),
    };
  }

  const email = (decoded.email || "").trim().toLowerCase();
  const isAdmin = await resolveIsAdmin(decoded.uid, email, decoded.role);

  if (requireAdmin && !isAdmin) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Forbidden: endpoint ini hanya dapat diakses oleh Admin atau Cron." },
        { status: 403 }
      ),
    };
  }

  return {
    ok: true,
    mode: "firebase",
    isAdmin,
    uid: decoded.uid,
    email,
  };
}

export async function requireAdminOrCron(request: Request): Promise<SystemAuthResult> {
  return authenticateSystemRequest(request, true);
}

export async function requireAuthenticatedOrCron(
  request: Request
): Promise<SystemAuthResult> {
  return authenticateSystemRequest(request, false);
}
