import { Router } from "express";
import { JunctionActorRegistry } from "../JunctionActorRegistry";
import { telemetryEventSchema } from "../validation";

export function telemetryRouter(registry: JunctionActorRegistry): Router {
  const router = Router();

  router.post("/events", async (req, res) => {
    const parsed = telemetryEventSchema.safeParse(req.body);
    if (!parsed.success) {
      return res
        .status(400)
        .json({ error: "MALFORMED_PAYLOAD", details: parsed.error.issues });
    }

    const body = parsed.data;
    const actor = registry.get(body.junction_id);
    if (!actor) return res.status(404).json({ error: "JUNCTION_NOT_FOUND" });

    const outcome = await actor.ingestTelemetry({
      eventId: body.event_id,
      vehicleId: body.vehicle_id,
      vehicleType: body.vehicle_type,
      eventType: body.event_type,
      direction: body.direction,
      sequenceNo: body.sequence_no,
      timestamp: body.timestamp,
    });

    if (outcome.accepted) return res.status(202).json(outcome);
    return res.status(409).json(outcome);
  });

  return router;
}
