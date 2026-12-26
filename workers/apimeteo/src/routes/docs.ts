// workers/apimeteo/src/routes/docs.ts
// GET /doc/api (self-contained HTML documentation + Try It) and GET /doc/openapi.json (OpenAPI 3.1).
// Zero external CDN dependencies, cached 1 hour at edge/browser, strictly placeholder credentials only.

import { buildCorsHeaders } from "../lib/response";
import type { Env, RequestMeta } from "../types";

const BASE_URL = "https://apimeteo.jeris.web.id";
const DOCS_CACHE_CONTROL = "public, max-age=3600";

interface EndpointDoc {
  id: string;
  domain: "Liveness" | "Data Plane" | "Stations" | "External" | "Observability" | "Documentation";
  method: "GET" | "POST";
  path: string;
  aliases?: string[];
  status: "ACTIVE" | "PLANNED";
  auth: string;
  summary: string;
  params: Array<{ name: string; location: string; required: boolean; desc: string }>;
  requestExample?: string;
  response200Example: string;
  errorExample: string;
  curlExample: string;
  tryIt?: boolean;
}

const ENDPOINTS: EndpointDoc[] = [
  {
    id: "health",
    domain: "Liveness",
    method: "GET",
    path: "/health",
    status: "ACTIVE",
    auth: "Publik (tanpa autentikasi)",
    summary:
      "Pemeriksaan kesehatan layanan API Gateway secara instan di Cloudflare Edge tanpa menyentuh Firebase atau API eksternal.",
    params: [],
    response200Example: JSON.stringify(
      {
        ok: true,
        data: {
          status: "ok",
          service: "apimeteo-gateway",
          version: "v1",
          serverTimeUtc: "2026-12-26T12:00:00.000Z",
          unixTime: 1798286400,
        },
        meta: {
          updatedAt: "2026-12-26T12:00:00.000Z",
          cache: "BYPASS",
          requestId: "8f12ab34cd56ef78-SIN",
        },
      },
      null,
      2
    ),
    errorExample: JSON.stringify(
      {
        ok: false,
        error: {
          code: "METHOD_NOT_ALLOWED",
          message: "HTTP method POST is not allowed for /health",
        },
        meta: { requestId: "8f12ab34cd56ef78-SIN" },
      },
      null,
      2
    ),
    curlExample: `curl -sS "${BASE_URL}/health"`,
    tryIt: true,
  },
  {
    id: "ingest",
    domain: "Data Plane",
    method: "POST",
    path: "/v1/ingest",
    aliases: ["/api/ingest/telemetry", "/"],
    status: "ACTIVE",
    auth: "Wajib header X-API-Key (atau X-Device-Key) per stasiun yang diterbitkan dari /dashboard/perangkat",
    summary:
      "Menerima data telemetri stasiun AWS / LoRa (tunggal atau batch maks. 60 record, body maks. 32 KB), memvalidasi angka metrik & batas fisik tropis, lalu menulis atomik ke Firebase RTDB (/auto_weather_stat/{stationId}/data/{ts} + sibling /latest bila umur <= 10 menit).",
    params: [
      {
        name: "X-API-Key",
        location: "header",
        required: true,
        desc: "Kunci unik stasiun (menerima alias X-Device-Key / Authorization: Bearer untuk kompatibilitas firmware ESP32).",
      },
      {
        name: "stationId",
        location: "body",
        required: true,
        desc: "ID stasiun fisik (regex ^[a-zA-Z0-9_-]{2,32}$, menerima alias deviceId; id-11 ditolak).",
      },
      {
        name: "records",
        location: "body",
        required: false,
        desc: "Array 1–60 objek telemetri (opsional jika mengirim 1 record datar). Menerima field ts / timestamp (Unix detik UTC) dan metrik numerik finite.",
      },
    ],
    requestExample: JSON.stringify(
      {
        stationId: "id-04",
        records: [
          {
            ts: 1798286400,
            temperature: 28.5,
            humidity: 76.2,
            pressure: 1009.8,
            rainfall: 0.0,
            rainrate: 0.0,
            volt: 4.12,
          },
        ],
      },
      null,
      2
    ),
    response200Example: JSON.stringify({ ok: true, data: { saved: 1 } }, null, 2),
    errorExample: JSON.stringify(
      {
        ok: false,
        error: {
          code: "UNAUTHORIZED",
          message: "Invalid or unauthorized API key",
        },
        meta: { requestId: "8f12ab34cd56ef78-SIN" },
      },
      null,
      2
    ),
    curlExample: `curl -sS -X POST "${BASE_URL}/v1/ingest" \\\n  -H "Content-Type: application/json" \\\n  -H "X-API-Key: <API_KEY>" \\\n  -d '{"stationId":"id-04","records":[{"ts":1798286400,"temperature":28.5,"humidity":76.2,"pressure":1009.8,"rainfall":0,"rainrate":0,"volt":4.12}]}'`,
  },
  {
    id: "stations-list",
    domain: "Stations",
    method: "GET",
    path: "/v1/stations",
    status: "PLANNED",
    auth: "Publik / read-only",
    summary: "Mengambil daftar stasiun fisik AWS aktif beserta metadata lokasi dan status terbaru.",
    params: [],
    response200Example: JSON.stringify(
      {
        ok: true,
        data: { stations: [] },
        meta: {
          updatedAt: "2026-12-26T12:00:00.000Z",
          cache: "MISS",
          requestId: "8f12ab34cd56ef78-SIN",
        },
      },
      null,
      2
    ),
    errorExample: JSON.stringify(
      {
        ok: false,
        error: {
          code: "NOT_IMPLEMENTED",
          message: "Endpoint GET /v1/stations is planned and not implemented yet",
        },
        meta: { requestId: "8f12ab34cd56ef78-SIN" },
      },
      null,
      2
    ),
    curlExample: `curl -sS "${BASE_URL}/v1/stations"`,
  },
  {
    id: "stations-latest",
    domain: "Stations",
    method: "GET",
    path: "/v1/stations/:stationId/latest",
    status: "PLANNED",
    auth: "Publik / read-only",
    summary: "Mengambil snapshot pembacaan terakhir dari node /auto_weather_stat/{stationId}/latest secara cepat.",
    params: [
      { name: "stationId", location: "path", required: true, desc: "ID stasiun fisik (mis. id-04, id-05)." },
    ],
    response200Example: JSON.stringify(
      {
        ok: true,
        data: { stationId: "id-04", latest: { timestamp: 1798286400, temperature: 28.5, rx_ts: 1798286402 } },
        meta: {
          updatedAt: "2026-12-26T12:00:00.000Z",
          cache: "HIT",
          requestId: "8f12ab34cd56ef78-SIN",
        },
      },
      null,
      2
    ),
    errorExample: JSON.stringify(
      {
        ok: false,
        error: {
          code: "NOT_IMPLEMENTED",
          message: "Endpoint GET /v1/stations/:stationId/latest is planned and not implemented yet",
        },
        meta: { requestId: "8f12ab34cd56ef78-SIN" },
      },
      null,
      2
    ),
    curlExample: `curl -sS "${BASE_URL}/v1/stations/id-04/latest"`,
  },
  {
    id: "stations-telemetry",
    domain: "Stations",
    method: "GET",
    path: "/v1/stations/:stationId/telemetry",
    status: "PLANNED",
    auth: "Publik / read-only",
    summary: "Mengambil deret waktu telemetri historis stasiun berdasarkan rentang Unix epoch (start/end).",
    params: [
      { name: "stationId", location: "path", required: true, desc: "ID stasiun fisik." },
      { name: "start", location: "query", required: false, desc: "Batas awal Unix epoch detik UTC." },
      { name: "end", location: "query", required: false, desc: "Batas akhir Unix epoch detik UTC." },
    ],
    response200Example: JSON.stringify(
      {
        ok: true,
        data: { stationId: "id-04", records: [] },
        meta: {
          updatedAt: "2026-12-26T12:00:00.000Z",
          cache: "MISS",
          requestId: "8f12ab34cd56ef78-SIN",
        },
      },
      null,
      2
    ),
    errorExample: JSON.stringify(
      {
        ok: false,
        error: {
          code: "NOT_IMPLEMENTED",
          message: "Endpoint GET /v1/stations/:stationId/telemetry is planned and not implemented yet",
        },
        meta: { requestId: "8f12ab34cd56ef78-SIN" },
      },
      null,
      2
    ),
    curlExample: `curl -sS "${BASE_URL}/v1/stations/id-04/telemetry?start=1798200000&end=1798286400"`,
  },
  {
    id: "stations-config",
    domain: "Stations",
    method: "GET",
    path: "/v1/stations/:stationId/config",
    status: "PLANNED",
    auth: "Wajib X-API-Key stasiun",
    summary: "Mengambil konfigurasi operasional ringan untuk stasiun (interval kirim, batas batch, atau kalibrasi).",
    params: [
      { name: "stationId", location: "path", required: true, desc: "ID stasiun fisik." },
      { name: "X-API-Key", location: "header", required: true, desc: "Kunci stasiun." },
    ],
    response200Example: JSON.stringify(
      {
        ok: true,
        data: { stationId: "id-04", uploadIntervalSec: 60, maxBatchSize: 60 },
        meta: {
          updatedAt: "2026-12-26T12:00:00.000Z",
          cache: "MISS",
          requestId: "8f12ab34cd56ef78-SIN",
        },
      },
      null,
      2
    ),
    errorExample: JSON.stringify(
      {
        ok: false,
        error: {
          code: "NOT_IMPLEMENTED",
          message: "Endpoint GET /v1/stations/:stationId/config is planned and not implemented yet",
        },
        meta: { requestId: "8f12ab34cd56ef78-SIN" },
      },
      null,
      2
    ),
    curlExample: `curl -sS "${BASE_URL}/v1/stations/id-04/config" -H "X-API-Key: <API_KEY>"`,
  },
  {
    id: "external-provider",
    domain: "External",
    method: "GET",
    path: "/v1/external/:provider",
    status: "PLANNED",
    auth: "Publik / Edge-cached",
    summary: "Proxy cache terstandardisasi untuk sumber data atmosfer eksternal pihak ketiga.",
    params: [
      { name: "provider", location: "path", required: true, desc: "Nama penyedia data eksternal yang didukung." },
    ],
    response200Example: JSON.stringify(
      {
        ok: true,
        data: { provider: "open-meteo", items: [] },
        meta: {
          updatedAt: "2026-12-26T12:00:00.000Z",
          cache: "HIT",
          requestId: "8f12ab34cd56ef78-SIN",
        },
      },
      null,
      2
    ),
    errorExample: JSON.stringify(
      {
        ok: false,
        error: {
          code: "NOT_IMPLEMENTED",
          message: "Endpoint GET /v1/external/:provider is planned and not implemented yet",
        },
        meta: { requestId: "8f12ab34cd56ef78-SIN" },
      },
      null,
      2
    ),
    curlExample: `curl -sS "${BASE_URL}/v1/external/open-meteo"`,
  },
  {
    id: "status-cloudflare",
    domain: "Observability",
    method: "GET",
    path: "/v1/system/status/cloudflare",
    status: "ACTIVE",
    auth: "Publik (Edge-cached 300 detik, fixed cache key)",
    summary:
      "Mengambil ringkasan pemakaian harian UTC (00:00:00Z – sekarang) Cloudflare Workers via GraphQL Analytics API: total requests, errors, subrequests, CPU time P50/P99 (ms), sisa kuota harian, dan rincian per scriptName.",
    params: [],
    response200Example: JSON.stringify(
      {
        ok: true,
        data: {
          window: {
            sinceUtc: "2026-12-26T00:00:00.000Z",
            untilUtc: "2026-12-26T12:00:00.000Z",
          },
          quota: {
            dailyLimit: 100000,
            used: 129,
            remaining: 99871,
            usagePercent: 0.13,
          },
          totals: {
            requests: 129,
            errors: 0,
            subrequests: 186,
            cpuTimeP50Ms: 1.19,
            cpuTimeP99Ms: 17.41,
          },
          scripts: [
            {
              scriptName: "apimeteo-gateway",
              requests: 129,
              errors: 0,
              subrequests: 186,
              cpuTimeP50Ms: 1.19,
              cpuTimeP99Ms: 17.41,
            },
          ],
        },
        meta: {
          updatedAt: "2026-12-26T12:00:00.000Z",
          cache: "MISS",
          requestId: "8f12ab34cd56ef78-SIN",
        },
      },
      null,
      2
    ),
    errorExample: JSON.stringify(
      {
        ok: false,
        error: {
          code: "UPSTREAM_ERROR",
          message: "Failed to retrieve Cloudflare Workers analytics",
        },
        meta: { requestId: "8f12ab34cd56ef78-SIN" },
      },
      null,
      2
    ),
    curlExample: `curl -sS -i "${BASE_URL}/v1/system/status/cloudflare"`,
    tryIt: true,
  },
  {
    id: "status-system",
    domain: "Observability",
    method: "GET",
    path: "/v1/system/status",
    status: "PLANNED",
    auth: "Publik / Edge-cached",
    summary: "Ringkasan status gabungan seluruh subsistem (Cloudflare Workers + Firebase RTDB/Firestore).",
    params: [],
    response200Example: JSON.stringify(
      {
        ok: true,
        data: { overall: "operational", cloudflare: {}, firebase: {} },
        meta: {
          updatedAt: "2026-12-26T12:00:00.000Z",
          cache: "HIT",
          requestId: "8f12ab34cd56ef78-SIN",
        },
      },
      null,
      2
    ),
    errorExample: JSON.stringify(
      {
        ok: false,
        error: {
          code: "NOT_IMPLEMENTED",
          message: "Endpoint GET /v1/system/status is planned and not implemented yet",
        },
        meta: { requestId: "8f12ab34cd56ef78-SIN" },
      },
      null,
      2
    ),
    curlExample: `curl -sS "${BASE_URL}/v1/system/status"`,
  },
  {
    id: "status-firebase",
    domain: "Observability",
    method: "GET",
    path: "/v1/system/status/firebase",
    status: "PLANNED",
    auth: "Publik / Edge-cached",
    summary: "Status konektivitas & ringkasan penggunaan Firebase RTDB / Firestore untuk pemantauan kuota.",
    params: [],
    response200Example: JSON.stringify(
      {
        ok: true,
        data: { rtdbReachable: true, firestoreReachable: true },
        meta: {
          updatedAt: "2026-12-26T12:00:00.000Z",
          cache: "HIT",
          requestId: "8f12ab34cd56ef78-SIN",
        },
      },
      null,
      2
    ),
    errorExample: JSON.stringify(
      {
        ok: false,
        error: {
          code: "NOT_IMPLEMENTED",
          message: "Endpoint GET /v1/system/status/firebase is planned and not implemented yet",
        },
        meta: { requestId: "8f12ab34cd56ef78-SIN" },
      },
      null,
      2
    ),
    curlExample: `curl -sS "${BASE_URL}/v1/system/status/firebase"`,
  },
  {
    id: "doc-api",
    domain: "Documentation",
    method: "GET",
    path: "/doc/api",
    status: "ACTIVE",
    auth: "Publik (cached 3600 detik)",
    summary: "Halaman dokumentasi interaktif HTML self-contained lengkap dengan katalog endpoint, contoh curl, dan tombol Try It.",
    params: [],
    response200Example: "<!DOCTYPE html><html>...</html>",
    errorExample: JSON.stringify(
      {
        ok: false,
        error: {
          code: "METHOD_NOT_ALLOWED",
          message: "HTTP method POST is not allowed for /doc/api",
        },
        meta: { requestId: "8f12ab34cd56ef78-SIN" },
      },
      null,
      2
    ),
    curlExample: `curl -sS -I "${BASE_URL}/doc/api"`,
  },
  {
    id: "doc-openapi",
    domain: "Documentation",
    method: "GET",
    path: "/doc/openapi.json",
    status: "ACTIVE",
    auth: "Publik (cached 3600 detik)",
    summary: "Spesifikasi mesin OpenAPI 3.1.0 dalam format JSON untuk integrasi Postman, Insomnia, atau code generator.",
    params: [],
    response200Example: JSON.stringify(
      {
        openapi: "3.1.0",
        info: { title: "ApiMeteo Gateway API", version: "1.0.0" },
        servers: [{ url: BASE_URL }],
      },
      null,
      2
    ),
    errorExample: JSON.stringify(
      {
        ok: false,
        error: {
          code: "METHOD_NOT_ALLOWED",
          message: "HTTP method POST is not allowed for /doc/openapi.json",
        },
        meta: { requestId: "8f12ab34cd56ef78-SIN" },
      },
      null,
      2
    ),
    curlExample: `curl -sS "${BASE_URL}/doc/openapi.json"`,
  },
];

