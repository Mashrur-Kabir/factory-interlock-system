import express, { Express, Request, Response, NextFunction } from "express";
import cors from "cors";
import { JunctionActorRegistry } from "./JunctionActorRegistry";
import { AuditLogRepository } from "../persistence/AuditLogRepository";
import { telemetryRouter } from "./routes/telemetry";
import { junctionsRouter } from "./routes/junctions";

export function createApp(
  registry: JunctionActorRegistry,
  auditRepo: AuditLogRepository,
): Express {
  const app = express();
  app.use(cors());
  app.use(express.json());

  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
  app.use("/api/telemetry", telemetryRouter(registry));
  app.use("/api/junctions", junctionsRouter(registry, auditRepo));

  // Catches any unhandled throw so a bug never crashes the process mid-transition
  // (the exact scenario the crash-recovery requirement guards against).
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error("[UnhandledError]", err);
    res.status(500).json({ error: "INTERNAL_ERROR" });
  });

  return app;
}
