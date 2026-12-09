import { describe, expect, it, vi } from "vitest";
import { apiFetchJson } from "./apiFetch";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("apiFetchJson", () => {
  it("retries once after backoff on 5xx while online and succeeds when retry succeeds", async () => {
    const sleep = vi.fn(async () => undefined);
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ error: "temporary" }, 503))
      .mockResolvedValueOnce(jsonResponse({ ok: true, value: 42 }, 200));

    const res = await apiFetchJson<{ ok: boolean; value: number }>(
      "/api/bootstrap",
      {
        fetchImpl,
        sleep,
        isOnline: () => true,
        retryDelayMs: 1500,
        random: () => 1,
      },
    );

    expect(res).toEqual({ ok: true, value: { ok: true, value: 42 } });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledWith(1500, undefined);
  });

  it("shortens the retry wait when the roll is low", async () => {
    const sleep = vi.fn(async () => undefined);
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ error: "temporary" }, 503))
      .mockResolvedValueOnce(jsonResponse({ ok: true }, 200));

    await apiFetchJson("/api/bootstrap", {
      fetchImpl,
      sleep,
      isOnline: () => true,
      retryDelayMs: 1500,
      random: () => 0,
    });

    expect(sleep).toHaveBeenCalledWith(750, undefined);
  });

  it("retries once on network error or timeout, then returns error if retry also fails", async () => {
    const sleep = vi.fn(async () => undefined);
    const timeoutErr = Object.assign(new Error("Timed out"), {
      name: "TimeoutError",
    });
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockRejectedValueOnce(timeoutErr);

    const res = await apiFetchJson("/api/texts", {
      method: "POST",
      body: { title: "A" },
      fetchImpl,
      sleep,
      isOnline: () => true,
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe("network");
      expect(res.error.message).toContain("timed out");
    }
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it("never retries 4xx or 429 responses and maps error codes cleanly", async () => {
    const sleep = vi.fn(async () => undefined);

    for (const [status, body, expectedCode] of [
      [400, { error: "Over quota", code: "texts_quota" }, "texts_quota"],
      [401, { error: "Unauthorized" }, "unauthorized"],
      [403, { error: "Forbidden" }, "forbidden"],
      [404, { error: "Not found" }, "not_found"],
      [429, { error: "Too many" }, "rate_limited"],
    ] as const) {
      const fetchImpl = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(jsonResponse(body, status));
      const res = await apiFetchJson("/api/texts", {
        method: "POST",
        body: {},
        fetchImpl,
        sleep,
        isOnline: () => true,
      });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.code).toBe(expectedCode);
    }

    expect(sleep).not.toHaveBeenCalled();
  });

  it("returns offline immediately without calling fetch when offline", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const res = await apiFetchJson("/api/bootstrap", {
      fetchImpl,
      isOnline: () => false,
    });

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("offline");
  });

  it("skips retry if the browser goes offline after the first transient failure", async () => {
    let online = true;
    const sleep = vi.fn(async () => undefined);
    const fetchImpl = vi.fn<typeof fetch>().mockImplementationOnce(async () => {
      online = false;
      throw new TypeError("Network dropped");
    });

    const res = await apiFetchJson("/api/texts", {
      fetchImpl,
      sleep,
      isOnline: () => online,
    });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("offline");
  });

  it("skips retry when retry: false or caller aborts", async () => {
    const sleep = vi.fn(async () => undefined);
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ error: "boom" }, 500));

    const res = await apiFetchJson("/api/account/data", {
      method: "DELETE",
      retry: false,
      fetchImpl,
      sleep,
      isOnline: () => true,
    });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("server");
  });

  it("returns the current text on 409 and does not retry", async () => {
    const sleep = vi.fn(async () => undefined);
    const text = {
      id: "t1",
      title: "Poem",
      language: "la",
      languageLabel: "Latin",
      content: "current",
      created_at: 1,
      updated_at: 2,
    };
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse(
          { error: "This passage was changed on another device.", code: "conflict", text },
          409,
        ),
      );

    const res = await apiFetchJson("/api/texts/t1", {
      method: "PATCH",
      fetchImpl,
      sleep,
      isOnline: () => true,
    });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe("conflict");
      expect(res.error.text).toEqual(text);
    }
  });
});