const ERROR_CODES_TABLE: Array<{ code: string; http: number; desc: string }> = [
  { code: "INVALID_JSON", http: 400, desc: "Body permintaan bukan JSON yang valid." },
  { code: "INVALID_STATION_ID", http: 400, desc: "stationId kosong, melanggar ^[a-zA-Z0-9_-]{2,32}$, atau merupakan ID terlarang (id-11)." },
  { code: "INVALID_PAYLOAD", http: 400, desc: "Struktur payload/batch tidak valid (kosong, > 60 record, atau tidak ada metrik angka finite)." },
  { code: "INVALID_TIMESTAMP", http: 400, desc: "Timestamp bukan Unix epoch detik integer valid atau di luar rentang masuk akal." },
  { code: "UNAUTHORIZED", http: 401, desc: "Header X-API-Key / X-Device-Key tidak ada, salah, dicabut, atau tidak cocok dengan stationId." },
  { code: "NOT_FOUND", http: 404, desc: "Path endpoint tidak terdaftar di API Gateway." },
  { code: "METHOD_NOT_ALLOWED", http: 405, desc: "Method HTTP tidak didukung untuk endpoint tersebut (cek header Allow)." },
  { code: "PAYLOAD_TOO_LARGE", http: 413, desc: "Ukuran body melebihi batas maksimum 32 KB (32.768 byte)." },
  { code: "INTERNAL_ERROR", http: 500, desc: "Kesalahan internal atau konfigurasi Worker belum lengkap." },
  { code: "NOT_IMPLEMENTED", http: 501, desc: "Endpoint resmi pada roadmap API v1 yang belum diaktifkan." },
  { code: "UPSTREAM_ERROR", http: 502, desc: "Gagal berkomunikasi dengan layanan hulu (Firebase OAuth2/RTDB/Firestore atau Cloudflare GraphQL)." },
];

