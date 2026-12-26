// workers/apimeteo/src/routes/docs.ts
// Single Source of Truth for ApiMeteo Gateway OpenAPI 3.1.0 specification (GET /doc/openapi.json)
// and lightweight 302 redirect from GET /doc/api -> https://meteo.jeris.web.id/doc/api (Swagger UI).

import { buildCorsHeaders } from "../lib/response";
import type { Env, RequestMeta } from "../types";

const BASE_URL = "https://apimeteo.jeris.web.id";
const CANONICAL_DOCS_URL = "https://meteo.jeris.web.id/doc/api";
const DOCS_CACHE_CONTROL = "public, max-age=3600";

interface EndpointSpec {
  id: string;
  domain: "Liveness" | "Data Plane" | "Stations" | "External" | "Observability" | "Documentation";
  method: "GET" | "POST";
  path: string;
  status: "ACTIVE" | "PLANNED";
  summary: string;
  description: string;
  params: Array<{
    name: string;
    in: "path" | "query" | "header";
    required: boolean;
    description: string;
    example?: string;
  }>;
  requestExample?: Record<string, unknown>;
  response200Example?: Record<string, unknown>;
  errorExample?: Record<string, unknown>;
  isRedirect?: boolean;
}

const TAG_DESCRIPTIONS: Array<{ name: EndpointSpec["domain"]; description: string }> = [
  {
    name: "Liveness",
    description: "Pemeriksaan kesehatan instan di Cloudflare Edge tanpa menyentuh database.",
  },
  {
    name: "Data Plane",
    description: "Jalur penerimaan telemetri sensor AWS / LoRa (maks. 32 KB, maks. 60 record per batch).",
  },
  {
    name: "Observability",
    description: "Pemantauan kuota harian Cloudflare Workers dan kesehatan infrastruktur gateway.",
  },
  {
    name: "Documentation",
    description: "Spesifikasi mesin OpenAPI 3.1.0 dan pengalihan ke portal dokumentasi Swagger UI.",
  },
  {
    name: "Stations",
    description: "Roadmap API pembacaan metadata, snapshot terakhir, telemetri historis, dan konfigurasi stasiun.",
  },
  {
    name: "External",
    description: "Roadmap proxy edge-cached untuk sumber data atmosfer eksternal.",
  },
];

const ERROR_CODES = [
  "INVALID_JSON",
  "INVALID_STATION_ID",
  "INVALID_PAYLOAD",
  "INVALID_TIMESTAMP",
  "UNAUTHORIZED",
  "NOT_FOUND",
  "METHOD_NOT_ALLOWED",
  "PAYLOAD_TOO_LARGE",
  "INTERNAL_ERROR",
  "NOT_IMPLEMENTED",
  "UPSTREAM_ERROR",
];

