import { cert, getApps, initializeApp, type App, type Credential } from "firebase-admin/app";
import { getAuth, type Auth } from "firebase-admin/auth";
import { getDatabase, type Database } from "firebase-admin/database";
import { getFirestore, type Firestore } from "firebase-admin/firestore";

function assertServerSide(): void {
  if (typeof window !== "undefined") {
    throw new Error("lib/pws-sync/firebaseAdmin hanya boleh dijalankan di server.");
  }
}

function normalizePrivateKey(raw: string | undefined): string {
  if (!raw) return "";
  let key = raw.trim();
  if (
    (key.startsWith('"') && key.endsWith('"')) ||
    (key.startsWith("'") && key.endsWith("'"))
  ) {
    key = key.slice(1, -1);
  }

  key = key
    .replace(/\\"/g, "")
    .replace(/^["']+|["']+$/g, "")
    .replace(/\\r\\n/g, "\n")
    .replace(/\\n/g, "\n")
    .replace(/\r\n/g, "\n")
    .trim();

  const beginMatch = key.match(/-----BEGIN [A-Z0-9 ]+-----/);
  const endMatch = key.match(/-----END [A-Z0-9 ]+-----/);
  if (
    beginMatch &&
    endMatch &&
    beginMatch.index !== undefined &&
    endMatch.index !== undefined &&
    endMatch.index > beginMatch.index
  ) {
    key = `${key.slice(beginMatch.index, endMatch.index + endMatch[0].length)}\n`;
  }

  return key;
}

function getServiceAccountConfig() {
  const projectId = (
    process.env.FIREBASE_PROJECT_ID ||
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ||
    ""
  ).trim();
  const clientEmail = (process.env.FIREBASE_CLIENT_EMAIL || "").trim();
  const privateKey = normalizePrivateKey(process.env.FIREBASE_PRIVATE_KEY);
  const databaseURL = (
    process.env.FIREBASE_DATABASE_URL ||
    process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL ||
    ""
  )
    .trim()
    .replace(/\/+$/, "");

  if (!projectId || !clientEmail || !privateKey) {
    throw new Error(
      "Kredensial Firebase Admin (FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY) belum lengkap di server environment."
    );
  }

  return {
    projectId,
    clientEmail,
    privateKey,
    databaseURL: databaseURL || undefined,
  };
}

const ADMIN_APP_NAME = "meteosense-pws-admin";
let cachedCredential: Credential | null = null;
let cachedOAuthToken: { token: string; expiresAtMs: number } | null = null;

export function getAdminApp(): App {
  assertServerSide();
  const existing = getApps().find((app) => app.name === ADMIN_APP_NAME);
  if (existing) return existing;

  const cfg = getServiceAccountConfig();
  cachedCredential = cert({
    projectId: cfg.projectId,
    clientEmail: cfg.clientEmail,
    privateKey: cfg.privateKey,
  });

  return initializeApp(
    {
      credential: cachedCredential,
      ...(cfg.databaseURL ? { databaseURL: cfg.databaseURL } : {}),
    },
    ADMIN_APP_NAME
  );
}

export function getAdminAuth(): Auth {
  return getAuth(getAdminApp());
}

export function getAdminFirestore(): Firestore {
  return getFirestore(getAdminApp());
}

export function getAdminRtdb(): Database {
  return getDatabase(getAdminApp());
}

export function getAdminRtdbBaseUrl(): string {
  const cfg = getServiceAccountConfig();
  if (!cfg.databaseURL) {
    throw new Error(
      "FIREBASE_DATABASE_URL / NEXT_PUBLIC_FIREBASE_DATABASE_URL belum dikonfigurasi."
    );
  }
  return cfg.databaseURL;
}

/**
 * Mengambil Google OAuth2 access token dari credential Admin SDK untuk query RTDB REST API
 * yang ringan & bebas WebSocket hang di serverless Vercel.
 */
export async function getAdminOAuthAccessToken(): Promise<string> {
  assertServerSide();
  const nowMs = Date.now();
  if (cachedOAuthToken && nowMs < cachedOAuthToken.expiresAtMs - 60_000) {
    return cachedOAuthToken.token;
  }

  const app = getAdminApp();
  const cred = cachedCredential ?? app.options.credential;
  if (!cred) {
    throw new Error("Credential Firebase Admin tidak tersedia.");
  }

  const tokenResult = await cred.getAccessToken();
  const expiresInMs = Math.max(60, Number(tokenResult.expires_in || 3600)) * 1000;
  cachedOAuthToken = {
    token: tokenResult.access_token,
    expiresAtMs: nowMs + expiresInMs,
  };
  return tokenResult.access_token;
}
