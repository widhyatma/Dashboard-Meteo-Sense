// workers/apimeteo/src/lib/response.ts
// Uniform JSON/HTML response helpers, CORS handling, secret redaction, and X-Request-Id tracing.

import type {
  ApiErrorCode,
  CacheState,
  Env,
  ErrorEnvelope,
  MachineSuccessEnvelope,
  RequestMeta,
  WebSuccessEnvelope,
} from "../types";

export function createRequestMeta(request: Request): RequestMeta {
  const cfRay = request.headers.get("cf-ray")?.trim();
  const requestId = cfRay && cfRay.length > 0 ? cfRay : crypto.randomUUID();
  const origin = request.headers.get("origin")?.trim() ?? null;
  return { requestId, origin };
}

export function redactSecrets(message: string): string {
  return message
    .replace(/-----BEGIN[\s\S]*?-----END[^-]+-----/g, "[REDACTED_KEY]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]");
}

function parseAllowedOrigins(raw: string | undefined): Set<string> {
  const set = new Set<string>();
  if (!raw) return set;
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (trimmed) set.add(trimmed);
  }
  return set;
}

export function buildCorsHeaders(origin: string | null, env: Env): Record<string, string> {
  const base: Record<string, string> = {
    "Access-Control-Expose-Headers": "X-Request-Id, X-Cache",
    Vary: "Origin",
  };
  if (!origin) return base;

  const allowed = parseAllowedOrigins(env.ALLOWED_ORIGINS);
  if (allowed.has("*") || allowed.has(origin)) {
    base["Access-Control-Allow-Origin"] = allowed.has("*") ? "*" : origin;
    base["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
    base["Access-Control-Allow-Headers"] =
      "Accept, Content-Type, X-API-Key, X-Device-Key, X-Station-Id, X-Device-Id, Authorization";
    base["Access-Control-Max-Age"] = "86400";
  }
  return base;
}

export function corsPreflightResponse(meta: RequestMeta, env: Env): Response {
  return new Response(null, {
    status: 204,
    headers: {
      "X-Request-Id": meta.requestId,
      ...buildCorsHeaders(meta.origin, env),
    },
  });
}

export function okWeb<T>(
  data: T,
  meta: RequestMeta,
  env: Env,
  options?: {
    status?: number;
    cache?: CacheState;
    cacheControl?: string;
    updatedAt?: string;
    includeXCacheHeader?: boolean;
  }
): Response {
  const cacheState: CacheState = options?.cache ?? "BYPASS";
  const body: WebSuccessEnvelope<T> = {
    ok: true,
    data,
    meta: {
      updatedAt: options?.updatedAt ?? new Date().toISOString(),
      cache: cacheState,
      requestId: meta.requestId,
    },
  };

  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": options?.cacheControl ?? "no-store",
    "X-Request-Id": meta.requestId,
    ...buildCorsHeaders(meta.origin, env),
  };

  if (options?.includeXCacheHeader && (cacheState === "HIT" || cacheState === "MISS")) {
    headers["X-Cache"] = cacheState;
  }

  return new Response(JSON.stringify(body), {
    status: options?.status ?? 200,
    headers,
  });
}

export function okMachine<T>(data: T, meta: RequestMeta, env: Env, status = 200): Response {
  const body: MachineSuccessEnvelope<T> = {
    ok: true,
    data,
  };

  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Request-Id": meta.requestId,
      ...buildCorsHeaders(meta.origin, env),
    },
  });
}

export function fail(
  status: number,
  code: ApiErrorCode,
  message: string,
  meta: RequestMeta,
  env: Env,
  extraHeaders?: Record<string, string>
): Response {
  const body: ErrorEnvelope = {
    ok: false,
    error: { code, message },
    meta: { requestId: meta.requestId },
  };

  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Request-Id": meta.requestId,
      ...buildCorsHeaders(meta.origin, env),
      ...(extraHeaders ?? {}),
    },
  });
}
