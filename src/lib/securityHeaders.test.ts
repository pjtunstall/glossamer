import { describe, expect, it } from "vitest";
import { SESSION_FRESH_AGE_SECONDS } from "@/lib/config";
import { securityHeaders } from "./securityHeaders";

describe("securityHeaders", () => {
  it("denies framing in development and adds HSTS only in production", () => {
    const dev = securityHeaders("development");
    const prod = securityHeaders("production");

    expect(dev.map((header) => header.key)).not.toContain(
      "Strict-Transport-Security",
    );
    expect(headerValue(dev, "Content-Security-Policy")).toBe(
      "frame-ancestors 'none'",
    );
    expect(headerValue(dev, "X-Frame-Options")).toBe("DENY");
    expect(headerValue(dev, "X-Content-Type-Options")).toBe("nosniff");
    expect(headerValue(dev, "Referrer-Policy")).toBe("no-referrer");
    expect(headerValue(prod, "Strict-Transport-Security")).toBe(
      "max-age=63072000; includeSubDomains",
    );
    expect(headerValue(prod, "Content-Security-Policy")).toBe(
      "frame-ancestors 'none'",
    );
  });
});

describe("session freshness", () => {
  it("is ten minutes", () => {
    expect(SESSION_FRESH_AGE_SECONDS).toBe(600);
  });
});

function headerValue(
  headers: { key: string; value: string }[],
  key: string,
): string | undefined {
  return headers.find((header) => header.key === key)?.value;
}
