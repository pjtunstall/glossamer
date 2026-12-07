export type PendingRecentAction =
  | "close-account"
  | "clear-account"
  | "export"
  | "import";

const KEY = "glossamer.pendingRecentAction";

export function readPendingRecentAction(): PendingRecentAction | null {
  try {
    const value = sessionStorage.getItem(KEY);
    if (
      value === "close-account" ||
      value === "clear-account" ||
      value === "export" ||
      value === "import"
    ) {
      return value;
    }
    return null;
  } catch {
    return null;
  }
}

export function writePendingRecentAction(action: PendingRecentAction): void {
  try {
    sessionStorage.setItem(KEY, action);
  } catch {
    // Quota or private mode: resume after OAuth simply will not run.
  }
}

export function clearPendingRecentAction(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}
