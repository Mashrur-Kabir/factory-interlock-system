import {
  Direction,
  DirectionGroup,
  GROUP_OF,
  OPPOSITE_GROUP,
  SignalsSnapshot,
  JunctionMode,
  Phase,
  VehicleQueueEntry,
  TelemetryEvent,
  JunctionSnapshot,
  DomainEvent,
  ManualOverrideState,
  EmergencyState,
} from "./types";
import { TimerPort, realTimer } from "./timer";
import {
  computeGroupScore,
  MIN_GREEN_MS,
  YELLOW_MS,
  ALL_RED_MS,
  MANUAL_OVERRIDE_DEFAULT_MS,
} from "./Scheduler";

function allRedSignals(): SignalsSnapshot {
  return { NORTH: "RED", SOUTH: "RED", EAST: "RED", WEST: "RED" };
}

function signalsFor(
  phase: Phase,
  activeGroup: DirectionGroup | null,
): SignalsSnapshot {
  if (phase === "ALL_RED" || activeGroup === null) return allRedSignals();
  const color = phase === "GREEN" ? "GREEN" : "YELLOW";
  const s = allRedSignals();
  if (activeGroup === "NS") {
    s.NORTH = color;
    s.SOUTH = color;
  } else {
    s.EAST = color;
    s.WEST = color;
  }
  return s;
}

export class JunctionStateMachine {
  private mode: JunctionMode = "AUTOMATIC";
  private phase: Phase = "ALL_RED";
  private activeGroup: DirectionGroup | null = null;
  private desiredSignals: SignalsSnapshot = allRedSignals();
  // actualSignals is written ONLY by the controller adapter (Commit 5).
  // Domain engine never assumes a command executed just because it sent one.
  private actualSignals: SignalsSnapshot = allRedSignals();

  private emergencyQueue: EmergencyState[] = [];

  private queues: Record<Direction, VehicleQueueEntry[]> = {
    NORTH: [],
    SOUTH: [],
    EAST: [],
    WEST: [],
  };
  private lastSequenceNo: Record<string, number> = {};
  private seenEventIds = new Set<string>();

  private manualOverride: ManualOverrideState | null = null;
  private manualOverrideTimerId: number | null = null;
  private emergencyActive: EmergencyState | null = null;

  private transitionTimerId: number | null = null;
  private groupEnteredGreenAt: number;
  private groupLastGreenAt: Record<DirectionGroup, number>;

  private version = 0;
  private listeners: Array<(e: DomainEvent) => void> = [];

  private controllerStatus: "ONLINE" | "OFFLINE" | "UNKNOWN" = "UNKNOWN";
  private pendingCommandSignals: SignalsSnapshot | null = null;
  private degradedStrikeCount = 0;

  constructor(
    public readonly junctionId: string,
    private timer: TimerPort = realTimer,
  ) {
    const now = this.timer.now();
    this.groupEnteredGreenAt = now;
    this.groupLastGreenAt = { NS: now, EW: now };
  }

  onEvent(listener: (e: DomainEvent) => void): void {
    this.listeners.push(listener);
  }

  private emit(e: DomainEvent): void {
    for (const l of this.listeners) l(e);
  }

  private bumpVersion(): void {
    this.version += 1;
  }

  getSnapshot(): JunctionSnapshot {
    return {
      junctionId: this.junctionId,
      mode: this.mode,
      phase: this.phase,
      activeGroup: this.activeGroup,
      desiredSignals: { ...this.desiredSignals },
      actualSignals: { ...this.actualSignals },
      queues: {
        NORTH: [...this.queues.NORTH],
        SOUTH: [...this.queues.SOUTH],
        EAST: [...this.queues.EAST],
        WEST: [...this.queues.WEST],
      },
      manualOverride: this.manualOverride ? { ...this.manualOverride } : null,
      emergencyActive: this.emergencyActive
        ? { ...this.emergencyActive }
        : null,
      version: this.version,
      updatedAt: this.timer.now(),
      controllerStatus: this.controllerStatus,
    };
  }

  // ---------- Telemetry ingestion (idempotent, out-of-order safe) ----------

