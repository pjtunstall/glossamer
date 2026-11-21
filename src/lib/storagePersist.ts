let asked = false;

/** Ask the browser to keep IndexedDB after the first successful lookup. */
export async function requestPersistentStorage(): Promise<void> {
  if (asked || typeof navigator === "undefined") return;
  asked = true;
  try {
    if (navigator.storage?.persist) {
      await navigator.storage.persist();
    }
  } catch {
    // Permission or unsupported — ignore.
  }
}
