import { JunctionActor } from "../transport/JunctionActorRegistry";

/**
 * Simulates a physical PLC/signal controller. In reality this would be a
 * serial/Modbus/OPC-UA driver; here it's an in-memory simulator the operator
 * console drives via POST /api/controller/ack, exactly as a real controller's
 * ack/heartbeat line would drive this adapter in production.
 */
const ACK_TIMEOUT_MS = 4_000;

export class ControllerAdapter {
  private pendingTimeouts = new Map<string, number>();

  constructor(
    private getActor: (junctionId: string) => JunctionActor | undefined,
  ) {}

  /** Call this whenever the domain engine's desired_signals change (wire this up in Commit 6). */
  onDesiredSignalsChanged(junctionId: string): void {
    const actor = this.getActor(junctionId);
    if (!actor) return;

    const signals = actor.stateMachine.getLastDesiredSignals();
    actor.stateMachine.markCommandSent(signals);

    this.clearPendingTimeout(junctionId);
    const timeoutId = setTimeout(() => {
      actor.enqueue(() => actor.stateMachine.applyControllerAck("TIMEOUT"));
      this.pendingTimeouts.delete(junctionId);
    }, ACK_TIMEOUT_MS) as unknown as number;
    this.pendingTimeouts.set(junctionId, timeoutId);
  }

  /** Simulated ack arriving from the operator console / test harness. */
  async receiveAck(
    junctionId: string,
    kind: "ACK" | "NACK" | "OFFLINE",
    delayMs = 0,
  ): Promise<void> {
    const actor = this.getActor(junctionId);
    if (!actor) throw new Error("JUNCTION_NOT_FOUND");

    const apply = async () => {
      this.clearPendingTimeout(junctionId);
      await actor.enqueue(() => actor.stateMachine.applyControllerAck(kind));
    };

    if (delayMs > 0) {
      await new Promise((resolve) =>
        setTimeout(resolve, Math.min(delayMs, ACK_TIMEOUT_MS - 100)),
      );
    }
    await apply();
  }

  private clearPendingTimeout(junctionId: string): void {
    const id = this.pendingTimeouts.get(junctionId);
    if (id !== undefined) {
      clearTimeout(id as unknown as NodeJS.Timeout);
      this.pendingTimeouts.delete(junctionId);
    }
  }

  dispose(): void {
    for (const id of this.pendingTimeouts.values())
      clearTimeout(id as unknown as NodeJS.Timeout);
    this.pendingTimeouts.clear();
  }
}
