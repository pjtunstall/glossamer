import { describe, expect, it } from "vitest";
import { SESSION_FRESH_AGE_SECONDS } from "@/lib/config";
import { sessionIsFresh } from "./sessionFresh";

describe("sessionIsFresh", () => {
  const now = Date.parse("2026-06-01T00:10:00.000Z");

  it("is ten minutes, the window in which close and clear account are accepted", () => {
    // The boundary test below follows this constant, so a change of duration would not fail it.
    expect(SESSION_FRESH_AGE_SECONDS).toBe(10 * 60);
  });

  it("is fresh inside the window and stale at the boundary", () => {
    const created = now - (SESSION_FRESH_AGE_SECONDS - 1) * 1000;
    expect(sessionIsFresh(new Date(created), now)).toBe(true);
    expect(sessionIsFresh(now - SESSION_FRESH_AGE_SECONDS * 1000, now)).toBe(false);
    expect(sessionIsFresh("not a date", now)).toBe(false);
  });
});
