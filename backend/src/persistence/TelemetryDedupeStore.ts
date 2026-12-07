import Database from "better-sqlite3";

// Backs idempotency with durable storage. The domain engine's in-memory
// seenEventIds Set (Commit 2) is the fast path; this is the source of truth
// that survives a process crash/restart, consulted on boot to rehydrate it.
export class TelemetryDedupeStore {
  constructor(private db: Database.Database) {}

  has(eventId: string): boolean {
    const row = this.db
      .prepare(`SELECT 1 FROM telemetry_events WHERE event_id = ?`)
      .get(eventId);
    return !!row;
  }

  record(
    eventId: string,
    junctionId: string,
    vehicleId: string,
    sequenceNo: number,
  ): void {
    // INSERT OR IGNORE: if two requests race on the same event_id, the
    // second write is a harmless no-op rather than a thrown constraint error.
    this.db
      .prepare(
        `
      INSERT OR IGNORE INTO telemetry_events (event_id, junction_id, vehicle_id, sequence_no, received_at)
      VALUES (?, ?, ?, ?, ?)
    `,
      )
      .run(eventId, junctionId, vehicleId, sequenceNo, Date.now());
  }

  allEventIdsForJunction(junctionId: string): string[] {
    const rows = this.db
      .prepare(`SELECT event_id FROM telemetry_events WHERE junction_id = ?`)
      .all(junctionId) as Array<{ event_id: string }>;
    return rows.map((r) => r.event_id);
  }

  lastSequenceByVehicle(junctionId: string): Record<string, number> {
    const rows = this.db
      .prepare(
        `
      SELECT vehicle_id, MAX(sequence_no) as max_seq FROM telemetry_events
      WHERE junction_id = ? GROUP BY vehicle_id
    `,
      )
      .all(junctionId) as Array<{ vehicle_id: string; max_seq: number }>;
    const out: Record<string, number> = {};
    for (const r of rows) out[r.vehicle_id] = r.max_seq;
    return out;
  }
}
