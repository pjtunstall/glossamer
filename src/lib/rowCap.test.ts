import { describe, expect, it } from "vitest";
import { admitsRows } from "./rowCap";

describe("admitsRows", () => {
  it("refuses the row that would pass the cap and keeps a full store as it is", () => {
    expect(admitsRows(9, 1, 10)).toBe(true);
    expect(admitsRows(10, 1, 10)).toBe(false);
    expect(admitsRows(10, 0, 10)).toBe(true);
  });
});
