import { describe, expect, it } from "vitest";
import { PALETTE_STORAGE_KEY, PREFERENCES_ACTIVE_KEY } from "@/lib/palette";
import {
  adoptLegacyGuestPalette,
  cacheBootPreferences,
  defaultUserPreferences,
  readGuestPreferences,
  resetGuestPreferences,
  writeGuestPreferences,
} from "./guestPreferences";

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

describe("guestPreferences", () => {
  it("falls back to legacy active key when guest key is absent", () => {
    const storage = makeMemoryStorage();
    storage.setItem(
      PREFERENCES_ACTIVE_KEY,
      JSON.stringify({
        language: "la",
        languageLabel: "Latin",
        highlighting: false,
        palette: "ash",
      }),
    );

    expect(readGuestPreferences(storage)).toEqual({
      language: "la",
      languageLabel: "Latin",
      highlighting: false,
      palette: "ash",
    });
  });

  it("writes guest preferences without being clobbered by account boot caching", () => {
    const storage = makeMemoryStorage();
    const written = writeGuestPreferences(
      { language: "fr", languageLabel: "French", palette: "sand" },
      storage,
    );
    expect(written).toEqual({
      language: "fr",
      languageLabel: "French",
      highlighting: true,
      palette: "sand",
    });

    cacheBootPreferences(
      {
        language: "de",
        languageLabel: "German",
        highlighting: false,
        palette: "ash",
      },
      storage,
    );

    expect(JSON.parse(storage.getItem(PREFERENCES_ACTIVE_KEY)!).palette).toBe(
      "ash",
    );
    expect(readGuestPreferences(storage)).toEqual(written);

    expect(resetGuestPreferences(storage)).toEqual(defaultUserPreferences());
  });

  it("prefers the guest key over glossamer.preferences", () => {
    const storage = makeMemoryStorage();
    storage.setItem(
      "glossamer.preferences.guest",
      JSON.stringify({
        language: "fr",
        languageLabel: "French",
        highlighting: true,
        palette: "sand",
      }),
    );
    storage.setItem(
      PREFERENCES_ACTIVE_KEY,
      JSON.stringify({
        language: "la",
        languageLabel: "Latin",
        highlighting: false,
        palette: "ash",
      }),
    );

    expect(readGuestPreferences(storage)).toEqual({
      language: "fr",
      languageLabel: "French",
      highlighting: true,
      palette: "sand",
    });
  });

  it("migrates legacy palette key and rose value to ash", () => {
    const storage = makeMemoryStorage();
    storage.setItem(PALETTE_STORAGE_KEY, "rose");

    expect(adoptLegacyGuestPalette(storage)).toBe("ash");
    expect(storage.getItem(PALETTE_STORAGE_KEY)).toBeNull();
    expect(readGuestPreferences(storage).palette).toBe("ash");
  });
});
