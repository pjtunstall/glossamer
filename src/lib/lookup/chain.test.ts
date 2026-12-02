import { describe, expect, it } from "vitest";
import { FORM_OF_MAX_DEPTH } from "@/lib/config";
import { foldForLanguage } from "@/lib/text/words";
import {
  chainReopenRequests,
  finishChain,
  legacyReopenRequests,
  linkOpenFailure,
  lookupFailureResult,
  readSessionCache,
  reopenTitles,
  resolveHistoryMiss,
  storeDefineInSession,
  walkFormOfChain,
} from "./chain";

describe("form-of chain", () => {
  it("leaves the next target as a link when the depth cap is hit", () => {
    // One page past the auto-follow cap, so the walk stops on "d" and keeps "e" as a link.
    const pages = [
      { word: "a", lemmas: ["b"] },
      { word: "b", lemmas: ["c"] },
      { word: "c", lemmas: ["d"] },
      { word: "d", lemmas: ["e"] },
    ];
    expect(pages.length).toBe(FORM_OF_MAX_DEPTH + 1);
    const walked = walkFormOfChain(pages);
    expect(walked.opened).toEqual(["a", "b", "c", "d"]);
    expect(walked.pendingLemmas).toEqual(["e"]);
    expect(walked.lemma).toBe("d");
    expect(
      finishChain({
        exhausted: true,
        lemmas: ["e"],
        pendingLemmas: [],
        lemma: "d",
      }),
    ).toEqual({ pendingLemmas: ["e"], lemma: "d" });
  });
});

describe("reopen", () => {
  it("requests each stored title of a two-step chain", () => {
    const chain = ["ran", "running", "run"];
    expect(reopenTitles({ chain })).toEqual({ kind: "chain", titles: chain });
    expect(chainReopenRequests(chain)).toEqual(["ran", "running", "run"]);
  });

  it("fetches the stored lemma for an old row, matching a direct target by text language", () => {
    const fold = (value: string) => foldForLanguage(value, "en");
    expect(
      legacyReopenRequests({
        surfaceWord: "ran",
        lemma: "run",
        directTargets: ["running"],
        fold,
      }),
    ).toEqual(["run"]);
    expect(
      legacyReopenRequests({
        surfaceWord: "Running",
        lemma: "running",
        directTargets: ["Running"],
        fold,
      }),
    ).toEqual(["Running"]);
  });
});

describe("not_found becomes found on the same id", () => {
  it("promotes a synced miss and leaves a repeated miss in place", () => {
    expect(
      resolveHistoryMiss({ status: "not_found", synced: true }, "found"),
    ).toBe("promote-synced");
    expect(
      resolveHistoryMiss({ status: "not_found", synced: false }, "found"),
    ).toBe("promote-unsynced");
    expect(
      resolveHistoryMiss({ status: "not_found", synced: true }, "not_found"),
    ).toBe("keep");
    expect(resolveHistoryMiss({ status: "not_found", synced: true }, "error")).toBe(
      "show-error",
    );
  });
});

describe("define cache and timeout", () => {
  it("does not reuse an empty result, and a retry skips the session map", () => {
    // `storeDefineInSession` is whether the result is worth caching.
    // `readSessionCache(true)` is a retry: the bypass flag means do not read the map.
    expect(storeDefineInSession(0)).toBe(false);
    expect(storeDefineInSession(1)).toBe(true);
    expect(readSessionCache(true)).toBe(false);
    expect(readSessionCache(false)).toBe(true);
  });

  it("maps a timed-out define to an error with nothing opened and no retry", () => {
    const result = lookupFailureResult("word", "The definition request timed out.");
    expect(result.status).toBe("error");
    expect(result.opened).toEqual([]);
    expect(result.pendingLemmas).toEqual([]);
    expect(result.writeSessionCache).toBe(false);
    expect(result.scheduleRetry).toBe(false);
  });
});

describe("link open", () => {
  it("keeps the entries already open when the link fails", () => {
    const current = {
      status: "found" as const,
      opened: [{ word: "ran" }],
    };
    const next = linkOpenFailure(current, "Could not open running.");
    expect(next.status).toBe("found");
    expect(next.opened).toEqual(current.opened);
    expect(next.linkError).toBe("Could not open running.");
  });
});
