import { describe, expect, it } from "vitest";
import { SESSION_RECENT_AGE_SECONDS } from "@/lib/config";
import { isNewAccountSession, sessionIsRecent } from "./sessionRecent";

describe("sessionIsRecent", () => {
  const now = Date.parse("2026-06-01T00:10:00.000Z");

  it("is ten minutes, the window in which close and clear account are accepted", () => {
    // The boundary test below follows this constant, so a change of duration would not fail it.
    expect(SESSION_RECENT_AGE_SECONDS).toBe(10 * 60);
  });

  it("is recent inside the window and stale at the boundary", () => {
    const created = now - (SESSION_RECENT_AGE_SECONDS - 1) * 1000;
    expect(sessionIsRecent(new Date(created), now)).toBe(true);
    expect(sessionIsRecent(now - SESSION_RECENT_AGE_SECONDS * 1000, now)).toBe(false);
    expect(sessionIsRecent("not a date", now)).toBe(false);
  });
});

describe("isNewAccountSession", () => {
  const created = Date.parse("2026-06-01T00:00:00.000Z");

  it("is a first sign-in when the user and the session were created together", () => {
    expect(isNewAccountSession(created, created + 500)).toBe(true);
    expect(isNewAccountSession(new Date(created), new Date(created))).toBe(true);
  });

  it("is a return to an existing account when the user is older than the session", () => {
    expect(isNewAccountSession(created, created + 120_000)).toBe(false);
    expect(isNewAccountSession(null, created)).toBe(false);
    expect(isNewAccountSession(created, "not a date")).toBe(false);
  });
});
