import Database from "better-sqlite3";
import { JunctionStateMachine } from "../domain/JunctionStateMachine";
import { realTimer } from "../domain/timer";
import { JunctionRepository } from "../persistence/JunctionRepository";
import { AuditLogRepository } from "../persistence/AuditLogRepository";
import { TelemetryDedupeStore } from "../persistence/TelemetryDedupeStore";
import { JunctionSnapshot, DomainEvent, TelemetryEvent } from "../domain/types";
import type { ControllerAdapter } from "../controller/ControllerAdapter";

/**
 * CONCURRENCY STRATEGY (requirement 3D): one JunctionActor per junction_id,
 * each with its own strictly-sequential promise queue. Every mutating
 * operation on a junction — telemetry, commands, controller acks — is
 * funneled through enqueue(), so even if 5 requests hit this junction in
 * the same millisecond, they execute one at a time in arrival order. This
 * removes the need for DB-level row locking on the hot path; the DB's
 * optimistic `version` check (persistence layer) is a second line of
 * defense in case something ever writes outside the queue.
 */
export class JunctionActor {
  readonly stateMachine: JunctionStateMachine;
  private queue: Promise<unknown> = Promise.resolve();
  controllerAdapter: ControllerAdapter | null = null; // attached post-construction by the registry

  constructor(
    readonly junctionId: string,
    private junctionRepo: JunctionRepository,
    private auditRepo: AuditLogRepository,
    private dedupeStore: TelemetryDedupeStore,
  ) {
    this.stateMachine = new JunctionStateMachine(junctionId, realTimer);
    this.stateMachine.onEvent((e) => this.handleDomainEvent(e));
  }

  /** All mutating work on this junction must go through here — never call stateMachine methods directly from a route. */
  enqueue<T>(fn: () => T): Promise<T> {
    const result = this.queue.then(fn);
    this.queue = result.then(
      () => undefined,
      () => undefined,
    ); // keep chain alive even if one task throws
    return result;
  }

  ingestTelemetry(event: TelemetryEvent): Promise<{
    accepted: boolean;
    reason?: string;
    snapshot: JunctionSnapshot;
  }> {
    return this.enqueue(() => {
      const outcome = this.stateMachine.ingestTelemetry(event);
      if (outcome.accepted) {
        this.dedupeStore.record(
          event.eventId,
          this.junctionId,
          event.vehicleId,
          event.sequenceNo,
        );
      }
      return { ...outcome, snapshot: this.stateMachine.getSnapshot() };
    });
  }

  rehydrate(snapshot: JunctionSnapshot): void {
    this.stateMachine.restoreFromSnapshot(snapshot);
    const eventIds = this.dedupeStore.allEventIdsForJunction(this.junctionId);
    const lastSeq = this.dedupeStore.lastSequenceByVehicle(this.junctionId);
    this.stateMachine.rehydrateDedup(eventIds, lastSeq);
  }

  private handleDomainEvent(e: DomainEvent): void {
    if (e.type === "PHASE_CHANGED" || e.type === "MODE_CHANGED") {
      this.persistSnapshot(e.snapshot);
      this.auditRepo.append({
        junctionId: this.junctionId,
        action: e.type,
        direction: e.snapshot.activeGroup,
        mode: e.snapshot.mode,
        detail: { reason: e.reason, phase: e.snapshot.phase },
      });
      if (e.type === "PHASE_CHANGED") {
        this.controllerAdapter?.onDesiredSignalsChanged(this.junctionId);
      }
    } else if (
      e.type === "COMMAND_REJECTED" ||
      e.type === "TELEMETRY_REJECTED"
    ) {
      this.auditRepo.append({
        junctionId: this.junctionId,
        action: e.type,
        direction: null,
        mode: null,
        detail: e as unknown as Record<string, unknown>,
      });
    } else if (e.type === "AUDIT") {
      this.auditRepo.append({
        junctionId: this.junctionId,
        action: e.action,
        direction: null,
        mode: null,
        detail: e.detail,
      });
    }
  }

  private persistSnapshot(snapshot: JunctionSnapshot): void {
    const current = this.junctionRepo.findById(this.junctionId);
    const expectedVersion = current?.version ?? 0;
    const result = this.junctionRepo.save(snapshot, expectedVersion);
    if (!result.ok) {
      // Should be unreachable — the actor queue serializes all writers for
      // this junction. Logged loudly instead of swallowed in case it isn't.
      console.error(
        `[JunctionActor] unexpected version conflict for ${this.junctionId}`,
        result,
      );
    }
  }

  reset(): Promise<JunctionSnapshot> {
    return this.enqueue(() => {
      this.stateMachine.resetToDefault();
      return this.stateMachine.getSnapshot();
    });
  }
}

export class JunctionActorRegistry {
  private actors = new Map<string, JunctionActor>();
  private controllerAdapter: ControllerAdapter | null = null;

  constructor(
    private db: Database.Database,
    private junctionRepo: JunctionRepository,
    private auditRepo: AuditLogRepository,
    private dedupeStore: TelemetryDedupeStore,
  ) {}

  attachControllerAdapter(adapter: ControllerAdapter): void {
    this.controllerAdapter = adapter;
    for (const actor of this.actors.values()) actor.controllerAdapter = adapter;
  }

  rehydrateAll(): void {
    for (const snapshot of this.junctionRepo.findAll()) {
      const actor = new JunctionActor(
        snapshot.junctionId,
        this.junctionRepo,
        this.auditRepo,
        this.dedupeStore,
      );
      actor.controllerAdapter = this.controllerAdapter;
      actor.rehydrate(snapshot);
      this.actors.set(snapshot.junctionId, actor);
    }
  }

  create(junctionId: string): JunctionActor {
    if (this.actors.has(junctionId)) throw new Error("JUNCTION_ALREADY_EXISTS");
    const actor = new JunctionActor(
      junctionId,
      this.junctionRepo,
      this.auditRepo,
      this.dedupeStore,
    );
    actor.controllerAdapter = this.controllerAdapter;
    this.junctionRepo.create(actor.stateMachine.getSnapshot());
    this.actors.set(junctionId, actor);
    return actor;
  }

  get(junctionId: string): JunctionActor | undefined {
    return this.actors.get(junctionId);
  }

  list(): string[] {
    return [...this.actors.keys()];
  }

  /**Dispose all actor state machines and close 'this.db' */
  dispose(): void {
    for (const actor of this.actors.values()) {
      actor.stateMachine.dispose();
    }
    this.actors.clear();
    this.db.close();
  }
}
