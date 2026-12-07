const DB_NAME = "glossamer-pending-import";
const STORE = "payload";
const KEY = "file";

let readInFlight: Promise<unknown | null> | null = null;

function idbAvailable(): boolean {
  return typeof indexedDB !== "undefined";
}

/** Opening a missing database would create it, so callers check first. */
async function databaseExists(): Promise<boolean> {
  if (typeof indexedDB.databases !== "function") return true;
  try {
    const databases = await indexedDB.databases();
    return databases.some((entry) => entry.name === DB_NAME);
  } catch {
    return true;
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, 1);
    } catch (error) {
      reject(error);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("open failed"));
  });
}

function withStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        let settled = false;
        const finish = (error: unknown, value?: T) => {
          if (settled) return;
          settled = true;
          db.close();
          if (error) reject(error);
          else resolve(value as T);
        };
        const tx = db.transaction(STORE, mode);
        const request = run(tx.objectStore(STORE));
        tx.oncomplete = () => finish(null, request.result);
        tx.onerror = () => finish(tx.error ?? request.error ?? new Error("failed"));
        tx.onabort = () => finish(tx.error ?? new Error("aborted"));
      }),
  );
}

/** Keep the confirmed import file until the import request runs. */
export async function writePendingImport(raw: unknown): Promise<boolean> {
  if (!idbAvailable()) return false;
  try {
    await withStore("readwrite", (store) => store.put(raw, KEY));
    return true;
  } catch {
    return false;
  }
}

export async function readPendingImport(): Promise<unknown | null> {
  if (!idbAvailable() || !(await databaseExists())) return null;
  try {
    const value = await withStore("readonly", (store) => store.get(KEY));
    return value === undefined ? null : value;
  } catch {
    return null;
  }
}

/**
 * Start the read once. A later call returns the same promise, so a remount
 * cannot delete the file before the first read finishes.
 */
export function beginPendingImportRead(): Promise<unknown | null> {
  if (!readInFlight) readInFlight = readPendingImport();
  return readInFlight;
}

export function pendingImportReadStarted(): boolean {
  return readInFlight !== null;
}

function deleteDatabase(): Promise<void> {
  return new Promise((resolve) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.deleteDatabase(DB_NAME);
    } catch {
      resolve();
      return;
    }
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });
}

export async function clearPendingImport(): Promise<void> {
  if (!idbAvailable() || !(await databaseExists())) return;
  try {
    await withStore("readwrite", (store) => store.delete(KEY));
    await deleteDatabase();
  } catch {
    // A later page load or a finished import can delete it.
  }
}
