/** @vitest-environment happy-dom */

import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LIBRARY_CHANNEL } from "@/lib/db/tabSignal";
import { PASSAGE_CHANGED } from "@/lib/realtime/libraryChannel";
import { useChrome } from "./useChrome";
import {
  createFakeLibraryStore,
  makeLookup,
  makeText,
  type FakeLibraryStore,
} from "./fakeLibraryStore";
import { useLibrary, type RemoteLibrarySink } from "./useLibrary";
import { useStorageNote } from "./useStorageNote";

const sessionCtl = vi.hoisted(() => ({
  data: null as null | {
    user: { id: string; createdAt: Date };
    session: { createdAt: Date };
  },
  isPending: false,
  refetch: vi.fn(),
}));

const stores = vi.hoisted(() => ({
  guest: null as FakeLibraryStore | null,
  account: null as FakeLibraryStore | null,
}));

const realtimeCtl = vi.hoisted(() => ({
  onData: null as null | ((event: { data: unknown }) => void),
}));

const router = vi.hoisted(() => ({
  replace: vi.fn(),
  push: vi.fn(),
  prefetch: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => router,
}));

vi.mock("@/lib/auth-client", () => ({
  useSession: () => sessionCtl,
}));

vi.mock("@upstash/realtime/client", () => ({
  useRealtime: (options: { onData?: (event: { data: unknown }) => void }) => {
    realtimeCtl.onData = options.onData ?? null;
    return { status: "connected" };
  },
}));

vi.mock("@/lib/store/guestStore", () => ({
  createGuestStore: () => stores.guest,
  countGuestData: async () => ({ texts: 0, lookups: 0, contexts: 0 }),
}));

vi.mock("@/lib/store/accountStore", () => ({
  createAccountStore: () => stores.account,
}));

vi.mock("@/lib/db/guestDb", () => ({
  cleanupLegacyUserDb: vi.fn(async () => undefined),
}));

function renderLibrary() {
  const remoteLibrary = {
    current: {
      onTextMissing: vi.fn(),
      onHistory: vi.fn(),
      onFocusHistory: vi.fn(),
      historyGeneration: () => 0,
    } satisfies RemoteLibrarySink,
  };
  const hook = renderHook(() => {
    const note = useStorageNote();
    const chrome = useChrome({ current: "/" });
    return { note, library: useLibrary({ note, chrome, remoteLibrary }) };
  });
  return { remoteLibrary, ...hook };
}

async function waitUntilReady(
  result: { current: { library: { ready: boolean } } },
) {
  await waitFor(() => {
    expect(result.current.library.ready).toBe(true);
  });
}

