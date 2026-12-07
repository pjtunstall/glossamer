import { afterEach, describe, expect, it } from "vitest";
import {
  clearPendingRecentAction,
  readPendingRecentAction,
  writePendingRecentAction,
} from "./pendingRecentAction";

describe("pendingRecentAction", () => {
  afterEach(() => {
    clearPendingRecentAction();
  });

  it("round-trips close and clear intents", () => {
    expect(readPendingRecentAction()).toBeNull();
    writePendingRecentAction("close-account");
    expect(readPendingRecentAction()).toBe("close-account");
    writePendingRecentAction("clear-account");
    expect(readPendingRecentAction()).toBe("clear-account");
    writePendingRecentAction("export");
    expect(readPendingRecentAction()).toBe("export");
    writePendingRecentAction("import");
    expect(readPendingRecentAction()).toBe("import");
    clearPendingRecentAction();
    expect(readPendingRecentAction()).toBeNull();
  });

  it("ignores unknown values", () => {
    sessionStorage.setItem("glossamer.pendingRecentAction", "nope");
    expect(readPendingRecentAction()).toBeNull();
  });
});
