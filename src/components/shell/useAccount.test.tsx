/** @vitest-environment happy-dom */

import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writePendingRecentAction } from "@/lib/pendingRecentAction";
import {
  createFakeLibraryStore,
  makeText,
  type FakeLibraryStore,
} from "./fakeLibraryStore";
import { useAccount, type AccountDeps } from "./useAccount";

const sessionCtl = vi.hoisted(() => ({
  data: {
    user: { id: "u1", createdAt: new Date() },
    session: { createdAt: new Date() },
  } as {
    user: { id: string; createdAt: Date };
    session: { createdAt: Date };
  } | null,
  isPending: false,
}));

const authFns = vi.hoisted(() => ({
  signOut: vi.fn(async () => undefined),
  deleteUser: vi.fn(async () => ({ error: null })),
}));

const accountFns = vi.hoisted(() => ({
  deleteAllAccountData: vi.fn(async () => ({ ok: true as const, value: undefined })),
}));

vi.mock("@/lib/auth-client", () => ({
  useSession: () => sessionCtl,
  signOut: authFns.signOut,
  deleteUser: authFns.deleteUser,
}));

vi.mock("@/lib/store/accountStore", () => ({
  bringGuestIntoAccount: vi.fn(),
  deleteAllAccountData: accountFns.deleteAllAccountData,
}));

vi.mock("@/lib/store/guestStore", () => ({
  clearGuestData: vi.fn(async () => undefined),
  hasGuestData: vi.fn(async () => false),
  readGuestSnapshot: vi.fn(),
}));

vi.mock("@/lib/db/guestDb", () => ({
  cleanupLegacyUserDb: vi.fn(async () => undefined),
}));

function makeDeps(store: FakeLibraryStore): AccountDeps {
  return {
    storeRef: { current: store },
    setStorageNote: vi.fn(),
    reloadTextsFromStore: vi.fn(async () => store.texts),
    applyPreferencesToUi: vi.fn(),
    setTexts: vi.fn(),
    setActiveId: vi.fn(),
    setShowForm: vi.fn(),
    setShowSignInSyncPrompt: vi.fn(),
    setSignInGuestCounts: vi.fn(),
    clearLookup: vi.fn(),
    isSignedIn: store.kind === "account",
    libraryReady: true,
    oauth: { github: true, google: false },
  };
}

beforeEach(() => {
  sessionCtl.data = {
    user: { id: "u1", createdAt: new Date() },
    session: { createdAt: new Date() },
  };
  sessionCtl.isPending = false;
  authFns.signOut.mockClear();
  authFns.deleteUser.mockClear();
  accountFns.deleteAllAccountData.mockClear();
  sessionStorage.clear();
  vi.stubGlobal("URL", {
    createObjectURL: vi.fn(() => "blob:export"),
    revokeObjectURL: vi.fn(),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useAccount", () => {
  it("exports the active library", async () => {
    const store = createFakeLibraryStore({
      kind: "account",
      userId: "u1",
      texts: [makeText("a1")],
    });
    const click = vi.fn();
    vi.spyOn(document, "createElement").mockImplementation((tag) => {
      const element = document.createElementNS(
        "http://www.w3.org/1999/xhtml",
        tag,
      ) as HTMLElement;
      if (tag === "a") {
        Object.defineProperty(element, "click", { value: click });
      }
      return element;
    });
    const { result } = renderHook(() => useAccount(makeDeps(store)));

    await act(async () => {
      await result.current.handleExport();
    });

    expect(store.calls.exportData).toBe(1);
    expect(click).toHaveBeenCalled();
  });

  it("imports a guest file and reloads the library", async () => {
    const store = createFakeLibraryStore({
      texts: [makeText("g1")],
    });
    const deps = makeDeps(store);
    deps.isSignedIn = false;
    const { result } = renderHook(() => useAccount(deps));
    const file = new File(
      [
        JSON.stringify({
          version: 1,
          exported_at: "2026-01-01T00:00:00.000Z",
          texts: [],
          lookups: [],
          contexts: [],
        }),
      ],
      "library.json",
      { type: "application/json" },
    );

    await act(async () => {
      await result.current.handleImportFile({
        target: { files: [file], value: "library.json" },
      } as unknown as React.ChangeEvent<HTMLInputElement>);
    });

    expect(store.calls.importData).toBe(1);
    expect(deps.reloadTextsFromStore).toHaveBeenCalled();
  });

  it("clears guest data", async () => {
    const store = createFakeLibraryStore({ texts: [makeText("g1")] });
    const deps = makeDeps(store);
    deps.isSignedIn = false;
    const { result } = renderHook(() => useAccount(deps));

    await act(async () => {
      await result.current.confirmClearBrowser();
    });

    expect(deps.setTexts).toHaveBeenCalledWith([]);
    expect(deps.setStorageNote).toHaveBeenCalledWith(
      "Cleared all data stored in this browser.",
    );
  });

  it("closes the account when the session is recent", async () => {
    const store = createFakeLibraryStore({
      kind: "account",
      userId: "u1",
    });
    const deps = makeDeps(store);
    const { result } = renderHook(() => useAccount(deps));

    await act(async () => {
      await result.current.confirmCloseAccount();
    });

    expect(authFns.deleteUser).toHaveBeenCalled();
    expect(deps.setStorageNote).toHaveBeenCalledWith(
      "Account closed and personal data removed.",
    );
  });

  it("resumes close account after a recent-session check", async () => {
    writePendingRecentAction("close-account");
    const store = createFakeLibraryStore({
      kind: "account",
      userId: "u1",
    });
    const deps = makeDeps(store);
    renderHook(() => useAccount(deps));

    await waitFor(() => {
      expect(authFns.deleteUser).toHaveBeenCalled();
    });
    expect(deps.setStorageNote).toHaveBeenCalledWith(
      "Account closed and personal data removed.",
    );
  });
});
