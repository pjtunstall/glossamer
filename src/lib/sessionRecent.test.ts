import { describe, expect, it } from "vitest";
import { SESSION_RECENT_AGE_SECONDS } from "@/lib/config";
import { legacyDate } from "@/lib/time";
import { isNewAccountSession, sessionIsRecent } from "./sessionRecent";

describe("sessionIsRecent", () => {
  const now = Temporal.Instant.from("2026-06-01T00:10:00.000Z").epochMilliseconds;

  it("is ten minutes, the window in which close and clear account are accepted", () => {
    // The boundary test below follows this constant, so a change of duration would not fail it.
    expect(SESSION_RECENT_AGE_SECONDS).toBe(10 * 60);
  });

  it("is recent inside the window and stale at the boundary", () => {
    const created = now - (SESSION_RECENT_AGE_SECONDS - 1) * 1000;
    const createdInstant = Temporal.Instant.fromEpochMilliseconds(created);
    expect(sessionIsRecent(createdInstant, now)).toBe(true);
    expect(
      sessionIsRecent(legacyDate(createdInstant), now),
    ).toBe(true);
    expect(sessionIsRecent(now - SESSION_RECENT_AGE_SECONDS * 1000, now)).toBe(
      false,
    );
    expect(sessionIsRecent("not a date", now)).toBe(false);
  });
});

describe("isNewAccountSession", () => {
  const created = Temporal.Instant.from("2026-06-01T00:00:00.000Z");

  it("is a first sign-in when the user and the session were created together", () => {
    expect(
      isNewAccountSession(created, created.add({ milliseconds: 500 })),
    ).toBe(true);
    expect(isNewAccountSession(legacyDate(created), legacyDate(created))).toBe(
      true,
    );
  });

  it("is a return to an existing account when the user is older than the session", () => {
    expect(isNewAccountSession(created, created.add({ milliseconds: 120_000 }))).toBe(
      false,
    );
    expect(isNewAccountSession(null, created)).toBe(false);
    expect(isNewAccountSession(created, "not a date")).toBe(false);
  });
});
