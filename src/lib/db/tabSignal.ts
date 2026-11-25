export const LIBRARY_CHANNEL = "glossamer.library";

export type LibrarySignal = {
  tabId: string;
  userId: string | null;
};

const tabId = crypto.randomUUID();

export function libraryTabId(): string {
  return tabId;
}

/** Ignore this tab's own announcement, and a change to a different database. */
export function acceptsLibrarySignal(
  localUserId: string | null,
  ownTabId: string,
  message: LibrarySignal | null,
): boolean {
  if (!message || message.tabId === ownTabId) return false;
  return message.userId === localUserId;
}

/** Tell other tabs on this origin that this database changed. */
export function announceLibraryChange(userId: string | null): void {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(LIBRARY_CHANNEL);
  try {
    const message: LibrarySignal = { tabId, userId };
    channel.postMessage(message);
  } finally {
    channel.close();
  }
}
