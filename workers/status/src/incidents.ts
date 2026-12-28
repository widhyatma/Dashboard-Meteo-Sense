// workers/status/src/incidents.ts
// Anti-spam incident state machine backed by D1 + optional Telegram Bot HTML alerts.
// Never logs TELEGRAM_BOT_TOKEN or full Telegram API URLs.

import { SERVICE_DEFINITIONS } from "./checks";
import type { Env, NodeAggregate, ServiceCheckResult } from "./types";

const SERVICE_FAIL_THRESHOLD = 2; // 2x5min = 10 min before alerting
const NODE_OFFLINE_THRESHOLD = 3; // 3x5min = 15 min before alerting

interface OpenIncidentRow {
  id: number;
  target_key: string;
  severity: string;
  title: string;
  started_at: number;
  consecutive_fails: number;
  alert_sent: number;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function formatWib(unixSec: number): string {
  const d = new Date((unixSec + 7 * 3600) * 1000);
  const iso = d.toISOString().replace("T", " ").slice(0, 19);
  return `${iso} WIB`;
}

async function sendTelegramAlert(env: Env, htmlMessage: string): Promise<boolean> {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) return false;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7_000);
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: htmlMessage,
        parse_mode: "HTML",
        disable_web_page_preview: true,
      }),
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function getServiceDisplayName(key: string): string {
  return SERVICE_DEFINITIONS.find((s) => s.key === key)?.name ?? key;
}

async function handleTargetTransition(
  env: Env,
  nowSec: number,
  targetKey: string,
  label: string,
  isFailing: boolean,
  severity: "major" | "minor",
  detail: string,
  alertThreshold: number
): Promise<void> {
  const db = env.STATUS_DB;
  const open = await db
    .prepare(
      "SELECT id, target_key, severity, title, started_at, consecutive_fails, alert_sent FROM incidents WHERE target_key = ? AND resolved_at IS NULL ORDER BY id DESC LIMIT 1"
    )
    .bind(targetKey)
    .first<OpenIncidentRow>();

  if (isFailing) {
    if (!open) {
      const title =
        severity === "major" ? `${label} tidak dapat diakses` : `${label} mengalami degradasi`;
      const inserted = await db
        .prepare(
          "INSERT INTO incidents (target_key, severity, title, detail, started_at, consecutive_fails, alert_sent) VALUES (?, ?, ?, ?, ?, 1, 0)"
        )
        .bind(targetKey, severity, title, detail, nowSec)
        .run();

      if (alertThreshold <= 1 && inserted.meta?.last_row_id) {
        const sent = await sendTelegramAlert(
          env,
          `<b>${severity === "major" ? "GANGGUAN" : "PERINGATAN"}</b>: ${escapeHtml(title)}\n` +
            `Detail: ${escapeHtml(detail)}\n` +
            `Waktu: ${formatWib(nowSec)}\n` +
            `Status: https://status.jeris.web.id`
        );
        if (sent) {
          await db
            .prepare("UPDATE incidents SET alert_sent = 1, last_notified_at = ? WHERE id = ?")
            .bind(nowSec, inserted.meta.last_row_id)
            .run();
        }
      }
      return;
    }

    const nextFails = open.consecutive_fails + 1;
    await db
      .prepare("UPDATE incidents SET consecutive_fails = ?, detail = ?, severity = ? WHERE id = ?")
      .bind(nextFails, detail, severity, open.id)
      .run();

    if (open.alert_sent === 0 && nextFails >= alertThreshold) {
      const sent = await sendTelegramAlert(
        env,
        `<b>${severity === "major" ? "GANGGUAN" : "PERINGATAN"}</b>: ${escapeHtml(open.title)}\n` +
          `Detail: ${escapeHtml(detail)}\n` +
          `Durasi: ~${nextFails * 5} menit\n` +
          `Waktu: ${formatWib(nowSec)}\n` +
          `Status: https://status.jeris.web.id`
      );
      if (sent) {
        await db
          .prepare("UPDATE incidents SET alert_sent = 1, last_notified_at = ? WHERE id = ?")
          .bind(nowSec, open.id)
          .run();
      }
    }
    return;
  }

  // Recovered / healthy
  if (open) {
    await db
      .prepare("UPDATE incidents SET resolved_at = ? WHERE target_key = ? AND resolved_at IS NULL")
      .bind(nowSec, targetKey)
      .run();

    if (open.alert_sent === 1) {
      const durationMin = Math.max(1, Math.round((nowSec - open.started_at) / 60));
      await sendTelegramAlert(
        env,
        `<b>PULIH</b>: ${escapeHtml(label)} kembali normal\n` +
          `Durasi gangguan: ~${durationMin} menit\n` +
          `Waktu: ${formatWib(nowSec)}\n` +
          `Status: https://status.jeris.web.id`
      );
    }
  }
}

export async function evaluateIncidentsAndAlert(
  env: Env,
  nowSec: number,
  checks: ServiceCheckResult[],
  pipeline: NodeAggregate
): Promise<void> {
  for (const c of checks) {
    if (c.status === "unknown") continue;
    const isFailing = c.status === "down" || c.status === "degraded";
    const severity: "major" | "minor" = c.status === "down" ? "major" : "minor";
    const label = getServiceDisplayName(c.key);
    const detail =
      c.status === "down"
        ? `HTTP ${c.httpCode ?? "ERR"} (${c.latencyMs} ms)`
        : `Latensi tinggi (${c.latencyMs} ms)`;

    await handleTargetTransition(
      env,
      nowSec,
      c.key,
      label,
      isFailing,
      severity,
      detail,
      SERVICE_FAIL_THRESHOLD
    );
  }

  // Anonymous IoT node offline check (backed by parallel RTDB leaf + Firestore runtime)
  if (pipeline.total > 0 && pipeline.active >= 0) {
    const offlineCount = Math.max(0, pipeline.total - pipeline.active);
    const hasOffline = offlineCount > 0 && pipeline.active < pipeline.total;
    const hasPipelineSource = checks.some(
      (c) =>
        (c.key === "firebase_rtdb" || c.key === "firestore_registry") &&
        c.status !== "unknown"
    );

    if (hasPipelineSource) {
      await handleTargetTransition(
        env,
        nowSec,
        "iot_pipeline",
        "Pipeline Sensor IoT",
        hasOffline,
        pipeline.active === 0 ? "major" : "minor",
        `${pipeline.active}/${pipeline.total} node aktif (${offlineCount} tidak mengirim data > 15 menit)`,
        NODE_OFFLINE_THRESHOLD
      );
    }
  }
}
