import { beforeEach, describe, expect, it } from "vitest";
import {
  currentEpoch,
  holdSync,
  resetSyncControlForTests,
  syncGates,
} from "./epoch";

describe("syncGates", () => {
  beforeEach(() => {
    resetSyncControlForTests();
  });

  it("closes both apply and push when the epoch is bumped", () => {
    const captured = currentEpoch();
    expect(syncGates(captured)).toEqual({ apply: true, push: true });

    holdSync("teardown");

    expect(syncGates(captured)).toEqual({ apply: false, push: false });
    expect(syncGates(currentEpoch())).toEqual({ apply: false, push: false });
  });

  it("lets a sign-out flush upload on the epoch captured after the hold, and not before", () => {
    const before = currentEpoch();
    holdSync("flushing");
    const during = currentEpoch();

    expect(syncGates(before)).toEqual({ apply: false, push: false });
    expect(syncGates(during)).toEqual({ apply: true, push: true });
  });
});
