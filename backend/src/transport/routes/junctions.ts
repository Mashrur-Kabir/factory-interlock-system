import { Router } from "express";
import { JunctionActorRegistry } from "../JunctionActorRegistry";
import { AuditLogRepository } from "../../persistence/AuditLogRepository";
import { junctionCommandSchema, createJunctionSchema } from "../validation";

export function junctionsRouter(
  registry: JunctionActorRegistry,
  auditRepo: AuditLogRepository,
): Router {
  const router = Router();

  router.post("/", (req, res) => {
    const parsed = createJunctionSchema.safeParse(req.body);
    if (!parsed.success)
      return res
        .status(400)
        .json({ error: "MALFORMED_PAYLOAD", details: parsed.error.issues });
    try {
      const actor = registry.create(parsed.data.junction_id);
      return res
        .status(201)
        .json({ snapshot: actor.stateMachine.getSnapshot() });
    } catch {
      return res.status(409).json({ error: "JUNCTION_ALREADY_EXISTS" });
    }
  });

  router.get("/", (_req, res) => {
    res.json({
      junctions: registry
        .list()
        .map((id) => registry.get(id)!.stateMachine.getSnapshot()),
    });
  });

  router.get("/:id", (req, res) => {
    const actor = registry.get(req.params.id);
    if (!actor) return res.status(404).json({ error: "JUNCTION_NOT_FOUND" });
    res.json({ snapshot: actor.stateMachine.getSnapshot() });
  });

  router.post("/:id/commands", async (req, res) => {
    const parsed = junctionCommandSchema.safeParse(req.body);
    if (!parsed.success)
      return res
        .status(400)
        .json({ error: "MALFORMED_PAYLOAD", details: parsed.error.issues });

    const actor = registry.get(req.params.id);
    if (!actor) return res.status(404).json({ error: "JUNCTION_NOT_FOUND" });

    const cmd = parsed.data;
    const result = await actor.enqueue(() => {
      if (cmd.type === "MANUAL_GREEN_REQUEST") {
        return actor.stateMachine.requestManualGreen(
          cmd.group,
          cmd.duration_ms,
        );
      }
      actor.stateMachine.returnToAutomatic();
      return { accepted: true as const };
    });

    if (!result.accepted)
      return res.status(409).json({ accepted: false, reason: result.reason });
    res
      .status(202)
      .json({ accepted: true, snapshot: actor.stateMachine.getSnapshot() });
  });

  router.get("/:id/history", (req, res) => {
    const actor = registry.get(req.params.id);
    if (!actor) return res.status(404).json({ error: "JUNCTION_NOT_FOUND" });

    const { action, direction, mode, from, to, limit } = req.query;
    const entries = auditRepo.query({
      junctionId: req.params.id,
      action: action as string | undefined,
      direction: direction as string | undefined,
      mode: mode as string | undefined,
      fromTs: from ? Number(from) : undefined,
      toTs: to ? Number(to) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
    res.json({ entries });
  });

  router.post("/:id/reset", async (req, res) => {
    const actor = registry.get(req.params.id);
    if (!actor) return res.status(404).json({ error: "JUNCTION_NOT_FOUND" });
    const snapshot = await actor.reset();
    res.status(200).json({ snapshot });
  });

  return router;
}
