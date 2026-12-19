/** @vitest-environment happy-dom */

import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Page } from "@/lib/text/paginate";
import {
  createFakeLibraryStore,
  makeLookup,
  makeText,
} from "./fakeLibraryStore";
import { useLookup } from "./useLookup";

vi.mock("@/lib/lookup/runLookup", () => ({
  runLookup: vi.fn(),
  openLemmaLink: vi.fn(),
}));

vi.mock("@/lib/lookup/reopenHistory", () => ({
  reopenHistoryLookup: vi.fn(),
}));

vi.mock("@/lib/storagePersist", () => ({
  requestPersistentStorage: vi.fn(async () => undefined),
}));

import { runLookup } from "@/lib/lookup/runLookup";

const page: Page = { start: 0, end: 13, content: "Rosa pulchra." };

function renderLookup(store = createFakeLibraryStore()) {
  const storeRef = { current: store };
  const text = makeText("t1", { content: page.content });
  const hook = renderHook(() =>
    useLookup({
      store,
      storeRef,
      activeText: text,
      activeId: text.id,
      activeIdRef: { current: text.id },
      currentPage: page,
      setStorageNote: vi.fn(),
      setDefsOpen: vi.fn(),
      setShowWordSearch: vi.fn(),
    }),
  );
  return { store, ...hook };
}

afterEach(() => {
  vi.mocked(runLookup).mockReset();
});

describe("useLookup", () => {
  it("records a found lookup after a word click", async () => {
    vi.mocked(runLookup).mockResolvedValue({
      surface: "Rosa",
      status: "found",
      opened: [{ word: "rosa", edition: "en", entries: [] }],
      pendingLemmas: [],
      lemma: "rosa",
    });
    const { store, result } = renderLookup();

    await act(async () => {
      await result.current.handleWordClick("Rosa", 0);
    });

    expect(store.calls.recordLookup).toBe(1);
    expect(result.current.lookup?.status).toBe("found");
    expect(result.current.history[0]?.surface).toBe("Rosa");
  });

  it("does not record a miss", async () => {
    vi.mocked(runLookup).mockResolvedValue({
      surface: "xyzzy",
      status: "not_found",
      opened: [],
      pendingLemmas: [],
      lemma: null,
    });
    const { store, result } = renderLookup();

    await act(async () => {
      await result.current.handleWordClick("xyzzy", 0);
    });

    expect(store.calls.recordLookup).toBe(0);
    expect(result.current.lookup?.status).toBe("not_found");
    expect(result.current.history).toEqual([]);
  });

  it("drops a history row at once and restores it when delete fails", async () => {
    const row = makeLookup("l1");
    const store = createFakeLibraryStore({ lookups: [row] });
    let rejectDelete: (value: { ok: false; error: { code: "server"; message: string } }) => void =
      () => undefined;
    store.nextDeleteLookup = new Promise((resolve) => {
      rejectDelete = resolve;
    });
    const { result } = renderLookup(store);

    await waitFor(() => {
      expect(result.current.history.map((item) => item.id)).toEqual(["l1"]);
    });

    let deleting: Promise<void> | undefined;
    act(() => {
      deleting = result.current.handleDeleteHistory(row);
    });
    expect(result.current.history).toEqual([]);

    await act(async () => {
      rejectDelete({
        ok: false,
        error: { code: "server", message: "Could not remove that history item." },
      });
      await deleting;
    });

    expect(result.current.history.map((item) => item.id)).toEqual(["l1"]);
  });

  it("keeps the history list when a focus refresh returns the same newest page", async () => {
    const newest = makeLookup("l2", { looked_up_at: 2 });
    const older = makeLookup("l1", { looked_up_at: 1 });
    const store = createFakeLibraryStore({ lookups: [newest, older] });
    const { result } = renderLookup(store);

    await waitFor(() => {
      expect(result.current.history.map((item) => item.id)).toEqual(["l2", "l1"]);
    });
    const before = result.current.history;

    act(() => {
      result.current.onFocusHistory({ lookups: [newest, older], next: null });
    });

    expect(result.current.history).toBe(before);
  });
});