const DOMAINS: EndpointDoc["domain"][] = [
  "Liveness",
  "Data Plane",
  "Stations",
  "External",
  "Observability",
  "Documentation",
];

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildOpenApiSpec(): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};

  for (const ep of ENDPOINTS) {
    const openApiPath = ep.path.replace(/:([a-zA-Z0-9_]+)/g, "{$1}");
    const methodKey = ep.method.toLowerCase();
    const pathParams = ep.params
      .filter((p) => p.location === "path" || p.location === "query" || p.location === "header")
      .map((p) => ({
        name: p.name,
        in: p.location,
        required: p.required,
        description: p.desc,
        schema: { type: "string" },
      }));

    const operation: Record<string, unknown> = {
      operationId: ep.id,
      tags: [ep.domain],
      summary: `[${ep.status}] ${ep.path}`,
      description: ep.summary,
      ...(pathParams.length > 0 ? { parameters: pathParams } : {}),
      ...(ep.method === "POST"
        ? {
            security: [{ ApiKeyAuth: [] }, { DeviceKeyAuth: [] }],
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/TelemetryIngestRequest" },
                },
              },
            },
          }
        : {}),
      responses:
        ep.status === "PLANNED"
          ? {
              "501": {
                description: "Endpoint planned in API v1 roadmap",
                content: {
                  "application/json": {
                    schema: { $ref: "#/components/schemas/ErrorEnvelope" },
                  },
                },
              },
            }
          : ep.path === "/doc/api"
            ? {
                "200": {
                  description: "HTML API documentation",
                  content: { "text/html": { schema: { type: "string" } } },
                },
              }
            : {
                "200": {
                  description: "Success",
                  content: {
                    "application/json": {
                      schema:
                        ep.path === "/v1/ingest"
                          ? { $ref: "#/components/schemas/MachineIngestSuccess" }
                          : { $ref: "#/components/schemas/WebSuccessEnvelope" },
                    },
                  },
                },
                "400": {
                  description: "Client validation error",
                  content: {
                    "application/json": {
                      schema: { $ref: "#/components/schemas/ErrorEnvelope" },
                    },
                  },
                },
                "401": {
                  description: "Unauthorized",
                  content: {
                    "application/json": {
                      schema: { $ref: "#/components/schemas/ErrorEnvelope" },
                    },
                  },
                },
                "502": {
                  description: "Upstream error",
                  content: {
                    "application/json": {
                      schema: { $ref: "#/components/schemas/ErrorEnvelope" },
                    },
                  },
                },
              },
    };

    if (!paths[openApiPath]) paths[openApiPath] = {};
    paths[openApiPath][methodKey] = operation;
  }

  return {
    openapi: "3.1.0",
    info: {
      title: "ApiMeteo Gateway API",
      version: "1.0.0",
      description:
        "Cloudflare Workers API Gateway & Telemetry Ingest untuk ekosistem Meteo Sense (Jerukagung Meteorologi). Menggunakan Unix epoch detik UTC untuk jalur mesin dan ISO-8601 UTC untuk jalur web.",
    },
    servers: [{ url: BASE_URL, description: "Production (Cloudflare Edge)" }],
    components: {
      securitySchemes: {
        ApiKeyAuth: { type: "apiKey", in: "header", name: "X-API-Key" },
        DeviceKeyAuth: { type: "apiKey", in: "header", name: "X-Device-Key" },
      },
      schemas: {
        TelemetryRecord: {
          type: "object",
          required: ["ts"],
          properties: {
            ts: { type: "integer", description: "Unix epoch detik UTC (menerima alias timestamp)" },
            temperature: { type: ["number", "null"] },
            humidity: { type: ["number", "null"] },
            pressure: { type: ["number", "null"] },
            dew: { type: ["number", "null"] },
            rainfall: { type: ["number", "null"] },
            rainrate: { type: ["number", "null"] },
            tips: { type: ["integer", "null"] },
            volt: { type: ["number", "null"] },
            lux: { type: ["number", "null"] },
            soil_temp: { type: ["number", "null"] },
            wind_speed: { type: ["number", "null"] },
            wind_dir: { type: ["number", "null"] },
          },
        },
        TelemetryIngestRequest: {
          type: "object",
          properties: {
            stationId: { type: "string", pattern: "^[a-zA-Z0-9_-]{2,32}$" },
            deviceId: { type: "string", description: "Alias kompatibilitas untuk stationId" },
            fwVersion: { type: "string" },
            records: {
              type: "array",
              minItems: 1,
              maxItems: 60,
              items: { $ref: "#/components/schemas/TelemetryRecord" },
            },
          },
        },
        MachineIngestSuccess: {
          type: "object",
          required: ["ok", "data"],
          properties: {
            ok: { type: "boolean", const: true },
            data: {
              type: "object",
              required: ["saved"],
              properties: { saved: { type: "integer" } },
            },
          },
        },
        WebSuccessEnvelope: {
          type: "object",
          required: ["ok", "data", "meta"],
          properties: {
            ok: { type: "boolean", const: true },
            data: { type: "object" },
            meta: {
              type: "object",
              required: ["updatedAt", "cache", "requestId"],
              properties: {
                updatedAt: { type: "string", format: "date-time" },
                cache: { type: "string", enum: ["HIT", "MISS", "BYPASS"] },
                requestId: { type: "string" },
              },
            },
          },
        },
        ErrorEnvelope: {
          type: "object",
          required: ["ok", "error", "meta"],
          properties: {
            ok: { type: "boolean", const: false },
            error: {
              type: "object",
              required: ["code", "message"],
              properties: {
                code: { type: "string", enum: ERROR_CODES_TABLE.map((e) => e.code) },
                message: { type: "string" },
              },
            },
            meta: {
              type: "object",
              required: ["requestId"],
              properties: { requestId: { type: "string" } },
            },
          },
        },
      },
    },
    paths,
  };
}

