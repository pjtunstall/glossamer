import { describe, expect, it } from "vitest";
import { fetchWithDeadline, isTimeoutError } from "./fetchWithDeadline";

describe("fetchWithDeadline", () => {
  it("rejects a fetch that never responds, once, with no second attempt", async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = (_input, init) => {
      calls += 1;
      return new Promise((_resolve, reject) => {
        const signal = init?.signal;
        if (!signal) {
          reject(new Error("missing signal"));
          return;
        }
        const abort = () => reject(signal.reason);
        if (signal.aborted) abort();
        else signal.addEventListener("abort", abort, { once: true });
      });
    };

    await expect(
      fetchWithDeadline("https://example.test/define", undefined, 20, fetchImpl),
    ).rejects.toSatisfy(isTimeoutError);
    expect(calls).toBe(1);
  });
});

describe("isTimeoutError", () => {
  it("matches a deadline and not a caller abort", () => {
    expect(isTimeoutError(new DOMException("timed out", "TimeoutError"))).toBe(true);
    expect(isTimeoutError(new DOMException("aborted", "AbortError"))).toBe(false);
  });
});