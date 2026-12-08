import { describe, expect, it } from "vitest";
import {
  epochMillisecondsOf,
  legacyDate,
  legacyDateFromEpochMilliseconds,
} from "./time";

describe("Temporal timestamps", () => {
  const instant = Temporal.Instant.from("2026-06-01T00:10:00.000Z");

  it("round-trips an instant through the legacy Date values Postgres still stores", () => {
    const stored = legacyDate(instant);
    expect(stored.toTemporalInstant().epochMilliseconds).toBe(
      instant.epochMilliseconds,
    );
    expect(stored.toTemporalInstant().equals(instant)).toBe(true);
  });

  it("truncates a fractional epoch the way Date did", () => {
    const stored = legacyDateFromEpochMilliseconds(instant.epochMilliseconds + 0.9);
    expect(stored.toTemporalInstant().epochMilliseconds).toBe(
      instant.epochMilliseconds,
    );
  });

  it("reads instants, legacy dates, and ISO strings as epoch milliseconds", () => {
    expect(epochMillisecondsOf(instant)).toBe(instant.epochMilliseconds);
    expect(epochMillisecondsOf(legacyDate(instant))).toBe(
      instant.epochMilliseconds,
    );
    expect(epochMillisecondsOf(instant.toString())).toBe(
      instant.epochMilliseconds,
    );
    expect(epochMillisecondsOf("not a date")).toBeNaN();
    expect(epochMillisecondsOf(Number.NaN)).toBeNaN();
  });

  it("uses the UTC calendar date for an instant", () => {
    expect(instant.toZonedDateTimeISO("UTC").toPlainDate().toString()).toBe(
      "2026-06-01",
    );
  });
});
