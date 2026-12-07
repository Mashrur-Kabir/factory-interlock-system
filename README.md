# Factory Floor Traffic & Bay Interlock System

Backend developer internship assessment — CSI Smart Tech (V3). An event-driven
backend + operator console for coordinating forklifts, AGVs, trucks and
emergency vehicles through shared factory junctions.

## Stack

- **Backend:** Node.js, TypeScript, Express, SQLite (`better-sqlite3`)
- **Frontend:** Next.js (App Router), TypeScript, Tailwind CSS, SWR (polling)
- **Tests:** Jest (via `@swc/jest`), Supertest

## Running it

```bash
# terminal 1
cd backend
npm install
npm run dev        # http://localhost:4000

# terminal 2
cd frontend
npm install
npm run dev        # http://localhost:3000
```

Backend tests: `cd backend && npm test` (also `npm run typecheck`).

---

## 1. Architecture & Concurrency Strategy

**Layering** follows the spec's required separation:

- `backend/src/domain/` — the state machine, scheduler, and all safety
  invariants. Pure TypeScript, zero Express/HTTP/DB imports. Fully unit
  tested without a server (`JunctionStateMachine.test.ts`,
  `ControllerAck.test.ts`).
- `backend/src/persistence/` — SQLite repositories behind interfaces
  (`JunctionRepository`, `AuditLogRepository`, `TelemetryDedupeStore`).
  Swapping SQLite for Postgres/MySQL later means writing one new class
  behind `JunctionRepository`, not touching the domain engine or routes.
- `backend/src/transport/` — Express routes, request validation (Zod),
  and the concurrency layer described below.
- `backend/src/controller/` — `ControllerAdapter`, simulating a physical
  PLC: it "sends" commands when `desired_signals` change and tracks
  whether they were actually applied.

**Concurrency strategy:** one `JunctionActor` per junction, each wrapping
a strictly-sequential promise queue (`JunctionActorRegistry.ts`). Every
mutating operation on a junction — telemetry ingestion, operator commands,
controller acks — is funneled through `actor.enqueue(fn)`. Even if five
requests hit the same junction in the same millisecond (proven by
`concurrency.test.ts` and the UI's "Concurrent Stress Test" button, which
fires 5 events with no `await` between dispatches), they execute one at a
time in arrival order. This removes the need for row-level DB locking on
the hot path.

As a second line of defense, the persistence layer also enforces
**optimistic locking**: every `junctions` row has a `version` column, and
`SqliteJunctionRepository.save()` only writes `WHERE version = @expectedVersion`.
If two writers ever raced outside the actor queue, the loser's write is
rejected rather than silently corrupting state (`SqliteJunctionRepository.test.ts`
has a dedicated test for this). In practice the actor queue should make
this path unreachable — if it ever fires, it's logged loudly rather than
swallowed.

**Idempotent telemetry ingestion:** `event_id` deduplication and
per-vehicle `sequence_no` ordering are enforced in the domain engine
(in-memory `Set`/map, checked first) and backed durably by a
`telemetry_events` SQLite table (`TelemetryDedupeStore`), which is
replayed into the in-memory structures on restart so idempotency survives
a crash, not just a single process lifetime. Queues are mutated only via
`splice`/`push`, and clears on an unmatched vehicle are no-ops, so queue
sizes never go below zero.

---

## 2. Scheduling & State Machine

**Hard invariants**, enforced directly in `JunctionStateMachine`:

- NS and EW can never both show GREEN — signals are derived from a single
  `activeGroup: 'NS' | 'EW' | null`, so there is no code path that can set
  both groups green at once.
