import { beforeEach, describe, expect, it, vi } from "vitest";

const limit = vi.hoisted(() => ({
  decision: "allow" as "allow" | "limited" | "unavailable",
}));

vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: vi.fn(async () => ({
        user: { id: "user-1" },
        session: {
          createdAt: new Date(Temporal.Now.instant().epochMilliseconds),
        },
      })),
    },
  },
}));

vi.mock("@/lib/server/inboundLimit", () => ({
  allowAccountRequest: vi.fn(async () => limit.decision),
}));

vi.mock("@/lib/server/sameOrigin", () => ({
  mutationOriginAllowed: () => true,
}));

import { auth } from "@/lib/auth";
import { allowAccountRequest } from "@/lib/server/inboundLimit";
import { requireAccountAuth } from "./apiHelpers";

describe("requireAccountAuth", () => {
  beforeEach(() => {
    limit.decision = "allow";
    vi.mocked(allowAccountRequest).mockClear();
  });

  it("returns the user id when a token is granted", async () => {
    const result = await requireAccountAuth(
      new Request("http://localhost/api/texts"),
    );
    expect(result).toEqual({ ok: true, userId: "user-1" });
  });

  it("returns 429 when the account bucket is spent", async () => {
    limit.decision = "limited";
    const result = await requireAccountAuth(
      new Request("http://localhost/api/texts"),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(429);
  });

  it("returns the user id for a recent session when recency is required", async () => {
    const result = await requireAccountAuth(
      new Request("http://localhost/api/account/export"),
      { recent: true },
    );
    expect(result).toEqual({ ok: true, userId: "user-1" });
    expect(allowAccountRequest).toHaveBeenCalledOnce();
  });

  it("refuses a stale session before taking an account token", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValueOnce({
      user: { id: "user-1" },
      session: {
        createdAt: new Date(
          Temporal.Now.instant().subtract({ hours: 1 }).epochMilliseconds,
        ),
      },
    } as never);
    const result = await requireAccountAuth(
      new Request("http://localhost/api/account/export"),
      { recent: true },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(403);
      await expect(result.response.json()).resolves.toEqual({
        error: "Confirm with your sign-in provider, then retry.",
      });
    }
    expect(allowAccountRequest).not.toHaveBeenCalled();
  });

  it("allows an old session when recency is not required", async () => {
    vi.mocked(auth.api.getSession).mockResolvedValueOnce({
      user: { id: "user-1" },
      session: {
        createdAt: new Date(
          Temporal.Now.instant().subtract({ hours: 1 }).epochMilliseconds,
        ),
      },
    } as never);
    const result = await requireAccountAuth(
      new Request("http://localhost/api/texts"),
    );
    expect(result).toEqual({ ok: true, userId: "user-1" });
  });

  it("returns 503 when the account rate-limit store is down", async () => {
    limit.decision = "unavailable";
    const result = await requireAccountAuth(
      new Request("http://localhost/api/texts"),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(503);
      await expect(result.response.json()).resolves.toEqual({
        error: "Glossamer is temporarily unavailable. Please try again.",
      });
    }
  });
});
