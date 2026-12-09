import {
  RECONNECT_MAX_DELAY_MS,
  RECONNECT_STEP_MS,
  REALTIME_PING_TIMEOUT_MS,
  REALTIME_QUIET_JITTER_MS,
  RETRY_JITTER_RATIO,
} from "@/lib/config";

function unitInterval(random: () => number): number {
  const value = random();
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/**
 * Shorten `delayMs` by a random share of its length, at most `ratio`.
 * `random() === 0` keeps the floor. `random() === 1` keeps the full wait.
 */
export function jitteredDelay(
  delayMs: number,
  random: () => number = Math.random,
  ratio: number = RETRY_JITTER_RATIO,
): number {
  if (!(delayMs > 0)) return 0;
  const share = Math.min(1, Math.max(0, ratio));
  const floor = delayMs * (1 - share);
  const span = delayMs - floor;
  return Math.round(floor + unitInterval(random) * span);
}

/** A whole number of milliseconds from 0 through `maxMs`. */
export function randomWaitMs(
  maxMs: number,
  random: () => number = Math.random,
): number {
  if (!(maxMs > 0)) return 0;
  return Math.round(unitInterval(random) * maxMs);
}

/**
 * Wait before opening a failed library stream again.
 * Attempt 1 is {@link RECONNECT_STEP_MS}. Each later failure doubles the base
 * wait until {@link RECONNECT_MAX_DELAY_MS}, then {@link jitteredDelay} shortens it.
 */
export function reconnectWaitMs(
  attempt: number,
  random: () => number = Math.random,
): number {
  const steps = Math.max(1, Math.floor(attempt));
  // Sixteen doublings already pass the cap. A larger power overflows.
  const doublings = Math.min(steps - 1, 16);
  const base = Math.min(
    RECONNECT_STEP_MS * 2 ** doublings,
    RECONNECT_MAX_DELAY_MS,
  );
  return jitteredDelay(base, random);
}

/**
 * Wait before replacing a stream that stayed open and then went quiet.
 * The extra time is only added, so the wait stays past the server's ping.
 */
export function quietStreamWaitMs(random: () => number = Math.random): number {
  return REALTIME_PING_TIMEOUT_MS + randomWaitMs(REALTIME_QUIET_JITTER_MS, random);
}
