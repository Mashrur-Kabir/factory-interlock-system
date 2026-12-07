import { z } from "zod";

export const telemetryEventSchema = z.object({
  junction_id: z.string().min(1),
  event_id: z.string().min(1),
  vehicle_id: z.string().min(1),
  vehicle_type: z.enum(["EMERGENCY", "TRUCK", "FORKLIFT", "EMPLOYEE_VEHICLE"]),
  event_type: z.enum(["VEHICLE_ARRIVED", "VEHICLE_CLEARED"]),
  direction: z.enum(["NORTH", "SOUTH", "EAST", "WEST"]),
  sequence_no: z.number().int().nonnegative(),
  timestamp: z.number().int().positive(),
});

const manualGreenRequestSchema = z.object({
  type: z.literal("MANUAL_GREEN_REQUEST"),
  group: z.enum(["NS", "EW"]),
  duration_ms: z.number().int().positive().optional(),
});

const returnToAutomaticSchema = z.object({
  type: z.literal("RETURN_TO_AUTOMATIC"),
});

export const junctionCommandSchema = z.discriminatedUnion("type", [
  manualGreenRequestSchema,
  returnToAutomaticSchema,
]);

export const createJunctionSchema = z.object({
  junction_id: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-zA-Z0-9_-]+$/, "alphanumeric, - and _ only"),
});

export const controllerAckSchema = z.object({
  junction_id: z.string().min(1),
  status: z.enum(["ACK", "NACK", "OFFLINE"]),
  delay_ms: z.number().int().nonnegative().optional(),
});
