import type { AccountImportResponse } from "@/app/api/account/import/route";
import type { AccountBringResponse } from "@/app/api/account/bring/route";
import { apiFetchJson, type ApiFetchOptions } from "./apiFetch";
import { cacheBootPreferences } from "./guestPreferences";
import type {
  BootstrapResult,
  CreateTextInput,
  ImportLibraryOutput,
  LibraryStore,
  PromoteLookupOutput,
  RecordLookupInput,
  RecordLookupOutput,
  UpdateTextInput,
} from "./LibraryStore";
import { isLookupCursor } from "@/lib/lookup/historyPage";
import type {
  ExportPayload,
  GuestSnapshot,
  LookupCursor,
  LookupItem,
  LookupPage,
  StoreResult,
  TextItem,
  UserPreferences,
} from "./types";

export type AccountStoreOptions = Pick<
  ApiFetchOptions,
  "fetchImpl" | "isOnline" | "sleep" | "timeoutMs" | "retryDelayMs"
> & {
  storage?: Storage | null;
};

/**
 * Signed-in `LibraryStore` talking directly to Neon-backed API routes.
 * Transient network/timeout/5xx failures are retried once automatically while
 * online; client-generated UUIDs keep `POST /api/texts` and `POST /api/lookups`
 * idempotent across retries.
 */
export function createAccountStore(
  userId: string,
  options: AccountStoreOptions = {},
): LibraryStore {
  const netOpts: ApiFetchOptions = {
    fetchImpl: options.fetchImpl,
    isOnline: options.isOnline,
    sleep: options.sleep,
    timeoutMs: options.timeoutMs,
    retryDelayMs: options.retryDelayMs,
  };
  const storage = options.storage;

  return {
    kind: "account",
    userId,

    async bootstrap(): Promise<StoreResult<BootstrapResult>> {
      const res = await apiFetchJson<BootstrapResult>("/api/bootstrap", {
        ...netOpts,
        method: "GET",
      });
      if (res.ok && res.value.preferences) {
        cacheBootPreferences(res.value.preferences, storage);
      }
      return res;
    },

    async listTexts(): Promise<StoreResult<TextItem[]>> {
      const res = await apiFetchJson<{ texts: TextItem[] }>("/api/texts", {
        ...netOpts,
        method: "GET",
      });
      return res.ok ? { ok: true, value: res.value.texts } : res;
    },

    async createText(input: CreateTextInput): Promise<StoreResult<TextItem>> {
      // Mint the UUID once before retrying so retries are idempotent on the server.
      const id = input.id ?? crypto.randomUUID();
      const res = await apiFetchJson<{ text: TextItem }>("/api/texts", {
        ...netOpts,
        method: "POST",
        body: {
          id,
          title: input.title,
          language: input.language,
          languageLabel: input.languageLabel,
          content: input.content,
        },
      });
      return res.ok ? { ok: true, value: res.value.text } : res;
    },

    async updateText(
      id: string,
      patch: UpdateTextInput,
    ): Promise<StoreResult<TextItem>> {
      const res = await apiFetchJson<{ text: TextItem }>(
        `/api/texts/${encodeURIComponent(id)}`,
        {
          ...netOpts,
          method: "PATCH",
          body: patch,
        },
      );
      return res.ok ? { ok: true, value: res.value.text } : res;
    },

    async deleteText(
      id: string,
      updatedAt?: number,
    ): Promise<StoreResult<void>> {
      const res = await apiFetchJson<{ ok: true }>(
        `/api/texts/${encodeURIComponent(id)}`,
        {
          ...netOpts,
          method: "DELETE",
          body: { updated_at: updatedAt },
        },
      );
      return res.ok ? { ok: true, value: undefined } : res;
    },

    async readPreferences(): Promise<StoreResult<UserPreferences | null>> {
      const res = await apiFetchJson<{ preferences: UserPreferences | null }>(
        "/api/preferences",
        {
          ...netOpts,
          method: "GET",
        },
      );
      return res.ok ? { ok: true, value: res.value.preferences } : res;
    },

    async listLookups(
      language: string,
      cursor?: LookupCursor | null,
    ): Promise<StoreResult<LookupPage>> {
      const params = new URLSearchParams({ lang: language });
      if (cursor) {
        params.set("before", String(cursor.looked_up_at));
        params.set("before_id", cursor.id);
      }
      const res = await apiFetchJson<{
        lookups: LookupItem[];
        next: LookupCursor | null;
      }>(`/api/lookups?${params.toString()}`, {
        ...netOpts,
        method: "GET",
      });
      if (!res.ok) return res;
      return {
        ok: true,
        value: {
          lookups: res.value.lookups,
          next: isLookupCursor(res.value.next) ? res.value.next : null,
        },
      };
    },

    async recordLookup(
      input: RecordLookupInput,
    ): Promise<StoreResult<RecordLookupOutput>> {
      const id = input.id ?? crypto.randomUUID();
      return apiFetchJson<RecordLookupOutput>("/api/lookups", {
        ...netOpts,
        method: "POST",
        body: {
          id,
          language: input.language,
          surface: input.surface,
          sentence: input.sentence,
          lemma: input.lemma,
          status: input.status,
          ...(input.chain && input.chain.length > 0
            ? { chain: input.chain }
            : {}),
        },
      });
    },

    async promoteLookup(
      id: string,
      next: { lemma: string | null; chain: string[] },
    ): Promise<StoreResult<PromoteLookupOutput>> {
      return apiFetchJson<PromoteLookupOutput>(
        `/api/lookups/${encodeURIComponent(id)}`,
        {
          ...netOpts,
          method: "PATCH",
          body: next,
        },
      );
    },

    async deleteLookup(id: string): Promise<StoreResult<void>> {
      const res = await apiFetchJson<{ ok: true }>(
        `/api/lookups/${encodeURIComponent(id)}`,
        {
          ...netOpts,
          method: "DELETE",
        },
      );
      return res.ok ? { ok: true, value: undefined } : res;
    },

    async listContexts(
      language: string,
      lemma: string,
    ): Promise<StoreResult<string[]>> {
      const res = await apiFetchJson<{ contexts: string[] }>(
        `/api/contexts?lang=${encodeURIComponent(language)}&lemma=${encodeURIComponent(lemma)}`,
        {
          ...netOpts,
          method: "GET",
        },
      );
      return res.ok ? { ok: true, value: res.value.contexts } : res;
    },

    async savePreferences(
      patch: Partial<UserPreferences>,
    ): Promise<StoreResult<UserPreferences>> {
      const res = await apiFetchJson<{ preferences: UserPreferences }>(
        "/api/preferences",
        {
          ...netOpts,
          method: "PUT",
          body: patch,
        },
      );
      if (res.ok && res.value.preferences) {
        cacheBootPreferences(res.value.preferences, storage);
      }
      return res.ok ? { ok: true, value: res.value.preferences } : res;
    },

    /** Full library JSON. The route requires a recent session. */
    async exportData(): Promise<StoreResult<ExportPayload>> {
      return apiFetchJson<ExportPayload>("/api/account/export", {
        ...netOpts,
        method: "GET",
      });
    },

    /** Replace the library from a v1 export. The route requires a recent session. */
    async importData(raw: unknown): Promise<StoreResult<ImportLibraryOutput>> {
      const res = await apiFetchJson<AccountImportResponse>(
        "/api/account/import",
        {
          ...netOpts,
          method: "POST",
          body: raw,
          retry: false,
        },
      );
      if (!res.ok) return res;
      if (!res.value.ok) {
        return {
          ok: false,
          error: { code: "db_constraint", message: res.value.error },
        };
      }
      if (res.value.preferences) {
        cacheBootPreferences(res.value.preferences, storage);
      }
      return {
        ok: true,
        value: {
          counts: res.value.counts,
          preferences: res.value.preferences,
          skipped: res.value.skipped,
        },
      };
    },
  };
}

