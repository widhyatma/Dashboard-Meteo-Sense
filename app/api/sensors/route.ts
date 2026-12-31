import { NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/server/requireAdminAuth";
import {
  fetchRtdbByValueRest,
  fetchRtdbDeltaRest,
  fetchRtdbLatestRest,
  fetchRtdbLatestSnapshotRest,
  fetchRtdbMetadataRest,
  fetchRtdbRangeWithMetaRest,
} from "@/lib/server/rtdbRestReader";
import {
  buildCacheHeaders,
  getRuntimeCached,
  invalidateRuntimeCache,
} from "@/lib/server/vercelCache";
import { compressTimeSeries } from "@/lib/compression/adaptiveTimeSeries";
import { normalizeSensorRangeTimestamps } from "@/lib/sensorRangeNormalization";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const action = searchParams.get("action");
  const sensorId = searchParams.get("sensorId");
  const calibrationStr = searchParams.get("calibration");
  const applyCalibration = calibrationStr !== "false";

  if (!action || (!sensorId && action !== "dashboard-latest")) {
    return NextResponse.json({ error: "sensorId and action are required" }, { status: 400 });
  }

  const isRefresh =
    searchParams.get("refresh") === "true" ||
    searchParams.has("_t") ||
    searchParams.has("force");

  const isCompact = searchParams.get("compact") === "true";
  const maxPoints = parseInt(searchParams.get("maxPoints") || "300", 10);

  try {
    switch (action) {
      case "dashboard-latest": {
        const idsParam = searchParams.get("ids") || "";
        const ids = Array.from(
          new Set(
            idsParam
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
          )
        ).sort();
        if (ids.length === 0) {
          return NextResponse.json({ error: "ids query parameter is required" }, { status: 400 });
        }

        const cacheKey = `sensors:dashboard-latest:${ids.join(",")}:${applyCalibration}`;
        const { value, hit, layer } = await getRuntimeCached(
          cacheKey,
          {
            ttlSeconds: 15,
            tags: ["sensors-latest", ...ids.map((id) => `sensor:${id}`)],
            bypass: isRefresh,
            name: "sensors-dashboard-latest",
          },
          async () => {
            const items = await Promise.all(
              ids.map((id) => fetchRtdbLatestSnapshotRest(id, applyCalibration))
            );
            return { fetchedAt: Date.now(), items };
          }
        );

        return NextResponse.json(
          { fetchedAt: value.fetchedAt, cacheHit: hit, items: value.items },
          {
            headers: buildCacheHeaders({
              sMaxAge: 15,
              swr: 30,
              tags: ["sensors-latest", ...ids.map((id) => `sensor:${id}`)],
              isRefresh,
              xCache: hit ? `HIT-${layer}` : "MISS",
            }),
          }
        );
      }

      case "delta": {
        const sinceStr = searchParams.get("since");
        const sinceMs = sinceStr ? parseInt(sinceStr, 10) : 0;
        if (!Number.isFinite(sinceMs) || sinceMs <= 0) {
          return NextResponse.json({ error: "Valid since timestamp (ms) is required" }, { status: 400 });
        }
        const data = await fetchRtdbDeltaRest(sensorId!, sinceMs, applyCalibration);
        return NextResponse.json(data, {
          headers: { "Cache-Control": "no-store, no-cache, must-revalidate" },
        });
      }

      case "metadata": {
        const cacheKey = `sensors:metadata:${sensorId}`;
        const { value, hit, layer } = await getRuntimeCached(
          cacheKey,
          {
            ttlSeconds: 30,
            tags: ["sensors-metadata", `sensor:${sensorId}`],
            bypass: isRefresh,
            name: "sensors-metadata",
          },
          () => fetchRtdbMetadataRest(sensorId!)
        );
        return NextResponse.json(value, {
          headers: buildCacheHeaders({
            sMaxAge: 30,
            swr: 60,
            tags: ["sensors-metadata", `sensor:${sensorId}`],
            isRefresh,
            xCache: hit ? `HIT-${layer}` : "MISS",
          }),
        });
      }

      case "latest": {
        const limitStr = searchParams.get("limit");
        const limit = limitStr ? parseInt(limitStr, 10) : 1;
        const cacheKey = `sensors:latest:${sensorId}:${limit}:${applyCalibration}:${isCompact ? `c:${maxPoints}` : "r"}`;
        const { value, hit, layer } = await getRuntimeCached(
          cacheKey,
          {
            ttlSeconds: 30,
            tags: ["sensors-latest", `sensor:${sensorId}`],
            bypass: isRefresh,
            name: "sensors-latest",
          },
          async () => {
            const data = await fetchRtdbLatestRest(sensorId!, limit, applyCalibration);
            return isCompact && Array.isArray(data) && data.length > 0
              ? compressTimeSeries(data, maxPoints)
              : data;
          }
        );

        return NextResponse.json(value, {
          headers: buildCacheHeaders({
            sMaxAge: 30,
            swr: 60,
            tags: ["sensors-latest", `sensor:${sensorId}`],
            isRefresh,
            xCache: hit ? `HIT-${layer}` : "MISS",
          }),
        });
      }

      case "range": {
        const startStr = searchParams.get("start");
        const endStr = searchParams.get("end");
        if (!startStr || !endStr) {
          return NextResponse.json(
            { error: "start and end timestamps are required for range action" },
            { status: 400 }
          );
        }
        const rawStartTimestamp = parseInt(startStr, 10);
        const rawEndTimestamp = parseInt(endStr, 10);
        if (!Number.isFinite(rawStartTimestamp) || !Number.isFinite(rawEndTimestamp)) {
          return NextResponse.json(
            { error: "Valid numeric start and end timestamps are required for range action" },
            { status: 400 }
          );
        }
        const resolution = searchParams.get("resolution") || searchParams.get("aggregate");
        const {
          startMs: normStartTimestamp,
          endMs: normEndTimestamp,
          historical,
        } = normalizeSensorRangeTimestamps(rawStartTimestamp, rawEndTimestamp);
        const sMaxAge = historical ? 3600 : 120;
        const swr = historical ? 86400 : 300;
        const runtimeTtl = historical ? 21600 : 120;
        const cacheKey = `sensors:range:v2:${sensorId}:${normStartTimestamp}:${normEndTimestamp}:${applyCalibration}:${resolution}:${isCompact ? `compact:${maxPoints}` : "raw"}`;

        const { value, hit, layer } = await getRuntimeCached(
          cacheKey,
          {
            ttlSeconds: runtimeTtl,
            tags: ["sensors-range", `sensor:${sensorId}`],
            bypass: isRefresh,
            name: "sensors-range",
          },
          async () => {
            const { data, presentFields } = await fetchRtdbRangeWithMetaRest(
              sensorId!,
              normStartTimestamp,
              normEndTimestamp,
              applyCalibration,
              resolution === "hourly" ? "hourly" : "raw"
            );
            const payload =
              isCompact && Array.isArray(data) && data.length > 0
                ? compressTimeSeries(data, maxPoints)
                : data;
            return { payload, presentFields };
          }
        );

        const baseHeaders = buildCacheHeaders({
          sMaxAge,
          swr,
          tags: ["sensors-range", `sensor:${sensorId}`],
          isRefresh,
          xCache: hit ? `HIT-${layer}` : "MISS",
        });

        return NextResponse.json(value.payload, {
          headers: {
            ...baseHeaders,
            ...(value.presentFields.length > 0
              ? { "X-Sensor-Present-Fields": value.presentFields.join(",") }
              : {}),
          },
        });
      }

      case "value": {
        const field = searchParams.get("field");
        const valueStr = searchParams.get("value");
        if (!field || !valueStr) {
          return NextResponse.json(
            { error: "field and value are required for value action" },
            { status: 400 }
          );
        }
        const value = parseFloat(valueStr);
        const cacheKey = `sensors:value:${sensorId}:${field}:${value}:${applyCalibration}:${isCompact ? `c:${maxPoints}` : "r"}`;
        const { value: payload, hit, layer } = await getRuntimeCached(
          cacheKey,
          {
            ttlSeconds: 60,
            tags: ["sensors-range", `sensor:${sensorId}`],
            bypass: isRefresh,
            name: "sensors-value",
          },
          async () => {
            const data = await fetchRtdbByValueRest(sensorId!, field, value, applyCalibration);
            return isCompact && Array.isArray(data) && data.length > 0
              ? compressTimeSeries(data, maxPoints)
              : data;
          }
        );
        return NextResponse.json(payload, {
          headers: buildCacheHeaders({
            sMaxAge: 60,
            swr: 120,
            tags: ["sensors-range", `sensor:${sensorId}`],
            isRefresh,
            xCache: hit ? `HIT-${layer}` : "MISS",
          }),
        });
      }

      default:
        return NextResponse.json({ error: "Invalid action" }, { status: 400 });
    }
  } catch (error: any) {
    console.error(`API Error in /api/sensors for action ${action}:`, error);
    return NextResponse.json({ error: error.message || "Internal Server Error" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const authResult = await requireAdminAuth(request, {
    forbiddenMessage: "Hanya Admin yang dapat melakukan invalidasi cache sensor.",
  });
  if (!authResult.ok) {
    return authResult.response;
  }

  try {
    const body = (await request.json().catch(() => ({}))) as {
      action?: string;
      sensorId?: string;
    };
    if (body.action !== "invalidate") {
      return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
    }

    const tags = body.sensorId
      ? [`sensor:${body.sensorId}`]
      : ["sensors-latest", "sensors-range", "sensors-metadata", "climatology", "analysis-daily", "analysis-weekly"];
    const cleared = await invalidateRuntimeCache(
      tags,
      body.sensorId ? `sensors:range:v2:${body.sensorId}:` : "sensors:"
    );

    return NextResponse.json({ invalidated: true, cleared, sensorId: body.sensorId ?? "*" });
  } catch (error: any) {
    console.error("API Error in POST /api/sensors:", error);
    return NextResponse.json({ error: error.message || "Failed to invalidate cache" }, { status: 500 });
  }
}