  ingestTelemetry(event: TelemetryEvent): {
    accepted: boolean;
    reason?: string;
  } {
    if (this.seenEventIds.has(event.eventId)) {
      return { accepted: false, reason: "DUPLICATE_EVENT_ID" };
    }

    const lastSeq = this.lastSequenceNo[event.vehicleId];
    if (lastSeq !== undefined && event.sequenceNo <= lastSeq) {
      this.emit({
        type: "TELEMETRY_REJECTED",
        eventId: event.eventId,
        reason: "OUT_OF_ORDER_SEQUENCE",
        timestamp: this.timer.now(),
      });
      return { accepted: false, reason: "OUT_OF_ORDER_SEQUENCE" };
    }

    this.seenEventIds.add(event.eventId);
    this.lastSequenceNo[event.vehicleId] = event.sequenceNo;

    if (event.eventType === "VEHICLE_ARRIVED") {
      this.queues[event.direction].push({
        vehicleId: event.vehicleId,
        vehicleType: event.vehicleType,
        arrivedAt: event.timestamp,
        sequenceNo: event.sequenceNo,
      });

      if (event.vehicleType === "EMERGENCY") {
        this.triggerEmergency(event.direction, event.vehicleId);
      }
    } else {
      // VEHICLE_CLEARED — remove by vehicleId, queue never goes below 0
      const q = this.queues[event.direction];
      const idx = q.findIndex((v) => v.vehicleId === event.vehicleId);
      if (idx !== -1) q.splice(idx, 1);

      this.resolveEmergency(event.vehicleId); // no-op if this vehicle was never an active emergency
    }

    this.bumpVersion();
    if (this.mode === "AUTOMATIC") this.evaluateAutomaticScheduling();
    return { accepted: true };
  }

  // ---------- Hard invariant enforcement: the clearance sequence ----------
  // GREEN -> YELLOW(5s) -> ALL_RED(2s) -> GREEN. Never GREEN -> GREEN directly.
  // Fully non-blocking: uses timer.setTimeout callbacks, never sleep().

  private beginTransition(targetGroup: DirectionGroup, reason: string): void {
    if (this.transitionTimerId !== null) {
      this.timer.clearTimeout(this.transitionTimerId);
      this.transitionTimerId = null;
    }

    if (this.activeGroup === null) {
      // Already clear (ALL_RED) — safe to go straight to GREEN for target.
      this.setPhase("GREEN", targetGroup, reason);
      return;
    }

    if (this.activeGroup === targetGroup && this.phase === "GREEN") {
      // No-op: already green for the requested group.
      return;
    }

    // Step 1: currently GREEN -> force YELLOW for the group losing green.
    this.setPhase("YELLOW", this.activeGroup, reason);
    this.transitionTimerId = this.timer.setTimeout(() => {
      // Step 2: YELLOW -> ALL_RED
      this.setPhase("ALL_RED", null, reason);
      this.transitionTimerId = this.timer.setTimeout(() => {
        // Step 3: ALL_RED -> GREEN for target group
        this.setPhase("GREEN", targetGroup, reason);
        this.transitionTimerId = null;
      }, ALL_RED_MS);
    }, YELLOW_MS);
  }

  private setPhase(
    phase: Phase,
    group: DirectionGroup | null,
    reason: string,
  ): void {
    this.phase = phase;
    this.activeGroup = group;
    this.desiredSignals = signalsFor(phase, group);
    if (phase === "GREEN" && group) {
      this.groupEnteredGreenAt = this.timer.now();
      this.groupLastGreenAt[group] = this.timer.now();
    }
    this.bumpVersion();
    this.emit({
      type: "PHASE_CHANGED",
      snapshot: this.getSnapshot(),
      reason,
      timestamp: this.timer.now(),
    });
  }

  // ---------- Automatic scheduling ----------

  private evaluateAutomaticScheduling(): void {
    if (this.mode !== "AUTOMATIC") return;

    const now = this.timer.now();
    // Respect minimum green duration to avoid flapping.
    if (this.phase === "GREEN" && now - this.groupEnteredGreenAt < MIN_GREEN_MS)
      return;
    if (this.transitionTimerId !== null) return; // transition already in flight

    const nsScore = computeGroupScore(
      this.queues,
      "NS",
      now,
      this.groupLastGreenAt.NS,
    );
    const ewScore = computeGroupScore(
      this.queues,
      "EW",
      now,
      this.groupLastGreenAt.EW,
    );

    const winner: DirectionGroup = nsScore >= ewScore ? "NS" : "EW";

    if (this.activeGroup !== winner || this.phase !== "GREEN") {
      // Only switch if the winner actually has demand, or we're currently ALL_RED at boot.
      const winnerHasDemand =
        this.queues[this.activeGroupDirA(winner)].length > 0 ||
        this.queues[this.activeGroupDirB(winner)].length > 0;
      if (winnerHasDemand || this.activeGroup === null) {
        this.beginTransition(winner, "AUTOMATIC_SCORING");
      }
    }
  }