/** Copy local guest IndexedDB data into an empty signed-in account. */
export async function bringGuestIntoAccount(
  snapshot: GuestSnapshot,
  options: AccountStoreOptions = {},
): Promise<
  StoreResult<{
    counts: { texts: number; lookups: number; contexts: number };
  }>
> {
  const res = await apiFetchJson<AccountBringResponse>("/api/account/bring", {
    fetchImpl: options.fetchImpl,
    isOnline: options.isOnline,
    sleep: options.sleep,
    timeoutMs: options.timeoutMs,
    retryDelayMs: options.retryDelayMs,
    method: "POST",
    body: snapshot,
    retry: true,
  });
  if (!res.ok) return res;
  if (!res.value.ok) {
    return {
      ok: false,
      error: { code: "db_constraint", message: res.value.error },
    };
  }
  return {
    ok: true,
    value: {
      counts: res.value.counts,
    },
  };
}

/** Wipe all app data on the server for the signed-in user (requires recent session). */
export async function deleteAllAccountData(
  options: AccountStoreOptions = {},
): Promise<StoreResult<void>> {
  const res = await apiFetchJson<{ ok: true }>("/api/account/data", {
    fetchImpl: options.fetchImpl,
    isOnline: options.isOnline,
    sleep: options.sleep,
    timeoutMs: options.timeoutMs,
    retryDelayMs: options.retryDelayMs,
    method: "DELETE",
    retry: false,
  });
  return res.ok ? { ok: true, value: undefined } : res;
}
