import { describe, expect, it } from "vitest";
import { acceptsLibrarySignal } from "./tabSignal";

describe("acceptsLibrarySignal", () => {
  it("reloads for another tab of the same database and ignores its own", () => {
    expect(
      acceptsLibrarySignal(null, "this", { tabId: "other", userId: null }),
    ).toBe(true);
    expect(
      acceptsLibrarySignal("user-1", "this", { tabId: "other", userId: "user-1" }),
    ).toBe(true);
    expect(
      acceptsLibrarySignal("user-1", "this", { tabId: "this", userId: "user-1" }),
    ).toBe(false);
    expect(
      acceptsLibrarySignal("user-1", "this", { tabId: "other", userId: null }),
    ).toBe(false);
    expect(acceptsLibrarySignal("user-1", "this", null)).toBe(false);
  });
});
