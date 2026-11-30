export type SyncHold = "open" | "sign-in-choice" | "flushing" | "teardown";

let epoch = 0;
let hold: SyncHold = "open";

export function currentEpoch(): number {
  return epoch;
}

export function currentSyncHold(): SyncHold {
  return hold;
}

export function bumpEpoch(): number {
  epoch += 1;
  return epoch;
}

/**
 * Whether a sync that captured `captured` may apply a pull or send a push.
 * Both gates use the same rule: the epoch is unchanged, and the browser
 * is either idle or inside the sign-out flush that is allowed to upload.
 */
export function syncGates(captured: number): { apply: boolean; push: boolean } {
  const allowed =
    captured === epoch && (hold === "open" || hold === "flushing");
  return { apply: allowed, push: allowed };
}

/** New sync, preference posts, and remote deletes may start. */
export function syncAcceptsNewWork(): boolean {
  return hold === "open";
}

/** Block new account work and invalidate a sync that has already started. */
export function holdSync(next: Exclude<SyncHold, "open">): number {
  hold = next;
  return bumpEpoch();
}

/** Sign-in choice finished, or a failed sign-out/clear should accept work again. */
export function releaseSyncHold(): number {
  hold = "open";
  return bumpEpoch();
}

/**
 * Sign-out completed. The epoch bump in {@link bumpEpoch} already happened
 * via `setDbUser(null)`. Open the hold so the guest session is not stuck.
 */
export function noteSignedOut(): void {
  hold = "open";
}

export function resetSyncControlForTests(): void {
  epoch = 0;
  hold = "open";
}
