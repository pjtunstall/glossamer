import { EDITION } from "@/lib/config";
import { contextId } from "@/lib/contextId";
import { clampLookupChain } from "@/lib/lookup/chain";
import {
  clampContextSentence,
  clampEdition,
  clampLanguage,
  clampLanguageLabel,
  clampLemma,
  clampLookupSentence,
  clampSurface,
} from "@/lib/validateLimits";

/** Import refuses a bad id or an oversized text. Bring mints ids and skips that text. */
export const importPayloadPolicy = {
  kind: "import" as const,
  onInvalidId: "skip" as const,
  onDuplicateId: "skip" as const,
  onTooLongText: "refuse" as const,
  onDuplicateContext: "keep-oldest" as const,
};

export const bringPayloadPolicy = {
  kind: "bring" as const,
  onInvalidId: "mint" as const,
  onDuplicateId: "mint" as const,
  onTooLongText: "skip" as const,
  onDuplicateContext: "keep-first" as const,
};

export function payloadRecord(
  value: unknown,
): Record<string, unknown> | null {
  if (!value || typeof value !== "object") return null;
  return value as Record<string, unknown>;
}

export function rawPayloadId(value: unknown): string {
  const row = payloadRecord(value);
  if (!row || !("id" in row)) return "";
  return String(row.id ?? "");
}

export function textLanguageLabel(
  language: string,
  languageLabel: unknown,
): string {
  return typeof languageLabel === "string" && languageLabel.trim()
    ? clampLanguageLabel(languageLabel)
    : language;
}

export function clampLookupEdition(edition: unknown, fallback = EDITION): string {
  return clampEdition(
    typeof edition === "string" && edition ? edition : fallback,
  );
}

export function clampLookupBody(row: {
  surface: string;
  sentence?: unknown;
  lemma?: unknown;
  chain?: unknown;
}): {
  surface: string;
  sentence: string;
  lemma: string | null;
  chain: string[];
} {
  return {
    surface: clampSurface(row.surface),
    sentence: clampLookupSentence(
      typeof row.sentence === "string" ? row.sentence : "",
    ),
    lemma:
      typeof row.lemma === "string" ? clampLemma(row.lemma) || null : null,
    chain: clampLookupChain(row.chain),
  };
}

export function normalizeContextFields(row: {
  language: string;
  lemma: string;
  sentence: string;
}): { language: string; lemma: string; sentence: string; id: string } | null {
  const language = clampLanguage(row.language);
  const lemma = clampLemma(row.lemma);
  const sentence = clampContextSentence(row.sentence);
  if (!language || !lemma || !sentence) return null;
  return {
    language,
    lemma,
    sentence,
    id: contextId(language, lemma, sentence),
  };
}

export function contextTripleKey(
  language: string,
  lemma: string,
  sentence: string,
): string {
  return `${language}\0${lemma}\0${sentence}`;
}

export function keepOldestContexts<
  T extends {
    sourceId: string;
    language: string;
    lemma: string;
    sentence: string;
    created_at: number;
  },
>(rows: readonly T[]): T[] {
  const best = new Map<string, T>();
  for (const row of rows) {
    const key = contextTripleKey(row.language, row.lemma, row.sentence);
    const current = best.get(key);
    if (
      !current ||
      row.created_at < current.created_at ||
      (row.created_at === current.created_at && row.sourceId < current.sourceId)
    ) {
      best.set(key, row);
    }
  }
  return [...best.values()];
}
