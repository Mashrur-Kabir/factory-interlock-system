import Database from "better-sqlite3";
import path from "path";
import fs from "fs";

export function createDb(dbPath: string): Database.Database {
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL"); // crash-safe, concurrent-read friendly
  db.pragma("foreign_keys = ON");

  db.exec(`
    CREATE TABLE IF NOT EXISTS junctions (
      junction_id         TEXT PRIMARY KEY,
      mode                TEXT NOT NULL,
      phase               TEXT NOT NULL,
      active_group        TEXT,
      desired_signals     TEXT NOT NULL,   -- JSON
      actual_signals      TEXT NOT NULL,   -- JSON
      queues              TEXT NOT NULL,   -- JSON
      manual_override     TEXT,            -- JSON | NULL
      emergency_active    TEXT,            -- JSON | NULL
      controller_status   TEXT NOT NULL DEFAULT 'UNKNOWN',
      version             INTEGER NOT NULL DEFAULT 0,
      created_at          INTEGER NOT NULL,
      updated_at          INTEGER NOT NULL
    );

    -- Append-only. No UPDATE/DELETE statement is ever issued against this
    -- table by application code (see AuditLogRepository — it exposes no
    -- update/delete methods at all, so this is enforced at the API layer too).
    CREATE TABLE IF NOT EXISTS audit_log (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      junction_id   TEXT NOT NULL,
      action        TEXT NOT NULL,
      direction     TEXT,
      mode          TEXT,
      detail        TEXT NOT NULL,   -- JSON
      created_at    INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_junction ON audit_log(junction_id);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at);

    -- Durable idempotency: survives process restart, unlike an in-memory Set.
    CREATE TABLE IF NOT EXISTS telemetry_events (
      event_id      TEXT PRIMARY KEY,
      junction_id   TEXT NOT NULL,
      vehicle_id    TEXT NOT NULL,
      sequence_no   INTEGER NOT NULL,
      received_at   INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_telemetry_vehicle ON telemetry_events(vehicle_id);
  `);

  return db;
}
