// Injectable timer port. Production code uses realTimer (real setTimeout).
// Tests inject a fake timer so we verify the 5s/2s clearance sequence
// WITHOUT actually waiting 7 seconds per test, and without ever calling
// a blocking sleep() inside request-handling code.
export interface TimerPort {
  now(): number;
  setTimeout(fn: () => void, ms: number): number;
  clearTimeout(id: number): void;
}

export const realTimer: TimerPort = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms) as unknown as number,
  clearTimeout: (id) => clearTimeout(id as unknown as NodeJS.Timeout),
};
