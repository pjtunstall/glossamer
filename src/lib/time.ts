/**
 * Drizzle and Better Auth still persist timestamps as legacy Date values.
 * The Temporal cookbook converts an Instant with `new Date(instant.epochMilliseconds)`.
 */
export function legacyDate(instant: Temporal.Instant): Date {
  return new Date(instant.epochMilliseconds);
}

/** A finite epoch-millisecond count, truncated the way `Date` truncates. */
export function legacyDateFromEpochMilliseconds(epochMilliseconds: number): Date {
  return legacyDate(
    Temporal.Instant.fromEpochMilliseconds(Math.trunc(epochMilliseconds)),
  );
}

export type EpochInput = Temporal.Instant | Date | string | number;

/**
 * Milliseconds since the Unix epoch.
 * Strings must be ISO 8601 instants (`Temporal.Instant.from`).
 * An unusable value is `NaN`.
 */
export function epochMillisecondsOf(value: EpochInput): number {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return Number.NaN;
    try {
      return Temporal.Instant.fromEpochMilliseconds(Math.trunc(value))
        .epochMilliseconds;
    } catch {
      return Number.NaN;
    }
  }
  if (typeof value === "string") {
    try {
      return Temporal.Instant.from(value).epochMilliseconds;
    } catch {
      return Number.NaN;
    }
  }
  if (value instanceof Date) {
    try {
      return value.toTemporalInstant().epochMilliseconds;
    } catch {
      return Number.NaN;
    }
  }
  return value.epochMilliseconds;
}
