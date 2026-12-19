import type { LibraryStore } from "@/lib/store/LibraryStore";
import type {
  ExportPayload,
  LookupItem,
  LookupPage,
  StoreResult,
  TextItem,
  UserPreferences,
} from "@/lib/store/types";

export const defaultPrefs: UserPreferences = {
  language: "la",
  languageLabel: "Latin",
  highlighting: true,
  palette: "sand",
};

export function makeText(
  id: string,
  overrides: Partial<TextItem> = {},
): TextItem {
  return {
    id,
    title: overrides.title ?? id,
    language: overrides.language ?? "la",
    languageLabel: overrides.languageLabel ?? "Latin",
    content: overrides.content ?? `Rosa ${id}.`,
    created_at: overrides.created_at ?? 1,
    updated_at: overrides.updated_at ?? 1,
  };
}

export function makeLookup(
  id: string,
  overrides: Partial<LookupItem> = {},
): LookupItem {
  return {
    id,
    language: overrides.language ?? "la",
    edition: "en",
    surface: overrides.surface ?? "rosa",
    sentence: overrides.sentence ?? "Rosa.",
    lemma: overrides.lemma ?? "rosa",
    status: overrides.status ?? "found",
    looked_up_at: overrides.looked_up_at ?? 1,
    chain: overrides.chain ?? ["rosa"],
  };
}

type FakeStoreOptions = {
  kind?: "guest" | "account";
  userId?: string | null;
  texts?: TextItem[];
  prefs?: UserPreferences;
  lookups?: LookupItem[];
};

export type FakeLibraryStore = LibraryStore & {
  texts: TextItem[];
  prefs: UserPreferences;
  lookups: LookupItem[];
  calls: {
    bootstrap: number;
    listTexts: number;
    listLookups: number;
    readPreferences: number;
    createText: number;
    updateText: number;
    deleteText: number;
    recordLookup: number;
    deleteLookup: number;
    importData: number;
    exportData: number;
  };
  nextDeleteText: Promise<StoreResult<void>> | null;
  nextDeleteLookup: Promise<StoreResult<void>> | null;
  nextUpdate:
    | StoreResult<TextItem>
    | null;
};

export function createFakeLibraryStore(
  options: FakeStoreOptions = {},
): FakeLibraryStore {
  const store: FakeLibraryStore = {
    kind: options.kind ?? "guest",
    userId: options.userId ?? null,
    texts: [...(options.texts ?? [])],
    prefs: { ...(options.prefs ?? defaultPrefs) },
    lookups: [...(options.lookups ?? [])],
    calls: {
      bootstrap: 0,
      listTexts: 0,
      listLookups: 0,
      readPreferences: 0,
      createText: 0,
      updateText: 0,
      deleteText: 0,
      recordLookup: 0,
      deleteLookup: 0,
      importData: 0,
      exportData: 0,
    },
    nextDeleteText: null,
    nextDeleteLookup: null,
    nextUpdate: null,

    async bootstrap() {
      store.calls.bootstrap += 1;
      return {
        ok: true,
        value: { preferences: store.prefs, texts: [...store.texts] },
      };
    },

    async listTexts() {
      store.calls.listTexts += 1;
      return { ok: true, value: [...store.texts] };
    },

    async createText(input) {
      store.calls.createText += 1;
      const row = makeText(input.id ?? `new-${store.calls.createText}`, {
        title: input.title || "Untitled",
        language: input.language,
        languageLabel: input.languageLabel,
        content: input.content,
        created_at: store.texts.length + 1,
        updated_at: store.texts.length + 1,
      });
      store.texts = [...store.texts, row];
      return { ok: true, value: row };
    },

    async updateText(id, patch) {
      store.calls.updateText += 1;
      if (store.nextUpdate) {
        const result = store.nextUpdate;
        store.nextUpdate = null;
        return result;
      }
      const current = store.texts.find((row) => row.id === id);
      if (!current) {
        return {
          ok: false,
          error: { code: "not_found", message: "Text not found." },
        };
      }
      const next = {
        ...current,
        ...patch,
        updated_at: (current.updated_at ?? 0) + 1,
      };
      store.texts = store.texts.map((row) => (row.id === id ? next : row));
      return { ok: true, value: next };
    },

    async deleteText(id) {
      store.calls.deleteText += 1;
      if (store.nextDeleteText) {
        const pending = store.nextDeleteText;
        store.nextDeleteText = null;
        const result = await pending;
        if (result.ok) {
          store.texts = store.texts.filter((row) => row.id !== id);
        }
        return result;
      }
      store.texts = store.texts.filter((row) => row.id !== id);
      return { ok: true, value: undefined };
    },

    async readPreferences() {
      store.calls.readPreferences += 1;
      return { ok: true, value: store.prefs };
    },

    async listLookups(language) {
      store.calls.listLookups += 1;
      const lookups = store.lookups.filter((row) => row.language === language);
      const page: LookupPage = { lookups, next: null };
      return { ok: true, value: page };
    },

    async recordLookup(input) {
      store.calls.recordLookup += 1;
      const lookup = makeLookup(`lookup-${store.calls.recordLookup}`, {
        language: input.language,
        surface: input.surface,
        sentence: input.sentence,
        lemma: input.lemma,
        status: input.status,
        chain: input.chain,
        looked_up_at: store.calls.recordLookup,
      });
      store.lookups = [lookup, ...store.lookups];
      return { ok: true, value: { lookup, contexts: [] } };
    },

    async promoteLookup(id, next) {
      const current = store.lookups.find((row) => row.id === id);
      if (!current) {
        return {
          ok: false,
          error: { code: "not_found", message: "Lookup not found." },
        };
      }
      const lookup = {
        ...current,
        status: "found" as const,
        lemma: next.lemma,
        chain: next.chain,
      };
      store.lookups = store.lookups.map((row) => (row.id === id ? lookup : row));
      return { ok: true, value: { lookup, promoted: true, contexts: [] } };
    },

    async deleteLookup(id) {
      store.calls.deleteLookup += 1;
      if (store.nextDeleteLookup) {
        const pending = store.nextDeleteLookup;
        store.nextDeleteLookup = null;
        const result = await pending;
        if (result.ok) {
          store.lookups = store.lookups.filter((row) => row.id !== id);
        }
        return result;
      }
      store.lookups = store.lookups.filter((row) => row.id !== id);
      return { ok: true, value: undefined };
    },

    async listContexts() {
      return { ok: true, value: [] };
    },

    async savePreferences(patch) {
      store.prefs = { ...store.prefs, ...patch };
      return { ok: true, value: store.prefs };
    },

    async exportData() {
      store.calls.exportData += 1;
      const payload: ExportPayload = {
        version: 1,
        exported_at: "2026-01-01T00:00:00.000Z",
        preferences: store.prefs,
        texts: store.texts,
        lookups: store.lookups,
        contexts: [],
      };
      return { ok: true, value: payload };
    },

    async importData() {
      store.calls.importData += 1;
      return {
        ok: true,
        value: {
          counts: {
            texts: store.texts.length,
            lookups: store.lookups.length,
            contexts: 0,
          },
          preferences: store.prefs,
          skipped: [],
        },
      };
    },
  };

  return store;
}
