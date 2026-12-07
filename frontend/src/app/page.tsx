"use client";
import { useState } from "react";
import { useJunctionList, useJunction } from "@/lib/useJunction";
import { IntersectionView } from "@/components/IntersectionView";

export default function Home() {
  const {
    junctions,
    isLoading: listLoading,
    isError: listError,
  } = useJunctionList();
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const activeId =
    selectedId && junctions.some((j) => j.junctionId === selectedId)
      ? selectedId
      : (junctions[0]?.junctionId ?? null);

  const { snapshot, isError: snapError } = useJunction(activeId);

  return (
    <main className="min-h-screen p-6 max-w-5xl mx-auto">
      <h1 className="text-2xl font-bold mb-1">
        Factory Bay Interlock — Operator Console
      </h1>
      <p className="text-sm opacity-60 mb-6">
        Live view, auto-refreshing every second.
      </p>

      {listError && (
        <div className="p-3 rounded-lg bg-red-500/10 text-red-600 text-sm mb-4">
          Backend unreachable. Is it running on port 4000?
        </div>
      )}

      {!listLoading && junctions.length > 0 && (
        <div className="flex gap-2 mb-4">
          {junctions.map((j) => (
            <button
              key={j.junctionId}
              onClick={() => setSelectedId(j.junctionId)}
              className={`text-sm px-3 py-1.5 rounded-lg border ${
                activeId === j.junctionId
                  ? "bg-foreground text-background border-transparent"
                  : "border-black/10 dark:border-white/10"
              }`}
            >
              {j.junctionId}
            </button>
          ))}
        </div>
      )}

      {snapError && (
        <div className="p-3 rounded-lg bg-red-500/10 text-red-600 text-sm">
          Could not load junction.
        </div>
      )}
      {snapshot && <IntersectionView snapshot={snapshot} />}
    </main>
  );
}
