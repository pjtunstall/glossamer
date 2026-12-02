import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { preferencePushBody } from "@/lib/preferences/reconcile";
import {
  activatePreferenceOwner,
  adoptLegacyPalette,
  editPreferences,
  readPreferences,
  writePreferenceRecord,
  type LocalPreferences,
} from "@/lib/preferences";

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear() {
      values.clear();
    },
    getItem(key: string) {
      return values.get(key) ?? null;
    },
    key(index: number) {
      return [...values.keys()][index] ?? null;
    },
    removeItem(key: string) {
      values.delete(key);
    },
    setItem(key: string, value: string) {
      values.set(key, value);
    },
  };
}

function guestRecord(patch: Partial<LocalPreferences> = {}): LocalPreferences {
  return {
    language: "fr",
    languageLabel: "French",
    highlighting: false,
    palette: "sand",
    updatedAt: null,
    dirty: true,
    ownerId: null,
    ...patch,
  };
}

beforeEach(() => {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: memoryStorage(),
  });
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, "localStorage");
});

describe("preference owners", () => {
  it("parks a dirty guest edit and gives the account a clean record", () => {
    writePreferenceRecord(guestRecord());

    const account = activatePreferenceOwner("user-b");

    expect(account).toMatchObject({
      language: "?",
      highlighting: true,
      dirty: false,
      ownerId: "user-b",
    });
    expect(preferencePushBody(account)).toBeNull();

    const guest = activatePreferenceOwner(null);
    expect(guest).toMatchObject({
      language: "fr",
      highlighting: false,
      dirty: true,
      ownerId: null,
    });
    expect(preferencePushBody(readPreferences())).toMatchObject({
      language: "fr",
      highlighting: false,
    });
  });

  it("loads the account record on the next sign-in instead of the guest edit", () => {
    writePreferenceRecord({
      language: "de",
      languageLabel: "German",
      highlighting: true,
      palette: "sand",
      updatedAt: "2026-01-01T00:00:00.000Z",
      dirty: false,
      ownerId: "user-a",
    });
    activatePreferenceOwner(null);
    editPreferences({ language: "fr", languageLabel: "French" });

    const account = activatePreferenceOwner("user-a");

    expect(account).toMatchObject({
      language: "de",
      highlighting: true,
      dirty: false,
      ownerId: "user-a",
    });
    expect(preferencePushBody(account)).toBeNull();
    expect(activatePreferenceOwner(null)).toMatchObject({
      language: "fr",
      dirty: true,
      ownerId: null,
    });
  });

  it("keeps an unsent edit that already belongs to the signed-in user", () => {
    writePreferenceRecord({
      language: "la",
      languageLabel: "Latin",
      highlighting: false,
      palette: "sand",
      updatedAt: "2026-01-01T00:00:00.000Z",
      dirty: true,
      ownerId: "user-a",
    });

    const same = activatePreferenceOwner("user-a");

    expect(preferencePushBody(same)).toMatchObject({
      language: "la",
      highlighting: false,
    });
  });

  it("keeps the account language for the guest the first time, without a dirty flag", () => {
    writePreferenceRecord({
      language: "la",
      languageLabel: "Latin",
      highlighting: false,
      palette: "ash",
      updatedAt: "2026-01-01T00:00:00.000Z",
      dirty: false,
      ownerId: "user-a",
    });

    const guest = activatePreferenceOwner(null);

    expect(guest).toMatchObject({
      language: "la",
      languageLabel: "Latin",
      highlighting: false,
      palette: "ash",
      updatedAt: null,
      dirty: false,
      ownerId: null,
    });
    expect(preferencePushBody(guest)).toBeNull();
  });

  it("keeps a legacy record for the guest and does not push it on sign-in", () => {
    localStorage.setItem(
      "glossamer.preferences",
      JSON.stringify({
        language: "fr",
        languageLabel: "French",
        highlighting: false,
        updatedAt: null,
        dirty: true,
      }),
    );

    const account = activatePreferenceOwner("user-b");

    expect(preferencePushBody(account)).toBeNull();
    expect(account.ownerId).toBe("user-b");
    expect(activatePreferenceOwner(null)).toMatchObject({
      language: "fr",
      dirty: true,
      ownerId: null,
    });
  });
});

describe("legacy palette", () => {
  it("saves Rose from the old key as Ash and drops the key", () => {
    localStorage.setItem(
      "glossamer.preferences",
      JSON.stringify({
        language: "fr",
        languageLabel: "French",
        highlighting: false,
        updatedAt: null,
        dirty: false,
        ownerId: null,
      }),
    );
    localStorage.setItem("glossamer.palette", "rose");

    expect(adoptLegacyPalette()).toBe("ash");
    expect(readPreferences()).toMatchObject({
      language: "fr",
      palette: "ash",
      dirty: true,
    });
    expect(localStorage.getItem("glossamer.palette")).toBeNull();
  });

  it("keeps an explicit Sand choice ahead of the old key", () => {
    writePreferenceRecord(guestRecord({ palette: "sand", dirty: false }));
    localStorage.setItem("glossamer.palette", "ash");

    expect(adoptLegacyPalette()).toBe("sand");
    expect(readPreferences().dirty).toBe(false);
    expect(localStorage.getItem("glossamer.palette")).toBeNull();
  });
});
