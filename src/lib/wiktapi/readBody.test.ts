import { describe, expect, it } from "vitest";
import { WIKTAPI_MAX_BODY_BYTES } from "@/lib/config";
import { WiktapiError } from "./shared";
import { readCappedJson } from "./readBody";

describe("readCappedJson", () => {
  it("parses a body under the cap", async () => {
    const response = new Response(JSON.stringify({ word: "cat" }), {
      headers: { "content-length": "13" },
    });
    await expect(readCappedJson(response, 100)).resolves.toEqual({ word: "cat" });
  });

  it("rejects a declared length over the cap without reading the stream", async () => {
    let reads = 0;
    const body = new ReadableStream({
      pull() {
        reads += 1;
      },
    });
    const response = new Response(body, {
      headers: { "content-length": String(WIKTAPI_MAX_BODY_BYTES + 1) },
    });
    await expect(readCappedJson(response, WIKTAPI_MAX_BODY_BYTES)).rejects.toBeInstanceOf(
      WiktapiError,
    );
    expect(reads).toBe(0);
  });

  it("rejects a stream that crosses the cap and does not parse it", async () => {
    // Valid JSON past the cap. Reading it all and parsing would succeed.
    const payload = JSON.stringify({
      word: "cat",
      edition: "en",
      entries: [],
      pad: "x".repeat(80),
    });
    const bytes = new TextEncoder().encode(payload);
    expect(bytes.byteLength).toBeGreaterThan(32);
    let offset = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset >= bytes.byteLength) {
          controller.close();
          return;
        }
        const end = Math.min(offset + 16, bytes.byteLength);
        controller.enqueue(bytes.subarray(offset, end));
        offset = end;
      },
    });
    const response = new Response(body);
    await expect(readCappedJson(response, 32)).rejects.toMatchObject({
      status: 502,
      message: expect.stringMatching(/too large/),
    });
  });

  it("rejects malformed JSON", async () => {
    const response = new Response("not-json", {
      headers: { "content-length": "8" },
    });
    await expect(readCappedJson(response, 100)).rejects.toMatchObject({
      status: 502,
      message: "Unexpected Wiktapi response shape",
    });
  });
});
