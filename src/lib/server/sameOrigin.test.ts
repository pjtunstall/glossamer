import { describe, expect, it } from "vitest";
import { mutationOriginAllowed } from "./sameOrigin";

function request(origin: string | null, url = "https://glossamer.example/api/sync"): Request {
  const headers = new Headers();
  if (origin !== null) headers.set("origin", origin);
  // Client-controlled. Every case sends a hostile value so the allow-list cannot trust it.
  headers.set("x-forwarded-host", "evil.example");
  return new Request(url, { method: "POST", headers });
}

describe("mutationOriginAllowed", () => {
  it("allows a missing origin and this site, and rejects another site", () => {
    const authUrl = "https://glossamer.example";
    expect(mutationOriginAllowed(request(null), authUrl)).toBe(true);
    expect(mutationOriginAllowed(request("https://glossamer.example"), authUrl)).toBe(true);
    expect(mutationOriginAllowed(request("https://evil.example"), authUrl)).toBe(false);
    expect(mutationOriginAllowed(request("not a url"), authUrl)).toBe(false);
  });

  it("allows the request URL when it differs from the configured origin", () => {
    expect(
      mutationOriginAllowed(
        request("http://localhost:3000", "http://localhost:3000/api/sync"),
        "https://glossamer.example",
      ),
    ).toBe(true);
  });
});
