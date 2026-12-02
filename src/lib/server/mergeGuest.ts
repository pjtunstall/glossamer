import { EDITION, MAX_CONTEXTS, MAX_LOOKUPS } from "@/lib/config";
import { contextId } from "@/lib/contextId";
import { allocateUniqueTitle } from "@/lib/db/titles";
import {
  contextsCapMessage,
  lookupsCapMessage,
  textsQuotaMessage,
  type LimitCode,
} from "@/lib/limitMessages";
import { clampLookupChain } from "@/lib/lookup/chain";
import { admitsRows } from "@/lib/rowCap";
import {
  clampContextSentence,
  clampEdition,
  clampLanguage,
  clampLanguageLabel,
  clampLemma,
  clampLookupSentence,
  clampSurface,
  contentTooLong,
  estimateTextBytes,
  isValidId,
  quotaWouldExceed,
} from "@/lib/validateLimits";

export type GuestMergeSkip = {
  kind: "text" | "lookup" | "context";
  id: string;
  reason: string;
};

export type ExistingTextForMerge = {
  id: string;
  title: string;
  language: string;
  languageLabel: string;
  content: string;
};

export type ExistingLookupForMerge = {
  id: string;
  language: string;
  edition: string;
  surface: string;
  sentence: string;
  lemma: string | null;
  status: string;
  chain: string[] | null;
};

export type ExistingContextForMerge = {
  id: string;
  language: string;
  lemma: string;
  sentence: string;
};

export type MergeTextInsert = {
  id: string;
  title: string;
  language: string;
  languageLabel: string;
  content: string;
  createdAt: Date;
  updatedAt: Date;
};

export type MergeLookupInsert = {
  id: string;
  language: string;
  edition: string;
  surface: string;
  sentence: string;
  lemma: string | null;
  chain: string[] | null;
  status: "found" | "not_found";
  lookedUpAt: Date;
};

export type MergeContextInsert = {
  id: string;
  language: string;
  lemma: string;
  sentence: string;
  createdAt: Date;
};

export type PlanGuestMergeResult =
  | {
      ok: true;
      texts: MergeTextInsert[];
      lookups: MergeLookupInsert[];
      contexts: MergeContextInsert[];
      reassigned: { texts: number; lookups: number };
      skipped: GuestMergeSkip[];
    }
  | {
      ok: false;
      code: LimitCode | "invalid_payload";
      error: string;
    };

function sameChain(
  a: readonly string[] | null | undefined,
  b: readonly string[] | null | undefined,
): boolean {
  const left = a ?? [];
  const right = b ?? [];
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) return false;
  }
  return true;
}

function sameTextBody(
  a: { language: string; languageLabel: string; content: string },
  b: { language: string; languageLabel: string; content: string },
): boolean {
  return (
    a.language === b.language &&
    a.languageLabel === b.languageLabel &&
    a.content === b.content
  );
}

function sameLookupBody(
  a: {
    language: string;
    edition: string;
    surface: string;
    sentence: string;
    lemma: string | null;
    status: string;
    chain: readonly string[] | null;
  },
  b: {
    language: string;
    edition: string;
    surface: string;
    sentence: string;
    lemma: string | null;
    status: string;
    chain: readonly string[] | null;
  },
): boolean {
  return (
    a.language === b.language &&
    a.edition === b.edition &&
    a.surface === b.surface &&
    a.sentence === b.sentence &&
    a.lemma === b.lemma &&
    a.status === b.status &&
    sameChain(a.chain, b.chain)
  );
}

function contextTripleKey(
  language: string,
  lemma: string,
  sentence: string,
): string {
  return `${language}\0${lemma}\0${sentence}`;
}

function validTimestamp(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : fallback;
}

function mintUniqueId(taken: Set<string>, mintId: () => string): string {
  let id = mintId();
  while (taken.has(id)) id = mintId();
  taken.add(id);
  return id;
}

/**
 * Validate and plan merging guest IndexedDB rows into an existing account.
 * Pure function so merge rules, id collision handling, title disambiguation,
 * deduplication, and combined quota/cap checks can be unit tested directly.
 */
