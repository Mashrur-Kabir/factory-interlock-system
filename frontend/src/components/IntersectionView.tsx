"use client";
import { JunctionSnapshot, SignalColor } from "@/types/domain";

function Light({ color, active }: { color: SignalColor; active: boolean }) {
  const colorVar = {
    RED: "var(--signal-red)",
    YELLOW: "var(--signal-yellow)",
    GREEN: "var(--signal-green)",
  }[color];
  return (
    <span
      className="block w-2.5 h-2.5 rounded-full border transition-all"
      style={{
        background: active ? colorVar : "transparent",
        borderColor: colorVar,
        boxShadow: active ? `0 0 7px ${colorVar}` : "none",
        opacity: active ? 1 : 0.35,
      }}
    />
  );
}

function Bay({
  label,
  desired,
  actual,
  queueCount,
}: {
  label: string;
  desired: SignalColor;
  actual: SignalColor;
  queueCount: number;
}) {
  const diverged = desired !== actual;
  return (
    <div className="flex flex-col items-center gap-1">
      <span
        className="text-[11px] tracking-wide"
        style={{ color: "var(--muted)" }}
      >
        {label}
      </span>
      <div className="flex gap-2.5">
        <div className="flex flex-col items-center gap-0.5">
          <div className="flex flex-col gap-0.5">
            {(["RED", "YELLOW", "GREEN"] as SignalColor[]).map((c) => (
              <Light key={c} color={c} active={desired === c} />
            ))}
          </div>
          <span className="text-[9px]" style={{ color: "var(--muted)" }}>
            desired
          </span>
        </div>
        <div className="flex flex-col items-center gap-0.5">
          <div className="flex flex-col gap-0.5">
            {(["RED", "YELLOW", "GREEN"] as SignalColor[]).map((c) => (
              <Light key={c} color={c} active={actual === c} />
            ))}
          </div>
          <span
            className="text-[9px]"
            style={{ color: diverged ? "var(--accent-amber)" : "var(--muted)" }}
          >
            actual{diverged ? " !" : ""}
          </span>
        </div>
      </div>
      <span className="font-mono text-[11px]" style={{ color: "var(--muted)" }}>
        Q{queueCount}
      </span>
    </div>
  );
}

const MODE_STYLE: Record<string, { bg: string; fg: string }> = {
  AUTOMATIC: { bg: "rgba(88,166,255,0.15)", fg: "#58a6ff" },
  MANUAL: { bg: "rgba(188,140,255,0.15)", fg: "#bc8cff" },
  EMERGENCY: { bg: "rgba(220,38,38,0.18)", fg: "#ff6b6b" },
  DEGRADED: { bg: "rgba(245,165,36,0.18)", fg: "var(--accent-amber)" },
};

export function IntersectionView({ snapshot }: { snapshot: JunctionSnapshot }) {
  const modeStyle = MODE_STYLE[snapshot.mode] ?? MODE_STYLE.AUTOMATIC;
  return (
    <div
      className="rounded-lg p-5"
      style={{ background: "var(--panel)", border: "1px solid var(--border)" }}
    >
      <div className="mb-5 flex items-baseline justify-between">
        <h2 className="text-lg font-medium">{snapshot.junctionId}</h2>
        <span
          className="font-mono text-[11px]"
          style={{ color: "var(--muted)" }}
        >
          v{snapshot.version}
        </span>
      </div>

      <div
        className="grid gap-3 mx-auto max-w-sm"
        style={{
          gridTemplateColumns: "1fr 1.6fr 1fr",
          gridTemplateRows: "1fr 1.6fr 1fr",
        }}
      >
        <div />
        <Bay
          label="NORTH"
          desired={snapshot.desiredSignals.NORTH}
          actual={snapshot.actualSignals.NORTH}
          queueCount={snapshot.queues.NORTH.length}
        />
        <div />

        <Bay
          label="WEST"
          desired={snapshot.desiredSignals.WEST}
          actual={snapshot.actualSignals.WEST}
          queueCount={snapshot.queues.WEST.length}
        />

        <div
          className="flex flex-col items-center justify-center gap-1.5 rounded-md px-2 py-3"
          style={{
            background: "var(--panel-raised)",
            border: "1px solid var(--border)",
          }}
        >
          <span
            className="text-[10px] px-2 py-0.5 rounded-full font-medium"
            style={{ background: modeStyle.bg, color: modeStyle.fg }}
          >
            {snapshot.mode}
          </span>
          <span
            className="font-mono text-[11px]"
            style={{ color: "var(--muted)" }}
          >
            {snapshot.phase}
          </span>
          <span
            className="font-mono text-[10px]"
            style={{
              color:
                snapshot.controllerStatus === "ONLINE"
                  ? "var(--signal-green)"
                  : snapshot.controllerStatus === "OFFLINE"
                    ? "var(--danger)"
                    : "var(--muted)",
            }}
          >
            PLC: {snapshot.controllerStatus}
          </span>
        </div>

        <Bay
          label="EAST"
          desired={snapshot.desiredSignals.EAST}
          actual={snapshot.actualSignals.EAST}
          queueCount={snapshot.queues.EAST.length}
        />

        <div />
        <Bay
          label="SOUTH"
          desired={snapshot.desiredSignals.SOUTH}
          actual={snapshot.actualSignals.SOUTH}
          queueCount={snapshot.queues.SOUTH.length}
        />
        <div />
      </div>

      <div
        className="mt-5 pt-3 space-y-1 text-[11px]"
        style={{ borderTop: "1px solid var(--border)", color: "var(--muted)" }}
      >
        {snapshot.manualOverride && (
          <div>
            Manual override holding{" "}
            <span className="font-mono">
              {snapshot.manualOverride.requestedGroup}
            </span>{" "}
            until{" "}
            {new Date(snapshot.manualOverride.expiresAt).toLocaleTimeString()}
          </div>
        )}
        {snapshot.emergencyActive && (
          <div
            className="emergency-blink font-medium"
            style={{ color: "var(--danger)" }}
          >
            Emergency hold: {snapshot.emergencyActive.direction} ·{" "}
            <span className="font-mono">
              {snapshot.emergencyActive.vehicleId}
            </span>
          </div>
        )}
        <div className="font-mono">
          Updated {new Date(snapshot.updatedAt).toLocaleTimeString()}
        </div>
      </div>
    </div>
  );
}
