import { describe, expect, it } from "vitest";
import { readJsonLimited, RequestBodyError } from "./readJson";

describe("readJsonLimited", () => {
  it("parses a small body and refuses one over the cap", async () => {
    const ok = new Request("https://glossamer.example/api/sync", {
      method: "POST",
      body: JSON.stringify({ ok: true }),
    });
    await expect(readJsonLimited(ok, 100)).resolves.toEqual({ ok: true });

    const huge = new Request("https://glossamer.example/api/sync", {
      method: "POST",
      body: "x".repeat(50),
    });
    await expect(readJsonLimited(huge, 10)).rejects.toBeInstanceOf(RequestBodyError);
  });
});
