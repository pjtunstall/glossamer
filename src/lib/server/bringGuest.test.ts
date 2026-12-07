import { describe, expect, it } from "vitest";
import { MAX_CONTEXTS, MAX_LOOKUPS, MAX_TEXT_CHARS, MAX_TEXTS_BYTES } from "@/lib/config";
import { contextId } from "@/lib/contextId";
import { planGuestBring } from "./bringGuest";

function makeMint(prefix = "mint") {
  let n = 0;
  return () => `${prefix}_${++n}`;
}

describe("planGuestBring", () => {
  it("copies guest texts, lookups, and contexts and keeps their ids", () => {
    const res = planGuestBring(
      {
        texts: [
          {
            id: "t-guest",
            title: "My Passage",
            language: "la",
            languageLabel: "Latin",
            content: "Arma virumque cano.",
            created_at: 1000,
            updated_at: 1000,
          },
        ],
        lookups: [
          {
            id: "l-guest",
            language: "la",
            edition: "en",
            surface: "cano",
            sentence: "Arma virumque cano.",
            lemma: "cano",
            status: "found",
            looked_up_at: 2000,
            chain: ["cano"],
          },
        ],
        contexts: [
          {
            id: "old-random-id",
            language: "la",
            lemma: "cano",
            sentence: "Arma virumque cano.",
            created_at: 2000,
          },
        ],
      },
      { now: 5000, mintId: makeMint() },
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.texts).toHaveLength(1);
    expect(res.texts[0]!.id).toBe("t-guest");
    expect(res.texts[0]!.title).toBe("My Passage");
    expect(res.lookups).toHaveLength(1);
    expect(res.lookups[0]!.id).toBe("l-guest");
    expect(res.contexts).toHaveLength(1);
    expect(res.contexts[0]!.id).toBe(
      contextId("la", "cano", "Arma virumque cano."),
    );
    expect(res.skipped).toEqual([]);
  });

  it("gives a repeated title in the payload a suffix and a repeated id a new id", () => {
    const res = planGuestBring(
      {
        texts: [
          {
            id: "t-1",
            title: "Note",
            language: "en",
            languageLabel: "English",
            content: "First",
            created_at: 100,
          },
          {
            id: "t-1",
            title: "Note",
            language: "en",
            languageLabel: "English",
            content: "Second",
            created_at: 200,
          },
        ],
        lookups: [],
        contexts: [],
      },
      { now: 5000, mintId: makeMint("new") },
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.texts.map((row) => row.id)).toEqual(["t-1", "new_1"]);
    expect(res.texts.map((row) => row.title)).toEqual(["Note", "Note 2"]);
    expect(res.texts.map((row) => row.content)).toEqual(["First", "Second"]);
  });

  it("stores one context when the payload repeats an NFC-equivalent sentence", () => {
    const res = planGuestBring({
      texts: [],
      lookups: [],
      contexts: [
        {
          id: "c1",
          language: "fr",
          lemma: "cafe\u0301",
          sentence: "Un cafe\u0301.",
          created_at: 100,
        },
        {
          id: "c2",
          language: "fr",
          lemma: "caf\u00e9",
          sentence: "Un caf\u00e9.",
          created_at: 200,
        },
        {
          id: "c3",
          language: "fr",
          lemma: "th\u00e9",
          sentence: "Un th\u00e9.",
          created_at: 300,
        },
      ],
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.contexts).toHaveLength(2);
    expect(res.contexts[0]!.id).toBe(contextId("fr", "café", "Un café."));
    expect(res.contexts[1]!.lemma).toBe("thé");
  });

  it("fails when the payload itself exceeds the 20 MiB text quota", () => {
    const bigChunk = "🙂".repeat(MAX_TEXT_CHARS);
    const count = Math.floor(MAX_TEXTS_BYTES / 80_000) + 1;
    const res = planGuestBring({
      texts: Array.from({ length: count }, (_, i) => ({
        id: `g-${i}`,
        title: `T${i}`,
        language: "en",
        languageLabel: "en",
        content: bigChunk,
        created_at: 100 + i,
      })),
      lookups: [],
      contexts: [],
    });

    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.code).toBe("texts_quota");
  });

  it("fails when the payload exceeds the lookup or context cap", () => {
    const lookupFail = planGuestBring({
      texts: [],
      lookups: Array.from({ length: MAX_LOOKUPS + 1 }, (_, i) => ({
        id: `l-${i}`,
        language: "en",
        surface: "a",
        status: "found",
        looked_up_at: 100,
      })),
      contexts: [],
    });
    expect(lookupFail.ok).toBe(false);
    if (!lookupFail.ok) expect(lookupFail.code).toBe("lookups_cap");

    const ctxFail = planGuestBring({
      texts: [],
      lookups: [],
      contexts: Array.from({ length: MAX_CONTEXTS + 1 }, (_, i) => ({
        id: `c-${i}`,
        language: "en",
        lemma: `w${i}`,
        sentence: `S ${i}.`,
        created_at: 100,
      })),
    });
    expect(ctxFail.ok).toBe(false);
    if (!ctxFail.ok) expect(ctxFail.code).toBe("contexts_cap");
  });

  it("rejects non-array payload fields and skips an invalid text", () => {
    const bad = planGuestBring({ texts: "not-an-array" });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.code).toBe("invalid_payload");

    const skipped = planGuestBring({
      texts: [{ id: "t", language: "en" }],
      lookups: [],
      contexts: [],
    });
    expect(skipped.ok).toBe(true);
    if (!skipped.ok) return;
    expect(skipped.texts).toEqual([]);
    expect(skipped.skipped).toEqual([
      { kind: "text", id: "t", reason: "invalid_text" },
    ]);
  });
});
