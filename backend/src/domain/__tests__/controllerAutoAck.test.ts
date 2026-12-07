import { createDb } from "../../persistence/db";
import { SqliteJunctionRepository } from "../../persistence/SqliteJunctionRepository";
import { AuditLogRepository } from "../../persistence/AuditLogRepository";
import { TelemetryDedupeStore } from "../../persistence/TelemetryDedupeStore";
import { ControllerAdapter } from "../../controller/ControllerAdapter";
import { JunctionActorRegistry } from "../../transport/JunctionActorRegistry";

describe("ControllerAdapter — default auto-ACK keeps actual in sync with desired", () => {
  test("a healthy (default) controller auto-syncs actual signals after a phase change", async () => {
    const db = createDb(":memory:");
    const junctionRepo = new SqliteJunctionRepository(db);
    const auditRepo = new AuditLogRepository(db);
    const dedupeStore = new TelemetryDedupeStore(db);
    const registry = new JunctionActorRegistry(
      db,
      junctionRepo,
      auditRepo,
      dedupeStore,
    );
    const adapter = new ControllerAdapter((id) => registry.get(id));
    registry.attachControllerAdapter(adapter);
    const actor = registry.create("junction-auto");

    await actor.enqueue(() => actor.stateMachine.requestManualGreen("NS"));
    expect(actor.stateMachine.getSnapshot().actualSignals.NORTH).toBe("RED"); // not synced yet

    await new Promise((resolve) => setTimeout(resolve, 600)); // past SIMULATED_ACK_DELAY_MS

    const snap = actor.stateMachine.getSnapshot();
    expect(snap.actualSignals).toEqual(snap.desiredSignals);
    expect(snap.controllerStatus).toBe("ONLINE");

    adapter.dispose();
    registry.dispose();
  });
});