  private activeGroupDirA(g: DirectionGroup): Direction {
    return g === "NS" ? "NORTH" : "EAST";
  }
  private activeGroupDirB(g: DirectionGroup): Direction {
    return g === "NS" ? "SOUTH" : "WEST";
  }

  // ---------- Emergency preemption ----------

  triggerEmergency(direction: Direction, vehicleId: string): void {
    if (this.emergencyQueue.some((e) => e.vehicleId === vehicleId)) return; // ignore re-triggers

    const entry: EmergencyState = { direction, vehicleId };
    this.emergencyQueue.push(entry);

    if (this.emergencyQueue.length === 1) {
      this.activateEmergency(entry);
    } else {
      // Another emergency is already holding the junction. This one queues
      // FIFO rather than preempting it — the engine only supports one
      // direction group GREEN at a time, so two emergencies can't both be
      // served simultaneously. It activates as soon as the current one clears.
      this.emit({
        type: "AUDIT",
        action: "EMERGENCY_QUEUED",
        detail: {
          direction,
          vehicleId,
          queuePosition: this.emergencyQueue.length,
        },
        timestamp: this.timer.now(),
      });
    }
  }

  private activateEmergency(entry: EmergencyState): void {
    const group = GROUP_OF[entry.direction];
    this.emergencyActive = entry;
    this.mode = "EMERGENCY";

    if (this.manualOverrideTimerId !== null) {
      this.timer.clearTimeout(this.manualOverrideTimerId);
      this.manualOverrideTimerId = null;
    }
    this.manualOverride = null;

    this.bumpVersion();
    this.emit({
      type: "MODE_CHANGED",
      snapshot: this.getSnapshot(),
      reason: "EMERGENCY_PREEMPTION",
      timestamp: this.timer.now(),
    });

    this.beginTransition(group, "EMERGENCY_PREEMPTION");
  }

  /**
   * Resolves one emergency vehicle's hold on the junction (its VEHICLE_CLEARED
   * event arrived). If it was the currently active one and others are queued,
   * the next in FIFO order takes over immediately. Only when the queue is
   * fully empty does the junction return to AUTOMATIC.
   */
  resolveEmergency(vehicleId?: string): void {
    if (vehicleId === undefined) {
      if (!this.emergencyActive) return;
      vehicleId = this.emergencyActive.vehicleId;
    }

    const idx = this.emergencyQueue.findIndex((e) => e.vehicleId === vehicleId);
    if (idx === -1) return;

    const wasActive = this.emergencyActive?.vehicleId === vehicleId;
    this.emergencyQueue.splice(idx, 1);
    if (!wasActive) return; // a queued-but-not-yet-active emergency cleared before its turn

    if (this.emergencyQueue.length > 0) {
      this.activateEmergency(this.emergencyQueue[0]);
      return;
    }

    this.emergencyActive = null;
    this.mode = "AUTOMATIC";
    this.bumpVersion();
    this.emit({
      type: "MODE_CHANGED",
      snapshot: this.getSnapshot(),
      reason: "EMERGENCY_CLEARED",
      timestamp: this.timer.now(),
    });
    this.evaluateAutomaticScheduling();
  }

  // ---------- Manual override ----------

  requestManualGreen(
    group: DirectionGroup,
    durationMs: number = MANUAL_OVERRIDE_DEFAULT_MS,
  ): { accepted: boolean; reason?: string } {
    if (this.emergencyActive) {
      this.emit({
        type: "COMMAND_REJECTED",
        command: "MANUAL_GREEN_REQUEST",
        reason: "EMERGENCY_IN_PROGRESS",
        timestamp: this.timer.now(),
      });
      return { accepted: false, reason: "EMERGENCY_IN_PROGRESS" };
    }

    // Policy: a new manual request supersedes an existing one (latest wins),
    // restarting the override timer and redirecting any in-flight transition.
    if (this.manualOverrideTimerId !== null) {
      this.timer.clearTimeout(this.manualOverrideTimerId);
    }

    this.mode = "MANUAL";
    const expiresAt = this.timer.now() + durationMs;
    this.manualOverride = { requestedGroup: group, expiresAt };
    this.manualOverrideTimerId = this.timer.setTimeout(() => {
      this.returnToAutomatic();
    }, durationMs);

    this.bumpVersion();
    this.emit({
      type: "MODE_CHANGED",
      snapshot: this.getSnapshot(),
      reason: "MANUAL_OVERRIDE_REQUESTED",
      timestamp: this.timer.now(),
    });

    this.beginTransition(group, "MANUAL_OVERRIDE");
    return { accepted: true };
  }

