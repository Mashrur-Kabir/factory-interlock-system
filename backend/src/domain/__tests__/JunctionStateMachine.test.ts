import { JunctionStateMachine } from "../JunctionStateMachine";
import { TimerPort, realTimer } from "../timer";
import { TelemetryEvent } from "../types";

// Fake timer: lets us deterministically fast-forward through the
// 5s YELLOW / 2s ALL_RED sequence without real waiting.
class FakeTimer implements TimerPort {
  private current = 1_000_000;
  private timers: Array<{ id: number; fireAt: number; fn: () => void }> = [];
  private nextId = 1;

  now(): number {
    return this.current;
  }

  setTimeout(fn: () => void, ms: number): number {
    const id = this.nextId++;
    this.timers.push({ id, fireAt: this.current + ms, fn });
    return id;
  }

  clearTimeout(id: number): void {
    this.timers = this.timers.filter((t) => t.id !== id);
  }

  advance(ms: number): void {
    const target = this.current + ms;
    while (true) {
      const due = this.timers
        .filter((t) => t.fireAt <= target)
        .sort((a, b) => a.fireAt - b.fireAt);
      if (due.length === 0) {
        this.current = target;
        return;
      }
      const next = due[0];
      this.current = next.fireAt;
      this.timers = this.timers.filter((t) => t.id !== next.id);
      next.fn();
    }
  }
}

function arrivalEvent(
  timerOrOverrides: TimerPort | Partial<TelemetryEvent>,
  maybeOverrides?: Partial<TelemetryEvent>,
): TelemetryEvent {
  const hasTimer = typeof (timerOrOverrides as TimerPort).now === "function";
  const timer = hasTimer ? (timerOrOverrides as TimerPort) : realTimer;
  const overrides = hasTimer
    ? (maybeOverrides ?? {})
    : (timerOrOverrides as Partial<TelemetryEvent>);

  return {
    eventId: `evt-${Math.random()}`,
    vehicleId: "v1",
    vehicleType: "TRUCK",
    eventType: "VEHICLE_ARRIVED",
    direction: "NORTH",
    sequenceNo: 1,
    timestamp: timer.now(),
    ...overrides,
  };
}

