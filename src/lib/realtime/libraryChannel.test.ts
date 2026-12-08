import { describe, expect, it, vi } from "vitest";
import {
  allowsUserChannel,
  readUpdatedAtMs,
  reloadForLibraryEvent,
  updatedAtMatches,
  userChannel,
} from "./libraryChannel";

describe("library channel", () => {
  it("allows only the signed-in user's channel", () => {
    expect(allowsUserChannel("abc", [userChannel("abc")])).toBe(true);
    expect(allowsUserChannel("abc", [userChannel("abc"), userChannel("abc")])).toBe(
      true,
    );
    expect(allowsUserChannel(null, [userChannel("abc")])).toBe(false);
    expect(allowsUserChannel("abc", [])).toBe(false);
    expect(allowsUserChannel("abc", ["default"])).toBe(false);
    expect(allowsUserChannel("abc", [userChannel("other")])).toBe(false);
    expect(allowsUserChannel("abc", [userChannel("abc"), "default"])).toBe(
      false,
    );
  });

  it("reloads history only for the open language", () => {
    expect(reloadForLibraryEvent({ scope: "lookups", language: "la" }, "la"))
      .toEqual({ texts: false, lookups: true, preferences: false });
    expect(reloadForLibraryEvent({ scope: "lookups", language: "grc" }, "la"))
      .toEqual({ texts: false, lookups: false, preferences: false });
    expect(reloadForLibraryEvent({ scope: "texts" }, "la")).toEqual({
      texts: true,
      lookups: true,
      preferences: false,
    });
    expect(reloadForLibraryEvent({ scope: "preferences" }, "la")).toEqual({
      texts: false,
      lookups: false,
      preferences: true,
    });
    expect(reloadForLibraryEvent({ scope: "library" }, null)).toEqual({
      texts: true,
      lookups: true,
      preferences: true,
    });
  });

  it("accepts a millisecond updated_at and matches the stored instant", () => {
    expect(readUpdatedAtMs(1_700_000_000_123)).toBe(1_700_000_000_123);
    expect(readUpdatedAtMs(1.5)).toBeNull();
    expect(readUpdatedAtMs(-1)).toBeNull();
    const instant = Temporal.Instant.fromEpochMilliseconds(1_700_000_000_123);
    const stored = new Date(instant.epochMilliseconds);
    expect(updatedAtMatches(stored, instant.epochMilliseconds)).toBe(true);
    expect(updatedAtMatches(stored, instant.epochMilliseconds - 1)).toBe(false);
  });
});

describe("emitLibraryChange", () => {
  it("resolves when Redis refuses the publish", async () => {
    vi.resetModules();
    vi.doMock("@/lib/redis", () => ({
      getRedis: () => ({
        eval: async () => {
          throw new Error("down");
        },
      }),
    }));
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { emitLibraryChange } = await import("./libraryEvents");
    await expect(
      emitLibraryChange("user-1", { scope: "texts" }),
    ).resolves.toBeUndefined();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
    vi.doUnmock("@/lib/redis");
    vi.resetModules();
  });
});
