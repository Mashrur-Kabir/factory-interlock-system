import { JunctionActor } from "../transport/JunctionActorRegistry";

/**
 * Simulates a physical PLC/signal controller. In reality this would be a
 * serial/Modbus/OPC-UA driver; here it's an in-memory simulator the operator
 * console drives via POST /api/controller/ack, exactly as a real controller's
 * ack/heartbeat line would drive this adapter in production.
 */
const SIMULATED_ACK_DELAY_MS = 400; // default "healthy controller" latency
const ACK_TIMEOUT_MS = 4_000; // cap for operator-requested delayed acks

export class ControllerAdapter {
  private pendingTimers = new Map<string, number>();
  private offlineJunctions = new Set<string>();

  constructor(
    private getActor: (junctionId: string) => JunctionActor | undefined,
  ) {}

  /** Call this whenever the domain engine's desired_signals change. */
  onDesiredSignalsChanged(junctionId: string): void {
    const actor = this.getActor(junctionId);
    if (!actor) return;

    const signals = actor.stateMachine.getLastDesiredSignals();
    actor.stateMachine.markCommandSent(signals);
    this.clearPending(junctionId);

    if (this.offlineJunctions.has(junctionId)) {
      // Known-offline: no point faking a wait, it won't respond.
      actor.enqueue(() => actor.stateMachine.applyControllerAck("OFFLINE"));
      return;
    }

    // Default: simulate a healthy controller acking promptly.
    const timerId = setTimeout(() => {
      actor.enqueue(() => actor.stateMachine.applyControllerAck("ACK"));
      this.pendingTimers.delete(junctionId);
    }, SIMULATED_ACK_DELAY_MS) as unknown as number;
    this.pendingTimers.set(junctionId, timerId);
  }

  /** Operator-triggered simulation (control panel buttons). Preempts the default auto-ACK. */
  async receiveAck(
    junctionId: string,
    kind: "ACK" | "NACK" | "OFFLINE",
    delayMs = 0,
  ): Promise<void> {
    const actor = this.getActor(junctionId);
    if (!actor) throw new Error("JUNCTION_NOT_FOUND");

    this.clearPending(junctionId);

    if (kind === "OFFLINE") {
      this.offlineJunctions.add(junctionId);
      await actor.enqueue(() =>
        actor.stateMachine.applyControllerAck("OFFLINE"),
      );
      return;
    }

    if (kind === "ACK") this.offlineJunctions.delete(junctionId); // explicit ACK brings it back online

    const apply = async () => {
      await actor.enqueue(() => actor.stateMachine.applyControllerAck(kind));
    };

    if (delayMs > 0) {
      const timerId = setTimeout(
        apply,
        Math.min(delayMs, ACK_TIMEOUT_MS),
      ) as unknown as number;
      this.pendingTimers.set(junctionId, timerId);
    } else {
      await apply();
    }
  }

  private clearPending(junctionId: string): void {
    const id = this.pendingTimers.get(junctionId);
    if (id !== undefined) {
      clearTimeout(id as unknown as NodeJS.Timeout);
      this.pendingTimers.delete(junctionId);
    }
  }

  dispose(): void {
    for (const id of this.pendingTimers.values())
      clearTimeout(id as unknown as NodeJS.Timeout);
    this.pendingTimers.clear();
  }
}