const ENDPOINTS: EndpointSpec[] = [
  {
    id: "health",
    domain: "Liveness",
    method: "GET",
    path: "/health",
    status: "ACTIVE",
    summary: "[ACTIVE] Cek kesehatan gateway",
    description:
      "Pemeriksaan kesehatan layanan API Gateway secara instan di Cloudflare Edge tanpa menyentuh Firebase atau API eksternal.",
    params: [],
    response200Example: {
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
  },
  {
    id: "ingest",
    domain: "Data Plane",
    method: "POST",
    path: "/v1/ingest",
    status: "ACTIVE",
    summary: "[ACTIVE] Kirim telemetri stasiun (tunggal / batch)",
    description:
      "Menerima data telemetri stasiun AWS / LoRa (tunggal atau batch maks. 60 record, body maks. 32 KB), memverifikasi X-API-Key / X-Device-Key per stasiun, memvalidasi metrik fisik tropis, lalu menulis atomik ke Firebase RTDB (/auto_weather_stat/{stationId}/data/{ts} + sibling /latest bila umur <= 10 menit).",
    params: [],
    requestExample: {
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
    response200Example: {
      ok: true,
      data: { saved: 1 },
    },
    errorExample: {
      ok: false,
      error: {
        code: "UNAUTHORIZED",
        message: "Invalid or unauthorized API key",
      },
      meta: { requestId: "8f12ab34cd56ef78-SIN" },
    },
  },
  {
    id: "status-cloudflare",
    domain: "Observability",
    method: "GET",
    path: "/v1/system/status/cloudflare",
    status: "ACTIVE",
    summary: "[ACTIVE] Metrik kuota harian Cloudflare Workers",
    description:
      "Mengambil ringkasan pemakaian harian UTC (00:00:00Z – sekarang) Cloudflare Workers via GraphQL Analytics API: total requests, errors, subrequests, CPU time P50/P99 (ms), sisa kuota harian, dan rincian per scriptName. Disimpan di Cloudflare Edge Cache selama 300 detik dengan fixed cache key.",
    params: [],
    response200Example: {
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
  },
  {
    id: "doc-openapi",
    domain: "Documentation",
    method: "GET",
    path: "/doc/openapi.json",
    status: "ACTIVE",
    summary: "[ACTIVE] Spesifikasi mesin OpenAPI 3.1.0",
    description:
      "Mengembalikan dokumen OpenAPI 3.1.0 JSON sebagai sumber tunggal untuk Swagger UI (https://meteo.jeris.web.id/doc/api), Postman, Insomnia, maupun generator SDK.",
    params: [],
    response200Example: {
      openapi: "3.1.0",
      info: { title: "ApiMeteo Gateway API", version: "1.0.0" },
      servers: [{ url: BASE_URL }],
    },
  },
  {
    id: "doc-api",
    domain: "Documentation",
    method: "GET",
    path: "/doc/api",
    status: "ACTIVE",
    summary: "[ACTIVE] Redirect ke portal Swagger UI",
    description:
      "Mengalihkan (HTTP 302) menuju portal dokumentasi Swagger UI terpusat di https://meteo.jeris.web.id/doc/api.",
    params: [],
    isRedirect: true,
  },
  {
    id: "stations-list",
    domain: "Stations",
    method: "GET",
    path: "/v1/stations",
    status: "PLANNED",
    summary: "[PLANNED] Daftar stasiun fisik aktif",
    description:
      "Mengambil daftar stasiun fisik AWS aktif beserta metadata lokasi dan status terbaru. Saat ini mengembalikan 501 NOT_IMPLEMENTED.",
    params: [],
    errorExample: {
      ok: false,
      error: {
        code: "NOT_IMPLEMENTED",
        message: "Endpoint GET /v1/stations is planned and not implemented yet",
      },
      meta: { requestId: "8f12ab34cd56ef78-SIN" },
    },
  },
  {
    id: "stations-latest",
    domain: "Stations",
    method: "GET",
    path: "/v1/stations/{stationId}/latest",
    status: "PLANNED",
    summary: "[PLANNED] Snapshot pembacaan terakhir stasiun",
    description:
      "Mengambil snapshot pembacaan terakhir dari node /auto_weather_stat/{stationId}/latest secara cepat. Saat ini mengembalikan 501 NOT_IMPLEMENTED.",
    params: [
      {
        name: "stationId",
        in: "path",
        required: true,
        description: "ID stasiun fisik (mis. id-04, id-05).",
        example: "id-04",
      },
    ],
    errorExample: {
      ok: false,
      error: {
        code: "NOT_IMPLEMENTED",
        message: "Endpoint GET /v1/stations/:stationId/latest is planned and not implemented yet",
      },
      meta: { requestId: "8f12ab34cd56ef78-SIN" },
    },
  },
  {
    id: "stations-telemetry",
    domain: "Stations",
    method: "GET",
    path: "/v1/stations/{stationId}/telemetry",
    status: "PLANNED",
    summary: "[PLANNED] Deret waktu telemetri historis",
    description:
      "Mengambil deret waktu telemetri historis stasiun berdasarkan rentang Unix epoch detik UTC (start/end). Saat ini mengembalikan 501 NOT_IMPLEMENTED.",
    params: [
      {
        name: "stationId",
        in: "path",
        required: true,
        description: "ID stasiun fisik.",
        example: "id-04",
      },
      {
        name: "start",
        in: "query",
        required: false,
        description: "Batas awal Unix epoch detik UTC.",
        example: "1798200000",
      },
      {
        name: "end",
        in: "query",
        required: false,
        description: "Batas akhir Unix epoch detik UTC.",
        example: "1798286400",
      },
    ],
    errorExample: {
      ok: false,
      error: {
        code: "NOT_IMPLEMENTED",
        message: "Endpoint GET /v1/stations/:stationId/telemetry is planned and not implemented yet",
      },
      meta: { requestId: "8f12ab34cd56ef78-SIN" },
    },
  },
  {
    id: "stations-config",
    domain: "Stations",
    method: "GET",
    path: "/v1/stations/{stationId}/config",
    status: "PLANNED",
    summary: "[PLANNED] Konfigurasi operasional stasiun",
    description:
      "Mengambil konfigurasi operasional ringan untuk stasiun (interval kirim, batas batch, atau kalibrasi). Saat ini mengembalikan 501 NOT_IMPLEMENTED.",
    params: [
      {
        name: "stationId",
        in: "path",
        required: true,
        description: "ID stasiun fisik.",
        example: "id-04",
      },
    ],
    errorExample: {
      ok: false,
      error: {
        code: "NOT_IMPLEMENTED",
        message: "Endpoint GET /v1/stations/:stationId/config is planned and not implemented yet",
      },
      meta: { requestId: "8f12ab34cd56ef78-SIN" },
    },
  },
  {
    id: "external-provider",
    domain: "External",
    method: "GET",
    path: "/v1/external/{provider}",
    status: "PLANNED",
    summary: "[PLANNED] Proxy cache data atmosfer eksternal",
    description:
      "Proxy cache terstandardisasi untuk sumber data atmosfer eksternal pihak ketiga. Saat ini mengembalikan 501 NOT_IMPLEMENTED.",
    params: [
      {
        name: "provider",
        in: "path",
        required: true,
        description: "Nama penyedia data eksternal yang didukung.",
        example: "open-meteo",
      },
    ],
    errorExample: {
      ok: false,
      error: {
        code: "NOT_IMPLEMENTED",
        message: "Endpoint GET /v1/external/:provider is planned and not implemented yet",
      },
      meta: { requestId: "8f12ab34cd56ef78-SIN" },
    },
  },
  {
    id: "status-system",
    domain: "Observability",
    method: "GET",
    path: "/v1/system/status",
    status: "PLANNED",
    summary: "[PLANNED] Ringkasan status gabungan subsistem",
    description:
      "Ringkasan status gabungan Cloudflare Workers dan Firebase RTDB/Firestore. Saat ini mengembalikan 501 NOT_IMPLEMENTED.",
    params: [],
    errorExample: {
      ok: false,
      error: {
        code: "NOT_IMPLEMENTED",
        message: "Endpoint GET /v1/system/status is planned and not implemented yet",
      },
      meta: { requestId: "8f12ab34cd56ef78-SIN" },
    },
  },
  {
    id: "status-firebase",
    domain: "Observability",
    method: "GET",
    path: "/v1/system/status/firebase",
    status: "PLANNED",
    summary: "[PLANNED] Status konektivitas Firebase",
    description:
      "Status konektivitas dan ringkasan penggunaan Firebase RTDB / Firestore untuk pemantauan kuota. Saat ini mengembalikan 501 NOT_IMPLEMENTED.",
    params: [],
    errorExample: {
      ok: false,
      error: {
        code: "NOT_IMPLEMENTED",
        message: "Endpoint GET /v1/system/status/firebase is planned and not implemented yet",
      },
      meta: { requestId: "8f12ab34cd56ef78-SIN" },
    },
  },
];

function buildOpenApiSpec(): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};

  for (const ep of ENDPOINTS) {
    const methodKey = ep.method.toLowerCase();
    const parameters = ep.params.map((p) => ({
      name: p.name,
      in: p.in,
      required: p.required,
      description: p.description,
      schema: { type: "string" },
      ...(p.example ? { example: p.example } : {}),
    }));

    let responses: Record<string, unknown>;
    if (ep.status === "PLANNED") {
      responses = {
        "501": {
          description: "Endpoint resmi pada roadmap API v1 yang belum diaktifkan",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ErrorEnvelope" },
              ...(ep.errorExample ? { example: ep.errorExample } : {}),
            },
          },
        },
      };
    } else if (ep.isRedirect) {
      responses = {
        "302": {
          description: `Pengalihan ke portal Swagger UI (${CANONICAL_DOCS_URL})`,
          headers: {
            Location: {
              description: "URL tujuan dokumentasi Swagger UI",
              schema: { type: "string", format: "uri" },
            },
          },
        },
      };
    } else if (ep.path === "/v1/ingest") {
      responses = {
        "200": {
          description: "Telemetri berhasil disimpan ke Firebase RTDB",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/MachineIngestSuccess" },
              example: ep.response200Example,
            },
          },
        },
        "400": {
          description: "Kesalahan validasi JSON, stationId, timestamp, atau payload",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ErrorEnvelope" },
              example: {
                ok: false,
                error: {
                  code: "INVALID_PAYLOAD",
                  message: "No valid telemetry records passed numeric validation",
                },
                meta: { requestId: "8f12ab34cd56ef78-SIN" },
              },
            },
          },
        },
        "401": {
          description: "Header X-API-Key / X-Device-Key tidak valid atau dicabut",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ErrorEnvelope" },
              example: ep.errorExample,
            },
          },
        },
        "413": {
          description: "Ukuran body melebihi batas maksimum 32 KB",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ErrorEnvelope" },
              example: {
                ok: false,
                error: {
                  code: "PAYLOAD_TOO_LARGE",
                  message: "Request body exceeds 32 KB limit",
                },
                meta: { requestId: "8f12ab34cd56ef78-SIN" },
              },
            },
          },
        },
        "502": {
          description: "Gagal menghubungi layanan hulu Firebase",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ErrorEnvelope" },
              example: {
                ok: false,
                error: {
                  code: "UPSTREAM_ERROR",
                  message: "Failed to persist telemetry to Firebase RTDB",
                },
                meta: { requestId: "8f12ab34cd56ef78-SIN" },
              },
            },
          },
        },
      };
    } else {
      responses = {
        "200": {
          description: "Berhasil",
          content: {
            "application/json": {
              schema:
                ep.path === "/doc/openapi.json"
                  ? { type: "object" }
                  : { $ref: "#/components/schemas/WebSuccessEnvelope" },
              ...(ep.response200Example ? { example: ep.response200Example } : {}),
            },
          },
        },
        "502": {
          description: "Gagal menghubungi layanan hulu",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ErrorEnvelope" },
              example: {
                ok: false,
                error: {
                  code: "UPSTREAM_ERROR",
                  message: "Failed to retrieve upstream data",
                },
                meta: { requestId: "8f12ab34cd56ef78-SIN" },
              },
            },
          },
        },
      };
    }

    const operation: Record<string, unknown> = {
      operationId: ep.id,
      tags: [ep.domain],
      summary: ep.summary,
      description: ep.description,
      ...(parameters.length > 0 ? { parameters } : {}),
      ...(ep.method === "POST"
        ? {
            security: [{ ApiKeyAuth: [] }, { DeviceKeyAuth: [] }],
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/TelemetryIngestRequest" },
                  ...(ep.requestExample ? { example: ep.requestExample } : {}),
                },
              },
            },
          }
        : ep.id === "stations-config"
          ? { security: [{ ApiKeyAuth: [] }, { DeviceKeyAuth: [] }] }
          : {}),
      responses,
    };

    if (!paths[ep.path]) paths[ep.path] = {};
    paths[ep.path][methodKey] = operation;
  }

  return {
    openapi: "3.1.0",
    info: {
      title: "ApiMeteo Gateway API",
      version: "1.0.0",
      description:
        "API Gateway & Telemetry Ingest berbasis Cloudflare Workers untuk ekosistem Meteo Sense (Jerukagung Meteorologi). Jalur mesin menggunakan Unix epoch detik UTC; jalur web menggunakan ISO-8601 UTC. Setiap respons menyertakan header `X-Request-Id`.",
    },
    servers: [{ url: BASE_URL, description: "Production (Cloudflare Edge)" }],
    tags: TAG_DESCRIPTIONS,
    components: {
      securitySchemes: {
        ApiKeyAuth: {
          type: "apiKey",
          in: "header",
          name: "X-API-Key",
          description: "Kunci unik stasiun dari /dashboard/perangkat",
        },
        DeviceKeyAuth: {
          type: "apiKey",
          in: "header",
          name: "X-Device-Key",
          description: "Header alternatif yang digunakan firmware ESP32",
        },
      },
      schemas: {
        TelemetryRecord: {
          type: "object",
          required: ["ts"],
          properties: {
            ts: {
              type: "integer",
              description: "Unix epoch detik UTC (menerima alias `timestamp`)",
              example: 1798286400,
            },
            temperature: { type: ["number", "null"], example: 28.5 },
            humidity: { type: ["number", "null"], example: 76.2 },
            pressure: { type: ["number", "null"], example: 1009.8 },
            dew: { type: ["number", "null"], example: 23.91 },
            rainfall: { type: ["number", "null"], example: 0.0 },
            rainrate: { type: ["number", "null"], example: 0.0 },
            tips: { type: ["integer", "null"], example: 0 },
            volt: { type: ["number", "null"], example: 4.12 },
            lux: { type: ["number", "null"] },
            soil_temp: { type: ["number", "null"] },
            wind_speed: { type: ["number", "null"] },
            wind_dir: { type: ["number", "null"] },
          },
        },
        TelemetryIngestRequest: {
          type: "object",
          properties: {
            stationId: {
              type: "string",
              pattern: "^[a-zA-Z0-9_-]{2,32}$",
              example: "id-04",
            },
            deviceId: {
              type: "string",
              description: "Alias kompatibilitas untuk `stationId`",
              example: "id-04",
            },
            fwVersion: { type: "string", example: "7.1" },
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
            ok: { type: "boolean", example: true },
            data: {
              type: "object",
              required: ["saved"],
              properties: { saved: { type: "integer", example: 1 } },
            },
          },
        },
        WebSuccessEnvelope: {
          type: "object",
          required: ["ok", "data", "meta"],
          properties: {
            ok: { type: "boolean", example: true },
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
            ok: { type: "boolean", example: false },
            error: {
              type: "object",
              required: ["code", "message"],
              properties: {
                code: { type: "string", enum: ERROR_CODES },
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

const CACHED_OPENAPI_JSON = JSON.stringify(buildOpenApiSpec(), null, 2);

export function handleDocsHtml(meta: RequestMeta, env: Env): Response {
  return new Response(null, {
    status: 302,
    headers: {
      Location: CANONICAL_DOCS_URL,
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
      "Access-Control-Allow-Origin": "*",
    },
  });
}
