export type Direction = "NORTH" | "SOUTH" | "EAST" | "WEST";
export type DirectionGroup = "NS" | "EW";
export type SignalColor = "GREEN" | "YELLOW" | "RED";
export type Phase = "GREEN" | "YELLOW" | "ALL_RED";
export type JunctionMode = "AUTOMATIC" | "MANUAL" | "EMERGENCY" | "DEGRADED";
export type VehicleType =
  | "EMERGENCY"
  | "TRUCK"
  | "FORKLIFT"
  | "EMPLOYEE_VEHICLE";
export type ControllerStatus = "ONLINE" | "OFFLINE" | "UNKNOWN";

export interface VehicleQueueEntry {
  vehicleId: string;
  vehicleType: VehicleType;
  arrivedAt: number;
  sequenceNo: number;
}

export interface SignalsSnapshot {
  NORTH: SignalColor;
  SOUTH: SignalColor;
  EAST: SignalColor;
  WEST: SignalColor;
}

export interface JunctionSnapshot {
  junctionId: string;
  mode: JunctionMode;
  phase: Phase;
  activeGroup: DirectionGroup | null;
  desiredSignals: SignalsSnapshot;
  actualSignals: SignalsSnapshot;
  queues: Record<Direction, VehicleQueueEntry[]>;
  manualOverride: { requestedGroup: DirectionGroup; expiresAt: number } | null;
  emergencyActive: { direction: Direction; vehicleId: string } | null;
  controllerStatus: ControllerStatus;
  version: number;
  updatedAt: number;
}

export interface AuditLogEntry {
  id: number;
  junctionId: string;
  action: string;
  direction: string | null;
  mode: string | null;
  detail: Record<string, unknown>;
  createdAt: number;
}
