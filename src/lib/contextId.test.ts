import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { isValidId } from "@/lib/validateLimits";
import { contextId, sha256Bytes } from "./contextId";

describe("sha256Bytes", () => {
  it("matches node:crypto sha256 across empty, multi-byte UTF-8, and multi-block inputs", () => {
    const encoder = new TextEncoder();
    const samples = [
      "",
      "abc",
      "wǣron ðā cyningas 👑",
      "a".repeat(55),
      "b".repeat(56),
      "c".repeat(64),
      "d".repeat(200),
    ];

    for (const sample of samples) {
      const actual = Buffer.from(sha256Bytes(encoder.encode(sample))).toString(
        "hex",
      );
      const expected = createHash("sha256").update(sample, "utf8").digest("hex");
      expect(actual).toBe(expected);
    }
  });
});

describe("contextId", () => {
  it("produces a valid, deterministic id for a (language, lemma, sentence) triple", () => {
    const first = contextId("la", "rosa", "Rosa pulchra est.");
    const second = contextId("la", "rosa", "Rosa pulchra est.");
    expect(first).toBe(second);
    expect(first.startsWith("ctx_")).toBe(true);
    expect(isValidId(first)).toBe(true);
  });

  it("never collides when delimiters appear inside field values", () => {
    expect(contextId("a|b", "c", "d")).not.toBe(contextId("a", "b|c", "d"));
    expect(contextId("a\0b", "c", "d")).not.toBe(contextId("a", "b\0c", "d"));
    expect(contextId("en", "run|1:x", "y")).not.toBe(
      contextId("en", "run", "1:x|y"),
    );
  });

  it("produces the same id for NFC and NFD equivalent strings", () => {
    const nfc = contextId("fr", "caf\u00e9", "Un caf\u00e9 noir.");
    const nfd = contextId("fr", "cafe\u0301", "Un cafe\u0301 noir.");
    expect(nfc).toBe(nfd);
  });
});
