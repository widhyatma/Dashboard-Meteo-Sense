// workers/status/src/checks.ts
// Lightweight health checks for all Meteo Sense services & anonymous IoT node aggregate.
// Strictly read-only, never leaks station IDs (id-01..05), id-11, local IPs, or secrets.

import type {
  Env,
  NodeAggregate,
  ServiceCheckResult,
  ServiceDefinition,
  ServiceStatus,
} from "./types";

const PROBE_TIMEOUT_MS = 7_000;
const DEGRADED_LATENCY_MS = 2_500;
const REANALYSIS_EXCLUDED_IDS = new Set(["id-11"]);

export const SERVICE_DEFINITIONS: ServiceDefinition[] = [
  {
    key: "web_dashboard",
    name: "Web Dashboard",
    category: "Frontend",
    endpointLabel: "meteo.jeris.web.id",
  },
  {
    key: "api_gateway",
    name: "API Gateway (HTTPS)",
    category: "Edge API",
    endpointLabel: "apimeteo.jeris.web.id",
  },
  {
    key: "node_ingest",
    name: "Telemetry Ingest (HTTP)",
    category: "IoT Ingest",
    endpointLabel: "nodemeteo.jeris.web.id",
  },
  {
    key: "firebase_rtdb",
    name: "Firebase RTDB",
    category: "Database",
    endpointLabel: "asia-southeast1",
  },
  {
    key: "firestore_registry",
    name: "Firestore Registry",
    category: "Database",
    endpointLabel: "device_runtime_status",
  },
];

// --- Minimal Web Crypto Google OAuth2 Service Account JWT (cached at isolate level) ---
let cachedKeyPem = "";
let cachedCryptoKey: CryptoKey | null = null;
let cachedAccessToken = "";
let cachedTokenExpMs = 0;

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  let key = pem.trim();
  if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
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
    key = key.slice(beginMatch.index, endMatch.index + endMatch[0].length);
  }

  const stripped = key
    .replace(/-----BEGIN [A-Z0-9 ]+-----/g, "")
    .replace(/-----END [A-Z0-9 ]+-----/g, "")
    .replace(/\s+/g, "");
  const raw = atob(stripped);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    bytes[i] = raw.charCodeAt(i);
  }
  return bytes.buffer;
}

async function getGoogleToken(env: Env): Promise<string | null> {
  const email = env.FIREBASE_CLIENT_EMAIL?.trim();
  const privateKeyPem = env.FIREBASE_PRIVATE_KEY?.trim();
  if (!email || !privateKeyPem) return null;

  const nowMs = Date.now();
  if (cachedAccessToken && cachedTokenExpMs - nowMs > 5 * 60 * 1000) {
    return cachedAccessToken;
  }

  if (!cachedCryptoKey || cachedKeyPem !== privateKeyPem) {
    const keyBuf = pemToArrayBuffer(privateKeyPem);
    cachedCryptoKey = await crypto.subtle.importKey(
      "pkcs8",
      keyBuf,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["sign"]
    );
    cachedKeyPem = privateKeyPem;
  }

  const iat = Math.floor(nowMs / 1000);
  const exp = iat + 3600;
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: email,
      scope: "https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/userinfo.email",
      aud: "https://oauth2.googleapis.com/token",
      iat,
      exp,
    })
  );
  const unsigned = `${header}.${claim}`;
  const sig = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    cachedCryptoKey,
    new TextEncoder().encode(unsigned)
  );
  const jwt = `${unsigned}.${base64UrlEncode(new Uint8Array(sig))}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${encodeURIComponent(jwt)}`,
      signal: controller.signal,
    });
    if (!res.ok) {
      console.warn(JSON.stringify({ event: "google_oauth_http_error", status: res.status }));
      return null;
    }
    const json = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!json.access_token) return null;
    cachedAccessToken = json.access_token;
    cachedTokenExpMs = nowMs + (json.expires_in ?? 3600) * 1000;
    return cachedAccessToken;
  } finally {
    clearTimeout(timer);
  }
}

