-- Meteo Sense Public Status Dashboard (D1 Schema)
-- Stores 5-minute health check snapshots, workload metrics, and public incidents (90-day retention).

CREATE TABLE IF NOT EXISTS service_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  service_key TEXT NOT NULL,
  status TEXT NOT NULL,
  latency_ms INTEGER NOT NULL,
  http_code INTEGER
);

CREATE INDEX IF NOT EXISTS idx_service_snapshots_key_ts
  ON service_snapshots (service_key, ts DESC);

CREATE INDEX IF NOT EXISTS idx_service_snapshots_ts
  ON service_snapshots (ts DESC);

CREATE TABLE IF NOT EXISTS workload_snapshots (
  ts INTEGER PRIMARY KEY,
  cf_requests INTEGER NOT NULL DEFAULT 0,
  cf_errors INTEGER NOT NULL DEFAULT 0,
  cf_subrequests INTEGER NOT NULL DEFAULT 0,
  cpu_p50_ms REAL NOT NULL DEFAULT 0,
  cpu_p99_ms REAL NOT NULL DEFAULT 0,
  nodes_active INTEGER NOT NULL DEFAULT 0,
  nodes_total INTEGER NOT NULL DEFAULT 0,
  avg_ingest_lag_s REAL,
  host_metrics_json TEXT NOT NULL DEFAULT '[]',
  analytics_available INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS incidents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target_key TEXT NOT NULL,
  severity TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  started_at INTEGER NOT NULL,
  resolved_at INTEGER,
  last_notified_at INTEGER,
  consecutive_fails INTEGER NOT NULL DEFAULT 1,
  alert_sent INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_incidents_target_open
  ON incidents (target_key, resolved_at);

CREATE INDEX IF NOT EXISTS idx_incidents_started
  ON incidents (started_at DESC);
