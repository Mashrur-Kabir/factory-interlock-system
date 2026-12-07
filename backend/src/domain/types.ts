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
export type ControllerAckType = "ACK" | "NACK" | "OFFLINE";

export const GROUP_OF: Record<Direction, DirectionGroup> = {
  NORTH: "NS",
  SOUTH: "NS",
  EAST: "EW",
  WEST: "EW",
};

export const DIRECTIONS_OF_GROUP: Record<DirectionGroup, Direction[]> = {
  NS: ["NORTH", "SOUTH"],
  EW: ["EAST", "WEST"],
};

export const OPPOSITE_GROUP: Record<DirectionGroup, DirectionGroup> = {
  NS: "EW",
  EW: "NS",
};

// Priority ordering per spec: EMERGENCY > TRUCK > FORKLIFT > EMPLOYEE_VEHICLE
export const VEHICLE_PRIORITY_WEIGHT: Record<VehicleType, number> = {
  EMERGENCY: 1000,
  TRUCK: 30,
  FORKLIFT: 20,
  EMPLOYEE_VEHICLE: 10,
};

export interface VehicleQueueEntry {
  vehicleId: string;
  vehicleType: VehicleType;
  arrivedAt: number; // epoch ms, used for wait-time scoring
  sequenceNo: number;
}

export interface TelemetryEvent {
  eventId: string;
  vehicleId: string;
  vehicleType: VehicleType;
  eventType: "VEHICLE_ARRIVED" | "VEHICLE_CLEARED";
  direction: Direction;
  sequenceNo: number;
  timestamp: number;
}

export interface SignalsSnapshot {
  NORTH: SignalColor;
  SOUTH: SignalColor;
  EAST: SignalColor;
  WEST: SignalColor;
}

export interface ManualOverrideState {
  requestedGroup: DirectionGroup;
  expiresAt: number;
}

export interface EmergencyState {
  direction: Direction;
  vehicleId: string;
}

export interface JunctionSnapshot {
  junctionId: string;
  mode: JunctionMode;
  phase: Phase;
  activeGroup: DirectionGroup | null;
  desiredSignals: SignalsSnapshot;
  actualSignals: SignalsSnapshot;
  queues: Record<Direction, VehicleQueueEntry[]>;
  manualOverride: ManualOverrideState | null;
  emergencyActive: EmergencyState | null;
  version: number;
  updatedAt: number;
  controllerStatus: "ONLINE" | "OFFLINE" | "UNKNOWN";
}

export type DomainEvent =
  | {
      type: "PHASE_CHANGED";
      snapshot: JunctionSnapshot;
      reason: string;
      timestamp: number;
    }
  | {
      type: "MODE_CHANGED";
      snapshot: JunctionSnapshot;
      reason: string;
      timestamp: number;
    }
  | {
      type: "COMMAND_REJECTED";
      command: string;
      reason: string;
      timestamp: number;
    }
  | {
      type: "TELEMETRY_REJECTED";
      eventId: string;
      reason: string;
      timestamp: number;
    }
  | {
      type: "AUDIT";
      action: string;
      detail: Record<string, unknown>;
      timestamp: number;
    };
