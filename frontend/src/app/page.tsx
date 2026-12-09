"use client";
import { useState } from "react";
import { useJunctionList, useJunction } from "@/lib/useJunction";
import { IntersectionView } from "@/components/IntersectionView";
import { ControlPanel } from "@/components/ControlPanel";
import { AuditLogView } from "@/components/AuditLogView";
import { CreateJunctionForm } from "@/components/CreateJunctionForm";

export default function Home() {
  const {
    junctions,
    isLoading: listLoading,
    isError: listError,
    refresh: refreshJunctions,
  } = useJunctionList();
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const activeId =
    selectedId && junctions.some((j) => j.junctionId === selectedId)
      ? selectedId
      : (junctions[0]?.junctionId ?? null);

  const { snapshot, isError: snapError, refresh } = useJunction(activeId);

  return (
    <main className="min-h-screen p-6 max-w-5xl mx-auto">
      <div className="mb-6">
        <h1 className="text-xl font-medium">Factory Bay Interlock</h1>
        <p className="text-sm" style={{ color: "var(--muted)" }}>
          Operator console · refreshing every second
        </p>
      </div>

      {listError && (
        <div
          className="p-3 rounded-md text-sm mb-4"
          style={{ background: "rgba(220,38,38,0.1)", color: "#ff6b6b" }}
        >
          Backend unreachable. Is it running on port 4000?
        </div>
      )}

      <div className="flex items-center gap-2 mb-4 flex-wrap">
        {!listLoading &&
          junctions.map((j) => (
            <button
              key={j.junctionId}
              onClick={() => setSelectedId(j.junctionId)}
              className="text-sm px-3 py-1.5 rounded-md transition-colors"
              style={{
                color:
                  activeId === j.junctionId
                    ? "var(--foreground)"
                    : "var(--muted)",
                borderBottom:
                  activeId === j.junctionId
                    ? "2px solid #58a6ff"
                    : "2px solid transparent",
              }}
            >
              {j.junctionId}
            </button>
          ))}
        <CreateJunctionForm
          onCreated={(id) => {
            setSelectedId(id);
            refreshJunctions();
          }}
        />
      </div>

      {snapError && (
        <div
          className="p-3 rounded-md text-sm"
          style={{ background: "rgba(220,38,38,0.1)", color: "#ff6b6b" }}
        >
          Could not load junction.
        </div>
      )}

      {snapshot && (
        <div className="grid md:grid-cols-2 gap-4 items-start">
          <IntersectionView snapshot={snapshot} />
          <ControlPanel
            junctionId={snapshot.junctionId}
            snapshot={snapshot}
            onAction={() => refresh()}
          />
        </div>
      )}

      {snapshot && (
        <div className="mt-4">
          <AuditLogView
            key={snapshot.junctionId}
            junctionId={snapshot.junctionId}
          />
        </div>
      )}
    </main>
  );
}
