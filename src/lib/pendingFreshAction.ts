export type PendingFreshAction = "close-account" | "clear-account";

const KEY = "glossamer.pendingFreshAction";

export function readPendingFreshAction(): PendingFreshAction | null {
  try {
    const value = sessionStorage.getItem(KEY);
    if (value === "close-account" || value === "clear-account") return value;
    return null;
  } catch {
    return null;
  }
}

export function writePendingFreshAction(action: PendingFreshAction): void {
  try {
    sessionStorage.setItem(KEY, action);
  } catch {
    // Quota or private mode: resume after OAuth simply will not run.
  }
}

export function clearPendingFreshAction(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}
