import { Router } from "express";
import { ControllerAdapter } from "../../controller/ControllerAdapter";
import { controllerAckSchema } from "../validation";

export function controllerRouter(adapter: ControllerAdapter): Router {
  const router = Router();

  router.post("/ack", async (req, res) => {
    const parsed = controllerAckSchema.safeParse(req.body);
    if (!parsed.success)
      return res
        .status(400)
        .json({ error: "MALFORMED_PAYLOAD", details: parsed.error.issues });

    try {
      await adapter.receiveAck(
        parsed.data.junction_id,
        parsed.data.status,
        parsed.data.delay_ms ?? 0,
      );
      return res.status(202).json({ accepted: true });
    } catch {
      return res.status(404).json({ error: "JUNCTION_NOT_FOUND" });
    }
  });

  return router;
}
