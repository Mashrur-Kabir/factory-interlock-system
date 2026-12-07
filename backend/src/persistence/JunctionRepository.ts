import { JunctionSnapshot } from "../domain/types";

// Returned by save() to make optimistic-lock conflicts explicit and
// impossible for a caller to accidentally ignore.
export type SaveResult =
  | { ok: true; newVersion: number }
  | { ok: false; reason: "VERSION_CONFLICT"; currentVersion: number };

export interface JunctionRepository {
  create(snapshot: JunctionSnapshot): void;
  findById(junctionId: string): JunctionSnapshot | null;
  findAll(): JunctionSnapshot[];
  /**
   * Persists `snapshot`, but ONLY if the row's current version still equals
   * `expectedVersion`. This is the optimistic-locking guard: if another
   * writer (another request, another process) already bumped the version,
   * this fails loudly instead of silently overwriting their change.
   */
  save(snapshot: JunctionSnapshot, expectedVersion: number): SaveResult;
  updateControllerStatus(junctionId: string, status: string): void;
}