describe("JunctionStateMachine — hard safety invariants", () => {
  test("never shows NS and EW green simultaneously, across many transitions", () => {
    const fakeTimer = new FakeTimer();
    const sm = new JunctionStateMachine("junction-a", fakeTimer);

    sm.ingestTelemetry(
      arrivalEvent(fakeTimer, {
        eventId: "e1",
        vehicleId: "v1",
        direction: "NORTH",
        sequenceNo: 1,
      }),
    );
    sm.ingestTelemetry(
      arrivalEvent(fakeTimer, {
        eventId: "e2",
        vehicleId: "v2",
        direction: "EAST",
        vehicleType: "FORKLIFT",
        sequenceNo: 1,
      }),
    );

    for (let i = 0; i < 20; i++) {
      fakeTimer.advance(3_000);
      const s = sm.getSnapshot();
      const nsGreen =
        s.desiredSignals.NORTH === "GREEN" ||
        s.desiredSignals.SOUTH === "GREEN";
      const ewGreen =
        s.desiredSignals.EAST === "GREEN" || s.desiredSignals.WEST === "GREEN";
      expect(nsGreen && ewGreen).toBe(false);
    }
  });

  test("a GREEN group must pass through YELLOW and ALL_RED before the opposite group goes GREEN", () => {
    const fakeTimer = new FakeTimer();
    const sm = new JunctionStateMachine("junction-a", fakeTimer);

    sm.ingestTelemetry(
      arrivalEvent(fakeTimer, {
        eventId: "e1",
        vehicleId: "v1",
        direction: "NORTH",
        sequenceNo: 1,
      }),
    );
    fakeTimer.advance(11_000); // past MIN_GREEN_MS, NS should be GREEN
    expect(sm.getSnapshot().desiredSignals.NORTH).toBe("GREEN");

    sm.requestManualGreen("EW");
    expect(sm.getSnapshot().desiredSignals.NORTH).toBe("YELLOW"); // not straight to EW green

    fakeTimer.advance(5_000); // YELLOW_MS elapses
    expect(sm.getSnapshot().phase).toBe("ALL_RED");
    expect(sm.getSnapshot().desiredSignals.EAST).toBe("RED"); // not green yet

    fakeTimer.advance(2_000); // ALL_RED_MS elapses
    expect(sm.getSnapshot().desiredSignals.EAST).toBe("GREEN");
  });

  test("idempotent ingestion: duplicate eventId is rejected, queue does not double-count", () => {
    const sm = new JunctionStateMachine("junction-a");
    const evt = arrivalEvent({
      eventId: "dup-1",
      vehicleId: "v9",
      direction: "SOUTH",
      sequenceNo: 1,
    });
    expect(sm.ingestTelemetry(evt).accepted).toBe(true);
    expect(sm.ingestTelemetry(evt).accepted).toBe(false);
    expect(sm.getSnapshot().queues.SOUTH.length).toBe(1);
  });

  test("out-of-order sequence numbers are rejected per vehicle", () => {
    const sm = new JunctionStateMachine("junction-a");
    sm.ingestTelemetry(
      arrivalEvent({ eventId: "a", vehicleId: "v5", sequenceNo: 5 }),
    );
    const result = sm.ingestTelemetry(
      arrivalEvent({ eventId: "b", vehicleId: "v5", sequenceNo: 3 }),
    );
    expect(result.accepted).toBe(false);
    expect(result.reason).toBe("OUT_OF_ORDER_SEQUENCE");
  });

  test("queue never drops below zero on an unmatched VEHICLE_CLEARED", () => {
    const sm = new JunctionStateMachine("junction-a");
    sm.ingestTelemetry(
      arrivalEvent({
        eventId: "c1",
        vehicleId: "ghost",
        direction: "WEST",
        eventType: "VEHICLE_CLEARED",
        sequenceNo: 1,
      }),
    );
    expect(sm.getSnapshot().queues.WEST.length).toBe(0);
  });

  test("emergency vehicle preempts and cancels an active manual override", () => {
    const fakeTimer = new FakeTimer();
    const sm = new JunctionStateMachine("junction-a", fakeTimer);
    sm.requestManualGreen("EW");
    expect(sm.getSnapshot().mode).toBe("MANUAL");

    sm.ingestTelemetry(
      arrivalEvent(fakeTimer, {
        eventId: "em1",
        vehicleId: "ambulance",
        vehicleType: "EMERGENCY",
        direction: "NORTH",
        sequenceNo: 1,
      }),
    );

    const s = sm.getSnapshot();
    expect(s.mode).toBe("EMERGENCY");
    expect(s.manualOverride).toBeNull();
  });

  test("restoreFromSnapshot preserves controllerStatus across a simulated restart", () => {
    const sm = new JunctionStateMachine("junction-a");
    sm.applyControllerAck("OFFLINE");
    const snap = sm.getSnapshot();
    expect(snap.controllerStatus).toBe("OFFLINE");

    const restored = new JunctionStateMachine("junction-a");
    restored.restoreFromSnapshot(snap);
    expect(restored.getSnapshot().controllerStatus).toBe("OFFLINE");
  });

  test("a second emergency from a different direction queues; activates only after the first clears", () => {
    const fakeTimer = new FakeTimer();
    const sm = new JunctionStateMachine("junction-a", fakeTimer);

    sm.ingestTelemetry(
      arrivalEvent({
        eventId: "em1",
        vehicleId: "amb-1",
        vehicleType: "EMERGENCY",
        direction: "NORTH",
        sequenceNo: 1,
      }),
    );
    fakeTimer.advance(7_000);
    expect(sm.getSnapshot().desiredSignals.NORTH).toBe("GREEN");
    expect(sm.getSnapshot().emergencyActive?.vehicleId).toBe("amb-1");

    sm.ingestTelemetry(
      arrivalEvent({
        eventId: "em2",
        vehicleId: "amb-2",
        vehicleType: "EMERGENCY",
        direction: "EAST",
        sequenceNo: 1,
      }),
    );
    expect(sm.getSnapshot().emergencyActive?.vehicleId).toBe("amb-1"); // unchanged — queued, not activated
    expect(sm.getSnapshot().desiredSignals.NORTH).toBe("GREEN");

    sm.ingestTelemetry(
      arrivalEvent({
        eventId: "cl1",
        vehicleId: "amb-1",
        eventType: "VEHICLE_CLEARED",
        direction: "NORTH",
        sequenceNo: 2,
      }),
    );
    fakeTimer.advance(7_000);
    expect(sm.getSnapshot().emergencyActive?.vehicleId).toBe("amb-2"); // promoted
    expect(sm.getSnapshot().desiredSignals.EAST).toBe("GREEN");

    sm.ingestTelemetry(
      arrivalEvent({
        eventId: "cl2",
        vehicleId: "amb-2",
        eventType: "VEHICLE_CLEARED",
        direction: "EAST",
        sequenceNo: 2,
      }),
    );
    expect(sm.getSnapshot().emergencyActive).toBeNull();
    expect(sm.getSnapshot().mode).toBe("AUTOMATIC");
  });
});
