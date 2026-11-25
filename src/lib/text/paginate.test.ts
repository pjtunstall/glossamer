import { describe, expect, it } from "vitest";
import { charLength } from "@/lib/charLength";
import { PAGE_SIZE } from "@/lib/config";
import { paginateText } from "./paginate";

describe("paginateText", () => {
  it("keeps the blank line when a paragraph falls on a page break", () => {
    const text = "Alpha sentence.\n\nBeta sentence.";
    const pages = paginateText(text, "en", 10);
    expect(pages.length).toBeGreaterThan(1);
    expect(pages.map((page) => page.content).join("")).toBe(text);
    expect(pages.some((page) => page.content.includes("\n\n"))).toBe(true);
    expect(pages[0]?.start).toBe(0);
    expect(pages.at(-1)?.end).toBe(text.length);
    for (let index = 1; index < pages.length; index += 1) {
      expect(pages[index]?.start).toBe(pages[index - 1]?.end);
    }
  });

  it("counts a page of non-BMP characters the same way as charLength", () => {
    const text = "🙂".repeat(PAGE_SIZE + 5);
    const pageSize = 4;
    const pages = paginateText(text, "en", pageSize);
    expect(pages.map((page) => page.content).join("")).toBe(text);
    expect(pages.reduce((sum, page) => sum + charLength(page.content), 0)).toBe(
      charLength(text),
    );
    for (const page of pages) {
      expect(charLength(page.content)).toBeLessThanOrEqual(pageSize);
      expect(page.content).toBe(text.slice(page.start, page.end));
      for (let index = 0; index < page.content.length; index += 1) {
        const code = page.content.charCodeAt(index);
        if (code >= 0xd800 && code <= 0xdbff) {
          expect(page.content.charCodeAt(index + 1)).toBeGreaterThanOrEqual(0xdc00);
          index += 1;
        }
      }
    }
  });
});
