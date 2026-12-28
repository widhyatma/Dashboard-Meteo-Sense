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

const PROBE_TIMEOUT_MS = 4_500;
const DEGRADED_LATENCY_MS = 2_500;
const ALWAYS_EXCLUDED_IDS = new Set(["id-11"]);
const DEFAULT_FALLBACK_PROBE_NODES = ["id-01", "id-03", "id-04", "id-05"];

function parseExcludedNodeIds(raw?: string): Set<string> {
  const excluded = new Set(ALWAYS_EXCLUDED_IDS);
  if (!raw) return excluded;
  for (const part of raw.split(",")) {
    const id = part.trim().toLowerCase();
    if (id) excluded.add(id);
  }
  return excluded;
}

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

interface FirestoreListDocsResponse {
  documents?: Array<{
    name?: string;
    fields?: {
      deviceId?: { stringValue?: string };
      role?: { stringValue?: string };
      lastTimestamp?: { integerValue?: string; doubleValue?: number };
      lastSeenAt?: { stringValue?: string };
    };
  }>;
}

interface NodeRuntimeMeta {
  effectiveTs: number;
  lagSec: number | null;
}

function medianInt(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return Math.round(sorted[mid]);
  return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function normalizeEpochSec(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n > 1e12 ? Math.floor(n / 1000) : Math.floor(n);
}

async function probeFirestoreAndRegistry(
  env: Env,
  token: string | null,
  excludedIds: Set<string>
): Promise<{
  check: ServiceCheckResult;
  monitoredNodeIds: string[];
  runtimeByNode: Map<string, NodeRuntimeMeta>;
}> {
  const runtimeByNode = new Map<string, NodeRuntimeMeta>();

  if (!token) {
    return {
      check: {
        key: "firestore_registry",
        status: "unknown",
        latencyMs: 0,
        httpCode: null,
      },
      monitoredNodeIds: DEFAULT_FALLBACK_PROBE_NODES.filter((id) => !excludedIds.has(id)),
      runtimeByNode,
    };
  }

  const projectId = env.FIREBASE_PROJECT_ID.trim();
  const baseDocs = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/(default)/documents`;
  const authHeaders = { Authorization: `Bearer ${token}` };

  // Fetch registered physical devices + runtime status in parallel (tiny collections, ~6 docs total)
  const [runtimeRes, devicesRes] = await Promise.allSettled([
    timedFetch(`${baseDocs}/device_runtime_status?pageSize=50`, { headers: authHeaders }),
    timedFetch(`${baseDocs}/devices?pageSize=50`, { headers: authHeaders }),
  ]);

  const rt =
    runtimeRes.status === "fulfilled"
      ? runtimeRes.value
      : { status: 0, latencyMs: PROBE_TIMEOUT_MS, bodyText: undefined };

  const deviceIdSet = new Set<string>();

  if (devicesRes.status === "fulfilled" && devicesRes.value.status === 200 && devicesRes.value.bodyText) {
    try {
      const devJson = JSON.parse(devicesRes.value.bodyText) as FirestoreListDocsResponse;
      for (const doc of devJson.documents ?? []) {
        const idFromName = doc.name?.split("/").pop() ?? "";
        const devId = (doc.fields?.deviceId?.stringValue ?? idFromName).trim().toLowerCase();
        const role = (doc.fields?.role?.stringValue ?? "").trim().toLowerCase();
        if (!devId || excludedIds.has(devId) || role === "reanalysis") continue;
        deviceIdSet.add(devId);
      }
    } catch {
      // Ignore malformed JSON
    }
  }

  if (rt.status === 200 && rt.bodyText) {
    try {
      const json = JSON.parse(rt.bodyText) as FirestoreListDocsResponse;
      for (const doc of json.documents ?? []) {
        const idFromName = doc.name?.split("/").pop() ?? "";
        const devId = (doc.fields?.deviceId?.stringValue ?? idFromName).trim().toLowerCase();
        if (!devId || excludedIds.has(devId)) continue;

        deviceIdSet.add(devId);

        const lastTsRaw =
          doc.fields?.lastTimestamp?.integerValue !== undefined
            ? Number(doc.fields.lastTimestamp.integerValue)
            : doc.fields?.lastTimestamp?.doubleValue;
        const lastSeenIso = doc.fields?.lastSeenAt?.stringValue;
        const lastSeenSec = lastSeenIso ? Math.floor(Date.parse(lastSeenIso) / 1000) : NaN;

        const normTs = normalizeEpochSec(lastTsRaw);
        const effectiveTs = normTs > 0 ? normTs : Number.isFinite(lastSeenSec) ? lastSeenSec : 0;

        let lagSec: number | null = null;
        if (normTs > 0 && Number.isFinite(lastSeenSec) && lastSeenSec >= normTs) {
          const lag = lastSeenSec - normTs;
          if (lag >= 0 && lag <= 3600) {
            lagSec = lag;
          }
        }

        runtimeByNode.set(devId, { effectiveTs, lagSec });
      }
    } catch {
      // Keep defaults
    }
  }

  const monitoredNodeIds =
    deviceIdSet.size > 0
      ? Array.from(deviceIdSet).sort()
      : DEFAULT_FALLBACK_PROBE_NODES.filter((id) => !excludedIds.has(id));

  return {
    check: {
      key: "firestore_registry",
      status: classifyHttpStatus(rt.status, rt.latencyMs),
      latencyMs: rt.latencyMs,
      httpCode: rt.status || null,
    },
    monitoredNodeIds,
    runtimeByNode,
  };
}

interface SingleNodeRtdbProbe {
  nodeId: string;
  httpStatus: number;
  latencyMs: number;
  lastTs: number;
}

async function probeSingleNodeRtdbLeaf(
  baseUrl: string,
  nodeId: string,
  googleToken: string | null
): Promise<SingleNodeRtdbProbe> {
  // Always read ONLY the single latest record via built-in $key B-tree index (~120 B, ~170 ms).
  // Never use ?shallow=true on /auto_weather_stat (causes >5000 ms server-side tree scan).
  const authQuery = googleToken ? `&access_token=${encodeURIComponent(googleToken)}` : "";
  const url = `${baseUrl}/auto_weather_stat/${encodeURIComponent(
    nodeId
  )}/data.json?orderBy=%22%24key%22&limitToLast=1${authQuery}`;

  const r = await timedFetch(url, {
    headers: { "User-Agent": "MeteoSense-StatusProbe/1.0" },
  });

  let lastTs = 0;
  if (r.status === 200 && r.bodyText) {
    try {
      const parsed = JSON.parse(r.bodyText) as Record<string, { timestamp?: unknown }> | null;
      if (parsed && typeof parsed === "object") {
        const keys = Object.keys(parsed);
        if (keys.length > 0) {
          const lastKey = keys[keys.length - 1];
          const fromKey = normalizeEpochSec(lastKey);
          const fromField = normalizeEpochSec(parsed[lastKey]?.timestamp);
          lastTs = Math.max(fromKey, fromField);
        }
      }
    } catch {
      // Ignore parse error
    }
  }

  return {
    nodeId,
    httpStatus: r.status,
    latencyMs: r.latencyMs,
    lastTs,
  };
}

async function probeRtdbAndNodeLiveness(
  env: Env,
  googleToken: string | null,
  monitoredNodeIds: string[],
  runtimeByNode: Map<string, NodeRuntimeMeta>,
  nowSec: number
): Promise<{ check: ServiceCheckResult; pipeline: NodeAggregate }> {
  const base = env.FIREBASE_DB_URL.trim().replace(/\/+$/, "");
  const offlineThreshold = Number(env.NODE_OFFLINE_THRESHOLD_SEC ?? "900") || 900;
  const targets =
    monitoredNodeIds.length > 0 ? monitoredNodeIds : ["id-04"];

  // Execute all lightweight limitToLast=1 probes in parallel with strict per-request timeout
  const settled = await Promise.allSettled(
    targets.map((nodeId) => probeSingleNodeRtdbLeaf(base, nodeId, googleToken))
  );

  const okLatencies: number[] = [];
  const failLatencies: number[] = [];
  let firstFailCode: number | null = null;
  let active = 0;
  const lags: number[] = [];

  for (let i = 0; i < targets.length; i++) {
    const nodeId = targets[i];
    const outcome = settled[i];
    const probe =
      outcome.status === "fulfilled"
        ? outcome.value
        : { nodeId, httpStatus: 0, latencyMs: PROBE_TIMEOUT_MS, lastTs: 0 };

    if (probe.httpStatus === 200) {
      okLatencies.push(probe.latencyMs);
    } else {
      failLatencies.push(probe.latencyMs);
      if (firstFailCode === null && probe.httpStatus > 0) {
        firstFailCode = probe.httpStatus;
      }
    }

    const fsMeta = runtimeByNode.get(nodeId);
    const effectiveTs = Math.max(probe.lastTs, fsMeta?.effectiveTs ?? 0);
    if (effectiveTs > 0 && nowSec - effectiveTs <= offlineThreshold) {
      active++;
    }
    if (fsMeta?.lagSec !== null && fsMeta?.lagSec !== undefined) {
      lags.push(fsMeta.lagSec);
    }
  }

  const hasOkProbe = okLatencies.length > 0;
  const rtdbLatencyMs = hasOkProbe
    ? medianInt(okLatencies)
    : failLatencies.length > 0
      ? Math.min(...failLatencies)
      : PROBE_TIMEOUT_MS;
  const rtdbHttpCode = hasOkProbe ? 200 : firstFailCode;

  const avgLagSec =
    lags.length > 0
      ? Math.round((lags.reduce((a, b) => a + b, 0) / lags.length) * 10) / 10
      : null;

  return {
    check: {
      key: "firebase_rtdb",
      status: classifyHttpStatus(rtdbHttpCode ?? 0, rtdbLatencyMs),
      latencyMs: rtdbLatencyMs,
      httpCode: rtdbHttpCode,
    },
    pipeline: {
      active,
      total: targets.length,
      avgLagSec,
    },
  };
}

export async function runAllServiceChecks(
  env: Env,
  nowSec: number
): Promise<{ checks: ServiceCheckResult[]; pipeline: NodeAggregate }> {
  const excludedIds = parseExcludedNodeIds(env.EXCLUDED_NODE_IDS);

  // Acquire OAuth2 token BEFORE starting service latency timers so cold-start JWT signing
  // never pollutes Firebase RTDB or Firestore latency metrics.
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

  const [webRes, apiRes, ingestRes, firestoreRes] = await Promise.allSettled([
    probeWebDashboard(),
    probeApiGateway(),
    probeNodeIngest(env),
    probeFirestoreAndRegistry(env, token, excludedIds),
  ]);

  const web: ServiceCheckResult =
    webRes.status === "fulfilled"
      ? webRes.value
      : { key: "web_dashboard", status: "down", latencyMs: PROBE_TIMEOUT_MS, httpCode: null };
  const api: ServiceCheckResult =
    apiRes.status === "fulfilled"
      ? apiRes.value
      : { key: "api_gateway", status: "down", latencyMs: PROBE_TIMEOUT_MS, httpCode: null };
  const ingest: ServiceCheckResult =
    ingestRes.status === "fulfilled"
      ? ingestRes.value
      : { key: "node_ingest", status: "down", latencyMs: PROBE_TIMEOUT_MS, httpCode: null };
  const firestore =
    firestoreRes.status === "fulfilled"
      ? firestoreRes.value
      : {
          check: {
            key: "firestore_registry",
            status: "down" as ServiceStatus,
            latencyMs: PROBE_TIMEOUT_MS,
            httpCode: null,
          },
          monitoredNodeIds: DEFAULT_FALLBACK_PROBE_NODES.filter((id) => !excludedIds.has(id)),
          runtimeByNode: new Map<string, NodeRuntimeMeta>(),
        };

  const rtdb = await probeRtdbAndNodeLiveness(
    env,
    token,
    firestore.monitoredNodeIds,
    firestore.runtimeByNode,
    nowSec
  );

  return {
    checks: [web, api, ingest, rtdb.check, firestore.check],
    pipeline: rtdb.pipeline,
  };
}
