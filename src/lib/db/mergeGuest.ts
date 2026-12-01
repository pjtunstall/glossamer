import { MAX_CONTEXTS, MAX_LOOKUPS } from "@/lib/config";
import { contextsCapMessage, lookupsCapMessage } from "@/lib/limitMessages";
import { admitsRows } from "@/lib/rowCap";
import { contextId } from "@/lib/sync/contextId";
import { guestContextAction } from "@/lib/sync/contextRules";
import {
  decideGuestRow,
  sameLookupBody,
  sameTextBody,
} from "@/lib/sync/protocol";
import {
  contentTooLong,
  estimateTextBytes,
  quotaWouldExceed,
} from "@/lib/validateLimits";
import { getGuestDb, type GlossamerDB } from "./schema";
import { allocateUniqueTitle, disambiguateTextTitles } from "./titles";
import type { ContextRow, LookupRow, TextRow } from "./types";

export type GuestDataCounts = {
  texts: number;
  lookups: number;
  contexts: number;
};

export async function countGuestData(): Promise<GuestDataCounts> {
  const db = getGuestDb();
  const [texts, lookups, contexts] = await Promise.all([
    db.texts.count(),
    db.lookups.count(),
    db.contexts.count(),
  ]);
  return { texts, lookups, contexts };
}

export async function guestHasData(): Promise<boolean> {
  const counts = await countGuestData();
  return counts.texts + counts.lookups + counts.contexts > 0;
}

export type MergeGuestResult =
  | { ok: true; counts: GuestDataCounts; reassigned: number }
  | { ok: false; error: string };

/**
 * Copy guest texts/lookups/contexts into the active (user) DB.
 * The same id and the same body is skipped. A different body is saved under
 * a new id. Guest rows are cleared only after that decision is kept.
 * Titles that collide get a serial suffix.
 * Definitions stay in the guest DB (rebuildable).
 */
export async function mergeGuestIntoActiveDb(
  user: GlossamerDB,
): Promise<MergeGuestResult> {
  const guest = getGuestDb();
  if (guest === user) {
    throw new Error("Cannot merge guest data while using the guest database.");
  }

  const [
    guestTexts,
    guestLookups,
    guestContexts,
    existingUserTexts,
    existingUserLookups,
    existingUserContexts,
  ] = await Promise.all([
    guest.texts.toArray(),
    guest.lookups.toArray(),
    guest.contexts.toArray(),
    user.texts.toArray(),
    user.lookups.toArray(),
    user.contexts.toArray(),
  ]);

  const taken = new Set<string>();
  let usedBytes = 0;
  for (const row of existingUserTexts) {
    allocateUniqueTitle(row.title, taken, row.languageLabel);
    usedBytes += estimateTextBytes(row);
  }

  const takenIds = new Set<string>([
    ...existingUserTexts.map((row) => row.id),
    ...existingUserLookups.map((row) => row.id),
    ...existingUserContexts.map((row) => row.id),
  ]);
  const textById = new Map(existingUserTexts.map((row) => [row.id, row]));
  const lookupById = new Map(existingUserLookups.map((row) => [row.id, row]));
  const mintId = () => crypto.randomUUID();

  const textPlans = guestTexts.map((row) =>
    decideGuestRow(row, textById.get(row.id), sameTextBody, takenIds, mintId),
  );
  const lookupPlans = guestLookups.map((row) =>
    decideGuestRow(
      row,
      lookupById.get(row.id),
      sameLookupBody,
      takenIds,
      mintId,
    ),
  );
  const storedContexts = [...existingUserContexts];
  const contextPlans = guestContexts.map((row) => {
    if (guestContextAction(row, storedContexts) === "skip") {
      return { action: "skip" as const };
    }
    const id = contextId(row.language, row.lemma, row.sentence);
    const normalised: ContextRow = { ...row, id };
    storedContexts.push(normalised);
    return { action: "copy" as const, row: normalised };
  });

  for (const plan of textPlans) {
    if (plan.action === "skip") continue;
    const tooLong = contentTooLong(plan.row.content);
    if (tooLong) return { ok: false, error: tooLong.message };
    usedBytes += estimateTextBytes(plan.row);
    const quota = quotaWouldExceed(usedBytes);
    if (quota) return { ok: false, error: quota.message };
  }

  const addingLookups = lookupPlans.filter((plan) => plan.action !== "skip").length;
  const addingContexts = contextPlans.filter((plan) => plan.action !== "skip").length;
  if (!admitsRows(existingUserLookups.length, addingLookups, MAX_LOOKUPS)) {
    return { ok: false, error: lookupsCapMessage() };
  }
  if (!admitsRows(existingUserContexts.length, addingContexts, MAX_CONTEXTS)) {
    return { ok: false, error: contextsCapMessage() };
  }

  let texts = 0;
  let lookups = 0;
  let contexts = 0;
  let reassigned = 0;

  await user.transaction(
    "rw",
    user.texts,
    user.lookups,
    user.contexts,
    user.deletions,
    async () => {
      for (const plan of textPlans) {
        if (plan.action === "skip") continue;
        const row = plan.row;
        const next: TextRow = {
          ...row,
          title: allocateUniqueTitle(row.title, taken, row.languageLabel),
          updated_at: row.updated_at ?? row.created_at,
          synced_at: "",
          base_rev: 0,
        };
        delete next.sync_error;
        await user.texts.put(next);
        texts += 1;
        if (plan.action === "reassign") reassigned += 1;
      }
      for (const plan of lookupPlans) {
        if (plan.action === "skip") continue;
        const next: LookupRow = {
          ...plan.row,
          synced_at: "",
          base_rev: 0,
        };
        delete next.sync_error;
        await user.lookups.put(next);
        lookups += 1;
        if (plan.action === "reassign") reassigned += 1;
      }
      for (const plan of contextPlans) {
        if (plan.action === "skip") continue;
        await user.deletions.delete(["context", plan.row.id]);
        const next: ContextRow = {
          ...plan.row,
          synced_at: "",
          base_rev: 0,
        };
        delete next.sync_error;
        await user.contexts.put(next);
        contexts += 1;
      }
    },
  );

  await guest.transaction(
    "rw",
    guest.texts,
    guest.lookups,
    guest.contexts,
    guest.deletions,
    async () => {
      await Promise.all([
        guest.texts.clear(),
        guest.lookups.clear(),
        guest.contexts.clear(),
        guest.deletions.clear(),
      ]);
    },
  );

  await disambiguateTextTitles(user);

  return { ok: true, counts: { texts, lookups, contexts }, reassigned };
}
