import { describe, expect, it } from "vitest";
import { followTextRemoval } from "./followTextRemoval";

const older = { id: "older" };
const removed = { id: "removed" };
const newer = { id: "newer" };

describe("followTextRemoval", () => {
  it("leaves another open text where it is", () => {
    expect(followTextRemoval([older, newer], removed.id, older.id)).toEqual({
      kind: "unchanged",
    });
  });

  it("opens the last remaining row when the open text was removed", () => {
    expect(followTextRemoval([older, newer], removed.id, removed.id)).toEqual({
      kind: "opened",
      id: newer.id,
    });
  });

  it("clears the reader when the removed text was the only one", () => {
    expect(followTextRemoval([], removed.id, removed.id)).toEqual({
      kind: "cleared",
    });
  });

  it("stays when the delete did not remove the row", () => {
    // `removed` is still in the library, so the open text does not move.
    expect(
      followTextRemoval([older, removed], removed.id, removed.id),
    ).toEqual({ kind: "unchanged" });
  });
});
