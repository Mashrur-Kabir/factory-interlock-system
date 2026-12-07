import Database from "better-sqlite3";

export interface AuditLogEntry {
  id: number;
  junctionId: string;
  action: string;
  direction: string | null;
  mode: string | null;
  detail: Record<string, unknown>;
  createdAt: number;
}

export interface AuditLogFilter {
  junctionId: string;
  action?: string;
  direction?: string;
  mode?: string;
  fromTs?: number;
  toTs?: number;
  limit?: number;
}

// Intentionally exposes ONLY append + read. There is no update()/delete()
// method anywhere in this class — the audit log cannot be mutated through
// this repository's API surface, which is what "immutable audit log" means
// in practice, not just a comment promising not to touch it.
export class AuditLogRepository {
  constructor(private db: Database.Database) {}

  append(
    entry: Omit<AuditLogEntry, "id" | "createdAt"> & { createdAt?: number },
  ): void {
    this.db
      .prepare(
        `
      INSERT INTO audit_log (junction_id, action, direction, mode, detail, created_at)
      VALUES (@junctionId, @action, @direction, @mode, @detail, @createdAt)
    `,
      )
      .run({
        junctionId: entry.junctionId,
        action: entry.action,
        direction: entry.direction ?? null,
        mode: entry.mode ?? null,
        detail: JSON.stringify(entry.detail),
        createdAt: entry.createdAt ?? Date.now(),
      });
  }

  query(filter: AuditLogFilter): AuditLogEntry[] {
    const clauses: string[] = ["junction_id = @junctionId"];
    const params: Record<string, unknown> = { junctionId: filter.junctionId };

    if (filter.action) {
      clauses.push("action = @action");
      params.action = filter.action;
    }
    if (filter.direction) {
      clauses.push("direction = @direction");
      params.direction = filter.direction;
    }
    if (filter.mode) {
      clauses.push("mode = @mode");
      params.mode = filter.mode;
    }
    if (filter.fromTs) {
      clauses.push("created_at >= @fromTs");
      params.fromTs = filter.fromTs;
    }
    if (filter.toTs) {
      clauses.push("created_at <= @toTs");
      params.toTs = filter.toTs;
    }

    const limit = Math.min(filter.limit ?? 200, 1000);
    const rows = this.db
      .prepare(
        `
      SELECT * FROM audit_log
      WHERE ${clauses.join(" AND ")}
      ORDER BY created_at DESC
      LIMIT @limit
    `,
      )
      .all({ ...params, limit }) as Array<{
      id: number;
      junction_id: string;
      action: string;
      direction: string | null;
      mode: string | null;
      detail: string;
      created_at: number;
    }>;

    return rows.map((r) => ({
      id: r.id,
      junctionId: r.junction_id,
      action: r.action,
      direction: r.direction,
      mode: r.mode,
      detail: JSON.parse(r.detail),
      createdAt: r.created_at,
    }));
  }
}
