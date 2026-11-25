import { describe, expect, it } from "vitest";
import { createKeyedLimiter, requestClientKey } from "./inboundLimit";

describe("createKeyedLimiter", () => {
  it("refuses a key once its burst is spent and refills over time", () => {
    let now = 0;
    const limiter = createKeyedLimiter({ burst: 2, perMinute: 60, now: () => now });
    expect(limiter.allow("a")).toBe(true);
    expect(limiter.allow("a")).toBe(true);
    expect(limiter.allow("a")).toBe(false);
    expect(limiter.allow("b")).toBe(true);
    now = 60_000;
    expect(limiter.allow("a")).toBe(true);
  });
});

describe("requestClientKey", () => {
  it("uses the first forwarded address", () => {
    const headers = new Headers({ "x-forwarded-for": "203.0.113.5, 10.0.0.1" });
    expect(requestClientKey({ headers })).toBe("203.0.113.5");
    expect(requestClientKey({ headers: new Headers() })).toBe("local");
  });
});
