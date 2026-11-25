import { describe, expect, it } from "vitest";
import {
  applyContextSettlement,
  canonicalContexts,
  guestContextAction,
  idsToPush,
  isActionableLimit,
  orphanedContextIds,
  parkRejections,
  rejectionNotice,
  syncRoundContinues,
  type ContextIdentity,
  type LookupSentence,
} from "./contextRules";

const sentence = "I run.";

function context(
  id: string,
  createdAt: number,
  overrides: Partial<ContextIdentity> = {},
): ContextIdentity {
  return {
    id,
    language: "en",
    lemma: "run",
    sentence,
    createdAt,
    ...overrides,
  };
}

describe("canonical context id", () => {
  it("keeps the oldest row for the same sentence, whichever device listed it first", () => {
    const older = context("device-a", 10);
    const newer = context("device-b", 20);
    expect(canonicalContexts([newer, older]).map((row) => row.id)).toEqual([
      "device-a",
    ]);
    expect(canonicalContexts([older, newer]).map((row) => row.id)).toEqual([
      "device-a",
    ]);
  });

  it("breaks a created-at tie on id", () => {
    expect(
      canonicalContexts([context("b", 10), context("a", 10)]).map((row) => row.id),
    ).toEqual(["a"]);
  });

  it("replaces the losing id with the server id and marks that row synced", () => {
    const local = [{ ...context("device-b", 20), synced: false }];
    const settled = applyContextSettlement(local, {
      droppedId: "device-b",
      canonicalId: "device-a",
    });
    expect(settled.dropIds).toEqual(["device-b"]);
    expect(settled.rows).toEqual([
      { ...context("device-a", 20), synced: true },
    ]);
  });

  it("drops the duplicate when the canonical id is already local", () => {
    const local = [
      { ...context("device-a", 10), synced: true },
      { ...context("device-b", 20), synced: false },
    ];
    const settled = applyContextSettlement(local, {
      droppedId: "device-b",
      canonicalId: "device-a",
    });
    expect(settled.rows.map((row) => row.id)).toEqual(["device-a"]);
    expect(settled.rows[0]?.synced).toBe(true);
  });
});

describe("context deleted with the last history row", () => {
  const contexts = [context("c", 1)];

  function lookup(
    id: string,
    overrides: Partial<LookupSentence> = {},
  ): LookupSentence {
    return {
      id,
      language: "en",
      lemma: "run",
      sentence,
      ...overrides,
    };
  }

  it("keeps the context while another history row still uses that sentence", () => {
    const lookups = [lookup("1"), lookup("2")];
    expect(orphanedContextIds(lookups, contexts, "1")).toEqual([]);
  });

  it("deletes the context when the last history row for that sentence goes", () => {
    expect(orphanedContextIds([lookup("1")], contexts, "1")).toEqual(["c"]);
  });

  it("leaves a sentence that no remaining row used", () => {
    expect(
      orphanedContextIds(
        [lookup("1")],
        [context("c", 1, { sentence: "Birds run." })],
        "1",
      ),
    ).toEqual([]);
    expect(
      orphanedContextIds(
        [lookup("1"), lookup("2", { language: "de" })],
        contexts,
        "1",
      ),
    ).toEqual(["c"]);
  });
});

describe("rejected rows step aside", () => {
  it("does not treat an unknown database error as a size limit", () => {
    expect(isActionableLimit("db_constraint")).toBe(false);
    expect(isActionableLimit("texts_quota")).toBe(true);
    expect(isActionableLimit("text_too_long")).toBe(true);
    const notice = rejectionNotice(
      [
        {
          id: "t1",
          code: "db_constraint",
          message: "Could not save that item.",
        },
      ],
      new Map([["t1", "Oswald"]]),
    );
    expect(notice.limitMessage).toBeNull();
    expect(notice.parkedMessage).toContain("Oswald");
  });

  it("lets a later lookup upload after five hundred rejected texts", () => {
    const texts = Array.from({ length: 500 }, (_, index) => ({
      id: `t${index}`,
      synced: false,
    }));
    const parked = parkRejections(
      texts,
      texts.map((row) => ({ id: row.id, code: "invalid_text" })),
    );
    const next = idsToPush(
      [...parked, { id: "lookup-1", synced: false }],
      500,
    );
    expect(next).toEqual(["lookup-1"]);
    expect(syncRoundContinues(true, next.length)).toBe(true);
    expect(syncRoundContinues(false, 10)).toBe(false);
  });
});

describe("guest contexts", () => {
  it("skips a sentence the account already has", () => {
    expect(
      guestContextAction(context("guest", 1), [context("account", 2)]),
    ).toBe("skip");
    expect(guestContextAction(context("guest", 1), [])).toBe("copy");
  });
});
