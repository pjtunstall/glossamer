import { describe, expect, it } from "vitest";
import {
  sessionRefetchForStreamStatus,
  streamRetryPaused,
} from "./streamRetry";

describe("streamRetryPaused", () => {
  it("pauses only while hidden or offline", () => {
    expect(streamRetryPaused(true, true)).toBe(false);
    expect(streamRetryPaused(false, true)).toBe(true);
    expect(streamRetryPaused(true, false)).toBe(true);
    expect(streamRetryPaused(false, false)).toBe(true);
  });
});

describe("sessionRefetchForStreamStatus", () => {
  it("ignores the disconnected status from before the first attempt", () => {
    expect(
      sessionRefetchForStreamStatus("disconnected", "disconnected", false),
    ).toEqual({ checkedThisSeries: false, refetch: false });
    expect(
      sessionRefetchForStreamStatus("disconnected", "connecting", false),
    ).toEqual({ checkedThisSeries: false, refetch: false });
  });

  it("refetches on the first failure of a series and then waits", () => {
    const first = sessionRefetchForStreamStatus("connecting", "disconnected", false);
    expect(first).toEqual({ checkedThisSeries: true, refetch: true });
    expect(
      sessionRefetchForStreamStatus("connecting", "disconnected", first.checkedThisSeries),
    ).toEqual({ checkedThisSeries: true, refetch: false });
    expect(
      sessionRefetchForStreamStatus("connecting", "error", false),
    ).toEqual({ checkedThisSeries: true, refetch: true });
    expect(
      sessionRefetchForStreamStatus("connected", "disconnected", false),
    ).toEqual({ checkedThisSeries: true, refetch: true });
  });

  it("starts a new series when the stream opens", () => {
    expect(
      sessionRefetchForStreamStatus("connecting", "connected", true),
    ).toEqual({ checkedThisSeries: false, refetch: false });
  });
});
