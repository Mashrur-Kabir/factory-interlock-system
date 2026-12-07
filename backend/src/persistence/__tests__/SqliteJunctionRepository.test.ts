import Database from "better-sqlite3";
import { createDb } from "../db";
import { SqliteJunctionRepository } from "../SqliteJunctionRepository";
import { JunctionSnapshot } from "../../domain/types";

function emptySnapshot(id: string): JunctionSnapshot {
  const red = { NORTH: "RED", SOUTH: "RED", EAST: "RED", WEST: "RED" } as const;
  return {
    junctionId: id,
    mode: "AUTOMATIC",
    phase: "ALL_RED",
    activeGroup: null,
    desiredSignals: { ...red },
    actualSignals: { ...red },
    queues: { NORTH: [], SOUTH: [], EAST: [], WEST: [] },
    manualOverride: null,
    emergencyActive: null,
    version: 0,
    updatedAt: Date.now(),
    controllerStatus: "UNKNOWN",
  };
}

describe("SqliteJunctionRepository — optimistic locking & restart survival", () => {
  let db: Database.Database;
  let repo: SqliteJunctionRepository;

  beforeEach(() => {
    db = createDb(":memory:");
    repo = new SqliteJunctionRepository(db);
  });

  afterEach(() => db.close());

  test("create then findById round-trips correctly", () => {
    repo.create(emptySnapshot("junction-a"));
    const found = repo.findById("junction-a");
    expect(found?.junctionId).toBe("junction-a");
    expect(found?.version).toBe(0);
  });

  test("save succeeds when version matches, and increments it", () => {
    repo.create(emptySnapshot("junction-a"));
    const snap = repo.findById("junction-a")!;
    snap.mode = "MANUAL";
    const result = repo.save(snap, 0);
    expect(result.ok).toBe(true);
    expect(repo.findById("junction-a")?.mode).toBe("MANUAL");
    expect(repo.findById("junction-a")?.version).toBe(1);
  });

  test("save REJECTS a stale write — concurrent-write race condition is caught", () => {
    repo.create(emptySnapshot("junction-a"));
    const snap = repo.findById("junction-a")!;

    // Simulate two concurrent handlers both reading version 0...
    const resultA = repo.save({ ...snap, mode: "MANUAL" }, 0);
    expect(resultA.ok).toBe(true); // first writer wins

    // ...the second writer's save, still using stale expectedVersion 0, must fail.
    const resultB = repo.save({ ...snap, mode: "EMERGENCY" }, 0);
    expect(resultB.ok).toBe(false);
    if (!resultB.ok) expect(resultB.reason).toBe("VERSION_CONFLICT");

    // Data reflects the winner only — no silent overwrite/corruption.
    expect(repo.findById("junction-a")?.mode).toBe("MANUAL");
  });

  test("simulated restart: new db connection to the same file still has the data", () => {
    const fs = require("fs");
    const path = require("path");
    const tmpPath = path.join(__dirname, "test-restart.db");
    if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);

    const db1 = createDb(tmpPath);
    new SqliteJunctionRepository(db1).create(emptySnapshot("junction-a"));
    db1.close(); // simulates process death

    const db2 = createDb(tmpPath); // simulates process restart
    const recovered = new SqliteJunctionRepository(db2).findById("junction-a");
    expect(recovered?.junctionId).toBe("junction-a");
    db2.close();
    fs.unlinkSync(tmpPath);
    if (fs.existsSync(tmpPath + "-wal")) fs.unlinkSync(tmpPath + "-wal");
    if (fs.existsSync(tmpPath + "-shm")) fs.unlinkSync(tmpPath + "-shm");
  });
});
