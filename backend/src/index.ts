import path from "path";
import { createDb } from "./persistence/db";
import { SqliteJunctionRepository } from "./persistence/SqliteJunctionRepository";
import { AuditLogRepository } from "./persistence/AuditLogRepository";
import { TelemetryDedupeStore } from "./persistence/TelemetryDedupeStore";
import { JunctionActorRegistry } from "./transport/JunctionActorRegistry";
import { createApp } from "./transport/app";
import { ControllerAdapter } from "./controller/ControllerAdapter";

const DB_PATH =
  process.env.DB_PATH || path.join(__dirname, "..", "data", "factory.db");
const PORT = Number(process.env.PORT) || 4000;

const db = createDb(DB_PATH);
const junctionRepo = new SqliteJunctionRepository(db);
const auditRepo = new AuditLogRepository(db);
const dedupeStore = new TelemetryDedupeStore(db);

const registry = new JunctionActorRegistry(
  db,
  junctionRepo,
  auditRepo,
  dedupeStore,
);
const controllerAdapter = new ControllerAdapter((id) => registry.get(id));
registry.attachControllerAdapter(controllerAdapter);
registry.rehydrateAll();

if (registry.list().length === 0) {
  // Seed Junction A on first boot only. This is a transport-layer bootstrap
  // convenience, NOT a hardcoded assumption in the domain engine — Junctions
  // B-D are created the same way any junction is: POST /api/junctions.
  registry.create("junction-a");
  console.log(
    "[Bootstrap] No junctions found in DB — created default junction-a",
  );
}

const app = createApp(registry, auditRepo, controllerAdapter);
app.listen(PORT, () => {
  console.log(
    `Factory Interlock backend listening on http://localhost:${PORT}`,
  );
  console.log(`Persisted DB at ${DB_PATH}`);
});
