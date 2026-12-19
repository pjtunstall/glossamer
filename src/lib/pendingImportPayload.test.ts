import { afterEach, describe, expect, it } from "vitest";
import {
  clearPendingImport,
  readPendingImport,
  writePendingImport,
} from "./pendingImportPayload";

const originalIndexedDb = globalThis.indexedDB;

afterEach(async () => {
  Object.defineProperty(globalThis, "indexedDB", {
    configurable: true,
    writable: true,
    value: originalIndexedDb,
  });
  await clearPendingImport();
});

describe("pendingImportPayload", () => {
  it("reports that no file is stored when IndexedDB is missing", async () => {
    Object.defineProperty(globalThis, "indexedDB", {
      configurable: true,
      writable: true,
      value: undefined,
    });

    expect(await writePendingImport({ version: 1 })).toBe(false);
    expect(await readPendingImport()).toBeNull();
    await clearPendingImport();
  });

  it("round-trips one import file and then deletes it", async () => {
    const file = { version: 1, texts: [{ id: "t1" }] };
    expect(await writePendingImport(file)).toBe(true);
    expect(await readPendingImport()).toEqual(file);
    await clearPendingImport();
    expect(await readPendingImport()).toBeNull();
  });
});
