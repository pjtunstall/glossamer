import type { ImportSkip } from "@/lib/db/exportImport";
import type {
  ExportPayload,
  LookupItem,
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
  deleteText(id: string): Promise<StoreResult<void>>;

  listLookups(language: string): Promise<StoreResult<LookupItem[]>>;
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
