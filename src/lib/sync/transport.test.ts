import { describe, expect, it } from "vitest";
import { SYNC_RETRY_DELAY_MS } from "@/lib/config";
import { SyncAborted } from "@/lib/sync/abort";
import {
  fetchSyncTransport,
  transportMessage,
  type TransportFailure,
} from "@/lib/sync/transport";

function timeoutError(): DOMException {
  return new DOMException("timed out", "TimeoutError");
}

function fetchScript(
  steps: Array<Response | Error>,
): { impl: typeof fetch; calls: () => number } {
  let calls = 0;
  const impl: typeof fetch = () => {
    const step = steps[calls] ?? steps[steps.length - 1]!;
    calls += 1;
    if (step instanceof Error) return Promise.reject(step);
    return Promise.resolve(step);
  };
  return { impl, calls: () => calls };
}

function harness(
  steps: Array<Response | Error>,
  options?: {
    retry?: boolean;
    online?: () => boolean;
    stillCurrent?: () => boolean;
    sleep?: (ms: number) => Promise<void>;
  },
) {
  const logs: string[] = [];
  const script = fetchScript(steps);
  const run = fetchSyncTransport("/api/sync", undefined, {
    action: "download",
    retry: options?.retry ?? false,
    online: options?.online ?? (() => true),
    stillCurrent: options?.stillCurrent,
    sleep: options?.sleep ?? (async () => undefined),
    fetchImpl: script.impl,
    log: (message) => logs.push(message),
  });
  return { run, logs, calls: script.calls };
}

describe("fetchSyncTransport", () => {
  it("retries a timed-out background download once after a short pause", async () => {
    const pauses: number[] = [];
    const { run, logs, calls } = harness(
      [timeoutError(), new Response("{}", { status: 200 })],
      {
        retry: true,
        sleep: async (ms) => {
          pauses.push(ms);
        },
      },
    );
    const result = await run;
    expect(result.ok).toBe(true);
    expect(calls()).toBe(2);
    expect(pauses).toEqual([SYNC_RETRY_DELAY_MS]);
    expect(logs).toEqual([
      "Account download timed out. Trying once more in a few seconds.",
    ]);
  });

  it("stops after a second timeout and says to wait for the next sync", async () => {
    const { run, logs, calls } = harness([timeoutError(), timeoutError()], {
      retry: true,
    });
    const result = await run;
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure).toBe("timeout");
    expect(calls()).toBe(2);
    expect(logs[1]).toBe(
      "Account download timed out again. Waiting for the next sync.",
    );
    expect(transportMessage("download", "timeout")).toContain(
      "tried again on the next sync",
    );
  });

  it("does not retry import, deletion, or a sign-out flush", async () => {
    const logs: string[] = [];
    const script = fetchScript([timeoutError()]);
    const result = await fetchSyncTransport(
      "/api/account/import",
      { method: "POST" },
      {
        action: "import",
        retry: false,
        fetchImpl: script.impl,
        sleep: async () => {
          throw new Error("sleep should not run");
        },
        log: (message) => logs.push(message),
      },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure).toBe("timeout");
    expect(script.calls()).toBe(1);
    expect(logs).toEqual(["Account import timed out. It was not tried again."]);
    expect(transportMessage("import", "timeout")).toContain(
      "Existing passages stay",
    );
    expect(transportMessage("clear", "timeout")).toContain("Nothing was removed");
  });

  it("does not retry when the browser is offline", async () => {
    const { run, logs, calls } = harness([new TypeError("Failed to fetch")], {
      retry: true,
      online: () => false,
    });
    const result = await run;
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure).toBe("offline");
    expect(calls()).toBe(1);
    expect(logs[0]).toContain("offline");
  });

  it("skips the second attempt when the browser goes offline during the pause", async () => {
    let online = true;
    const { run, logs, calls } = harness([timeoutError()], {
      retry: true,
      online: () => online,
      sleep: async () => {
        online = false;
      },
    });
    const result = await run;
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure).toBe("timeout");
    expect(calls()).toBe(1);
    expect(logs[1]).toContain("offline");
  });

  it("does not retry HTTP 429", async () => {
    const { run, logs, calls } = harness(
      [new Response("{}", { status: 429 })],
      { retry: true },
    );
    const result = await run;
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toBe("rate-limit");
      expect(result.response?.status).toBe(429);
    }
    expect(calls()).toBe(1);
    expect(logs[0]).toContain("was not tried again");
  });

  it("does not retry other HTTP failures", async () => {
    const { run, calls } = harness([new Response("{}", { status: 500 })], {
      retry: true,
    });
    const result = await run;
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure).toBe("http");
    expect(calls()).toBe(1);
  });

  it("does not retry a caller abort", async () => {
    const { run, calls } = harness(
      [new DOMException("aborted", "AbortError")],
      { retry: true },
    );
    const result = await run;
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure).toBe("network");
    expect(calls()).toBe(1);
  });

  it("stops before the second attempt when the sync is no longer current", async () => {
    let current = true;
    const { run, calls } = harness([timeoutError()], {
      retry: true,
      stillCurrent: () => current,
      sleep: async () => {
        current = false;
      },
    });
    await expect(run).rejects.toBeInstanceOf(SyncAborted);
    expect(calls()).toBe(1);
  });
});

describe("transport messages", () => {
  it("names each failure for the screen", () => {
    const failures: TransportFailure[] = [
      "timeout",
      "network",
      "offline",
      "rate-limit",
      "http",
    ];
    for (const failure of failures) {
      expect(transportMessage("upload", failure).length).toBeGreaterThan(0);
      expect(transportMessage("clear", failure).length).toBeGreaterThan(0);
    }
    expect(transportMessage("upload", "rate-limit")).toContain("later");
  });
});
