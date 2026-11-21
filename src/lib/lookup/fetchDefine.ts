import type { TrimmedWordResponse } from "@/lib/wiktapi/types";

export class DefineError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "DefineError";
    this.status = status;
  }
}

const sessionCache = new Map<string, TrimmedWordResponse>();

function cacheKey(lang: string, word: string): string {
  return `${lang}\0${word}`;
}

export function clearDefineCache(): void {
  sessionCache.clear();
}

export async function fetchDefine(
  word: string,
  lang: string,
): Promise<TrimmedWordResponse> {
  const key = cacheKey(lang, word);
  const cached = sessionCache.get(key);
  if (cached) return cached;

  const url = new URL("/api/define", window.location.origin);
  url.searchParams.set("word", word);
  url.searchParams.set("lang", lang);

  let response: Response;
  try {
    response = await fetch(url);
  } catch {
    throw new DefineError("Network error fetching definition.", 0);
  }

  if (response.status === 404) {
    const empty: TrimmedWordResponse = {
      word,
      edition: "en",
      entries: [],
    };
    sessionCache.set(key, empty);
    return empty;
  }

  if (response.status === 429) {
    throw new DefineError("Too many requests. Try again in a moment.", 429);
  }

  if (!response.ok) {
    throw new DefineError(
      `Definition request failed (${response.status}).`,
      response.status,
    );
  }

  const data = (await response.json()) as TrimmedWordResponse;
  sessionCache.set(key, data);
  return data;
}
