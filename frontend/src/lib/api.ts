import {
  JunctionSnapshot,
  AuditLogEntry,
  Direction,
  VehicleType,
  DirectionGroup,
} from "@/types/domain";

const BASE = "/api";

class ApiError extends Error {
  constructor(
    public status: number,
    public body: unknown,
  ) {
    super(`API error ${status}`);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, body);
  return body as T;
}

export { ApiError };

export const api = {
  health: () => request<{ status: string }>("/health"),

  listJunctions: () => request<{ junctions: JunctionSnapshot[] }>("/junctions"),

  getJunction: (id: string) =>
    request<{ snapshot: JunctionSnapshot }>(`/junctions/${id}`),

  createJunction: (junctionId: string) =>
    request<{ snapshot: JunctionSnapshot }>("/junctions", {
      method: "POST",
      body: JSON.stringify({ junction_id: junctionId }),
    }),

  sendCommand: (
    junctionId: string,
    command:
      | {
          type: "MANUAL_GREEN_REQUEST";
          group: DirectionGroup;
          duration_ms?: number;
        }
      | { type: "RETURN_TO_AUTOMATIC" },
  ) =>
    request<{
      accepted: boolean;
      snapshot?: JunctionSnapshot;
      reason?: string;
    }>(`/junctions/${junctionId}/commands`, {
      method: "POST",
      body: JSON.stringify(command),
    }),

  getHistory: (
    junctionId: string,
    filters: Record<string, string | number | undefined> = {},
  ) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(filters))
      if (v !== undefined) q.set(k, String(v));
    const qs = q.toString();
    return request<{ entries: AuditLogEntry[] }>(
      `/junctions/${junctionId}/history${qs ? `?${qs}` : ""}`,
    );
  },

  sendTelemetry: (payload: {
    junction_id: string;
    event_id: string;
    vehicle_id: string;
    vehicle_type: VehicleType;
    event_type: "VEHICLE_ARRIVED" | "VEHICLE_CLEARED";
    direction: Direction;
    sequence_no: number;
    timestamp: number;
  }) =>
    request<{ accepted: boolean; reason?: string }>("/telemetry/events", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  controllerAck: (
    junctionId: string,
    status: "ACK" | "NACK" | "OFFLINE",
    delayMs?: number,
  ) =>
    request<{ accepted: boolean }>("/controller/ack", {
      method: "POST",
      body: JSON.stringify({
        junction_id: junctionId,
        status,
        delay_ms: delayMs,
      }),
    }),

  resetJunction: (junctionId: string) =>
    request<{ snapshot: JunctionSnapshot }>(`/junctions/${junctionId}/reset`, {
      method: "POST",
    }),
};
