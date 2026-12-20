import { NextResponse } from "next/server";
import { filterPhysicalDevices } from "@/lib/nodeRole";
import type { NodeAlertType, NodeHealthReport } from "@/lib/nodeHealthTypes";
import {
  getAdminFirestore,
  getAdminOAuthAccessToken,
  getAdminRtdbBaseUrl,
} from "@/lib/pws-sync/firebaseAdmin";
import { getAdminCachedDevicesFromFirestore } from "@/lib/server/adminDeviceCache";
import { requireAdminOrCron } from "@/lib/server/nodeHealthAuth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export type { NodeAlertType, NodeHealthReport };

interface FirestoreLogPayload {
  deviceId: string;
  type: "disconnection" | "connection" | "threshold";
  message: string;
  severity: "high" | "medium" | "low";
  timestamp: number;
  device: string;
  userId: string;
}

interface NodeHealthStateRecord {
  lastStatus?: string;
  lastOfflineAlertTs?: number;
  lastBatteryAlertTs?: number;
  lastTempAlertTs?: number;
  lastTempAlertType?: string;
  lastCheckedTs?: number;
}

const USER_LOGS_ROOT = "user_logs";
const USER_LOGS_SUB = "events";
const NODE_HEALTH_STATE_COLLECTION = "system_state";
const NODE_HEALTH_STATE_DOC = "node_health";

async function fetchRtdbJson<T>(
  segments: string[],
  queryParams?: Record<string, string | number>
): Promise<T | null> {
  const baseUrl = getAdminRtdbBaseUrl();
  const accessToken = await getAdminOAuthAccessToken();
  const path = segments.map((s) => encodeURIComponent(s)).join("/");
  const url = new URL(`${baseUrl}/${path}.json`);
  if (queryParams) {
    for (const [k, v] of Object.entries(queryParams)) {
      url.searchParams.set(k, String(v));
    }
  }

  const res = await fetch(url.toString(), {
    method: "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(6000),
  });

  if (!res.ok) {
    throw new Error(`RTDB GET HTTP ${res.status}`);
  }
  const data = (await res.json()) as T | null;
  return data;
}

