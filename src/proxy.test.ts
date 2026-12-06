import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const getSession = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession,
    },
  },
}));

import { config, proxy } from "./proxy";

const PUBLIC_PATHS = [
  "/api/define",
  "/api/languages",
  "/api/auth",
  "/api/auth/callback/github",
];

function apiRequest(
  pathname: string,
  method = "GET",
  headers?: Record<string, string>,
): NextRequest {
  return new NextRequest(`https://glossamer.example${pathname}`, {
    method,
    headers,
  });
}

function continues(response: Response): void {
  expect(response.status).toBe(200);
  expect(response.headers.get("x-middleware-next")).toBe("1");
}

beforeEach(() => {
  getSession.mockReset();
  getSession.mockResolvedValue(null);
});

describe("account API gate", () => {
  it("keeps the matcher on documents and on /api", () => {
    const sources = config.matcher.map((entry) =>
      typeof entry === "string" ? entry : entry.source,
    );
    expect(sources).toContain(
      "/((?!api|_next/static|_next/image|favicon.ico).*)",
    );
    expect(sources).toContain("/api/:path*");
  });

  it("continues the public routes without a session", async () => {
    for (const pathname of PUBLIC_PATHS) {
      getSession.mockClear();
      continues(await proxy(apiRequest(pathname)));
      expect(getSession, pathname).not.toHaveBeenCalled();
    }
  });

  it("requires a session on other /api paths, including near-misses of the public list", async () => {
    for (const pathname of [
      "/api/texts",
      "/api/authenticate",
      "/api/define/extra",
      "/api/languages/extra",
    ]) {
      const response = await proxy(apiRequest(pathname));
      expect(response.status, pathname).toBe(401);
      expect(await response.json()).toEqual({ error: "Unauthorized" });
      expect(response.headers.get("cache-control")).toBe("private, no-store");
    }
  });

  it("refuses a mutation with no Origin before it reads the session", async () => {
    for (const method of ["POST", "PATCH", "PUT", "DELETE"]) {
      getSession.mockClear();
      const response = await proxy(apiRequest("/api/texts", method));
      expect(response.status, method).toBe(403);
      expect(await response.json()).toEqual({ error: "Forbidden" });
      expect(getSession, method).not.toHaveBeenCalled();
    }
  });

  it("still requires a session when a mutation names this origin", async () => {
    const response = await proxy(
      apiRequest("/api/texts", "POST", {
        origin: "https://glossamer.example",
      }),
    );
    expect(response.status).toBe(401);
    expect(getSession).toHaveBeenCalledOnce();
  });

  it("continues an account route when the session has a user id", async () => {
    getSession.mockResolvedValue({ user: { id: "user-1" } });
    continues(
      await proxy(
        apiRequest("/api/texts", "POST", {
          origin: "https://glossamer.example",
        }),
      ),
    );
  });

  it("still sets the document policy, and does not look for a session", async () => {
    const response = await proxy(
      new NextRequest("https://glossamer.example/"),
    );
    continues(response);
    expect(response.headers.get("content-security-policy")).toContain(
      "script-src",
    );
    expect(getSession).not.toHaveBeenCalled();
  });
});
