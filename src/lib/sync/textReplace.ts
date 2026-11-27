import type { LimitFailure } from "@/lib/limitMessages";
import { quotaWouldExceed } from "@/lib/validateLimits";

/** Bytes the account would hold after a replace commits, counting a new row only once. */
export function replacementBytesAfter(input: {
  usedBytes: number;
  oldBytes: number;
  oldPresent: boolean;
  newBytes: number;
  newPresent: boolean;
}): number {
  let used = input.usedBytes;
  if (input.oldPresent) used -= input.oldBytes;
  if (!input.newPresent) used += input.newBytes;
  return used;
}

export function replacementQuota(
  input: Parameters<typeof replacementBytesAfter>[0],
): LimitFailure | null {
  return quotaWouldExceed(replacementBytesAfter(input));
}

/** Old ids whose tombstone must wait for the replacement row, even when that row is parked. */
export function heldReplacementIds(
  texts: readonly { replaces_id?: string }[],
): Set<string> {
  const held = new Set<string>();
  for (const row of texts) {
    if (row.replaces_id) held.add(row.replaces_id);
  }
  return held;
}
