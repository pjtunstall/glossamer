import { afterEach, describe, expect, it } from "vitest";
import {
  clearPendingFreshAction,
  readPendingFreshAction,
  writePendingFreshAction,
} from "./pendingFreshAction";

describe("pendingFreshAction", () => {
  afterEach(() => {
    clearPendingFreshAction();
  });

  it("round-trips close and clear intents", () => {
    expect(readPendingFreshAction()).toBeNull();
    writePendingFreshAction("close-account");
    expect(readPendingFreshAction()).toBe("close-account");
    writePendingFreshAction("clear-account");
    expect(readPendingFreshAction()).toBe("clear-account");
    clearPendingFreshAction();
    expect(readPendingFreshAction()).toBeNull();
  });

  it("ignores unknown values", () => {
    sessionStorage.setItem("glossamer.pendingFreshAction", "nope");
    expect(readPendingFreshAction()).toBeNull();
  });
});
