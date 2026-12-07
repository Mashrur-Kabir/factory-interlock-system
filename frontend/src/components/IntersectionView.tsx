"use client";
import { JunctionSnapshot, SignalColor } from "@/types/domain";

function Light({ color, active }: { color: SignalColor; active: boolean }) {
  const base =
    "w-5 h-5 rounded-full border border-black/20 dark:border-white/20 transition-opacity";
  const colorClass = {
    RED: "bg-red-500",
    YELLOW: "bg-yellow-400",
    GREEN: "bg-green-500",
  }[color];
  return (
    <div
      className={`${base} ${colorClass} ${active ? "opacity-100 shadow-[0_0_10px_currentColor]" : "opacity-25"}`}
    />
  );
}

function DirectionSignal({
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
    <div className="flex flex-col items-center gap-1 p-3 rounded-lg border border-black/10 dark:border-white/10">
      <span className="text-xs font-semibold tracking-wide opacity-70">
        {label}
      </span>
      <div className="flex gap-3">
        <div className="flex flex-col items-center gap-1">
          <div className="flex flex-col gap-1">
            {(["RED", "YELLOW", "GREEN"] as SignalColor[]).map((c) => (
              <Light key={c} color={c} active={desired === c} />
            ))}
          </div>
          <span className="text-[10px] opacity-60">desired</span>
        </div>
        <div className="flex flex-col items-center gap-1">
          <div className="flex flex-col gap-1">
            {(["RED", "YELLOW", "GREEN"] as SignalColor[]).map((c) => (
              <Light key={c} color={c} active={actual === c} />
            ))}
          </div>
          <span
            className={`text-[10px] ${diverged ? "text-red-500 font-bold" : "opacity-60"}`}
          >
            actual{diverged ? " ⚠" : ""}
          </span>
        </div>
      </div>
      <span className="text-xs mt-1 opacity-80">Queue: {queueCount}</span>
    </div>
  );
}

const MODE_COLORS: Record<string, string> = {
  AUTOMATIC: "bg-blue-500/15 text-blue-600 dark:text-blue-400",
  MANUAL: "bg-purple-500/15 text-purple-600 dark:text-purple-400",
  EMERGENCY: "bg-red-500/15 text-red-600 dark:text-red-400",
  DEGRADED: "bg-orange-500/15 text-orange-600 dark:text-orange-400",
};

export function IntersectionView({ snapshot }: { snapshot: JunctionSnapshot }) {
  return (
    <div className="rounded-xl border border-black/10 dark:border-white/10 p-4">
      <div className="flex items-center justify-between mb-4">
        <h2 className="font-semibold text-lg">{snapshot.junctionId}</h2>
        <div className="flex gap-2 items-center">
          <span
            className={`text-xs px-2 py-1 rounded-full font-medium ${MODE_COLORS[snapshot.mode] ?? ""}`}
          >
            {snapshot.mode}
          </span>
          <span
            className={`text-xs px-2 py-1 rounded-full font-medium ${
              snapshot.controllerStatus === "ONLINE"
                ? "bg-green-500/15 text-green-600 dark:text-green-400"
                : snapshot.controllerStatus === "OFFLINE"
                  ? "bg-red-500/15 text-red-600 dark:text-red-400"
                  : "bg-gray-500/15 text-gray-500"
            }`}
          >
            Controller: {snapshot.controllerStatus}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 max-w-md mx-auto">
        <DirectionSignal
          label="NORTH"
          desired={snapshot.desiredSignals.NORTH}
          actual={snapshot.actualSignals.NORTH}
          queueCount={snapshot.queues.NORTH.length}
        />
        <DirectionSignal
          label="EAST"
          desired={snapshot.desiredSignals.EAST}
          actual={snapshot.actualSignals.EAST}
          queueCount={snapshot.queues.EAST.length}
        />
        <DirectionSignal
          label="SOUTH"
          desired={snapshot.desiredSignals.SOUTH}
          actual={snapshot.actualSignals.SOUTH}
          queueCount={snapshot.queues.SOUTH.length}
        />
        <DirectionSignal
          label="WEST"
          desired={snapshot.desiredSignals.WEST}
          actual={snapshot.actualSignals.WEST}
          queueCount={snapshot.queues.WEST.length}
        />
      </div>

      <div className="mt-4 text-xs opacity-70 space-y-0.5">
        <div>
          Phase: <span className="font-mono">{snapshot.phase}</span>
        </div>
        {snapshot.manualOverride && (
          <div>
            Manual override: {snapshot.manualOverride.requestedGroup}, expires{" "}
            {new Date(snapshot.manualOverride.expiresAt).toLocaleTimeString()}
          </div>
        )}
        {snapshot.emergencyActive && (
          <div className="text-red-500 font-semibold">
            Emergency active: {snapshot.emergencyActive.direction} (
            {snapshot.emergencyActive.vehicleId})
          </div>
        )}
        <div>
          Version: {snapshot.version} · Updated:{" "}
          {new Date(snapshot.updatedAt).toLocaleTimeString()}
        </div>
      </div>
    </div>
  );
}
