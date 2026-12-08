import { EDITION, MAX_CONTEXTS, MAX_LOOKUPS } from "@/lib/config";
import { legacyDateFromEpochMilliseconds } from "@/lib/time";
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

export type GuestBringSkip = {
  kind: "text" | "lookup" | "context";
  id: string;
  reason: string;
};

export type BringTextInsert = {
  id: string;
  title: string;
  language: string;
  languageLabel: string;
  content: string;
  createdAt: Date;
  updatedAt: Date;
};

export type BringLookupInsert = {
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

export type BringContextInsert = {
  id: string;
  language: string;
  lemma: string;
  sentence: string;
  createdAt: Date;
};

export type PlanGuestBringResult =
  | {
      ok: true;
      texts: BringTextInsert[];
      lookups: BringLookupInsert[];
      contexts: BringContextInsert[];
      skipped: GuestBringSkip[];
    }
  | {
      ok: false;
      code: LimitCode | "invalid_payload";
      error: string;
    };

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

function contextTripleKey(
  language: string,
  lemma: string,
  sentence: string,
): string {
  return `${language}\0${lemma}\0${sentence}`;
}

/**
 * Validate guest IndexedDB rows for a copy into an empty account.
 * Checks apply to the payload alone: there is no existing library to reconcile.
 */
export function planGuestBring(
  payload: Record<string, unknown>,
  options?: {
    now?: number;
    mintId?: () => string;
  },
): PlanGuestBringResult {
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
      error:
        "Invalid bring payload: expected texts, lookups, and contexts arrays.",
    };
  }

  const now = options?.now ?? Temporal.Now.instant().epochMilliseconds;
  const mintId = options?.mintId ?? (() => crypto.randomUUID());
  const skipped: GuestBringSkip[] = [];

  const takenTextIds = new Set<string>();
  const takenTitles = new Set<string>();
  let totalTextBytes = 0;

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

  for (const raw of rawTexts) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const rawId = typeof item.id === "string" ? item.id : "";
    if (typeof item.content !== "string" || typeof item.language !== "string") {
      skipped.push({
        kind: "text",
        id: rawId || "(unknown)",
        reason: "invalid_text",
      });
      continue;
    }
    const tooLong = contentTooLong(item.content);
    if (tooLong) {
      skipped.push({
        kind: "text",
        id: rawId || "(unknown)",
        reason: tooLong.code,
      });
      continue;
    }
    const language = clampLanguage(item.language);
    if (!language) {
      skipped.push({
        kind: "text",
        id: rawId || "(unknown)",
        reason: "invalid_text",
      });
      continue;
    }
    const languageLabel =
      typeof item.languageLabel === "string" && item.languageLabel.trim()
        ? clampLanguageLabel(item.languageLabel)
        : language;
    let id = isValidId(item.id) ? item.id : "";
    if (!id || takenTextIds.has(id)) {
      id = mintUniqueId(takenTextIds, mintId);
    } else {
      takenTextIds.add(id);
    }
    const createdAtMs = validTimestamp(item.created_at, now);
    normalizedGuestTexts.push({
      id,
      rawTitle: typeof item.title === "string" ? item.title : "",
      language,
      languageLabel,
      content: item.content,
      createdAtMs,
      updatedAtMs: validTimestamp(item.updated_at, createdAtMs),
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

  const textsToInsert: BringTextInsert[] = [];
  for (const guest of normalizedGuestTexts) {
    const title = allocateUniqueTitle(
      guest.rawTitle,
      takenTitles,
      guest.languageLabel,
    );
    const row: BringTextInsert = {
      id: guest.id,
      title,
      language: guest.language,
      languageLabel: guest.languageLabel,
      content: guest.content,
      createdAt: legacyDateFromEpochMilliseconds(guest.createdAtMs),
      updatedAt: legacyDateFromEpochMilliseconds(guest.updatedAtMs),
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

  const takenLookupIds = new Set<string>();
  const lookupsToInsert: BringLookupInsert[] = [];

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

    let id = isValidId(item.id) ? item.id : "";
    if (!id || takenLookupIds.has(id)) {
      id = mintUniqueId(takenLookupIds, mintId);
    } else {
      takenLookupIds.add(id);
    }

    lookupsToInsert.push({
      id,
      language,
      edition,
      surface,
      sentence,
      lemma,
      chain,
      status: item.status,
      lookedUpAt: legacyDateFromEpochMilliseconds(lookedUpAtMs),
    });
  }

  if (!admitsRows(0, lookupsToInsert.length, MAX_LOOKUPS)) {
    return {
      ok: false,
      code: "lookups_cap",
      error: lookupsCapMessage(),
    };
  }

  const seenContextIds = new Set<string>();
  const seenContextTriples = new Set<string>();
  const contextsToInsert: BringContextInsert[] = [];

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
      createdAt: legacyDateFromEpochMilliseconds(
        validTimestamp(item.created_at, now),
      ),
    });
  }

  if (!admitsRows(0, contextsToInsert.length, MAX_CONTEXTS)) {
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
    skipped,
  };
}