  returnToAutomatic(): void {
    if (this.manualOverrideTimerId !== null) {
      this.timer.clearTimeout(this.manualOverrideTimerId);
      this.manualOverrideTimerId = null;
    }
    this.manualOverride = null;
    this.mode = "AUTOMATIC";
    this.bumpVersion();
    this.emit({
      type: "MODE_CHANGED",
      snapshot: this.getSnapshot(),
      reason: "RETURN_TO_AUTOMATIC",
      timestamp: this.timer.now(),
    });
    this.evaluateAutomaticScheduling();
  }

  // ---------- Crash recovery ----------

  /**
   * Rehydrates in-memory state from a persisted snapshot after a restart.
   * CRASH RECOVERY POLICY: if the process died mid-transition (phase was
   * YELLOW or ALL_RED), we do NOT assume elapsed wall-clock time satisfied
   * the remaining wait — we re-enter a fully-stopped ALL_RED and restart the
   * clearance sequence from there. A few extra seconds of lost throughput is
   * an acceptable trade for never guessing that an un-timed, un-persisted
   * mid-transition completed safely.
   */
  restoreFromSnapshot(snapshot: JunctionSnapshot): void {
    this.mode = snapshot.mode;
    this.phase = snapshot.phase;
    this.activeGroup = snapshot.activeGroup;
    this.desiredSignals = { ...snapshot.desiredSignals };
    this.actualSignals = { ...snapshot.actualSignals };
    this.controllerStatus = snapshot.controllerStatus;
    this.emergencyQueue = snapshot.emergencyActive
      ? [snapshot.emergencyActive]
      : [];
    this.queues = {
      NORTH: [...snapshot.queues.NORTH],
      SOUTH: [...snapshot.queues.SOUTH],
      EAST: [...snapshot.queues.EAST],
      WEST: [...snapshot.queues.WEST],
    };
    this.manualOverride = snapshot.manualOverride
      ? { ...snapshot.manualOverride }
      : null;
    this.emergencyActive = snapshot.emergencyActive
      ? { ...snapshot.emergencyActive }
      : null;
    this.version = snapshot.version;

    const now = this.timer.now();
    this.groupEnteredGreenAt = now;
    this.groupLastGreenAt = { NS: now, EW: now };

    if (this.phase === "YELLOW" || this.phase === "ALL_RED") {
      const resumeTarget = this.activeGroup;
      this.setPhase("ALL_RED", null, "CRASH_RECOVERY_SAFE_RESET");
      if (resumeTarget) {
        this.transitionTimerId = this.timer.setTimeout(() => {
          this.setPhase("GREEN", resumeTarget, "CRASH_RECOVERY_RESUME");
          this.transitionTimerId = null;
        }, ALL_RED_MS);
      }
    }
  }

  /** Rebuilds the in-memory idempotency indices from durable storage after a restart. */
  rehydrateDedup(
    eventIds: string[],
    lastSequenceByVehicle: Record<string, number>,
  ): void {
    for (const id of eventIds) this.seenEventIds.add(id);
    this.lastSequenceNo = { ...lastSequenceByVehicle };
  }

  /**Clear any active transitionTimerId and manualOverrideTimerId: */
  dispose(): void {
    if (this.transitionTimerId !== null) {
      this.timer.clearTimeout(this.transitionTimerId);
      this.transitionTimerId = null;
    }
    if (this.manualOverrideTimerId !== null) {
      this.timer.clearTimeout(this.manualOverrideTimerId);
      this.manualOverrideTimerId = null;
    }
  }

  // ---------- Controller adapter integration (desired vs actual) ----------

  /** Called by the controller adapter every time desired_signals changes, so it can "send" the command. */
  getLastDesiredSignals(): SignalsSnapshot {
    return { ...this.desiredSignals };
  }

