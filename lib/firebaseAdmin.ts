// lib/firebaseAdmin.ts
// Shared server-only Firebase Admin SDK singleton (safe for Vercel Node.js serverless).
// Supports separated env vars (primary) and FIREBASE_SERVICE_ACCOUNT_KEY JSON string (optional).

import "server-only";
import { cert, getApps, initializeApp, type App, type Credential } from "firebase-admin/app";
import { getAuth, type Auth } from "firebase-admin/auth";
import { getDatabase, type Database } from "firebase-admin/database";
import { getFirestore, type Firestore } from "firebase-admin/firestore";

const ADMIN_APP_NAME = "meteosense-pws-admin";

export class FirebaseAdminConfigError extends Error {
  readonly code = "admin_sdk_unconfigured";
  readonly missingEnvVars: string[];

  constructor(message: string, missingEnvVars: string[]) {
    super(message);
    this.name = "FirebaseAdminConfigError";
    this.missingEnvVars = missingEnvVars;
  }
}

export function isFirebaseAdminConfigError(err: unknown): err is FirebaseAdminConfigError {
  return (
    err instanceof FirebaseAdminConfigError ||
    (typeof err === "object" &&
      err !== null &&
      (err as { code?: unknown }).code === "admin_sdk_unconfigured")
  );
}

export function redactPemSecrets(message: string): string {
  return message.replace(/-----BEGIN[\s\S]*?-----END[^-]+-----/g, "[REDACTED_KEY]");
}

function assertServerSide(): void {
  if (typeof window !== "undefined") {
    throw new Error("lib/firebaseAdmin hanya boleh dijalankan di server.");
  }
}

function stripOuterQuotes(raw: string): string {
  let value = raw.trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1);
  }
  return value.trim();
}

export function normalizePrivateKey(raw: string | undefined): string {
  if (!raw) return "";
  let key = stripOuterQuotes(raw);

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

interface ResolvedServiceAccount {
  projectId: string;
  clientEmail: string;
  privateKey: string;
  databaseURL?: string;
}

function resolveServiceAccountConfig(): ResolvedServiceAccount {
  const databaseURL = (
    process.env.FIREBASE_DATABASE_URL ||
    process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL ||
    ""
  )
    .trim()
    .replace(/\/+$/, "");

  // 1. Primary format: separated env vars
  const envProjectId = (
    process.env.FIREBASE_PROJECT_ID ||
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ||
    ""
  ).trim();
  const envClientEmail = (process.env.FIREBASE_CLIENT_EMAIL || "").trim();
  const envPrivateKey = normalizePrivateKey(process.env.FIREBASE_PRIVATE_KEY);

  if (envProjectId && envClientEmail && envPrivateKey) {
    return {
      projectId: envProjectId,
      clientEmail: envClientEmail,
      privateKey: envPrivateKey,
      databaseURL: databaseURL || undefined,
    };
  }

  // 2. Optional fallback format: JSON string in FIREBASE_SERVICE_ACCOUNT_KEY
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  if (rawJson && rawJson.trim()) {
    try {
      const cleaned = stripOuterQuotes(rawJson);
      const parsed = JSON.parse(cleaned) as {
        project_id?: string;
        projectId?: string;
        client_email?: string;
        clientEmail?: string;
        private_key?: string;
        privateKey?: string;
        database_url?: string;
        databaseURL?: string;
      };

      const projectId = (parsed.project_id || parsed.projectId || envProjectId).trim();
      const clientEmail = (parsed.client_email || parsed.clientEmail || "").trim();
      const privateKey = normalizePrivateKey(parsed.private_key || parsed.privateKey);
      const jsonDbUrl = (parsed.database_url || parsed.databaseURL || databaseURL)
        .trim()
        .replace(/\/+$/, "");

      if (projectId && clientEmail && privateKey) {
        return {
          projectId,
          clientEmail,
          privateKey,
          databaseURL: jsonDbUrl || undefined,
        };
      }
    } catch {
      throw new FirebaseAdminConfigError(
        "FIREBASE_SERVICE_ACCOUNT_KEY bukan JSON Service Account yang valid.",
        ["FIREBASE_SERVICE_ACCOUNT_KEY"]
      );
    }
  }

  const missing: string[] = [];
  if (!envProjectId) missing.push("FIREBASE_PROJECT_ID");
  if (!envClientEmail) missing.push("FIREBASE_CLIENT_EMAIL");
  if (!envPrivateKey) missing.push("FIREBASE_PRIVATE_KEY");

  throw new FirebaseAdminConfigError(
    `Kredensial Firebase Admin belum lengkap di server (${missing.join(", ")} atau FIREBASE_SERVICE_ACCOUNT_KEY).`,
    missing
  );
}

let cachedCredential: Credential | null = null;
let cachedOAuthToken: { token: string; expiresAtMs: number } | null = null;

export function getAdminApp(): App {
  assertServerSide();
  const existing = getApps().find((app) => app.name === ADMIN_APP_NAME);
  if (existing) return existing;

  const cfg = resolveServiceAccountConfig();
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
  const cfg = resolveServiceAccountConfig();
  if (!cfg.databaseURL) {
    throw new FirebaseAdminConfigError(
      "FIREBASE_DATABASE_URL / NEXT_PUBLIC_FIREBASE_DATABASE_URL belum dikonfigurasi.",
      ["FIREBASE_DATABASE_URL"]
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
