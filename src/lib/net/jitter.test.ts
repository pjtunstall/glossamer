import { describe, expect, it } from "vitest";
import {
  API_RETRY_DELAY_MS,
  RECONNECT_MAX_DELAY_MS,
  RECONNECT_STEP_MS,
  REALTIME_PING_TIMEOUT_MS,
  REALTIME_QUIET_JITTER_MS,
  RETRY_JITTER_RATIO,
} from "@/lib/config";
import {
  jitteredDelay,
  quietStreamWaitMs,
  randomWaitMs,
  reconnectWaitMs,
} from "./jitter";

describe("jitteredDelay", () => {
  it("keeps the full wait at one end and removes the configured share at the other", () => {
    expect(RETRY_JITTER_RATIO).toBe(0.5);
    expect(jitteredDelay(API_RETRY_DELAY_MS, () => 1)).toBe(1_500);
    expect(jitteredDelay(API_RETRY_DELAY_MS, () => 0)).toBe(750);
    expect(jitteredDelay(API_RETRY_DELAY_MS, () => 0.5)).toBe(1_125);
  });

  it("returns 0 for a non-positive delay and treats a bad roll as the floor", () => {
    expect(jitteredDelay(0, () => 1)).toBe(0);
    expect(jitteredDelay(-1_500, () => 1)).toBe(0);
    expect(jitteredDelay(1_500, () => Number.NaN)).toBe(750);
  });

  it("spreads one schedule across different rolls", () => {
    const waits = [0, 0.25, 0.5, 0.75, 1].map((roll) =>
      jitteredDelay(RECONNECT_MAX_DELAY_MS, () => roll),
    );
    expect(new Set(waits).size).toBe(waits.length);
    for (const wait of waits) {
      expect(wait).toBeGreaterThanOrEqual(RECONNECT_MAX_DELAY_MS / 2);
      expect(wait).toBeLessThanOrEqual(RECONNECT_MAX_DELAY_MS);
    }
  });
});

describe("reconnectWaitMs", () => {
  it("doubles on each failure and stops at the cap before jitter", () => {
    expect(RECONNECT_MAX_DELAY_MS).toBe(60_000);
    expect(reconnectWaitMs(1, () => 1)).toBe(RECONNECT_STEP_MS);
    expect(reconnectWaitMs(2, () => 1)).toBe(2_000);
    expect(reconnectWaitMs(3, () => 1)).toBe(4_000);
    expect(reconnectWaitMs(6, () => 1)).toBe(32_000);
    expect(reconnectWaitMs(7, () => 1)).toBe(RECONNECT_MAX_DELAY_MS);
    expect(reconnectWaitMs(80, () => 1)).toBe(RECONNECT_MAX_DELAY_MS);
    expect(reconnectWaitMs(10_000, () => 1)).toBe(RECONNECT_MAX_DELAY_MS);
    expect(reconnectWaitMs(80, () => 0)).toBe(30_000);
    expect(reconnectWaitMs(0, () => 1)).toBe(RECONNECT_STEP_MS);
  });
});

describe("quietStreamWaitMs", () => {
  it("adds up to the quiet-stream extra and never shortens the quiet wait", () => {
    expect(REALTIME_QUIET_JITTER_MS).toBe(10_000);
    expect(quietStreamWaitMs(() => 0)).toBe(REALTIME_PING_TIMEOUT_MS);
    expect(quietStreamWaitMs(() => 1)).toBe(
      REALTIME_PING_TIMEOUT_MS + REALTIME_QUIET_JITTER_MS,
    );
    expect(randomWaitMs(0, () => 1)).toBe(0);
  });
});
