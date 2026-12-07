import express, { Express, Request, Response, NextFunction } from "express";
import cors from "cors";
import { JunctionActorRegistry } from "./JunctionActorRegistry";
import { AuditLogRepository } from "../persistence/AuditLogRepository";
import { telemetryRouter } from "./routes/telemetry";
import { junctionsRouter } from "./routes/junctions";
import { ControllerAdapter } from "../controller/ControllerAdapter";
import { controllerRouter } from "./routes/controller";

export function createApp(
  registry: JunctionActorRegistry,
  auditRepo: AuditLogRepository,
  controllerAdapter: ControllerAdapter,
): Express {
  const app = express();
  app.use(cors());
  app.use(express.json());

  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
  app.use("/api/telemetry", telemetryRouter(registry));
  app.use("/api/junctions", junctionsRouter(registry, auditRepo));
  app.use("/api/controller", controllerRouter(controllerAdapter));

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error("[UnhandledError]", err);
    res.status(500).json({ error: "INTERNAL_ERROR" });
  });

  return app;
}
