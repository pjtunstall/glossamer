import { describe, expect, it } from "vitest";
import {
  clearPendingImport,
  readPendingImport,
  writePendingImport,
} from "./pendingImportPayload";

describe("pendingImportPayload", () => {
  it.skipIf(typeof indexedDB !== "undefined")(
    "reports that no file is stored when IndexedDB is missing",
    async () => {
      expect(await writePendingImport({ version: 1 })).toBe(false);
      expect(await readPendingImport()).toBeNull();
      await clearPendingImport();
    },
  );

  it.skipIf(typeof indexedDB === "undefined")(
    "round-trips one import file and then deletes it",
    async () => {
      const file = { version: 1, texts: [{ id: "t1" }] };
      expect(await writePendingImport(file)).toBe(true);
      expect(await readPendingImport()).toEqual(file);
      await clearPendingImport();
      expect(await readPendingImport()).toBeNull();
    },
  );
});