export function planGuestMerge(
  payload: Record<string, unknown>,
  existing: {
    texts: readonly ExistingTextForMerge[];
    lookups: readonly ExistingLookupForMerge[];
    contexts: readonly ExistingContextForMerge[];
  },
  options?: {
    now?: number;
    mintId?: () => string;
  },
): PlanGuestMergeResult {
  const rawTexts = payload.texts ?? [];
  const rawLookups = payload.lookups ?? [];
  const rawContexts = payload.contexts ?? [];

  if (
    !Array.isArray(rawTexts) ||
    !Array.isArray(rawLookups) ||
    !Array.isArray(rawContexts)
  ) {
    return {
      ok: false,
      code: "invalid_payload",
      error: "Invalid merge payload: expected texts, lookups, and contexts arrays.",
    };
  }

  const now = options?.now ?? Date.now();
  const mintId = options?.mintId ?? (() => crypto.randomUUID());
  const skipped: GuestMergeSkip[] = [];

  // 1. Texts
  const existingTextsById = new Map(existing.texts.map((row) => [row.id, row]));
  const takenTextIds = new Set(existing.texts.map((row) => row.id));
  const takenTitles = new Set(existing.texts.map((row) => row.title));
  let totalTextBytes = existing.texts.reduce(
    (sum, row) => sum + estimateTextBytes(row),
    0,
  );

  type NormalizedGuestText = {
    id: string;
    rawTitle: string;
    language: string;
    languageLabel: string;
    content: string;
    createdAtMs: number;
    updatedAtMs: number;
  };
  const normalizedGuestTexts: NormalizedGuestText[] = [];
  const seenGuestTextIds = new Set<string>();

  for (const raw of rawTexts) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const rawId = typeof item.id === "string" ? item.id : "";
    if (
      typeof item.content !== "string" ||
      typeof item.language !== "string"
    ) {
      skipped.push({ kind: "text", id: rawId || "(unknown)", reason: "invalid_text" });
      continue;
    }
    const tooLong = contentTooLong(item.content);
    if (tooLong) {
      skipped.push({ kind: "text", id: rawId || "(unknown)", reason: tooLong.code });
      continue;
    }
    const language = clampLanguage(item.language);
    if (!language) {
      skipped.push({ kind: "text", id: rawId || "(unknown)", reason: "invalid_text" });
      continue;
    }
    const languageLabel =
      typeof item.languageLabel === "string" && item.languageLabel.trim()
        ? clampLanguageLabel(item.languageLabel)
        : language;
    const id =
      isValidId(item.id) && !seenGuestTextIds.has(item.id)
        ? item.id
        : mintUniqueId(takenTextIds, mintId);
    seenGuestTextIds.add(id);
    const createdAtMs = validTimestamp(item.created_at, now);
    const updatedAtMs = validTimestamp(item.updated_at, createdAtMs);
    normalizedGuestTexts.push({
      id,
      rawTitle: typeof item.title === "string" ? item.title : "",
      language,
      languageLabel,
      content: item.content,
      createdAtMs,
      updatedAtMs,
    });
  }

  normalizedGuestTexts.sort((a, b) =>
    a.createdAtMs !== b.createdAtMs
      ? a.createdAtMs - b.createdAtMs
      : a.id < b.id
        ? -1
        : a.id > b.id
          ? 1
          : 0,
  );

  const textsToInsert: MergeTextInsert[] = [];
  let reassignedTexts = 0;

  for (const guest of normalizedGuestTexts) {
    const existingRow = existingTextsById.get(guest.id);
    let targetId = guest.id;
    if (existingRow) {
      if (sameTextBody(guest, existingRow)) {
        continue;
      }
      targetId = mintUniqueId(takenTextIds, mintId);
      reassignedTexts += 1;
    } else {
      takenTextIds.add(targetId);
    }

    const title = allocateUniqueTitle(
      guest.rawTitle,
      takenTitles,
      guest.languageLabel,
    );
    const row: MergeTextInsert = {
      id: targetId,
      title,
      language: guest.language,
      languageLabel: guest.languageLabel,
      content: guest.content,
      createdAt: new Date(guest.createdAtMs),
      updatedAt: new Date(guest.updatedAtMs),
    };
    totalTextBytes += estimateTextBytes(row);
    textsToInsert.push(row);
  }

  if (quotaWouldExceed(totalTextBytes)) {
    return {
      ok: false,
      code: "texts_quota",
      error: textsQuotaMessage(),
    };
  }

  // 2. Lookups
  const existingLookupsById = new Map(
    existing.lookups.map((row) => [row.id, row]),
  );
  const takenLookupIds = new Set(existing.lookups.map((row) => row.id));
  const seenGuestLookupIds = new Set<string>();
  const lookupsToInsert: MergeLookupInsert[] = [];
  let reassignedLookups = 0;

  for (const raw of rawLookups) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const rawId = typeof item.id === "string" ? item.id : "";
    if (
      typeof item.language !== "string" ||
      typeof item.surface !== "string" ||
      (item.status !== "found" && item.status !== "not_found")
    ) {
      skipped.push({
        kind: "lookup",
        id: rawId || "(unknown)",
        reason: "invalid_lookup",
      });
      continue;
    }
    const language = clampLanguage(item.language);
    const surface = clampSurface(item.surface);
    if (!language || !surface) {
      skipped.push({
        kind: "lookup",
        id: rawId || "(unknown)",
        reason: "invalid_lookup",
      });
      continue;
    }
    const edition =
      typeof item.edition === "string" && item.edition
        ? clampEdition(item.edition)
        : EDITION;
    const sentence =
      typeof item.sentence === "string"
        ? clampLookupSentence(item.sentence)
        : "";
    const lemma =
      typeof item.lemma === "string" ? clampLemma(item.lemma) || null : null;
    const chainArr = clampLookupChain(item.chain);
    const chain = chainArr.length > 0 ? chainArr : null;
    const lookedUpAtMs = validTimestamp(item.looked_up_at, now);

    let targetId =
      isValidId(item.id) && !seenGuestLookupIds.has(item.id)
        ? item.id
        : mintUniqueId(takenLookupIds, mintId);
    seenGuestLookupIds.add(targetId);

    const candidate = {
      language,
      edition,
      surface,
      sentence,
      lemma,
      status: item.status,
      chain,
    };

    const existingRow = existingLookupsById.get(targetId);
    if (existingRow) {
      if (sameLookupBody(candidate, existingRow)) {
        continue;
      }
      targetId = mintUniqueId(takenLookupIds, mintId);
      reassignedLookups += 1;
    } else {
      takenLookupIds.add(targetId);
    }

    lookupsToInsert.push({
      id: targetId,
      language,
      edition,
      surface,
      sentence,
      lemma,
      chain,
      status: item.status,
      lookedUpAt: new Date(lookedUpAtMs),
    });
  }

  if (!admitsRows(existing.lookups.length, lookupsToInsert.length, MAX_LOOKUPS)) {
    return {
      ok: false,
      code: "lookups_cap",
      error: lookupsCapMessage(),
    };
  }

  // 3. Contexts
  const seenContextIds = new Set(existing.contexts.map((row) => row.id));
  const seenContextTriples = new Set(
    existing.contexts.map((row) =>
      contextTripleKey(row.language, row.lemma, row.sentence),
    ),
  );
  // Also track canonical NFC ids for existing rows so NFC-equivalent guest
  // contexts don't collide on id or duplicate an existing row.
  for (const row of existing.contexts) {
    seenContextIds.add(contextId(row.language, row.lemma, row.sentence));
  }

  const contextsToInsert: MergeContextInsert[] = [];
  for (const raw of rawContexts) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const rawId = typeof item.id === "string" ? item.id : "";
    if (
      typeof item.language !== "string" ||
      typeof item.lemma !== "string" ||
      typeof item.sentence !== "string"
    ) {
      skipped.push({
        kind: "context",
        id: rawId || "(unknown)",
        reason: "invalid_context",
      });
      continue;
    }
    const language = clampLanguage(item.language);
    const lemma = clampLemma(item.lemma);
    const sentence = clampContextSentence(item.sentence);
    if (!language || !lemma || !sentence) {
      skipped.push({
        kind: "context",
        id: rawId || "(unknown)",
        reason: "invalid_context",
      });
      continue;
    }
    const id = contextId(language, lemma, sentence);
    const key = contextTripleKey(language, lemma, sentence);
    if (seenContextIds.has(id) || seenContextTriples.has(key)) {
      continue;
    }
    seenContextIds.add(id);
    seenContextTriples.add(key);
    contextsToInsert.push({
      id,
      language,
      lemma,
      sentence,
      createdAt: new Date(validTimestamp(item.created_at, now)),
    });
  }

  if (
    !admitsRows(existing.contexts.length, contextsToInsert.length, MAX_CONTEXTS)
  ) {
    return {
      ok: false,
      code: "contexts_cap",
      error: contextsCapMessage(),
    };
  }

  return {
    ok: true,
    texts: textsToInsert,
    lookups: lookupsToInsert,
    contexts: contextsToInsert,
    reassigned: { texts: reassignedTexts, lookups: reassignedLookups },
    skipped,
  };
}
