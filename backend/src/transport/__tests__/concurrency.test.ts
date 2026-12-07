import request from "supertest";
import { createDb } from "../../persistence/db";
import { SqliteJunctionRepository } from "../../persistence/SqliteJunctionRepository";
import { AuditLogRepository } from "../../persistence/AuditLogRepository";
import { TelemetryDedupeStore } from "../../persistence/TelemetryDedupeStore";
import { JunctionActorRegistry } from "../JunctionActorRegistry";
import { createApp } from "../app";
import { ControllerAdapter } from "../../controller/ControllerAdapter";

let registry: JunctionActorRegistry;
let controllerAdapter: ControllerAdapter;

function buildApp() {
  const db = createDb(":memory:");
  const junctionRepo = new SqliteJunctionRepository(db);
  const auditRepo = new AuditLogRepository(db);
  const dedupeStore = new TelemetryDedupeStore(db);
  registry = new JunctionActorRegistry(
    db,
    junctionRepo,
    auditRepo,
    dedupeStore,
  );
  registry.create("junction-test");
  controllerAdapter = new ControllerAdapter((id) => registry.get(id));
  registry.attachControllerAdapter(controllerAdapter);
  return createApp(registry, auditRepo, controllerAdapter);
}

afterEach(() => {
  controllerAdapter?.dispose();
  registry?.dispose();
});

describe("Concurrency: events milliseconds apart must not corrupt state", () => {
  test("5 simultaneous requests (incl. a duplicate and an emergency) resolve consistently", async () => {
    const app = buildApp();
    const now = Date.now();

    const payloads = [
      {
        junction_id: "junction-test",
        event_id: "e1",
        vehicle_id: "truck-1",
        vehicle_type: "TRUCK",
        event_type: "VEHICLE_ARRIVED",
        direction: "NORTH",
        sequence_no: 1,
        timestamp: now,
      },
      {
        junction_id: "junction-test",
        event_id: "e2",
        vehicle_id: "emg-1",
        vehicle_type: "EMERGENCY",
        event_type: "VEHICLE_ARRIVED",
        direction: "EAST",
        sequence_no: 1,
        timestamp: now,
      },
      {
        junction_id: "junction-test",
        event_id: "e3",
        vehicle_id: "forklift-1",
        vehicle_type: "FORKLIFT",
        event_type: "VEHICLE_ARRIVED",
        direction: "SOUTH",
        sequence_no: 1,
        timestamp: now,
      },
      {
        junction_id: "junction-test",
        event_id: "e4",
        vehicle_id: "emp-1",
        vehicle_type: "EMPLOYEE_VEHICLE",
        event_type: "VEHICLE_ARRIVED",
        direction: "WEST",
        sequence_no: 1,
        timestamp: now,
      },
      {
        junction_id: "junction-test",
        event_id: "e1",
        vehicle_id: "truck-1",
        vehicle_type: "TRUCK",
        event_type: "VEHICLE_ARRIVED",
        direction: "NORTH",
        sequence_no: 1,
        timestamp: now,
      }, // duplicate of e1
    ];

    // No await between dispatches — this genuinely races the server.
    const responses = await Promise.all(
      payloads.map((p) => request(app).post("/api/telemetry/events").send(p)),
    );

    expect(responses[0].status).toBe(202);
    expect(responses[4].status).toBe(409); // duplicate event_id correctly rejected

    const snapRes = await request(app).get("/api/junctions/junction-test");
    const snap = snapRes.body.snapshot;

    expect(snap.queues.NORTH.length).toBe(1);
    expect(snap.queues.EAST.length).toBe(1);
    expect(snap.queues.SOUTH.length).toBe(1);
    expect(snap.queues.WEST.length).toBe(1);
    expect(snap.mode).toBe("EMERGENCY"); // emergency vehicle correctly preempted
  });

  test("malformed payload is rejected with 400, not a crash", async () => {
    const app = buildApp();
    const res = await request(app)
      .post("/api/telemetry/events")
      .send({ junction_id: "junction-test" });
    expect(res.status).toBe(400);
  });
});
