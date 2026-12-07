import {
  Direction,
  DirectionGroup,
  DIRECTIONS_OF_GROUP,
  VEHICLE_PRIORITY_WEIGHT,
  VehicleQueueEntry,
} from "./types";

/**
 * SCORING FORMULA (documented per spec requirement 3B):
 *
 *   score(group) = Σ priorityWeight(vehicle)              [Priority]
 *                + Σ (waitSeconds * WAIT_WEIGHT)           [Wait Time]
 *                + queueSize(group) * QUEUE_SIZE_WEIGHT    [Queue Size]
 *                + starvationBonus(group)                  [Starvation Protection]
 *
 *   starvationBonus(group) = 0,  if (now - lastGreenAt) <= STARVATION_THRESHOLD_MS
 *                          = STARVATION_BONUS_PER_SEC * secondsOverThreshold, otherwise
 *
 * This guarantees a group that has been waiting a long time eventually
 * outscores a busier group even if the busier group keeps receiving
 * higher-priority traffic (no permanent starvation).
 */
export const WAIT_WEIGHT = 2; // points per second waited
export const QUEUE_SIZE_WEIGHT = 5; // points per vehicle queued
export const STARVATION_THRESHOLD_MS = 45_000;
export const STARVATION_BONUS_PER_SEC = 15;
export const MIN_GREEN_MS = 10_000; // prevents rapid flapping between groups
export const YELLOW_MS = 5_000; // fixed by spec, non-negotiable
export const ALL_RED_MS = 2_000; // fixed by spec, non-negotiable
export const MANUAL_OVERRIDE_DEFAULT_MS = 60_000;

export function computeGroupScore(
  queues: Record<Direction, VehicleQueueEntry[]>,
  group: DirectionGroup,
  now: number,
  lastGreenAt: number,
): number {
  const dirs = DIRECTIONS_OF_GROUP[group];
  let score = 0;
  let queueSize = 0;

  for (const dir of dirs) {
    for (const v of queues[dir]) {
      queueSize += 1;
      score += VEHICLE_PRIORITY_WEIGHT[v.vehicleType];
      score += ((now - v.arrivedAt) / 1000) * WAIT_WEIGHT;
    }
  }

  score += queueSize * QUEUE_SIZE_WEIGHT;

  const starvedMs = now - lastGreenAt;
  if (starvedMs > STARVATION_THRESHOLD_MS) {
    score +=
      STARVATION_BONUS_PER_SEC * ((starvedMs - STARVATION_THRESHOLD_MS) / 1000);
  }

  return score;
}
