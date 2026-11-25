export type LanguageCache<T> = {
  get(): Promise<T>;
};

/**
 * Serve a fresh value without calling `load`. One refresh runs at a time.
 * A failed refresh returns the previous value when there is one.
 */
export function createLanguageCache<T>(options: {
  ttlMs: number;
  now: () => number;
  load: () => Promise<T>;
}): LanguageCache<T> {
  let cached: { at: number; value: T } | null = null;
  let flight: Promise<T> | null = null;

  async function get(): Promise<T> {
    const now = options.now();
    if (cached && now - cached.at < options.ttlMs) return cached.value;
    if (!flight) {
      const pending = options
        .load()
        .then((value) => {
          cached = { at: options.now(), value };
          return value;
        })
        .finally(() => {
          if (flight === pending) flight = null;
        });
      flight = pending;
    }
    const pending = flight;
    try {
      return await pending;
    } catch (error) {
      if (cached) return cached.value;
      throw error;
    }
  }

  return { get };
}
