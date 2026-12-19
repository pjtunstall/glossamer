import { describe, expect, it } from "vitest";
import { FORM_OF_MAX_DEPTH } from "@/lib/config";
import { foldForLanguage } from "@/lib/text/words";
import {
  finishChain,
  legacyReopenRequests,
  linkOpenFailure,
  lookupFailureResult,
  reopenTitles,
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

  it("leaves a missing next page as a link", () => {
    const walked = walkFormOfChain([
      { word: "rosam", lemmas: ["rosa"] },
    ]);
    expect(walked.opened).toEqual(["rosam"]);
    expect(walked.pendingLemmas).toEqual(["rosa"]);
    expect(walked.lemma).toBeNull();
  });

  it("stops the walk when a page has several targets", () => {
    const walked = walkFormOfChain([
      { word: "dicho", lemmas: ["decir", "dicha"] },
      { word: "decir", lemmas: [] },
    ]);
    expect(walked.opened).toEqual(["dicho"]);
    expect(walked.pendingLemmas).toEqual(["decir", "dicha"]);
    expect(walked.lemma).toBeNull();
  });
});

describe("reopen", () => {
  it("requests each stored title of a two-step chain", () => {
    const chain = ["ran", "running", "run"];
    expect(reopenTitles({ chain })).toEqual({ kind: "chain", titles: chain });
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

describe("define timeout", () => {
  it("maps a timed-out define to an error with nothing opened and no retry", () => {
    const result = lookupFailureResult("word", "The definition request timed out.");
    expect(result.status).toBe("error");
    expect(result.opened).toEqual([]);
    expect(result.pendingLemmas).toEqual([]);
    expect(result.lemma).toBeNull();
    expect(result.errorMessage).toBe("The definition request timed out.");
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