function renderDocsHtml(): string {
  const sidebarNav = DOMAINS.map((domain) => {
    const items = ENDPOINTS.filter((e) => e.domain === domain)
      .map(
        (ep) =>
          `<a class="nav-item" href="#ep-${ep.id}">
            <span class="m-pill m-${ep.method.toLowerCase()}">${ep.method}</span>
            <span class="nav-path">${escapeHtml(ep.path)}</span>
            <span class="dot dot-${ep.status.toLowerCase()}" title="${ep.status}"></span>
          </a>`
      )
      .join("");
    return `<div class="nav-group"><div class="nav-title">${escapeHtml(domain)}</div>${items}</div>`;
  }).join("");

  const errorRows = ERROR_CODES_TABLE.map(
    (err) =>
      `<tr>
        <td><code>${escapeHtml(err.code)}</code></td>
        <td><span class="http-badge">${err.http}</span></td>
        <td>${escapeHtml(err.desc)}</td>
      </tr>`
  ).join("");

  const endpointSections = DOMAINS.map((domain) => {
    const cards = ENDPOINTS.filter((e) => e.domain === domain)
      .map((ep) => {
        const aliasHtml = ep.aliases?.length
          ? `<div class="meta-line"><strong>Alias Kompatibilitas:</strong> ${ep.aliases
              .map((a) => `<code>${escapeHtml(a)}</code>`)
              .join(", ")}</div>`
          : "";

        const paramsHtml =
          ep.params.length > 0
            ? `<div class="sub-block">
                <h4>Parameter &amp; Header</h4>
                <div class="tbl-wrap">
                  <table>
                    <thead><tr><th>Nama</th><th>Lokasi</th><th>Wajib</th><th>Keterangan</th></tr></thead>
                    <tbody>
                      ${ep.params
                        .map(
                          (p) =>
                            `<tr><td><code>${escapeHtml(p.name)}</code></td><td><code>${escapeHtml(p.location)}</code></td><td>${p.required ? "Ya" : "Opsional"}</td><td>${escapeHtml(p.desc)}</td></tr>`
                        )
                        .join("")}
                    </tbody>
                  </table>
                </div>
              </div>`
            : "";

        const reqHtml = ep.requestExample
          ? `<div class="sub-block">
              <h4>Contoh Request JSON</h4>
              <pre><code>${escapeHtml(ep.requestExample)}</code></pre>
            </div>`
          : "";

        const tryItHtml = ep.tryIt
          ? `<div class="try-box">
              <div class="try-head">
                <span>Uji Langsung Endpoint Publik</span>
                <button class="btn-try" type="button" data-try-path="${escapeHtml(ep.path)}" data-out-id="out-${ep.id}">
                  ▶ Try It (${escapeHtml(ep.method)} ${escapeHtml(ep.path)})
                </button>
              </div>
              <div id="out-${ep.id}" class="try-out" hidden></div>
            </div>`
          : "";

        return `<article class="ep-card" id="ep-${ep.id}">
          <div class="ep-head">
            <div class="ep-title-row">
              <span class="m-badge m-${ep.method.toLowerCase()}">${ep.method}</span>
              <code class="ep-path">${escapeHtml(ep.path)}</code>
            </div>
            <span class="s-badge s-${ep.status.toLowerCase()}">${ep.status}</span>
          </div>
          <p class="ep-desc">${escapeHtml(ep.summary)}</p>
          <div class="meta-line"><strong>Autentikasi:</strong> ${escapeHtml(ep.auth)}</div>
          ${aliasHtml}
          ${paramsHtml}
          ${reqHtml}
          <div class="grid-2">
            <div class="sub-block">
              <h4>Contoh Respons 200</h4>
              <pre><code>${escapeHtml(ep.response200Example)}</code></pre>
            </div>
            <div class="sub-block">
              <h4>Contoh Respons Error</h4>
              <pre><code>${escapeHtml(ep.errorExample)}</code></pre>
            </div>
          </div>
          <div class="sub-block">
            <div class="code-head">
              <h4>Contoh cURL</h4>
              <button class="btn-copy" type="button" data-copy-target="curl-${ep.id}">Salin</button>
            </div>
            <pre><code id="curl-${ep.id}">${escapeHtml(ep.curlExample)}</code></pre>
          </div>
          ${tryItHtml}
        </article>`;
      })
      .join("");

    return `<section class="domain-sec" id="domain-${domain.toLowerCase().replace(/\s+/g, "-")}">
      <h2 class="domain-title">${escapeHtml(domain)}</h2>
      ${cards}
    </section>`;
  }).join("");

  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>ApiMeteo Gateway — Dokumentasi API v1</title>
  <style>
    :root {
      --bg: #0b1120;
      --bg-panel: #111827;
      --bg-code: #060a14;
      --border: #1e293b;
      --text: #e2e8f0;
      --muted: #94a3b8;
      --accent: #38bdf8;
      --green: #10b981;
      --amber: #f59e0b;
      --blue: #3b82f6;
      --rose: #f43f5e;
      --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      --sans: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    * { box-sizing: border-box; }
    html { scroll-behavior: smooth; }
    body {
      margin: 0;
      font-family: var(--sans);
      background: var(--bg);
      color: var(--text);
      line-height: 1.55;
      font-size: 14px;
    }
    a { color: var(--accent); text-decoration: none; }
    a:hover { text-decoration: underline; }
    code { font-family: var(--mono); font-size: 12.5px; }
    .layout {
      display: grid;
      grid-template-columns: 270px minmax(0, 1fr);
      min-height: 100vh;
    }
    aside {
      position: sticky;
      top: 0;
      height: 100vh;
      overflow-y: auto;
      background: var(--bg-panel);
      border-right: 1px solid var(--border);
      padding: 20px 14px;
    }
    .brand {
      padding: 0 8px 16px;
      border-bottom: 1px solid var(--border);
      margin-bottom: 14px;
    }
    .brand h1 { margin: 0; font-size: 16px; font-weight: 700; color: #f8fafc; }
    .brand p { margin: 4px 0 0; font-size: 12px; color: var(--muted); }
    .nav-group { margin-bottom: 14px; }
    .nav-title {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--muted);
      padding: 4px 8px;
    }
    .nav-item {
      display: flex;
      align-items: center;
      gap: 7px;
      padding: 6px 8px;
      border-radius: 7px;
      color: var(--text);
      font-size: 12px;
      text-decoration: none;
    }
    .nav-item:hover { background: rgba(56, 189, 248, 0.08); text-decoration: none; }
    .nav-path { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; font-family: var(--mono); font-size: 11.5px; }
    .m-pill { font-family: var(--mono); font-size: 10px; font-weight: 700; padding: 1px 5px; border-radius: 4px; flex-shrink: 0; }
    .dot { width: 7px; height: 7px; border-radius: 999px; flex-shrink: 0; }
    .dot-active { background: var(--green); }
    .dot-planned { background: var(--amber); }
    main { padding: 28px 34px 64px; max-width: 1080px; width: 100%; }
    .hero {
      background: linear-gradient(135deg, rgba(14, 165, 233, 0.14), rgba(16, 185, 129, 0.08));
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 22px 24px;
      margin-bottom: 24px;
    }
    .hero-top { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; }
    .hero h2 { margin: 0; font-size: 22px; color: #f8fafc; }
    .hero p { margin: 8px 0 0; color: #cbd5e1; max-width: 720px; }
    .btn-spec {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 8px 13px;
      border-radius: 8px;
      border: 1px solid rgba(56, 189, 248, 0.45);
      background: rgba(56, 189, 248, 0.12);
      color: #e0f2fe;
      font-weight: 600;
      font-size: 12.5px;
    }
    .btn-spec:hover { background: rgba(56, 189, 248, 0.22); text-decoration: none; }
    .info-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 12px;
      margin: 18px 0 24px;
    }
    .info-card {
      background: var(--bg-panel);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 13px 15px;
    }
    .info-label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); }
    .info-val { margin-top: 5px; font-weight: 600; color: #f8fafc; word-break: break-word; }
    .panel {
      background: var(--bg-panel);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 18px 20px;
      margin-bottom: 22px;
    }
    .panel h3 { margin: 0 0 10px; font-size: 15px; color: #f8fafc; }
    .domain-sec { margin-top: 30px; }
    .domain-title {
      font-size: 17px;
      margin: 0 0 14px;
      padding-bottom: 8px;
      border-bottom: 1px solid var(--border);
      color: #f8fafc;
    }
    .ep-card {
      background: var(--bg-panel);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 18px 20px;
      margin-bottom: 16px;
    }
    .ep-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; margin-bottom: 10px; }
    .ep-title-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .ep-path { font-size: 14px; font-weight: 700; color: #f8fafc; }
    .ep-desc { margin: 0 0 10px; color: #cbd5e1; }
    .meta-line { font-size: 12.5px; color: var(--muted); margin-bottom: 8px; }
    .meta-line strong { color: #e2e8f0; }
    .m-badge { font-family: var(--mono); font-size: 11.5px; font-weight: 800; padding: 3px 9px; border-radius: 6px; }
    .m-get { background: rgba(59, 130, 246, 0.2); color: #93c5fd; border: 1px solid rgba(59, 130, 246, 0.35); }
    .m-post { background: rgba(16, 185, 129, 0.2); color: #6ee7b7; border: 1px solid rgba(16, 185, 129, 0.35); }
    .s-badge { font-family: var(--mono); font-size: 11px; font-weight: 700; padding: 3px 9px; border-radius: 999px; }
    .s-active { background: rgba(16, 185, 129, 0.16); color: #6ee7b7; border: 1px solid rgba(16, 185, 129, 0.35); }
    .s-planned { background: rgba(245, 158, 11, 0.14); color: #fcd34d; border: 1px solid rgba(245, 158, 11, 0.35); }
    .sub-block { margin-top: 12px; }
    .sub-block h4 { margin: 0 0 6px; font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
    .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 12px; }
    pre {
      margin: 0;
      padding: 12px 14px;
      background: var(--bg-code);
      border: 1px solid var(--border);
      border-radius: 8px;
      overflow-x: auto;
      color: #e2e8f0;
      font-size: 12px;
      line-height: 1.5;
    }
    .code-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; }
    .code-head h4 { margin: 0; }
    .btn-copy, .btn-try {
      font-family: var(--sans);
      font-size: 12px;
      font-weight: 600;
      border-radius: 7px;
      cursor: pointer;
      transition: background 0.15s ease;
    }
    .btn-copy {
      padding: 4px 10px;
      background: #1e293b;
      color: #e2e8f0;
      border: 1px solid #334155;
    }
    .btn-copy:hover { background: #334155; }
    .try-box {
      margin-top: 14px;
      padding: 12px 14px;
      border-radius: 10px;
      border: 1px solid rgba(56, 189, 248, 0.3);
      background: rgba(14, 165, 233, 0.06);
    }
    .try-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; font-size: 12.5px; color: #bae6fd; }
    .btn-try {
      padding: 6px 12px;
      background: #0284c7;
      color: #ffffff;
      border: 1px solid #38bdf8;
    }
    .btn-try:hover { background: #0369a1; }
    .btn-try:disabled { opacity: 0.6; cursor: wait; }
    .try-out { margin-top: 10px; }
    .try-meta { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 8px; font-family: var(--mono); font-size: 11.5px; color: #cbd5e1; }
    .try-pill { padding: 2px 7px; border-radius: 5px; background: #1e293b; border: 1px solid #334155; }
    .tbl-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
    th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--border); }
    th { color: var(--muted); font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; }
    .http-badge { font-family: var(--mono); font-weight: 700; padding: 2px 6px; border-radius: 5px; background: rgba(244, 63, 94, 0.16); color: #fda4af; }
    @media (max-width: 900px) {
      .layout { grid-template-columns: 1fr; }
      aside { position: static; height: auto; border-right: none; border-bottom: 1px solid var(--border); }
      main { padding: 20px 16px 48px; }
    }
  </style>
</head>
<body>
  <div class="layout">
    <aside>
      <div class="brand">
        <h1>ApiMeteo Gateway</h1>
        <p>Cloudflare Workers · API v1</p>
      </div>
      <div class="nav-group">
        <div class="nav-title">Panduan</div>
        <a class="nav-item" href="#ringkasan"><span class="nav-path">Ringkasan &amp; Konvensi</span></a>
        <a class="nav-item" href="#envelope"><span class="nav-path">Format Envelope</span></a>
        <a class="nav-item" href="#error-codes"><span class="nav-path">Kode Error Standar</span></a>
      </div>
      ${sidebarNav}
    </aside>

    <main>
      <header class="hero" id="ringkasan">
        <div class="hero-top">
          <h2>ApiMeteo Gateway — Dokumentasi API v1</h2>
          <a class="btn-spec" href="/doc/openapi.json" target="_blank" rel="noopener">OpenAPI 3.1 JSON ↗</a>
        </div>
        <p>
          API Gateway &amp; Telemetry Ingest berbasis Cloudflare Workers (tanpa dependensi runtime eksternal, target CPU time &lt; 10 ms) untuk ekosistem Meteo Sense Jerukagung Meteorologi.
        </p>
      </header>

      <div class="info-grid">
        <div class="info-card">
          <div class="info-label">Base URL</div>
          <div class="info-val"><code>${BASE_URL}</code></div>
        </div>
        <div class="info-card">
          <div class="info-label">Konvensi Versi</div>
          <div class="info-val">Prefix <code>/v1</code> (stabil &amp; terstruktur)</div>
        </div>
        <div class="info-card">
          <div class="info-label">Standar Waktu</div>
          <div class="info-val">Mesin: Unix epoch detik UTC · Web: ISO-8601 UTC</div>
        </div>
        <div class="info-card">
          <div class="info-label">Autentikasi &amp; Batas</div>
          <div class="info-val"><code>X-API-Key</code> / <code>X-Device-Key</code> · Maks 32 KB / 60 record</div>
        </div>
      </div>

      <section class="panel" id="envelope">
        <h3>Format Envelope &amp; Header Standar</h3>
        <p class="ep-desc">
          Setiap respons menyertakan <code>X-Request-Id</code> (dari <code>cf-ray</code>) untuk pelacakan. Endpoint ber-cache menyertakan header <code>X-Cache: HIT | MISS</code>.
        </p>
        <div class="grid-2">
          <div class="sub-block">
            <h4>Sukses Jalur Web (GET)</h4>
            <pre><code>{
  "ok": true,
  "data": { "...": "..." },
  "meta": {
    "updatedAt": "2026-12-26T12:00:00.000Z",
    "cache": "HIT",
    "requestId": "8f12ab34cd56ef78-SIN"
  }
}</code></pre>
          </div>
          <div class="sub-block">
            <h4>Sukses Jalur Mesin (POST /v1/ingest) &amp; Error</h4>
            <pre><code>// Sukses mesin (ringkas untuk ESP32):
{ "ok": true, "data": { "saved": 1 } }

// Format error seragam:
{
  "ok": false,
  "error": { "code": "UNAUTHORIZED", "message": "..." },
  "meta": { "requestId": "8f12ab34cd56ef78-SIN" }
}</code></pre>
          </div>
        </div>
      </section>

      <section class="panel" id="error-codes">
        <h3>Tabel Kode Error Standar</h3>
        <div class="tbl-wrap">
          <table>
            <thead><tr><th>Error Code</th><th>HTTP</th><th>Keterangan</th></tr></thead>
            <tbody>${errorRows}</tbody>
          </table>
        </div>
      </section>

      ${endpointSections}
    </main>
  </div>

  <script>
    (function () {
      document.querySelectorAll(".btn-copy").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var targetId = btn.getAttribute("data-copy-target");
          var el = targetId ? document.getElementById(targetId) : null;
          if (!el) return;
          var text = el.textContent || "";
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(function () {
              var orig = btn.textContent;
              btn.textContent = "Tersalin";
              setTimeout(function () { btn.textContent = orig; }, 1500);
            });
          }
        });
      });

      document.querySelectorAll(".btn-try").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var path = btn.getAttribute("data-try-path");
          var outId = btn.getAttribute("data-out-id");
          var out = outId ? document.getElementById(outId) : null;
          if (!path || !out) return;
          btn.disabled = true;
          out.hidden = false;
          out.innerHTML = "<pre><code>Memuat " + path + "...</code></pre>";
          var t0 = performance.now();
          fetch(path, { headers: { Accept: "application/json" } })
            .then(function (res) {
              var ms = Math.round(performance.now() - t0);
              var reqId = res.headers.get("x-request-id") || "-";
              var xCache = res.headers.get("x-cache") || "BYPASS";
              return res.text().then(function (raw) {
                var formatted = raw;
                try { formatted = JSON.stringify(JSON.parse(raw), null, 2); } catch (e) {}
                out.innerHTML =
                  '<div class="try-meta">' +
                    '<span class="try-pill">HTTP ' + res.status + '</span>' +
                    '<span class="try-pill">X-Cache: ' + xCache + '</span>' +
                    '<span class="try-pill">' + ms + ' ms</span>' +
                    '<span class="try-pill">X-Request-Id: ' + reqId + '</span>' +
                  '</div>' +
                  '<pre><code></code></pre>';
                var codeEl = out.querySelector("code");
                if (codeEl) codeEl.textContent = formatted;
              });
            })
            .catch(function (err) {
              out.innerHTML = "<pre><code>Gagal memanggil endpoint: " + String(err) + "</code></pre>";
            })
            .finally(function () {
              btn.disabled = false;
            });
        });
      });
    })();
  </script>
</body>
</html>`;
}

const CACHED_HTML = renderDocsHtml();
const CACHED_OPENAPI_JSON = JSON.stringify(buildOpenApiSpec(), null, 2);

export function handleDocsHtml(meta: RequestMeta, env: Env): Response {
  return new Response(CACHED_HTML, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": DOCS_CACHE_CONTROL,
      "X-Request-Id": meta.requestId,
      ...buildCorsHeaders(meta.origin, env),
    },
  });
}

export function handleOpenApiJson(meta: RequestMeta, env: Env): Response {
  return new Response(CACHED_OPENAPI_JSON, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": DOCS_CACHE_CONTROL,
      "X-Request-Id": meta.requestId,
      ...buildCorsHeaders(meta.origin, env),
    },
  });
}
