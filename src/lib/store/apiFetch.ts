import { API_FETCH_TIMEOUT_MS, API_RETRY_DELAY_MS } from "@/lib/config";
import type { LimitCode } from "@/lib/limitMessages";
import { fetchWithDeadline, isTimeoutError } from "@/lib/net/fetchWithDeadline";
import { jitteredDelay } from "@/lib/net/jitter";
import type { StoreError, StoreErrorCode, StoreResult, TextItem } from "./types";

const KNOWN_LIMIT_CODES = new Set<string>([
  "text_too_long",
  "texts_quota",
  "lookups_cap",
  "contexts_cap",
  "invalid_id",
  "invalid_text",
  "invalid_lookup",
  "invalid_context",
  "db_constraint",
]);

function isLimitCode(value: unknown): value is LimitCode {
  return typeof value === "string" && KNOWN_LIMIT_CODES.has(value);
}

export type ApiFetchOptions = {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
  /** Default true. Set false for non-retriable operations like account import/wipe. */
  retry?: boolean;
  timeoutMs?: number;
  retryDelayMs?: number;
  /** Rolls the retry wait. Tests pass a fixed value. Production uses Math.random. */
  random?: () => number;
  fetchImpl?: typeof fetch;
  isOnline?: () => boolean;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
};

function defaultIsOnline(): boolean {
  if (typeof navigator === "undefined" || typeof navigator.onLine !== "boolean") {
    return true;
  }
  return navigator.onLine;
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted || ms <= 0) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function offlineError(): StoreError {
  return {
    code: "offline",
    message: "You appear to be offline. Reconnect and try again.",
  };
}

function textFromPayload(
  payload: Record<string, unknown> | null,
): TextItem | undefined {
  const text = payload?.text;
  if (!text || typeof text !== "object" || Array.isArray(text)) return undefined;
  const row = text as Partial<TextItem>;
  if (
    typeof row.id !== "string" ||
    typeof row.title !== "string" ||
    typeof row.language !== "string" ||
    typeof row.languageLabel !== "string" ||
    typeof row.content !== "string" ||
    typeof row.created_at !== "number" ||
    typeof row.updated_at !== "number"
  ) {
    return undefined;
  }
  return {
    id: row.id,
    title: row.title,
    language: row.language,
    languageLabel: row.languageLabel,
    content: row.content,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function errorFromStatus(
  status: number,
  payload: Record<string, unknown> | null,
): StoreError {
  const serverMessage =
    payload && typeof payload.error === "string" && payload.error.trim()
      ? payload.error.trim()
      : null;
  const serverCode = payload?.code;

  if (status === 401) {
    return {
      code: "unauthorized",
      message: serverMessage ?? "Your session expired. Sign in again to continue.",
    };
  }
  if (status === 403) {
    return {
      code: "forbidden",
      message: serverMessage ?? "That action was refused.",
    };
  }
  if (status === 404) {
    return {
      code: "not_found",
      message: serverMessage ?? "Not found.",
    };
  }
  if (status === 409) {
    return {
      code: "conflict",
      message: serverMessage ?? "This passage was changed on another device.",
      text: textFromPayload(payload),
    };
  }
  if (status === 429) {
    return {
      code: "rate_limited",
      message: serverMessage ?? "Too many requests. Try again in a moment.",
    };
  }
  if (status >= 500) {
    return {
      code: "server",
      message:
        serverMessage ?? "Could not reach the server. Please try again.",
    };
  }

  const code: StoreErrorCode = isLimitCode(serverCode)
    ? serverCode
    : "db_constraint";
  return {
    code,
    message: serverMessage ?? "That change could not be saved.",
  };
}

function errorFromThrown(error: unknown): StoreError {
  if (isTimeoutError(error)) {
    return {
      code: "network",
      message: "The request timed out. Please try again.",
    };
  }
  return {
    code: "network",
    message: "Could not reach the server. Check your connection and try again.",
  };
}

function isCallerAbort(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  return (
    error instanceof Error &&
    error.name === "AbortError" &&
    !isTimeoutError(error)
  );
}

/**
 * Perform a JSON API request with a single automatic retry after a short
 * wait on transient failures (network error, timeout, or 5xx) while online.
 * The wait is shortened at random so tabs that fail together do not retry
 * together. Skips retry on 4xx/429, when offline, or when aborted by the caller.
 */
export async function apiFetchJson<T>(
  url: string,
  options: ApiFetchOptions = {},
): Promise<StoreResult<T>> {
  const {
    method = "GET",
    body,
    signal,
    retry = true,
    timeoutMs = API_FETCH_TIMEOUT_MS,
    retryDelayMs = API_RETRY_DELAY_MS,
    random = Math.random,
    fetchImpl = fetch,
    isOnline = defaultIsOnline,
    sleep = defaultSleep,
  } = options;

  if (!isOnline()) {
    return { ok: false, error: offlineError() };
  }

  const init: RequestInit = {
    method,
    credentials: "same-origin",
    ...(signal ? { signal } : {}),
    ...(body !== undefined
      ? {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {}),
  };

  async function attempt(): Promise<{
    result: StoreResult<T>;
    transient: boolean;
  }> {
    try {
      const response = await fetchWithDeadline(url, init, timeoutMs, fetchImpl);
      let payload: unknown = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }

      if (response.ok) {
        return {
          result: { ok: true, value: payload as T },
          transient: false,
        };
      }

      const obj =
        payload && typeof payload === "object" && !Array.isArray(payload)
          ? (payload as Record<string, unknown>)
          : null;
      return {
        result: { ok: false, error: errorFromStatus(response.status, obj) },
        transient: response.status >= 500 && response.status <= 599,
      };
    } catch (error) {
      if (isCallerAbort(error, signal)) {
        return {
          result: {
            ok: false,
            error: { code: "network", message: "Request cancelled." },
          },
          transient: false,
        };
      }
      return {
        result: { ok: false, error: errorFromThrown(error) },
        transient: true,
      };
    }
  }

  const first = await attempt();
  if (first.result.ok || !first.transient || !retry || signal?.aborted) {
    return first.result;
  }

  if (!isOnline()) {
    return { ok: false, error: offlineError() };
  }

  await sleep(jitteredDelay(retryDelayMs, random), signal);

  if (signal?.aborted) {
    return first.result;
  }
  if (!isOnline()) {
    return { ok: false, error: offlineError() };
  }

  const second = await attempt();
  return second.result;
}