async function timedFetch(
  url: string,
  init: RequestInit = {}
): Promise<{ status: number; latencyMs: number; bodyText?: string }> {
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      ...init,
      redirect: "manual",
      signal: controller.signal,
    });
    const latencyMs = Date.now() - start;
    // Drain small body quickly to release connection cleanly
    let bodyText: string | undefined;
    if (res.status >= 200 && res.status < 300) {
      const ct = res.headers.get("content-type") ?? "";
      if (ct.includes("application/json")) {
        bodyText = await res.text().catch(() => undefined);
      } else {
        await res.body?.cancel().catch(() => {});
      }
    } else {
      await res.body?.cancel().catch(() => {});
    }
    return { status: res.status, latencyMs, bodyText };
  } catch {
    return { status: 0, latencyMs: Date.now() - start };
  } finally {
    clearTimeout(timer);
  }
}

function classifyHttpStatus(code: number, latencyMs: number, allowRedirect = false): ServiceStatus {
  const ok = (code >= 200 && code < 300) || (allowRedirect && code >= 300 && code < 400);
  if (!ok) return "down";
  if (latencyMs >= DEGRADED_LATENCY_MS) return "degraded";
  return "operational";
}

async function probeWebDashboard(): Promise<ServiceCheckResult> {
  const r = await timedFetch("https://meteo.jeris.web.id/", {
    headers: { "User-Agent": "MeteoSense-StatusProbe/1.0" },
  });
  return {
    key: "web_dashboard",
    status: classifyHttpStatus(r.status, r.latencyMs, true),
    latencyMs: r.latencyMs,
    httpCode: r.status || null,
  };
}

async function probeApiGateway(): Promise<ServiceCheckResult> {
  const r = await timedFetch("https://apimeteo.jeris.web.id/health", {
    headers: { "User-Agent": "MeteoSense-StatusProbe/1.0" },
  });
  return {
    key: "api_gateway",
    status: classifyHttpStatus(r.status, r.latencyMs),
    latencyMs: r.latencyMs,
    httpCode: r.status || null,
  };
}

async function probeNodeIngest(env: Env): Promise<ServiceCheckResult> {
  // Same-zone proxied Worker Route (AAAA 100::) returns 522 on direct Worker-to-Worker fetch,
  // so invoke apimeteo-gateway via Service Binding with the nodemeteo.jeris.web.id host.
  const start = Date.now();
  try {
    const res = await env.APIMETEO.fetch("http://nodemeteo.jeris.web.id/health", {
      headers: { "User-Agent": "MeteoSense-StatusProbe/1.0" },
    });
    const latencyMs = Date.now() - start;
    await res.body?.cancel().catch(() => {});
    return {
      key: "node_ingest",
      status: classifyHttpStatus(res.status, latencyMs, false),
      latencyMs,
      httpCode: res.status || null,
    };
  } catch {
    return {
      key: "node_ingest",
      status: "down",
      latencyMs: Date.now() - start,
      httpCode: null,
    };
  }
}

async function probeRtdb(env: Env, googleToken: string | null): Promise<{ check: ServiceCheckResult; nodeIdsCount: number }> {
  const base = env.FIREBASE_DB_URL.trim().replace(/\/+$/, "");

  // Authenticated shallow read counts physical nodes; unauthenticated fallback checks public /data leaf.
  if (googleToken) {
    const r = await timedFetch(
      `${base}/auto_weather_stat.json?shallow=true&access_token=${encodeURIComponent(googleToken)}`,
      { headers: { "User-Agent": "MeteoSense-StatusProbe/1.0" } }
    );
    let nodeIdsCount = 0;
    if (r.status === 200 && r.bodyText) {
      try {
        const obj = JSON.parse(r.bodyText) as Record<string, unknown> | null;
        if (obj && typeof obj === "object") {
          nodeIdsCount = Object.keys(obj).filter(
            (k) => !REANALYSIS_EXCLUDED_IDS.has(k.toLowerCase())
          ).length;
        }
      } catch {
        // Ignore parse error
      }
    }
    return {
      check: {
        key: "firebase_rtdb",
        status: classifyHttpStatus(r.status, r.latencyMs),
        latencyMs: r.latencyMs,
        httpCode: r.status || null,
      },
      nodeIdsCount,
    };
  }

  const r = await timedFetch(
    `${base}/auto_weather_stat/id-04/data.json?orderBy=%22%24key%22&limitToLast=1`,
    { headers: { "User-Agent": "MeteoSense-StatusProbe/1.0" } }
  );
  return {
    check: {
      key: "firebase_rtdb",
      status: classifyHttpStatus(r.status, r.latencyMs),
      latencyMs: r.latencyMs,
      httpCode: r.status || null,
    },
    nodeIdsCount: 0,
  };
}

