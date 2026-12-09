"use client";
import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import {
  Direction,
  VehicleType,
  DirectionGroup,
  JunctionSnapshot,
} from "@/types/domain";

function randomId(prefix: string) {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

function describeApiError(body: unknown): string {
  if (body && typeof body === "object") {
    const reason =
      (body as { reason?: string }).reason ??
      (body as { error?: string }).error;
    const map: Record<string, string> = {
      EMERGENCY_IN_PROGRESS:
        "Rejected — an emergency is already active, so manual override cannot take over.",
      VERSION_CONFLICT:
        "Rejected — junction state changed concurrently, please retry.",
      DUPLICATE_EVENT_ID: "Rejected — duplicate event, already processed.",
      OUT_OF_ORDER_SEQUENCE:
        "Rejected — this event arrived out of order for its vehicle.",
      JUNCTION_NOT_FOUND: "Rejected — junction not found.",
      JUNCTION_ALREADY_EXISTS:
        "Rejected — a junction with that id already exists.",
    };
    if (reason && map[reason]) return map[reason];
    if (reason)
      return `Rejected — ${reason.replaceAll("_", " ").toLowerCase()}.`;
  }
  return "Request failed.";
}

function ActionButton({
  label,
  onClick,
  disabled,
  isBusy,
  variant = "default",
}: {
  label: string;
  onClick: () => void;
  disabled: boolean;
  isBusy: boolean;
  variant?: "default" | "danger" | "primary";
}) {
  const palette = {
    default: { border: "var(--border)", color: "var(--foreground)" },
    danger: { border: "var(--danger)", color: "#ff6b6b" },
    primary: { border: "#58a6ff", color: "#58a6ff" },
  }[variant];

  return (
    <button
      disabled={disabled}
      onClick={onClick}
      className={`ctrl-btn ctrl-btn--${variant} text-xs px-2.5 py-1.5 rounded-md border transition-all disabled:opacity-40 disabled:cursor-not-allowed active:scale-95`}
      style={{
        borderColor: palette.border,
        color: palette.color,
        background: "transparent",
      }}
    >
      {isBusy ? "···" : label}
    </button>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="pl-3" style={{ borderLeft: "2px solid var(--border)" }}>
      <div className="text-[11px] mb-1.5" style={{ color: "var(--muted)" }}>
        {title}
      </div>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

interface FloorVehicle {
  id: string;
  vehicleType: VehicleType;
  direction: Direction;
}

export function ControlPanel({
  junctionId,
  snapshot,
  onAction,
}: {
  junctionId: string;
  snapshot: JunctionSnapshot;
  onAction: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [seqByVehicle] = useState(() => new Map<string, number>());
  const isDisabled = busy !== null;
  const [optimistic, setOptimistic] = useState<FloorVehicle[]>([]);

  const serverFloor: FloorVehicle[] = (
    ["NORTH", "SOUTH", "EAST", "WEST"] as Direction[]
  ).flatMap((direction) =>
    (snapshot.queues[direction] ?? []).map((entry) => ({
      id: entry.vehicleId,
      vehicleType: entry.vehicleType,
      direction,
    })),
  );

  const serverIds = new Set(serverFloor.map((v) => v.id));
  const pending: FloorVehicle[] = [
    ...serverFloor,
    ...optimistic.filter((v) => !serverIds.has(v.id)),
  ];

  const [prevSnapshot, setPrevSnapshot] = useState(snapshot);
  if (snapshot !== prevSnapshot) {
    setPrevSnapshot(snapshot);
    setOptimistic((prev) => prev.filter((v) => !serverIds.has(v.id)));
  }

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setLastError(null);
    try {
      await fn();
      onAction();
    } catch (e) {
      setLastError(
        e instanceof ApiError ? describeApiError(e.body) : "Request failed.",
      );
    } finally {
      setBusy(null);
    }
  }

  function nextSeq(vehicleId: string): number {
    const n = (seqByVehicle.get(vehicleId) ?? 0) + 1;
    seqByVehicle.set(vehicleId, n);
    return n;
  }

  function arrive(direction: Direction, vehicleType: VehicleType) {
    const vehicleId = randomId(vehicleType.toLowerCase());
    return run(`arrive-${direction}-${vehicleType}`, async () => {
      await api.sendTelemetry({
        junction_id: junctionId,
        event_id: randomId("evt"),
        vehicle_id: vehicleId,
        vehicle_type: vehicleType,
        event_type: "VEHICLE_ARRIVED",
        direction,
        sequence_no: nextSeq(vehicleId),
        timestamp: Date.now(),
      });
      setOptimistic((prev) => [
        ...prev,
        { id: vehicleId, vehicleType, direction },
      ]);
    });
  }

  function clearVehicle(entry: FloorVehicle) {
    return run(`clear-${entry.id}`, async () => {
      await api.sendTelemetry({
        junction_id: junctionId,
        event_id: randomId("evt"),
        vehicle_id: entry.id,
        vehicle_type: entry.vehicleType,
        event_type: "VEHICLE_CLEARED",
        direction: entry.direction,
        sequence_no: nextSeq(entry.id),
        timestamp: Date.now(),
      });
      setOptimistic((prev) => prev.filter((v) => v.id !== entry.id));
    });
  }

  function manualGreen(group: DirectionGroup) {
    return run(`manual-${group}`, () =>
      api.sendCommand(junctionId, { type: "MANUAL_GREEN_REQUEST", group }),
    );
  }

  function returnAuto() {
    return run("return-auto", () =>
      api.sendCommand(junctionId, { type: "RETURN_TO_AUTOMATIC" }),
    );
  }

  function controllerAck(status: "ACK" | "NACK" | "OFFLINE") {
    return run(`ack-${status}`, () => api.controllerAck(junctionId, status));
  }

  function resetJunction() {
    return run("reset", async () => {
      await api.resetJunction(junctionId);
      setOptimistic([]); // the junction's own queues are wiped server-side; floor list should match
    });
  }

  function stressTest() {
    const now = Date.now();
    const truckId = randomId("truck");
    const emergencyId = randomId("ambulance");
    const forkliftId = randomId("forklift");
    const empId = randomId("emp");

    const jobs: Array<{ promise: Promise<unknown>; vehicle?: FloorVehicle }> = [
      {
        promise: api.sendTelemetry({
          junction_id: junctionId,
          event_id: randomId("evt"),
          vehicle_id: truckId,
          vehicle_type: "TRUCK",
          event_type: "VEHICLE_ARRIVED",
          direction: "NORTH",
          sequence_no: nextSeq(truckId),
          timestamp: now,
        }),
        vehicle: { id: truckId, vehicleType: "TRUCK", direction: "NORTH" },
      },
      {
        promise: api.sendTelemetry({
          junction_id: junctionId,
          event_id: randomId("evt"),
          vehicle_id: emergencyId,
          vehicle_type: "EMERGENCY",
          event_type: "VEHICLE_ARRIVED",
          direction: "EAST",
          sequence_no: nextSeq(emergencyId),
          timestamp: now,
        }),
        vehicle: {
          id: emergencyId,
          vehicleType: "EMERGENCY",
          direction: "EAST",
        },
      },
      {
        promise: api.sendCommand(junctionId, {
          type: "MANUAL_GREEN_REQUEST",
          group: "NS",
        }),
      },
      {
        promise: api.sendTelemetry({
          junction_id: junctionId,
          event_id: randomId("evt"),
          vehicle_id: forkliftId,
          vehicle_type: "FORKLIFT",
          event_type: "VEHICLE_ARRIVED",
          direction: "SOUTH",
          sequence_no: 1,
          timestamp: now,
        }),
        vehicle: {
          id: forkliftId,
          vehicleType: "FORKLIFT",
          direction: "SOUTH",
        },
      },
      {
        promise: api.sendTelemetry({
          junction_id: junctionId,
          event_id: randomId("evt"),
          vehicle_id: empId,
          vehicle_type: "EMPLOYEE_VEHICLE",
          event_type: "VEHICLE_ARRIVED",
          direction: "WEST",
          sequence_no: 1,
          timestamp: now,
        }),
        vehicle: {
          id: empId,
          vehicleType: "EMPLOYEE_VEHICLE",
          direction: "WEST",
        },
      },
    ];

    return run("stress-test", async () => {
      const results = await Promise.allSettled(jobs.map((j) => j.promise));

      const succeeded = jobs
        .map((j, i) => ({ job: j, result: results[i] }))
        .filter(
          ({ job, result }) => job.vehicle && result.status === "fulfilled",
        )
        .map(({ job }) => job.vehicle!);
      if (succeeded.length > 0)
        setOptimistic((prev) => [...prev, ...succeeded]);

      const firstFailure = results.find((r) => r.status === "rejected") as
        | PromiseRejectedResult
        | undefined;
      if (firstFailure) throw firstFailure.reason;
    });
  }

  return (
    <div
      className="rounded-lg p-5 space-y-4"
      style={{ background: "var(--panel)", border: "1px solid var(--border)" }}
    >
      <h3 className="font-medium text-sm">Operator console</h3>

      <Section title="Vehicle arrivals">
        {(
          [
            ["TRUCK", "Truck"],
            ["FORKLIFT", "Forklift"],
            ["EMPLOYEE_VEHICLE", "Employee"],
          ] as [VehicleType, string][]
        ).flatMap(([vehicleType, label]) =>
          (["NORTH", "SOUTH", "EAST", "WEST"] as Direction[]).map((dir) => (
            <ActionButton
              key={`${vehicleType}-${dir}`}
              label={`${label} · ${dir}`}
              onClick={() => arrive(dir, vehicleType)}
              disabled={isDisabled}
              isBusy={busy === `arrive-${dir}-${vehicleType}`}
            />
          )),
        )}
      </Section>

      <Section title="Emergency vehicle">
        {(["NORTH", "SOUTH", "EAST", "WEST"] as Direction[]).map((dir) => (
          <ActionButton
            key={dir}
            label={dir}
            onClick={() => arrive(dir, "EMERGENCY")}
            disabled={isDisabled}
            isBusy={busy === `arrive-${dir}-EMERGENCY`}
            variant="danger"
          />
        ))}
      </Section>

      {pending.length > 0 && (
        <div className="pl-3" style={{ borderLeft: "2px solid var(--border)" }}>
          <div className="text-[11px] mb-1.5" style={{ color: "var(--muted)" }}>
            On the floor
          </div>
          <div
            className="floor-list flex flex-col gap-1 pr-1"
            style={{ maxHeight: "7rem", overflowY: "auto" }}
          >
            {pending.map((v) => (
              <div
                key={v.id}
                className="flex items-center justify-between text-xs rounded-md px-2 py-1"
                style={{ background: "var(--panel-raised)" }}
              >
                <span
                  className="font-mono"
                  style={{
                    color:
                      v.vehicleType === "EMERGENCY"
                        ? "#ff6b6b"
                        : "var(--foreground)",
                  }}
                >
                  {v.vehicleType.toLowerCase()} · {v.direction.toLowerCase()} ·{" "}
                  {v.id}
                </span>
                <button
                  onClick={() => clearVehicle(v)}
                  disabled={isDisabled}
                  className="text-[11px] px-2 py-0.5 rounded transition-all hover:bg-white/10 active:scale-95 disabled:opacity-40"
                  style={{ color: "#58a6ff" }}
                >
                  {busy === `clear-${v.id}` ? "···" : "Clear"}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <Section title="Manual override">
        <ActionButton
          label="Green: NS"
          onClick={() => manualGreen("NS")}
          disabled={isDisabled}
          isBusy={busy === "manual-NS"}
          variant="primary"
        />
        <ActionButton
          label="Green: EW"
          onClick={() => manualGreen("EW")}
          disabled={isDisabled}
          isBusy={busy === "manual-EW"}
          variant="primary"
        />
        <ActionButton
          label="Return to automatic"
          onClick={returnAuto}
          disabled={isDisabled}
          isBusy={busy === "return-auto"}
        />
      </Section>

      <Section title="Controller simulation">
        <ActionButton
          label="Send ACK"
          onClick={() => controllerAck("ACK")}
          disabled={isDisabled}
          isBusy={busy === "ack-ACK"}
        />
        <ActionButton
          label="Send NACK"
          onClick={() => controllerAck("NACK")}
          disabled={isDisabled}
          isBusy={busy === "ack-NACK"}
          variant="danger"
        />
        <ActionButton
          label="Go offline"
          onClick={() => controllerAck("OFFLINE")}
          disabled={isDisabled}
          isBusy={busy === "ack-OFFLINE"}
          variant="danger"
        />
      </Section>

      <Section title="Testing">
        <ActionButton
          label="Reset junction"
          onClick={resetJunction}
          disabled={isDisabled}
          isBusy={busy === "reset"}
          variant="danger"
        />
      </Section>

      <div className="pt-3" style={{ borderTop: "1px solid var(--border)" }}>
        <ActionButton
          label="Concurrent stress test · 5 events"
          onClick={stressTest}
          disabled={isDisabled}
          isBusy={busy === "stress-test"}
          variant="primary"
        />
      </div>

      {lastError && (
        <div className="text-xs" style={{ color: "var(--danger)" }}>
          {lastError}
        </div>
      )}
    </div>
  );
}
