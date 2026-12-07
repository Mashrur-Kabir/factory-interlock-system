"use client";
import useSWR from "swr";
import { api } from "./api";

export interface AuditFilters {
  [key: string]: string | number | undefined;
  action?: string;
  mode?: string;
  direction?: string; // actually a direction GROUP (NS/EW) — see note in AuditLogView
  limit?: number;
}

export function useAuditLog(junctionId: string | null, filters: AuditFilters) {
  const key = junctionId
    ? `history:${junctionId}:${JSON.stringify(filters)}`
    : null;
  const { data, error, isLoading, mutate } = useSWR(
    key,
    () => api.getHistory(junctionId!, filters),
    { refreshInterval: 2000 },
  );

  return {
    entries: data?.entries ?? [],
    isLoading,
    isError: !!error,
    refresh: mutate,
  };
}
