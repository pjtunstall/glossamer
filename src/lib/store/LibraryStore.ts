import type { ImportSkip } from "@/lib/db/exportImport";
import type {
  ExportPayload,
  LookupCursor,
  LookupItem,
  LookupPage,
  StoreResult,
  TextItem,
  UserPreferences,
} from "./types";

export type BootstrapResult = {
  preferences: UserPreferences | null;
  texts: TextItem[];
};

export type CreateTextInput = {
  id?: string;
  title: string;
  language: string;
  languageLabel: string;
  content: string;
};

export type UpdateTextInput = {
  title?: string;
  language?: string;
  languageLabel?: string;
  content?: string;
  /** Millisecond `updated_at` the edit was based on. Required for a signed-in save. */
  updated_at?: number;
};

export type RecordLookupInput = {
  id?: string;
  language: string;
  surface: string;
  sentence: string;
  lemma: string | null;
  status: "found" | "not_found";
  chain?: string[];
};

export type RecordLookupOutput = {
  lookup: LookupItem;
  contexts: string[];
  contextError?: string;
};

export type PromoteLookupOutput = {
  lookup: LookupItem;
  promoted: boolean;
  contexts: string[];
  contextError?: string;
};

export type ImportLibraryOutput = {
  counts: { texts: number; lookups: number; contexts: number };
  preferences: UserPreferences | null;
  skipped: ImportSkip[];
};

export type LibraryStore = {
  readonly kind: "guest" | "account";
  readonly userId: string | null;

  bootstrap(): Promise<StoreResult<BootstrapResult>>;

  listTexts(): Promise<StoreResult<TextItem[]>>;
  createText(input: CreateTextInput): Promise<StoreResult<TextItem>>;
  updateText(id: string, patch: UpdateTextInput): Promise<StoreResult<TextItem>>;
  deleteText(id: string, updatedAt?: number): Promise<StoreResult<void>>;

  readPreferences(): Promise<StoreResult<UserPreferences | null>>;

  listLookups(
    language: string,
    cursor?: LookupCursor | null,
  ): Promise<StoreResult<LookupPage>>;
  recordLookup(
    input: RecordLookupInput,
  ): Promise<StoreResult<RecordLookupOutput>>;
  promoteLookup(
    id: string,
    next: { lemma: string | null; chain: string[] },
  ): Promise<StoreResult<PromoteLookupOutput>>;
  deleteLookup(id: string): Promise<StoreResult<void>>;

  listContexts(language: string, lemma: string): Promise<StoreResult<string[]>>;

  savePreferences(
    patch: Partial<UserPreferences>,
  ): Promise<StoreResult<UserPreferences>>;

  exportData(): Promise<StoreResult<ExportPayload>>;
  importData(raw: unknown): Promise<StoreResult<ImportLibraryOutput>>;
};
