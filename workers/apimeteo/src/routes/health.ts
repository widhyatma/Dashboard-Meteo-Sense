// workers/apimeteo/src/routes/health.ts
// GET /health — Zero-dependency liveness probe (never touches Firebase or Cloudflare APIs).

import { okWeb } from "../lib/response";
import type { Env, RequestMeta } from "../types";

export function handleHealth(meta: RequestMeta, env: Env): Response {
  const now = new Date();
  const nowIso = now.toISOString();
  return okWeb(
    {
      status: "ok",
      service: "apimeteo-gateway",
      version: "v1",
      serverTimeUtc: nowIso,
      unixTime: Math.floor(now.getTime() / 1000),
    },
    meta,
    env,
    {
      cache: "BYPASS",
      cacheControl: "no-store",
      updatedAt: nowIso,
    }
  );
}
