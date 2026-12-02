import { describe, expect, it } from "vitest";
import { MAX_CONTEXTS, MAX_LOOKUPS, MAX_TEXT_CHARS, MAX_TEXTS_BYTES } from "@/lib/config";
import { contextId } from "@/lib/contextId";
import { planGuestMerge } from "./mergeGuest";

function makeMint(prefix = "mint") {
  let n = 0;
  return () => `${prefix}_${++n}`;
}

describe("planGuestMerge", () => {
  it("merges new guest texts, lookups, and contexts while preserving existing account data", () => {
    const res = planGuestMerge(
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
      {
        texts: [
          {
            id: "t-existing",
            title: "My Passage",
            language: "la",
            languageLabel: "Latin",
            content: "Gallia est omnis divisa.",
          },
        ],
        lookups: [],
        contexts: [],
      },
      { now: 5000, mintId: makeMint() },
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.texts).toHaveLength(1);
    expect(res.texts[0]!.id).toBe("t-guest");
    // Title disambiguated against existing account text.
    expect(res.texts[0]!.title).toBe("My Passage 2");
    expect(res.lookups).toHaveLength(1);
    expect(res.lookups[0]!.id).toBe("l-guest");
    expect(res.contexts).toHaveLength(1);
    // Context id normalized to deterministic NFC ctx_ id.
    expect(res.contexts[0]!.id).toBe(
      contextId("la", "cano", "Arma virumque cano."),
    );
    expect(res.reassigned).toEqual({ texts: 0, lookups: 0 });
    expect(res.skipped).toEqual([]);
  });

  it("skips identical IDs with identical body and reassigns colliding IDs with different body", () => {
    const res = planGuestMerge(
      {
        texts: [
          {
            id: "t-same",
            title: "Same",
            language: "en",
            languageLabel: "English",
            content: "Hello",
            created_at: 100,
          },
          {
            id: "t-clash",
            title: "Guest version",
            language: "en",
            languageLabel: "English",
            content: "Different body",
            created_at: 200,
          },
        ],
        lookups: [
          {
            id: "l-same",
            language: "en",
            edition: "en",
            surface: "hello",
            sentence: "Hello",
            lemma: "hello",
            status: "found",
            looked_up_at: 100,
            chain: ["hello"],
          },
          {
            id: "l-clash",
            language: "en",
            edition: "en",
            surface: "world",
            sentence: "Hello world",
            lemma: "world",
            status: "found",
            looked_up_at: 200,
          },
        ],
        contexts: [],
      },
      {
        texts: [
          {
            id: "t-same",
            title: "Same",
            language: "en",
            languageLabel: "English",
            content: "Hello",
          },
          {
            id: "t-clash",
            title: "Account version",
            language: "en",
            languageLabel: "English",
            content: "Account body",
          },
        ],
        lookups: [
          {
            id: "l-same",
            language: "en",
            edition: "en",
            surface: "hello",
            sentence: "Hello",
            lemma: "hello",
            status: "found",
            chain: ["hello"],
          },
          {
            id: "l-clash",
            language: "en",
            edition: "en",
            surface: "other",
            sentence: "Other",
            lemma: "other",
            status: "found",
            chain: null,
          },
        ],
        contexts: [],
      },
      { now: 5000, mintId: makeMint("new") },
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.texts).toHaveLength(1);
    expect(res.texts[0]!.id).toBe("new_1");
    expect(res.texts[0]!.content).toBe("Different body");
    expect(res.lookups).toHaveLength(1);
    expect(res.lookups[0]!.id).toBe("new_2");
    expect(res.lookups[0]!.surface).toBe("world");
    expect(res.reassigned).toEqual({ texts: 1, lookups: 1 });
  });

  it("deduplicates NFC-equivalent contexts against existing account rows and within the guest batch", () => {
    const res = planGuestMerge(
      {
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
            lemma: "th\u00e9",
            sentence: "Un th\u00e9.",
            created_at: 200,
          },
          {
            id: "c3",
            language: "fr",
            lemma: "the\u0301",
            sentence: "Un the\u0301.",
            created_at: 300,
          },
        ],
      },
      {
        texts: [],
        lookups: [],
        contexts: [
          {
            id: "legacy-uuid",
            language: "fr",
            lemma: "caf\u00e9",
            sentence: "Un caf\u00e9.",
          },
        ],
      },
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.contexts).toHaveLength(1);
    expect(res.contexts[0]!.lemma).toBe("th\u00e9");
  });

  it("fails cleanly without partial output when combined texts exceed 20 MiB", () => {
    const bigChunk = "🙂".repeat(MAX_TEXT_CHARS); // 80,000 UTF-8 bytes
    const existingCount = Math.floor(MAX_TEXTS_BYTES / 80_000);
    const existingTexts = Array.from({ length: existingCount }, (_, i) => ({
      id: `e-${i}`,
      title: `T${i}`,
      language: "en",
      languageLabel: "en",
      content: bigChunk,
    }));

    const res = planGuestMerge(
      {
        texts: [
          {
            id: "g-overflow",
            title: "One too many",
            language: "en",
            languageLabel: "en",
            content: bigChunk,
            created_at: 100,
          },
        ],
        lookups: [],
        contexts: [],
      },
      { texts: existingTexts, lookups: [], contexts: [] },
    );

    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.code).toBe("texts_quota");
  });

  it("fails cleanly when combined lookups or contexts exceed the 10k row cap", () => {
    const fullLookups = Array.from({ length: MAX_LOOKUPS }, (_, i) => ({
      id: `l-${i}`,
      language: "en",
      edition: "en",
      surface: "a",
      sentence: "",
      lemma: "a",
      status: "found",
      chain: null,
    }));

    const lookupFail = planGuestMerge(
      {
        lookups: [
          {
            id: "l-extra",
            language: "en",
            surface: "b",
            status: "found",
            looked_up_at: 100,
          },
        ],
      },
      { texts: [], lookups: fullLookups, contexts: [] },
    );
    expect(lookupFail.ok).toBe(false);
    if (!lookupFail.ok) expect(lookupFail.code).toBe("lookups_cap");

    const fullContexts = Array.from({ length: MAX_CONTEXTS }, (_, i) => ({
      id: `c-${i}`,
      language: "en",
      lemma: `w${i}`,
      sentence: `S ${i}.`,
    }));

    const ctxFail = planGuestMerge(
      {
        contexts: [
          {
            id: "c-extra",
            language: "en",
            lemma: "extra",
            sentence: "Extra sentence.",
            created_at: 100,
          },
        ],
      },
      { texts: [], lookups: [], contexts: fullContexts },
    );
    expect(ctxFail.ok).toBe(false);
    if (!ctxFail.ok) expect(ctxFail.code).toBe("contexts_cap");
  });

  it("rejects non-array payload fields", () => {
    const res = planGuestMerge(
      { texts: "not-an-array" },
      { texts: [], lookups: [], contexts: [] },
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("invalid_payload");
  });
});
