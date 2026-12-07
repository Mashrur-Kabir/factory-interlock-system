"use client";
import useSWR from "swr";
import { api } from "./api";

// Polling-based live updates (spec allows Polling/SSE/WebSocket; polling is
// simplest to get fully correct in the assessment window). 1s interval keeps
// the console feeling real-time without hammering the backend.
export function useJunction(junctionId: string | null) {
  const { data, error, isLoading, mutate } = useSWR(
    junctionId ? `junction:${junctionId}` : null,
    () => api.getJunction(junctionId!),
    { refreshInterval: 1000, revalidateOnFocus: true },
  );

  return {
    snapshot: data?.snapshot,
    isLoading,
    isError: !!error,
    error,
    refresh: mutate,
  };
}

export function useJunctionList() {
  const { data, error, isLoading, mutate } = useSWR(
    "junctions",
    () => api.listJunctions(),
    { refreshInterval: 2000 },
  );
  return {
    junctions: data?.junctions ?? [],
    isLoading,
    isError: !!error,
    refresh: mutate,
  };
}
