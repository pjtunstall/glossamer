import { describe, expect, it } from "vitest";
import { WIKTAPI_MAX_BODY_BYTES } from "@/lib/config";
import { WiktapiError } from "./shared";
import { readCappedJson } from "./readBody";

function streamOf(total: number, chunkSize: number): ReadableStream<Uint8Array> {
  let sent = 0;
  return new ReadableStream({
    pull(controller) {
      if (sent >= total) {
        controller.close();
        return;
      }
      const size = Math.min(chunkSize, total - sent);
      controller.enqueue(new Uint8Array(size).fill(0x61));
      sent += size;
    },
  });
}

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
    const response = new Response(streamOf(64, 16));
    await expect(readCappedJson(response, 32)).rejects.toMatchObject({ status: 502 });
  });

  it("rejects malformed JSON", async () => {
    const response = new Response("not-json", {
      headers: { "content-length": "8" },
    });
    await expect(readCappedJson(response, 100)).rejects.toMatchObject({ status: 502 });
  });
});