export async function POST(request: Request) {
  const authResult = await requireAdminOrCron(request);
  if (!authResult.ok) {
    return authResult.response;
  }

  try {
    let body: { userId?: string } = {};
    try {
      body = (await request.json()) as { userId?: string };
    } catch {
      // Body may be empty in some requests
    }

    const { searchParams } = new URL(request.url);
    const userId =
      body.userId ||
      searchParams.get("userId") ||
      (authResult.mode === "firebase" ? authResult.uid : null);

    if (!userId) {
      return NextResponse.json({ error: "userId is required" }, { status: 400 });
    }

    // 1. Fetch registered physical AWS devices from 15-min Admin Firestore cache (exclude reanalysis validator nodes)
    const allDevices = await getAdminCachedDevicesFromFirestore();
    const userDevices = filterPhysicalDevices(allDevices)
      .map((d) => ({
        id: d.id,
        name: d.name || d.id,
        location: d.location || "Lokasi AWS",
        userId: d.userId,
        authToken: d.authToken,
      }))
      .filter((d) => !d.userId || d.userId === userId);

    if (userDevices.length === 0) {
      return NextResponse.json({
        success: true,
        timestamp: Date.now(),
        nodesChecked: 0,
        offlineCount: 0,
        lowBatteryCount: 0,
        criticalBatteryCount: 0,
        reports: [],
      });
    }

    const now = Date.now();
    const threeMinutesMs = 3 * 60 * 1000;

    // 1b. Read all node health dedup states for this user in 1 single Firestore read
    const adminDb = getAdminFirestore();
    const stateDocRef = adminDb
      .collection(NODE_HEALTH_STATE_COLLECTION)
      .doc(NODE_HEALTH_STATE_DOC)
      .collection("users")
      .doc(userId);
    const existingStatesByDevice: Record<string, NodeHealthStateRecord> = {};
    try {
      const stateSnap = await stateDocRef.get();
      if (stateSnap.exists) {
        const rawDevices = stateSnap.data()?.devices;
        if (rawDevices && typeof rawDevices === "object") {
          Object.assign(existingStatesByDevice, rawDevices);
        }
      }
    } catch (stateErr) {
      console.warn(
        "[NodeHealth] Gagal membaca state deduplikasi dari Firestore:",
        stateErr instanceof Error ? stateErr.message : stateErr
      );
    }

    const updatedStatesByDevice: Record<string, NodeHealthStateRecord> = {
      ...existingStatesByDevice,
    };
    const pendingLogs: Array<{ id: string; payload: FirestoreLogPayload }> = [];

    // 2. Check each device in parallel using Admin RTDB REST API (read-only for telemetry)
    const reports: NodeHealthReport[] = await Promise.all(
      userDevices.map(async (device) => {
        const sensorToken = device.authToken || device.id;
        const sortedPoints: Array<{ ts: number; data: Record<string, unknown> }> = [];

        try {
          const tailData = await fetchRtdbJson<Record<string, Record<string, unknown>>>(
            ["auto_weather_stat", sensorToken, "data"],
            {
              orderBy: '"$key"',
              limitToLast: 3,
            }
          );

          if (tailData && typeof tailData === "object") {
            for (const [key, val] of Object.entries(tailData)) {
              const sec = Number(key);
              if (!Number.isFinite(sec) || !val || typeof val !== "object") continue;
              sortedPoints.push({
                ts: sec * 1000,
                data: val,
              });
            }
          }
        } catch (err) {
          console.warn(
            `[NodeHealth] Gagal query RTDB untuk ${sensorToken}:`,
            err instanceof Error ? err.message : err
          );
        }

        sortedPoints.sort((a, b) => a.ts - b.ts);
        const latestPoint =
          sortedPoints.length > 0 ? sortedPoints[sortedPoints.length - 1] : null;
        const prevPoint =
          sortedPoints.length > 1 ? sortedPoints[sortedPoints.length - 2] : null;

        const latestTimestamp = latestPoint ? latestPoint.ts : null;
        const latestData = latestPoint ? latestPoint.data : null;

        const timeDiff = latestTimestamp ? now - latestTimestamp : null;
        const isOffline =
          !latestTimestamp || (timeDiff !== null && timeDiff > threeMinutesMs);
        const offlineMin =
          isOffline && timeDiff ? Math.floor(timeDiff / 60000) : null;

        // Battery Evaluation
        const voltVal = latestData ? latestData.volt : undefined;
        const rawVolt =
          voltVal != null && Number.isFinite(Number(voltVal)) ? Number(voltVal) : null;
        let batteryStatus: "normal" | "low" | "critical" | "unknown" = "unknown";

        if (rawVolt !== null && rawVolt > 0) {
          if (rawVolt > 6.0) {
            if (rawVolt < 11.2) batteryStatus = "critical";
            else if (rawVolt < 11.8) batteryStatus = "low";
            else batteryStatus = "normal";
          } else {
            if (rawVolt < 3.4) batteryStatus = "critical";
            else if (rawVolt < 3.55) batteryStatus = "low";
            else batteryStatus = "normal";
          }
        }

        // Temperature & Rapid Rise Evaluation
        const rawTemp =
          latestData &&
          latestData.temperature != null &&
          Number.isFinite(Number(latestData.temperature))
            ? Number(latestData.temperature)
            : null;
        const prevTemp =
          prevPoint &&
          prevPoint.data?.temperature != null &&
          Number.isFinite(Number(prevPoint.data.temperature))
            ? Number(prevPoint.data.temperature)
            : null;

        let tempRiseDelta: number | null = null;
        let tempRiseIntervalMinutes: number | null = null;
        let tempStatus: NodeHealthReport["tempStatus"] = "normal";

        if (rawTemp !== null) {
          if (rawTemp > 50.0 || rawTemp < 5.0) {
            tempStatus = "sensor_error";
          } else if (rawTemp >= 37.0) {
            tempStatus = "extreme_high";
          } else if (rawTemp >= 35.0) {
            tempStatus = "high_warning";
          } else if (rawTemp <= 18.0) {
            tempStatus = "extreme_low";
          }

          if (prevTemp !== null && latestTimestamp && prevPoint) {
            const dtMin = Math.max(0.5, (latestTimestamp - prevPoint.ts) / 60000);
            const deltaT = rawTemp - prevTemp;
            if (dtMin <= 15 && deltaT >= 2.0) {
              tempRiseDelta = Number(deltaT.toFixed(2));
              tempRiseIntervalMinutes = Number(dtMin.toFixed(0));
              if (tempStatus === "normal") {
                tempStatus = "rapid_rise";
              }
            }
          }
        }

        // Deduplicated State Check (Firestore-backed)
        let alert: NodeHealthReport["alert"] = undefined;
        try {
          const existingState = existingStatesByDevice[device.id];
          const state: NodeHealthStateRecord = existingState ? { ...existingState } : {};

          const lastStatus = state.lastStatus || "unknown";
          const lastOfflineAlertTs = state.lastOfflineAlertTs || 0;
          const lastBatteryAlertTs = state.lastBatteryAlertTs || 0;
          const lastTempAlertTs = state.lastTempAlertTs || 0;
          const lastTempAlertType = state.lastTempAlertType || "normal";

          // 1. Offline Alert Handling
          if (isOffline) {
            const timeDesc =
              offlineMin !== null && offlineMin > 0
                ? `${offlineMin} menit`
                : "beberapa waktu";
            const offlineMsg = `Stasiun ${device.name} terputus (Offline). Tidak ada data masuk selama ${timeDesc}.`;

            alert = {
              type: "offline",
              severity: "high",
              message: offlineMsg,
            };

            if (lastStatus !== "offline" || now - lastOfflineAlertTs > 6 * 3600 * 1000) {
              pendingLogs.push({
                id: `${now}_${device.id}_conn`,
                payload: {
                  deviceId: device.id,
                  type: "disconnection",
                  message: offlineMsg,
                  severity: "high",
                  timestamp: now,
                  device: device.name,
                  userId,
                },
              });
              state.lastOfflineAlertTs = now;
            }
            state.lastStatus = "offline";
          } else {
            if (lastStatus === "offline") {
              pendingLogs.push({
                id: `${now}_${device.id}_conn`,
                payload: {
                  deviceId: device.id,
                  type: "connection",
                  message: `Stasiun ${device.name} kembali terhubung (Online).`,
                  severity: "low",
                  timestamp: now,
                  device: device.name,
                  userId,
                },
              });
            }
            state.lastStatus = "online";
          }

          // 2. Battery Alert Handling
          if (batteryStatus === "critical") {
            const critMsg = `Tegangan baterai ${device.name} kritis (${rawVolt!.toFixed(2)} V). Risiko stasiun padam segera!`;
            if (!alert) {
              alert = {
                type: "battery_critical",
                severity: "high",
                message: critMsg,
              };
            }
            if (now - lastBatteryAlertTs > 3 * 3600 * 1000) {
              pendingLogs.push({
                id: `${now + 1}_${device.id}_bat`,
                payload: {
                  deviceId: device.id,
                  type: "threshold",
                  message: critMsg,
                  severity: "high",
                  timestamp: now + 1,
                  device: device.name,
                  userId,
                },
              });
              state.lastBatteryAlertTs = now;
            }
          } else if (batteryStatus === "low") {
            const lowMsg = `Tegangan baterai ${device.name} rendah (${rawVolt!.toFixed(2)} V). Harap periksa pengisian solar cell.`;
            if (!alert) {
              alert = {
                type: "battery_low",
                severity: "medium",
                message: lowMsg,
              };
            }
            if (now - lastBatteryAlertTs > 6 * 3600 * 1000) {
              pendingLogs.push({
                id: `${now + 1}_${device.id}_bat`,
                payload: {
                  deviceId: device.id,
                  type: "threshold",
                  message: lowMsg,
                  severity: "medium",
                  timestamp: now + 1,
                  device: device.name,
                  userId,
                },
              });
              state.lastBatteryAlertTs = now;
            }
          }

          // 3. Temperature & Rapid Rise Alert Handling
          let tempAlertMsg: string | null = null;
          let tempAlertSev: "high" | "medium" = "medium";
          let tempAlertTyp: NodeAlertType | null = null;

          if (tempStatus === "sensor_error" && rawTemp !== null) {
            tempAlertTyp = "temp_sensor_error";
            tempAlertSev = "high";
            tempAlertMsg = `Anomali Sensor Suhu: Pembacaan ${rawTemp.toFixed(1)}°C pada ${device.name} melampaui batas fisik instrumen!`;
          } else if (tempStatus === "extreme_high" && rawTemp !== null) {
            tempAlertTyp = "temp_extreme_high";
            tempAlertSev = "high";
            tempAlertMsg = `Bahaya Panas Ekstrem: Suhu stasiun ${device.name} mencapai ${rawTemp.toFixed(1)}°C (Melampaui batas aman suhu udara)!`;
          } else if (
            tempStatus === "rapid_rise" &&
            rawTemp !== null &&
            tempRiseDelta !== null
          ) {
            tempAlertTyp = "temp_rapid_rise";
            tempAlertSev = tempRiseDelta >= 3.0 ? "high" : "medium";
            tempAlertMsg = `Lonjakan Suhu Cepat: Stasiun ${device.name} naik +${tempRiseDelta.toFixed(1)}°C dalam ${tempRiseIntervalMinutes || 5} menit (Suhu: ${rawTemp.toFixed(1)}°C).`;
          } else if (tempStatus === "high_warning" && rawTemp !== null) {
            tempAlertTyp = "temp_high_warning";
            tempAlertSev = "medium";
            tempAlertMsg = `Waspada Suhu Tinggi: Suhu stasiun ${device.name} sangat panas (${rawTemp.toFixed(1)}°C).`;
          } else if (tempStatus === "extreme_low" && rawTemp !== null) {
            tempAlertTyp = "temp_extreme_low";
            tempAlertSev = "medium";
            tempAlertMsg = `Peringatan Anomali Dingin: Suhu stasiun ${device.name} drop ke ${rawTemp.toFixed(1)}°C (di bawah normal iklim tropis).`;
          }

          if (tempAlertMsg && tempAlertTyp) {
            if (!alert || tempAlertSev === "high") {
              alert = {
                type: tempAlertTyp,
                severity: tempAlertSev,
                message: tempAlertMsg,
              };
            }

            if (lastTempAlertType !== tempAlertTyp || now - lastTempAlertTs > 2 * 3600 * 1000) {
              pendingLogs.push({
                id: `${now + 2}_${device.id}_temp`,
                payload: {
                  deviceId: device.id,
                  type: "threshold",
                  message: tempAlertMsg,
                  severity: tempAlertSev,
                  timestamp: now + 2,
                  device: device.name,
                  userId,
                },
              });
              state.lastTempAlertTs = now;
              state.lastTempAlertType = tempAlertTyp;
            }
          } else {
            state.lastTempAlertType = "normal";
          }

          state.lastCheckedTs = now;
          updatedStatesByDevice[device.id] = state;
        } catch (err) {
          console.warn(
            `[NodeHealth] Gagal memproses deduplikasi log untuk ${device.id}:`,
            err instanceof Error ? err.message : err
          );
        }

        return {
          deviceId: device.id,
          deviceName: device.name,
          location: device.location,
          status: isOffline ? "offline" : "online",
          lastUpdate: latestTimestamp,
          volt: rawVolt,
          batteryStatus,
          offlineDurationMinutes: offlineMin,
          temperature: rawTemp,
          tempRiseDelta,
          tempRiseIntervalMinutes,
          tempStatus,
          alert,
        };
      })
    );

    // 3. Persist deduplication state + new alert events to Firestore in 1 atomic batch
    try {
      const batch = adminDb.batch();
      batch.set(
        stateDocRef,
        {
          userId,
          updatedAt: now,
          devices: updatedStatesByDevice,
        },
        { merge: true }
      );
      const eventsCol = adminDb
        .collection(USER_LOGS_ROOT)
        .doc(userId)
        .collection(USER_LOGS_SUB);
      for (const entry of pendingLogs) {
        batch.set(eventsCol.doc(entry.id), entry.payload);
      }
      await batch.commit();
    } catch (fsWriteErr) {
      console.warn(
        "[NodeHealth] Gagal menulis state/log ke Firestore:",
        fsWriteErr instanceof Error ? fsWriteErr.message : fsWriteErr
      );
    }

    const offlineCount = reports.filter((r) => r.status === "offline").length;
    const lowBatteryCount = reports.filter((r) => r.batteryStatus === "low").length;
    const criticalBatteryCount = reports.filter(
      (r) => r.batteryStatus === "critical"
    ).length;
    const abnormalTempCount = reports.filter(
      (r) => r.tempStatus && r.tempStatus !== "normal"
    ).length;
    const rapidRiseCount = reports.filter((r) => r.tempStatus === "rapid_rise").length;
    const extremeHeatCount = reports.filter(
      (r) => r.tempStatus === "extreme_high" || r.tempStatus === "high_warning"
    ).length;

    return NextResponse.json({
      success: true,
      timestamp: now,
      nodesChecked: reports.length,
      offlineCount,
      lowBatteryCount,
      criticalBatteryCount,
      abnormalTempCount,
      rapidRiseCount,
      extremeHeatCount,
      reports,
    });
  } catch (error: unknown) {
    const details =
      error instanceof Error
        ? error.message.replace(/-----BEGIN[\s\S]*?-----END[^-]+-----/g, "[REDACTED_KEY]")
        : "Unknown error";
    console.error("[NodeHealth] Error running health check:", details);
    return NextResponse.json(
      { error: "Gagal memeriksa kesehatan node", details },
      { status: 500 }
    );
  }
}

export async function GET(request: Request) {
  return POST(request);
}
