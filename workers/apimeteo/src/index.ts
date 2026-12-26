// workers/apimeteo/src/index.ts
// Main Cloudflare Worker router for https://apimeteo.jeris.web.id
// Handles CORS, X-Request-Id tracing (cf-ray), active routes, roadmap 501 placeholders,
// and uniform 404 / 405 / 500 error responses.

import {
  corsPreflightResponse,
  createRequestMeta,
  fail,
  redactSecrets,
} from "./lib/response";
import { handleCloudflareStatus } from "./routes/cfStatus";
import { handleDocsHtml, handleOpenApiJson } from "./routes/docs";
import { handleHealth } from "./routes/health";
import { handleIngest } from "./routes/ingest";
import type { Env } from "./types";

const INGEST_PATHS = new Set(["/v1/ingest", "/api/ingest/telemetry", "/"]);

interface PlannedRouteMatcher {
  label: string;
  match: (pathname: string) => boolean;
}

const PLANNED_GET_ROUTES: PlannedRouteMatcher[] = [
  {
    label: "GET /v1/stations",
    match: (p) => p === "/v1/stations",
  },
  {
    label: "GET /v1/stations/:stationId/latest",
    match: (p) => /^\/v1\/stations\/[^/]+\/latest$/.test(p),
  },
  {
    label: "GET /v1/stations/:stationId/telemetry",
    match: (p) => /^\/v1\/stations\/[^/]+\/telemetry$/.test(p),
  },
  {
    label: "GET /v1/stations/:stationId/config",
    match: (p) => /^\/v1\/stations\/[^/]+\/config$/.test(p),
  },
  {
    label: "GET /v1/external/:provider",
    match: (p) => /^\/v1\/external\/[^/]+$/.test(p),
  },
  {
    label: "GET /v1/system/status",
    match: (p) => p === "/v1/system/status",
  },
  {
    label: "GET /v1/system/status/firebase",
    match: (p) => p === "/v1/system/status/firebase",
  },
];

function normalizePathname(rawUrl: string): string {
  const { pathname } = new URL(rawUrl);
  const trimmed = pathname.replace(/\/+$/, "");
  return trimmed.length > 0 ? trimmed : "/";
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const meta = createRequestMeta(request);

    if (request.method === "OPTIONS") {
      return corsPreflightResponse(meta, env);
    }

    try {
      const pathname = normalizePathname(request.url);
      const method = request.method.toUpperCase();

      // 1. Liveness: GET /health
      if (pathname === "/health") {
        if (method !== "GET") {
          return fail(
            405,
            "METHOD_NOT_ALLOWED",
            `HTTP method ${method} is not allowed for /health`,
            meta,
            env,
            { Allow: "GET, OPTIONS" }
          );
        }
        return handleHealth(meta, env);
      }

      // 2. Data Plane: POST /v1/ingest (+ backward-compatible aliases /api/ingest/telemetry & /)
      if (INGEST_PATHS.has(pathname)) {
        if (method !== "POST") {
          return fail(
            405,
            "METHOD_NOT_ALLOWED",
            `HTTP method ${method} is not allowed for ${pathname}`,
            meta,
            env,
            { Allow: "POST, OPTIONS" }
          );
        }
        return await handleIngest(request, env, ctx, meta);
      }

      // 3. Observability: GET /v1/system/status/cloudflare
      if (pathname === "/v1/system/status/cloudflare") {
        if (method !== "GET") {
          return fail(
            405,
            "METHOD_NOT_ALLOWED",
            `HTTP method ${method} is not allowed for /v1/system/status/cloudflare`,
            meta,
            env,
            { Allow: "GET, OPTIONS" }
          );
        }
        return await handleCloudflareStatus(env, ctx, meta);
      }

      // 4. Documentation: GET /doc/api & GET /doc/openapi.json
      if (pathname === "/doc/api") {
        if (method !== "GET") {
          return fail(
            405,
            "METHOD_NOT_ALLOWED",
            `HTTP method ${method} is not allowed for /doc/api`,
            meta,
            env,
            { Allow: "GET, OPTIONS" }
          );
        }
        return handleDocsHtml(meta, env);
      }

      if (pathname === "/doc/openapi.json") {
        if (method !== "GET") {
          return fail(
            405,
            "METHOD_NOT_ALLOWED",
            `HTTP method ${method} is not allowed for /doc/openapi.json`,
            meta,
            env,
            { Allow: "GET, OPTIONS" }
          );
        }
        return handleOpenApiJson(meta, env);
      }

      // 5. Roadmap Placeholders: 501 NOT_IMPLEMENTED
      for (const route of PLANNED_GET_ROUTES) {
        if (route.match(pathname)) {
          if (method !== "GET") {
            return fail(
              405,
              "METHOD_NOT_ALLOWED",
              `HTTP method ${method} is not allowed for ${pathname}`,
              meta,
              env,
              { Allow: "GET, OPTIONS" }
            );
          }
          return fail(
            501,
            "NOT_IMPLEMENTED",
            `Endpoint ${route.label} is planned and not implemented yet`,
            meta,
            env
          );
        }
      }

      // 6. Unmatched path -> 404 NOT_FOUND
      return fail(404, "NOT_FOUND", `Route ${method} ${pathname} not found`, meta, env);
    } catch (err) {
      const safeMsg = err instanceof Error ? redactSecrets(err.message) : "Unexpected error";
      console.error(
        JSON.stringify({
          level: "error",
          event: "unhandled_worker_error",
          requestId: meta.requestId,
          error: safeMsg,
        })
      );
      return fail(500, "INTERNAL_ERROR", "Internal server error", meta, env);
    }
  },
};