- Every phase change is driven by `beginTransition()`, which always walks
  `GREEN → YELLOW (5s) → ALL_RED (2s) → GREEN`, using `timer.setTimeout`
  callbacks — never a blocking `sleep()`. `ALL_RED → GREEN` directly is
  allowed (that's the normal end of the cycle); `GREEN → GREEN` is not
  reachable.

**Scoring formula** (`Scheduler.ts`), per direction group:

```
score(group) = Σ priorityWeight(vehicle)              [Priority]
             + Σ (waitSeconds × WAIT_WEIGHT)           [Wait Time]
             + queueSize(group) × QUEUE_SIZE_WEIGHT    [Queue Size]
             + starvationBonus(group)                  [Starvation Protection]
```

- `priorityWeight`: EMERGENCY=1000, TRUCK=30, FORKLIFT=20, EMPLOYEE_VEHICLE=10
  (matches the spec's stated ordering).
- `WAIT_WEIGHT = 2` points/second waited, `QUEUE_SIZE_WEIGHT = 5` points/vehicle.
- `starvationBonus`: 0 while a group's last-green time is within 45s;
  beyond that, 15 points per additional second starved — guarantees a
  quiet group eventually outscores a busy one.
- `MIN_GREEN_MS = 10s` floor prevents rapid flapping between groups.
- The higher-scoring group wins each evaluation, run on every telemetry
  change while in `AUTOMATIC` mode.

**Emergency preemption:** an `EMERGENCY` vehicle arrival immediately
cancels any manual override and starts a safe transition (still through
YELLOW/ALL_RED, never a direct skip) to its direction's group. **A second
emergency from the opposite group does not preempt the first** — it FIFO-queues
and is activated automatically the moment the active one's
`VEHICLE_CLEARED` event arrives (`JunctionStateMachine.triggerEmergency`/
`resolveEmergency`, covered by a dedicated test). This was a gap I found
late (see Assumptions below) and corrected before submission.

**Manual override arbitration policy:**

- A new `MANUAL_GREEN_REQUEST` while another is active **supersedes** it
  (latest request wins, timer restarts).
- `MANUAL_GREEN_REQUEST` is **rejected** outright while an emergency is in
  progress (`EMERGENCY_IN_PROGRESS`) — emergencies always win.
- An emergency arriving during `MANUAL` mode **cancels** the manual
  override immediately and takes over.
- Manual overrides expire automatically after a default 60s
  (`MANUAL_OVERRIDE_DEFAULT_MS`, overridable per-request) and return the
  junction to `AUTOMATIC`.

**Desired vs. actual state:** the domain engine never assumes a command
executed. `ControllerAdapter` is notified on every `desired_signals`
change; by default it simulates a healthy controller acking after ~400ms
(so `actual_signals` converges to `desired_signals` shortly after). An
explicit operator-triggered `NACK`/`OFFLINE`/timeout immediately diverges
them: one failure → `DEGRADED`; two consecutive failures → `FAIL_SAFE`,
which forces `desired_signals` to all-RED since the controller can no
longer be trusted to execute anything else safely. `OFFLINE` is sticky —
the simulated controller stays offline for all subsequent commands until
an explicit `ACK` brings it back.

---

## 3. Crash Recovery Protocol

- `junctions`, `audit_log`, and `telemetry_events` are all persisted to a
  SQLite file (WAL mode) under `backend/data/`, surviving process restarts.
- On boot, `JunctionActorRegistry.rehydrateAll()` reconstructs one
  `JunctionActor`/`JunctionStateMachine` per row already in the DB, and
  calls `restoreFromSnapshot()` plus `rehydrateDedup()` to rebuild both the
  live domain state and the idempotency indices from durable storage.
- **If the process is killed mid-transition** (phase was `YELLOW` or
  `ALL_RED` at the moment of the crash), recovery does **not** assume
  elapsed wall-clock time safely completed the remaining wait. It
  re-enters a fully-stopped `ALL_RED` and restarts the clearance sequence
  from there before resuming toward the group that was mid-transition. A
  few extra seconds of lost throughput is traded for never guessing that
  an untimed, unpersisted mid-transition finished safely.
- `controllerStatus` is included in the persisted snapshot and restored
  on reboot — this was a gap caught during manual testing (see Assumptions).
- **Known limitation:** if a _second_, not-yet-active emergency was queued
  (see FIFO note above) at the moment of a crash, only the currently
  active emergency is persisted and restored; a queued-but-not-yet-active
  one would be lost on restart. Rare in practice, documented rather than
  fixed under time constraints.

---

## 4. Assumptions / Questions / Requirement Issues

- **Signals are per direction-group (NS/EW), not per individual
  direction.** A vehicle arriving at NORTH turns the whole NS pair green,
  since NORTH/SOUTH physically cannot conflict with each other — only
  NS vs EW matters for the hard invariant. Queue counts remain per
  individual direction.
- **Concurrent emergencies from different directions:** the spec doesn't
  explicitly address two active `EMERGENCY` vehicles from opposing
  groups at once. I initially let a second one silently overwrite the
  first (a real bug, caught during manual UI testing, not during
  development) and corrected it to a FIFO queue: the first emergency
  keeps the junction until its `VEHICLE_CLEARED` event arrives, then the
  next queued one takes over automatically. An alternative policy
  (e.g. always preempting to the newest emergency) is equally
  defensible — this was a judgment call.
- **A single controller failure, not just a sustained one, triggers
  `DEGRADED`.** I read "if they diverge... enter DEGRADED" as
  intentionally conservative for a safety system — any ack failure is
  treated as "can no longer trust this command executed" — rather than
  requiring repeated failures before degrading.
- **TypeScript 7** (the native Go compiler, GA July 2026) doesn't expose
  the classic JS compiler API that `ts-node`/`ts-jest` depend on. I used
  `tsx` (dev server) and `@swc/jest` (test runner) instead, both
  esbuild/swc-based and immune to this — `npm run typecheck` (`tsc --noEmit`)
  is run separately as the real type-checking step, since swc/esbuild
  transpile but don't type-check.
- **SQLite instead of Postgres/MySQL:** chosen for zero setup time within
  the assessment window. The persistence layer is behind a
  `JunctionRepository` interface specifically so this is a one-file swap
  later, not an architectural lock-in.
- **`POST /api/junctions/:id/reset`** is an endpoint I added beyond the
  spec's required API surface, purely for QA/manual-testing convenience
  (resets a junction to its just-created state without restarting the
  whole process). Clearly separated from the required endpoints; flagged
  here so it's not mistaken for a spec requirement I misunderstood.

---

## 5. Implementation Status & Next Steps

**Completed:**

- Domain engine: state machine, hard invariants, scoring/scheduling,
  emergency FIFO preemption, manual override arbitration, crash recovery.
- Persistence: SQLite schema, optimistic locking, durable idempotency,
  immutable audit log.
- Transport: all required REST endpoints (telemetry ingestion, junction
  commands, controller ack, history with filters, junction creation),
  per-junction actor concurrency, Zod request validation.
- Controller adapter: simulated ACK/NACK/OFFLINE/delayed-ACK, desired vs.
  actual divergence, DEGRADED/FAIL_SAFE escalation.
- Frontend: live polling intersection view (desired vs. actual, queues,
  mode, controller status), full operator control panel including the
  5-event concurrent stress test and a "vehicles on the floor" clear-list,
  filterable audit log, junction creation/switching, loading/disabled
  states and error banners.
- Test suite: domain engine, persistence, and transport-layer concurrency
  tests, run via Jest.

**Not implemented / next steps given more time:**

- MQTT transport (explicitly marked optional/bonus in the spec).
- Real-time push (SSE/WebSocket) instead of 1s polling — polling was
  chosen to guarantee a fully-correct implementation inside the time box;
  SSE is a drop-in upgrade behind the same `useJunction` hook.
- A supported way to represent _simultaneous_ emergencies more richly
  than FIFO (e.g. a priority queue if a third vehicle class above
  EMERGENCY were ever introduced).
- Postgres/MySQL repository implementation (interface is ready for it).
- Junctions B–D are fully supported by the engine/UI (no hardcoding) but
  were only exercised manually, not pre-seeded.

---

## 6. AI / Tool Usage

This project was built in close collaboration with Claude (Anthropic),
used throughout for:

- Scaffolding the project structure and initial tooling setup.
- Writing the domain engine, persistence layer, transport layer,
  controller adapter, and frontend components, iterated feature-by-feature
  with my review and manual testing at each step.
- Diagnosing and fixing real issues found during manual testing,
  including: a test/fake-timer clock mismatch causing a flaky scoring
  test; a missing `controllerStatus` field in the persistence round-trip;
  the controller adapter never actually being wired to phase changes
  (causing permanent desired/actual divergence); the `controllerStatus`
  field not surviving crash recovery; and the concurrent-emergency
  overwrite bug described above.
- TypeScript 7 / `ts-jest` / `ts-node-dev` compatibility research and
  fixes.
- UI design direction and implementation.

Every fix listed above was verified manually (via `curl`, Jest, and the
UI) by me before being committed — I did not commit AI-generated code
without running and checking it first. Git history (`feat/*` branches
merged with `--no-ff`) reflects the actual order these features and
fixes were built and verified in.

## Live Demo

- **Frontend:** https://factory-interlock-system-gules.vercel.app
- **Backend API:** https://factory-interlock-system.onrender.com

**Notes on this deployment:**

- The backend runs on Render's free tier, which spins down after periods
  of inactivity. The first request after idling can take 30–60 seconds to
  wake back up — if the console shows "Backend unreachable" on first
  load, wait a moment and refresh.
- Render's free tier also uses an ephemeral filesystem, so the SQLite
  database (and everything in it — junctions, queues, audit history) is
  reset whenever the service redeploys or restarts, rather than
  persisting indefinitely the way it does when run locally. This is a
  hosting-tier limitation, not a gap in the crash-recovery implementation
  itself — crash recovery is fully implemented and tested locally
  (see Section 3 and `backend/src/persistence/__tests__/`); a production
  deployment would simply need either a paid Render instance with a
  persistent disk, or a managed Postgres database, which the
  `JunctionRepository` interface (Section 1) was specifically designed to
  support as a drop-in swap.
- The frontend's `BACKEND_URL` is set via a Vercel environment variable,
  not hardcoded — see `frontend/next.config.ts`.
