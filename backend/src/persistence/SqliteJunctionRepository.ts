import Database from "better-sqlite3";
import { JunctionRepository, SaveResult } from "./JunctionRepository";
import { JunctionSnapshot, SignalsSnapshot } from "../domain/types";

interface Row {
  junction_id: string;
  mode: string;
  phase: string;
  active_group: string | null;
  desired_signals: string;
  actual_signals: string;
  queues: string;
  manual_override: string | null;
  emergency_active: string | null;
  controller_status: string;
  version: number;
  created_at: number;
  updated_at: number;
}

const VALID_CONTROLLER_STATUSES = new Set<JunctionSnapshot["controllerStatus"]>(
  ["ONLINE", "OFFLINE", "UNKNOWN"],
);

function parseControllerStatus(
  raw: string,
): JunctionSnapshot["controllerStatus"] {
  return VALID_CONTROLLER_STATUSES.has(
    raw as JunctionSnapshot["controllerStatus"],
  )
    ? (raw as JunctionSnapshot["controllerStatus"])
    : "UNKNOWN";
}

function rowToSnapshot(row: Row): JunctionSnapshot {
  return {
    junctionId: row.junction_id,
    mode: row.mode as JunctionSnapshot["mode"],
    phase: row.phase as JunctionSnapshot["phase"],
    activeGroup: row.active_group as JunctionSnapshot["activeGroup"],
    desiredSignals: JSON.parse(row.desired_signals) as SignalsSnapshot,
    actualSignals: JSON.parse(row.actual_signals) as SignalsSnapshot,
    queues: JSON.parse(row.queues),
    manualOverride: row.manual_override
      ? JSON.parse(row.manual_override)
      : null,
    emergencyActive: row.emergency_active
      ? JSON.parse(row.emergency_active)
      : null,
    version: row.version,
    updatedAt: row.updated_at,
    controllerStatus: parseControllerStatus(row.controller_status),
  };
}

export class SqliteJunctionRepository implements JunctionRepository {
  constructor(private db: Database.Database) {}

  create(snapshot: JunctionSnapshot): void {
    const now = Date.now();
    this.db
      .prepare(
        `
      INSERT INTO junctions
        (junction_id, mode, phase, active_group, desired_signals, actual_signals,
         queues, manual_override, emergency_active, controller_status, version,
         created_at, updated_at)
      VALUES (@junctionId, @mode, @phase, @activeGroup, @desiredSignals, @actualSignals,
              @queues, @manualOverride, @emergencyActive, 'UNKNOWN', @version,
              @createdAt, @updatedAt)
    `,
      )
      .run({
        junctionId: snapshot.junctionId,
        mode: snapshot.mode,
        phase: snapshot.phase,
        activeGroup: snapshot.activeGroup,
        desiredSignals: JSON.stringify(snapshot.desiredSignals),
        actualSignals: JSON.stringify(snapshot.actualSignals),
        queues: JSON.stringify(snapshot.queues),
        manualOverride: snapshot.manualOverride
          ? JSON.stringify(snapshot.manualOverride)
          : null,
        emergencyActive: snapshot.emergencyActive
          ? JSON.stringify(snapshot.emergencyActive)
          : null,
        version: snapshot.version,
        createdAt: now,
        updatedAt: now,
      });
  }

  findById(junctionId: string): JunctionSnapshot | null {
    const row = this.db
      .prepare(`SELECT * FROM junctions WHERE junction_id = ?`)
      .get(junctionId) as Row | undefined;
    return row ? rowToSnapshot(row) : null;
  }

  findAll(): JunctionSnapshot[] {
    const rows = this.db
      .prepare(`SELECT * FROM junctions ORDER BY created_at ASC`)
      .all() as Row[];
    return rows.map(rowToSnapshot);
  }

  save(snapshot: JunctionSnapshot, expectedVersion: number): SaveResult {
    const newVersion = expectedVersion + 1;
    const result = this.db
      .prepare(
        `
      UPDATE junctions SET
        mode = @mode,
        phase = @phase,
        active_group = @activeGroup,
        desired_signals = @desiredSignals,
        actual_signals = @actualSignals,
        queues = @queues,
        manual_override = @manualOverride,
        emergency_active = @emergencyActive,
        controller_status = @controllerStatus,
        version = @newVersion,
        updated_at = @updatedAt
      WHERE junction_id = @junctionId AND version = @expectedVersion
    `,
      )
      .run({
        junctionId: snapshot.junctionId,
        mode: snapshot.mode,
        phase: snapshot.phase,
        activeGroup: snapshot.activeGroup,
        desiredSignals: JSON.stringify(snapshot.desiredSignals),
        actualSignals: JSON.stringify(snapshot.actualSignals),
        queues: JSON.stringify(snapshot.queues),
        manualOverride: snapshot.manualOverride
          ? JSON.stringify(snapshot.manualOverride)
          : null,
        emergencyActive: snapshot.emergencyActive
          ? JSON.stringify(snapshot.emergencyActive)
          : null,
        controllerStatus: snapshot.controllerStatus,
        newVersion,
        updatedAt: Date.now(),
        expectedVersion,
      });

    if (result.changes === 0) {
      const current = this.findById(snapshot.junctionId);
      return {
        ok: false,
        reason: "VERSION_CONFLICT",
        currentVersion: current?.version ?? -1,
      };
    }
    return { ok: true, newVersion };
  }

  updateControllerStatus(junctionId: string, status: string): void {
    this.db
      .prepare(
        `UPDATE junctions SET controller_status = ? WHERE junction_id = ?`,
      )
      .run(status, junctionId);
  }
}
