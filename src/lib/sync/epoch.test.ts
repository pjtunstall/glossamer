import { beforeEach, describe, expect, it } from "vitest";
import {
  bumpEpoch,
  currentEpoch,
  holdSync,
  resetSyncControlForTests,
  syncGates,
} from "./epoch";

describe("syncGates", () => {
  beforeEach(() => {
    resetSyncControlForTests();
  });

  it("closes both gates for a sync that started before the epoch moved", () => {
    const captured = currentEpoch();
    expect(syncGates(captured)).toEqual({ apply: true, push: true });

    // Hold stays open, so a failure here is the epoch check and not the hold.
    bumpEpoch();

    expect(syncGates(captured)).toEqual({ apply: false, push: false });
    expect(syncGates(currentEpoch())).toEqual({ apply: true, push: true });
  });

  it("closes both gates during teardown even on the current epoch", () => {
    holdSync("teardown");
    expect(syncGates(currentEpoch())).toEqual({ apply: false, push: false });
  });

  it("lets a sign-out flush apply and push on the epoch captured after the hold, and not before", () => {
    const before = currentEpoch();
    holdSync("flushing");
    const during = currentEpoch();

    expect(syncGates(before)).toEqual({ apply: false, push: false });
    expect(syncGates(during)).toEqual({ apply: true, push: true });
  });
});
