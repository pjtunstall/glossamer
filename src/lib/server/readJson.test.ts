import { describe, expect, it } from "vitest";
import { readJsonLimited, RequestBodyError } from "./readJson";

describe("readJsonLimited", () => {
  it("parses a small body and refuses one over the cap", async () => {
    const ok = new Request("https://glossamer.example/api/sync", {
      method: "POST",
      body: JSON.stringify({ ok: true }),
    });
    await expect(readJsonLimited(ok, 100)).resolves.toEqual({ ok: true });

    // Valid JSON, so a missing cap would parse it instead of failing as invalid JSON.
    const over = JSON.stringify({ ok: true, pad: "x".repeat(40) });
    expect(new TextEncoder().encode(over).byteLength).toBeGreaterThan(10);
    const huge = new Request("https://glossamer.example/api/sync", {
      method: "POST",
      body: over,
    });
    const error = await readJsonLimited(huge, 10).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(RequestBodyError);
    expect(error).toMatchObject({ status: 413 });
  });
});