interface FirestoreListDocsResponse {
  documents?: Array<{
    name?: string;
    fields?: {
      deviceId?: { stringValue?: string };
      lastTimestamp?: { integerValue?: string; doubleValue?: number };
      lastSeenAt?: { stringValue?: string };
    };
  }>;
}

async function probeFirestoreAndNodes(
  env: Env,
  token: string | null,
  fallbackNodeCount: number,
  nowSec: number
): Promise<{ check: ServiceCheckResult; aggregate: NodeAggregate }> {
  const offlineThreshold = Number(env.NODE_OFFLINE_THRESHOLD_SEC ?? "900") || 900;

  if (!token) {
    return {
      check: {
        key: "firestore_registry",
        status: "unknown",
        latencyMs: 0,
        httpCode: null,
      },
      aggregate: {
        active: 0,
        total: fallbackNodeCount,
        avgLagSec: null,
      },
    };
  }

  const projectId = env.FIREBASE_PROJECT_ID.trim();
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/(default)/documents/device_runtime_status?pageSize=50`;

  const r = await timedFetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (r.status !== 200 || !r.bodyText) {
    return {
      check: {
        key: "firestore_registry",
        status: classifyHttpStatus(r.status, r.latencyMs),
        latencyMs: r.latencyMs,
        httpCode: r.status || null,
      },
      aggregate: {
        active: 0,
        total: fallbackNodeCount,
        avgLagSec: null,
      },
    };
  }

  let active = 0;
  let total = 0;
  const lags: number[] = [];

  try {
    const json = JSON.parse(r.bodyText) as FirestoreListDocsResponse;
    for (const doc of json.documents ?? []) {
      const idFromName = doc.name?.split("/").pop() ?? "";
      const devId = (doc.fields?.deviceId?.stringValue ?? idFromName).toLowerCase();
      if (!devId || REANALYSIS_EXCLUDED_IDS.has(devId)) continue;

      total++;
      const lastTsRaw =
        doc.fields?.lastTimestamp?.integerValue !== undefined
          ? Number(doc.fields.lastTimestamp.integerValue)
          : doc.fields?.lastTimestamp?.doubleValue;
      const lastSeenIso = doc.fields?.lastSeenAt?.stringValue;
      const lastSeenSec = lastSeenIso ? Math.floor(Date.parse(lastSeenIso) / 1000) : NaN;

      const effectiveTs = Number.isFinite(lastTsRaw) && (lastTsRaw as number) > 0
        ? (lastTsRaw as number)
        : Number.isFinite(lastSeenSec)
          ? lastSeenSec
          : 0;

      if (effectiveTs > 0 && nowSec - effectiveTs <= offlineThreshold) {
        active++;
      }

      if (
        Number.isFinite(lastTsRaw) &&
        Number.isFinite(lastSeenSec) &&
        lastSeenSec >= (lastTsRaw as number)
      ) {
        const lag = lastSeenSec - (lastTsRaw as number);
        if (lag >= 0 && lag <= 3600) {
          lags.push(lag);
        }
      }
    }
  } catch {
    // Keep defaults
  }

  const avgLagSec =
    lags.length > 0
      ? Math.round((lags.reduce((a, b) => a + b, 0) / lags.length) * 10) / 10
      : null;

  return {
    check: {
      key: "firestore_registry",
      status: classifyHttpStatus(r.status, r.latencyMs),
      latencyMs: r.latencyMs,
      httpCode: r.status || null,
    },
    aggregate: {
      active,
      total: Math.max(total, fallbackNodeCount),
      avgLagSec,
    },
  };
}

export async function runAllServiceChecks(
  env: Env,
  nowSec: number
): Promise<{ checks: ServiceCheckResult[]; pipeline: NodeAggregate }> {
  let token: string | null = null;
  try {
    token = await getGoogleToken(env);
  } catch (err) {
    console.warn(
      JSON.stringify({
        event: "google_oauth_exception",
        error: err instanceof Error ? err.name : "unknown",
      })
    );
    token = null;
  }

  const [web, api, ingest, rtdb] = await Promise.all([
    probeWebDashboard(),
    probeApiGateway(),
    probeNodeIngest(env),
    probeRtdb(env, token),
  ]);

  const firestore = await probeFirestoreAndNodes(env, token, rtdb.nodeIdsCount, nowSec);

  return {
    checks: [web, api, ingest, rtdb.check, firestore.check],
    pipeline: firestore.aggregate,
  };
}
