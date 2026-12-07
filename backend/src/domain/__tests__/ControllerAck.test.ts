import { JunctionStateMachine } from "../JunctionStateMachine";

describe("Controller adapter — desired vs actual divergence", () => {
  test("ACK brings actual in line with desired and stays AUTOMATIC", () => {
    const sm = new JunctionStateMachine("junction-a");
    sm.markCommandSent(sm.getLastDesiredSignals());
    sm.applyControllerAck("ACK");
    const s = sm.getSnapshot();
    expect(s.actualSignals).toEqual(s.desiredSignals);
    expect(s.mode).toBe("AUTOMATIC");
    expect(s.controllerStatus).toBe("ONLINE");
  });

  test("a single NACK degrades the junction without forcing FAIL_SAFE yet", () => {
    const sm = new JunctionStateMachine("junction-a");
    sm.applyControllerAck("NACK");
    expect(sm.getSnapshot().mode).toBe("DEGRADED");
  });

  test("two consecutive failures trigger FAIL_SAFE: forced ALL_RED", () => {
    const sm = new JunctionStateMachine("junction-a");
    sm.applyControllerAck("NACK");
    sm.applyControllerAck("TIMEOUT");
    const s = sm.getSnapshot();
    expect(s.mode).toBe("DEGRADED");
    expect(s.phase).toBe("ALL_RED");
    expect(s.desiredSignals).toEqual({
      NORTH: "RED",
      SOUTH: "RED",
      EAST: "RED",
      WEST: "RED",
    });
  });

  test("OFFLINE then ACK recovers controller status and mode", () => {
    const sm = new JunctionStateMachine("junction-a");
    sm.applyControllerAck("OFFLINE");
    expect(sm.getSnapshot().controllerStatus).toBe("OFFLINE");
    sm.applyControllerAck("ACK");
    expect(sm.getSnapshot().controllerStatus).toBe("ONLINE");
    expect(sm.getSnapshot().mode).toBe("AUTOMATIC");
  });

  test("NACK sets controllerStatus ONLINE (it responded, just rejected)", () => {
    const sm = new JunctionStateMachine("junction-a");
    sm.applyControllerAck("NACK");
    expect(sm.getSnapshot().controllerStatus).toBe("ONLINE");
  });
});
