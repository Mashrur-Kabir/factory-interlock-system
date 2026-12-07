"use client";
import { useState } from "react";
import { useAuditLog, AuditFilters } from "@/lib/useAuditLog";

const ACTIONS = [
  "PHASE_CHANGED",
  "MODE_CHANGED",
  "COMMAND_REJECTED",
  "TELEMETRY_REJECTED",
  "EMERGENCY_QUEUED",
];
const MODES = ["AUTOMATIC", "MANUAL", "EMERGENCY", "DEGRADED"];
const GROUPS = ["NS", "EW"];
const LIMITS = [25, 50, 100, 200];

const ACTION_COLOR: Record<string, string> = {
  PHASE_CHANGED: "#58a6ff",
  MODE_CHANGED: "#bc8cff",
  COMMAND_REJECTED: "#ff6b6b",
  TELEMETRY_REJECTED: "#ff6b6b",
  EMERGENCY_QUEUED: "var(--accent-amber)",
};

function FilterSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (v: string) => void;
}) {
  return (
    <label
      className="flex flex-col gap-1 text-[11px]"
      style={{ color: "var(--muted)" }}
    >
      {label}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="text-xs rounded-md px-2 py-1 bg-transparent"
        style={{
          border: "1px solid var(--border)",
          color: "var(--foreground)",
        }}
      >
        <option value="">All</option>
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    </label>
  );
}

export function AuditLogView({ junctionId }: { junctionId: string }) {
  const [action, setAction] = useState("");
  const [mode, setMode] = useState("");
  const [group, setGroup] = useState("");
  const [limit, setLimit] = useState(50);

  const filters: AuditFilters = {
    action: action || undefined,
    mode: mode || undefined,
    direction: group || undefined,
    limit,
  };

  const { entries, isError } = useAuditLog(junctionId, filters);

  return (
    <div
      className="rounded-lg p-5"
      style={{ background: "var(--panel)", border: "1px solid var(--border)" }}
    >
      <div className="flex items-center justify-between mb-4">
        <h3 className="font-medium text-sm">Audit log</h3>
        <span
          className="font-mono text-[11px]"
          style={{ color: "var(--muted)" }}
        >
          {entries.length} entries
        </span>
      </div>

      <div className="flex flex-wrap gap-3 mb-4">
        <FilterSelect
          label="Action"
          value={action}
          options={ACTIONS}
          onChange={setAction}
        />
        <FilterSelect
          label="Mode"
          value={mode}
          options={MODES}
          onChange={setMode}
        />
        <FilterSelect
          label="Group"
          value={group}
          options={GROUPS}
          onChange={setGroup}
        />
        <label
          className="flex flex-col gap-1 text-[11px]"
          style={{ color: "var(--muted)" }}
        >
          Limit
          <select
            value={limit}
            onChange={(e) => setLimit(Number(e.target.value))}
            className="text-xs rounded-md px-2 py-1 bg-transparent"
            style={{
              border: "1px solid var(--border)",
              color: "var(--foreground)",
            }}
          >
            {LIMITS.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </label>
        {(action || mode || group) && (
          <button
            onClick={() => {
              setAction("");
              setMode("");
              setGroup("");
            }}
            className="ctrl-btn self-end text-[11px] px-2 py-1 rounded-md transition-all active:scale-95"
            style={{ color: "#58a6ff" }}
          >
            Clear filters
          </button>
        )}
      </div>

      {isError && (
        <div className="text-xs" style={{ color: "var(--danger)" }}>
          Could not load audit log.
        </div>
      )}

      {!isError && entries.length === 0 && (
        <div
          className="text-xs py-6 text-center"
          style={{ color: "var(--muted)" }}
        >
          No audit entries match these filters yet.
        </div>
      )}

      {entries.length > 0 && (
        <div
          className="floor-list flex flex-col gap-1 pr-1"
          style={{ maxHeight: "20rem", overflowY: "auto" }}
        >
          {entries.map((e) => (
            <div
              key={e.id}
              className="flex flex-col gap-0.5 text-xs rounded-md px-2.5 py-1.5"
              style={{ background: "var(--panel-raised)" }}
            >
              <div className="flex items-center gap-2 flex-wrap">
                <span
                  className="font-mono text-[10px]"
                  style={{ color: "var(--muted)" }}
                >
                  {new Date(e.createdAt).toLocaleTimeString()}
                </span>
                <span
                  className="text-[10px] px-1.5 py-0.5 rounded-full font-medium"
                  style={{
                    background: `${ACTION_COLOR[e.action] ?? "var(--muted)"}22`,
                    color: ACTION_COLOR[e.action] ?? "var(--muted)",
                  }}
                >
                  {e.action}
                </span>
                {e.mode && (
                  <span
                    className="font-mono text-[10px]"
                    style={{ color: "var(--muted)" }}
                  >
                    {e.mode}
                  </span>
                )}
                {e.direction && (
                  <span
                    className="font-mono text-[10px]"
                    style={{ color: "var(--muted)" }}
                  >
                    {e.direction}
                  </span>
                )}
              </div>
              <div
                className="font-mono text-[10px] truncate"
                style={{ color: "var(--muted)" }}
                title={JSON.stringify(e.detail)}
              >
                {JSON.stringify(e.detail)}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