beforeEach(() => {
  sessionCtl.data = null;
  sessionCtl.isPending = false;
  stores.guest = createFakeLibraryStore({
    texts: [makeText("g1", { created_at: 1 })],
  });
  stores.account = createFakeLibraryStore({
    kind: "account",
    userId: "u1",
    texts: [makeText("a1", { created_at: 1 })],
    lookups: [makeLookup("h1")],
  });
  realtimeCtl.onData = null;
  router.replace.mockReset();
  router.push.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      new Response(JSON.stringify({ languages: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    ),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useLibrary boot and save", () => {
  it("loads the guest library on boot", async () => {
    const { result } = renderLibrary();
    await waitUntilReady(result);

    expect(result.current.library.isSignedIn).toBe(false);
    expect(result.current.library.texts.map((row) => row.id)).toEqual(["g1"]);
    expect(result.current.library.activeId).toBe("g1");
    expect(stores.guest?.calls.bootstrap).toBe(1);
  });

  it("loads the signed-in library on boot", async () => {
    sessionCtl.data = {
      user: { id: "u1", createdAt: new Date() },
      session: { createdAt: new Date() },
    };
    const { result } = renderLibrary();
    await waitUntilReady(result);

    expect(result.current.library.isSignedIn).toBe(true);
    expect(result.current.library.texts.map((row) => row.id)).toEqual(["a1"]);
    expect(stores.account?.calls.bootstrap).toBe(1);
  });

  it("keeps an open draft after sign-out and saves it as a new guest text", async () => {
    sessionCtl.data = {
      user: { id: "u1", createdAt: new Date() },
      session: { createdAt: new Date() },
    };
    const { result, rerender } = renderLibrary();
    await waitUntilReady(result);

    act(() => {
      result.current.library.startNewText();
      result.current.library.draft.setDraftTitle("Draft");
      result.current.library.draft.setDraftContent("Rosa nova.");
    });
    expect(result.current.library.showForm).toBe(true);

    sessionCtl.data = null;
    rerender();
    await waitUntilReady(result);
    expect(result.current.library.showForm).toBe(true);
    expect(result.current.library.isSignedIn).toBe(false);

    await act(async () => {
      await result.current.library.handleSubmit({
        preventDefault() {},
      } as React.FormEvent<HTMLFormElement>);
    });

    expect(stores.guest?.calls.createText).toBe(1);
    expect(stores.account?.calls.createText).toBe(0);
    expect(result.current.library.texts.some((row) => row.content === "Rosa nova.")).toBe(
      true,
    );
  });

  it("closes an unchanged edit and writes nothing", async () => {
    const { result } = renderLibrary();
    await waitUntilReady(result);

    act(() => {
      result.current.library.startEditText();
    });
    expect(result.current.library.showForm).toBe(true);

    await act(async () => {
      await result.current.library.handleSubmit({
        preventDefault() {},
      } as React.FormEvent<HTMLFormElement>);
    });

    expect(stores.guest?.calls.updateText).toBe(0);
    expect(result.current.library.showForm).toBe(false);
  });

  it("shows the server passage after a 409 on save", async () => {
    const { result } = renderLibrary();
    await waitUntilReady(result);
    const serverText = makeText("g1", {
      title: "Server title",
      content: "Server passage.",
      updated_at: 9,
    });
    stores.guest!.nextUpdate = {
      ok: false,
      error: {
        code: "conflict",
        message: PASSAGE_CHANGED,
        text: serverText,
      },
    };

    act(() => {
      result.current.library.startEditText();
      result.current.library.draft.setDraftContent("Local edit.");
    });

    await act(async () => {
      await result.current.library.handleSubmit({
        preventDefault() {},
      } as React.FormEvent<HTMLFormElement>);
    });

    expect(result.current.library.showForm).toBe(false);
    expect(result.current.library.activeText?.content).toBe("Server passage.");
    expect(result.current.note.storageNote).toBe(PASSAGE_CHANGED);
  });
});

describe("useLibrary delete and reload", () => {
  it("hides a deleted text at once, restores it after a failed delete, and ignores a stale reload", async () => {
    const first = makeText("g1", { created_at: 1 });
    const second = makeText("g2", { created_at: 2 });
    stores.guest = createFakeLibraryStore({ texts: [first, second] });
    let finishDelete: (value: {
      ok: false;
      error: { code: "server"; message: string };
    }) => void = () => undefined;
    stores.guest.nextDeleteText = new Promise((resolve) => {
      finishDelete = resolve;
    });

    const { result } = renderLibrary();
    await waitUntilReady(result);
    expect(result.current.library.activeId).toBe("g2");

    let deleting: Promise<void> | undefined;
    act(() => {
      result.current.library.setShowRemoveTextPrompt(true);
      deleting = result.current.library.confirmRemoveActiveText();
    });
    expect(result.current.library.texts.map((row) => row.id)).toEqual(["g1"]);

    stores.guest.texts = [first, second];
    const channel = new BroadcastChannel(LIBRARY_CHANNEL);
    channel.postMessage({ tabId: "other-tab", userId: null });
    channel.close();
    await waitFor(() => {
      expect(stores.guest?.calls.listTexts).toBeGreaterThan(0);
    });
    expect(result.current.library.texts.map((row) => row.id)).toEqual(["g1"]);

    await act(async () => {
      finishDelete({
        ok: false,
        error: { code: "server", message: "Could not remove that text." },
      });
      await deleting;
    });
    expect(result.current.library.texts.map((row) => row.id)).toEqual(["g1", "g2"]);
  });

  it("reloads texts and history, and not preferences, after a BroadcastChannel message", async () => {
    const { result } = renderLibrary();
    await waitUntilReady(result);
    const prefsBefore = stores.guest!.calls.readPreferences;

    const channel = new BroadcastChannel(LIBRARY_CHANNEL);
    channel.postMessage({ tabId: "other-tab", userId: null });
    channel.close();

    await waitFor(() => {
      expect(stores.guest?.calls.listTexts).toBeGreaterThan(0);
    });
    expect(stores.guest?.calls.readPreferences).toBe(prefsBefore);
    expect(result.current.library.texts.map((row) => row.id)).toEqual(["g1"]);
  });

  it("reloads texts, history, and preferences on focus, and keeps an unchanged newest history page", async () => {
    sessionCtl.data = {
      user: { id: "u1", createdAt: new Date() },
      session: { createdAt: new Date() },
    };
    const { remoteLibrary, result } = renderLibrary();
    await waitUntilReady(result);
    await waitFor(() => {
      expect(stores.account?.calls.listTexts).toBeGreaterThan(0);
    });
    const historyCalls = stores.account!.calls.listLookups;
    const prefCalls = stores.account!.calls.readPreferences;
    remoteLibrary.current.onFocusHistory.mockClear();
    remoteLibrary.current.onHistory.mockClear();

    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });

    await waitFor(() => {
      expect(stores.account?.calls.readPreferences).toBeGreaterThan(prefCalls);
    });
    expect(stores.account?.calls.listLookups).toBeGreaterThan(historyCalls);
    expect(remoteLibrary.current.onFocusHistory).toHaveBeenCalled();
    expect(remoteLibrary.current.onHistory).not.toHaveBeenCalled();
  });

  it("reloads history for a lookup event only when the open text uses that language", async () => {
    sessionCtl.data = {
      user: { id: "u1", createdAt: new Date() },
      session: { createdAt: new Date() },
    };
    const { result } = renderLibrary();
    await waitUntilReady(result);
    await waitFor(() => {
      expect(realtimeCtl.onData).not.toBeNull();
    });
    const before = stores.account!.calls.listLookups;
    const textsBefore = stores.account!.calls.listTexts;

    await act(async () => {
      realtimeCtl.onData?.({ data: { scope: "lookups", language: "grc" } });
    });
    expect(stores.account?.calls.listLookups).toBe(before);
    expect(stores.account?.calls.listTexts).toBe(textsBefore);

    await act(async () => {
      realtimeCtl.onData?.({ data: { scope: "lookups", language: "la" } });
    });
    await waitFor(() => {
      expect(stores.account?.calls.listLookups).toBeGreaterThan(before);
    });
    expect(stores.account?.calls.listTexts).toBe(textsBefore);
  });
});