  markCommandSent(signals: SignalsSnapshot): void {
    this.pendingCommandSignals = { ...signals };
  }

  /**
   * ACK: controller confirms it applied the command — actual now matches desired.
   * NACK/OFFLINE/timeout: desired and actual now diverge — this is the exact
   * "Desired vs. Actual State" invariant from the spec. First divergence =
   * DEGRADED. A second consecutive failure while already degraded = FAIL_SAFE,
   * which forces desired_signals to ALL_RED since we can no longer trust the
   * controller to execute anything else safely.
   */
  applyControllerAck(kind: "ACK" | "NACK" | "OFFLINE" | "TIMEOUT"): void {
    if (kind === "ACK") {
      this.controllerStatus = "ONLINE";
      this.actualSignals = this.pendingCommandSignals
        ? { ...this.pendingCommandSignals }
        : { ...this.desiredSignals };
      this.degradedStrikeCount = 0;
      this.pendingCommandSignals = null;

      // Recovering out of DEGRADED/FAIL_SAFE back into whatever mode makes sense.
      if (this.mode === "DEGRADED") {
        this.mode = this.emergencyActive
          ? "EMERGENCY"
          : this.manualOverride
            ? "MANUAL"
            : "AUTOMATIC";
      }
      this.bumpVersion();
      this.emit({
        type: "MODE_CHANGED",
        snapshot: this.getSnapshot(),
        reason: "CONTROLLER_ACK_RECOVERED",
        timestamp: this.timer.now(),
      });
      return;
    }

    // NACK / OFFLINE / TIMEOUT
    if (kind === "OFFLINE") {
      this.controllerStatus = "OFFLINE";
    } else if (kind === "NACK") {
      this.controllerStatus = "ONLINE"; // it responded — it just rejected the command
    }
    // TIMEOUT: no response at all, so leave controllerStatus as whatever it last was
    this.degradedStrikeCount += 1;

    if (this.degradedStrikeCount >= 2) {
      // FAIL_SAFE: force the only state we trust without a working controller.
      this.mode = "DEGRADED";
      this.phase = "ALL_RED";
      this.activeGroup = null;
      this.desiredSignals = allRedSignals();
      if (this.transitionTimerId !== null) {
        this.timer.clearTimeout(this.transitionTimerId);
        this.transitionTimerId = null;
      }
      this.bumpVersion();
      this.emit({
        type: "MODE_CHANGED",
        snapshot: this.getSnapshot(),
        reason: `FAIL_SAFE_${kind}`,
        timestamp: this.timer.now(),
      });
    } else {
      this.mode = "DEGRADED";
      this.bumpVersion();
      this.emit({
        type: "MODE_CHANGED",
        snapshot: this.getSnapshot(),
        reason: `DEGRADED_${kind}`,
        timestamp: this.timer.now(),
      });
    }
  }

  /** Testing/QA convenience — NOT part of the spec's required endpoints. Wipes
   * this junction back to its just-created state so manual verification runs
   * can start from a known baseline without restarting the whole process. */
  resetToDefault(): void {
    if (this.transitionTimerId !== null) {
      this.timer.clearTimeout(this.transitionTimerId);
      this.transitionTimerId = null;
    }
    if (this.manualOverrideTimerId !== null) {
      this.timer.clearTimeout(this.manualOverrideTimerId);
      this.manualOverrideTimerId = null;
    }

    this.mode = "AUTOMATIC";
    this.phase = "ALL_RED";
    this.activeGroup = null;
    this.desiredSignals = allRedSignals();
    this.actualSignals = allRedSignals();
    this.queues = { NORTH: [], SOUTH: [], EAST: [], WEST: [] };
    this.lastSequenceNo = {};
    this.seenEventIds.clear();
    this.manualOverride = null;
    this.emergencyActive = null;
    this.emergencyQueue = [];
    this.controllerStatus = "UNKNOWN";
    this.degradedStrikeCount = 0;
    this.pendingCommandSignals = null;

    const now = this.timer.now();
    this.groupEnteredGreenAt = now;
    this.groupLastGreenAt = { NS: now, EW: now };

    this.bumpVersion();
    this.emit({
      type: "MODE_CHANGED",
      snapshot: this.getSnapshot(),
      reason: "MANUAL_RESET",
      timestamp: now,
    });
  }
}
