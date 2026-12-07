import { afterEach, describe, expect, it, vi } from "vitest";
import { allowAccountRequest, createKeyedLimiter, requestClientKey } from "./inboundLimit";
import type { TokenRedis } from "./sharedBucket";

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

describe("allowAccountRequest", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function scripted(reply: unknown): TokenRedis & { keys: string[] } {
    const keys: string[] = [];
    return {
      keys,
      async eval(_script, keyList) {
        keys.push(keyList[0] ?? "");
        if (reply instanceof Error) throw reply;
        return reply;
      },
    };
  }

  it("grants and refuses from the shared reply, one key per user", async () => {
    const redis = scripted([1, 0]);
    await expect(allowAccountRequest("user-a", redis)).resolves.toBe("allow");
    redis.eval = async (_script, keyList) => {
      redis.keys.push(keyList[0] ?? "");
      return [0, 500];
    };
    await expect(allowAccountRequest("user-b", redis)).resolves.toBe("limited");
    expect(redis.keys).toEqual(["rl:account:user-a", "rl:account:user-b"]);
  });

  it("refuses the request when the store is missing, fails, or replies unexpectedly", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const down = scripted(new Error("down"));
    await expect(allowAccountRequest("user-a", down)).resolves.toBe("unavailable");
    await expect(allowAccountRequest("user-a", null)).resolves.toBe("unavailable");
    await expect(allowAccountRequest("user-a", scripted("PONG"))).resolves.toBe(
      "unavailable",
    );
    expect(error).toHaveBeenCalledWith(
      expect.stringMatching(/Requests are refused/),
    );
  });
});

describe("requestClientKey", () => {
  it("uses the first forwarded address", () => {
    const headers = new Headers({ "x-forwarded-for": "203.0.113.5, 10.0.0.1" });
    expect(requestClientKey({ headers })).toBe("203.0.113.5");
    expect(requestClientKey({ headers: new Headers() })).toBe("local");
  });
});
