import { SYNC_FETCH_TIMEOUT_MS, SYNC_RETRY_DELAY_MS } from "@/lib/config";
import { fetchWithDeadline, isTimeoutError } from "@/lib/net/fetchWithDeadline";
import { SyncAborted } from "@/lib/sync/abort";

export type TransportAction = "download" | "upload" | "import" | "clear";

/** Why one account request did not finish. */
export type TransportFailure =
  | "timeout"
  | "network"
  | "offline"
  | "rate-limit"
  | "http";

export type TransportResult =
  | { ok: true; response: Response }
  | { ok: false; failure: TransportFailure; response?: Response };

const SCREEN: Record<TransportAction, Record<TransportFailure, string>> = {
  download: {
    timeout:
      "Could not download account data because the request timed out. It will be tried again on the next sync.",
    network:
      "Could not download account data because the server could not be reached. It will be tried again on the next sync.",
    offline: "Could not download account data because this browser is offline.",
    "rate-limit":
      "Could not download account data because sync is busy. It will be tried again later.",
    http: "Could not download account data.",
  },
  upload: {
    timeout:
      "Could not upload local changes because the request timed out. They stay on this device until the next sync.",
    network:
      "Could not upload local changes because the server could not be reached. They stay on this device until the next sync.",
    offline:
      "Could not upload local changes because this browser is offline. They stay on this device until it is online.",
    "rate-limit":
      "Could not upload local changes because sync is busy. They stay on this device until a later sync.",
    http: "Could not upload local changes.",
  },
  import: {
    timeout:
      "Could not import because the request timed out. Existing passages stay.",
    network:
      "Could not import because the server could not be reached. Existing passages stay.",
    offline:
      "Could not import because this browser is offline. Existing passages stay.",
    "rate-limit":
      "Could not import because the server is busy. Try again in a moment. Existing passages stay.",
    http: "Could not import that file into your account.",
  },
  clear: {
    timeout:
      "Could not clear account data because the request timed out. Nothing was removed.",
    network:
      "Could not clear account data because the server could not be reached. Nothing was removed.",
    offline:
      "Could not clear account data because this browser is offline. Nothing was removed.",
    "rate-limit":
      "Could not clear account data because the server is busy. Try again in a moment. Nothing was removed.",
    http: "Could not clear account data on the server.",
  },
};

const ACTION_NAME: Record<TransportAction, string> = {
  download: "Account download",
  upload: "Account upload",
  import: "Account import",
  clear: "Account-data deletion",
};

export function transportMessage(
  action: TransportAction,
  failure: TransportFailure,
): string {
  return SCREEN[action][failure];
}

export type FetchTransportOptions = {
  action: TransportAction;
  /** Background sync may repeat one timeout or network failure. */
  retry?: boolean;
  stillCurrent?: () => boolean;
  online?: () => boolean;
  sleep?: (ms: number) => Promise<void>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  log?: (message: string) => void;
};

function defaultOnline(): boolean {
  return typeof navigator === "undefined" || navigator.onLine;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function consoleMessage(
  action: TransportAction,
  failure: TransportFailure,
  options: { willRetry?: boolean; retried?: boolean; status?: number },
): string {
  const name = ACTION_NAME[action];
  if (failure === "timeout" && options.willRetry) {
    return `${name} timed out. Trying once more in a few seconds.`;
  }
  if (failure === "network" && options.willRetry) {
    return `${name} could not reach the server. Trying once more in a few seconds.`;
  }
  if (failure === "timeout") {
    return options.retried
      ? `${name} timed out again. Waiting for the next sync.`
      : `${name} timed out. It was not tried again.`;
  }
  if (failure === "network") {
    return options.retried
      ? `${name} could not reach the server again. Waiting for the next sync.`
      : `${name} could not reach the server. It was not tried again.`;
  }
  if (failure === "offline") {
    return `The browser is offline, so ${name.toLowerCase()} was not tried again.`;
  }
  if (failure === "rate-limit") {
    return `${name} was refused because the server is busy. It was not tried again.`;
  }
  const status = options.status ? ` (HTTP ${options.status})` : "";
  return `${name} failed${status}. It was not tried again.`;
}

export function logTransportFailure(
  action: TransportAction,
  failure: TransportFailure,
  options: {
    willRetry?: boolean;
    retried?: boolean;
    status?: number;
    log?: (message: string) => void;
  } = {},
): void {
  const log = options.log ?? ((message: string) => console.warn(message));
  log(consoleMessage(action, failure, options));
}

type Attempt =
  | { kind: "response"; response: Response }
  | {
      kind: "failure";
      failure: TransportFailure;
      response?: Response;
      retryable: boolean;
    };

/**
 * One account fetch. A background caller may repeat a timeout or a network
 * failure once, after a short pause, and only while the browser is online.
 * HTTP 429, other HTTP failures, import, deletion, and sign-out do not.
 */
export async function fetchSyncTransport(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  options: FetchTransportOptions,
): Promise<TransportResult> {
  const online = options.online ?? defaultOnline;
  const stillCurrent = options.stillCurrent;

  async function once(): Promise<Attempt> {
    if (stillCurrent && !stillCurrent()) throw new SyncAborted();
    try {
      const response = await fetchWithDeadline(
        input,
        init,
        options.timeoutMs ?? SYNC_FETCH_TIMEOUT_MS,
        options.fetchImpl ?? fetch,
      );
      if (response.ok) return { kind: "response", response };
      const failure: TransportFailure =
        response.status === 429 ? "rate-limit" : "http";
      return { kind: "failure", failure, response, retryable: false };
    } catch (error) {
      if (error instanceof SyncAborted) throw error;
      if (isTimeoutError(error)) {
        return { kind: "failure", failure: "timeout", retryable: true };
      }
      if (error instanceof Error && error.name === "AbortError") {
        if (stillCurrent && !stillCurrent()) throw new SyncAborted();
        return { kind: "failure", failure: "network", retryable: false };
      }
      if (!online()) {
        return { kind: "failure", failure: "offline", retryable: false };
      }
      return { kind: "failure", failure: "network", retryable: true };
    }
  }

  const first = await once();
  if (first.kind === "response") return { ok: true, response: first.response };

  const wantsRetry = options.retry === true && first.retryable;
  if (wantsRetry && !online()) {
    const log = options.log ?? ((message: string) => console.warn(message));
    log(
      `The browser is offline, so ${ACTION_NAME[options.action].toLowerCase()} will wait for the next sync.`,
    );
    return { ok: false, failure: first.failure };
  }
  if (!wantsRetry) {
    logTransportFailure(options.action, first.failure, {
      ...options,
      status: first.response?.status,
    });
    return {
      ok: false,
      failure: first.failure,
      ...(first.response ? { response: first.response } : {}),
    };
  }

  logTransportFailure(options.action, first.failure, {
    ...options,
    willRetry: true,
  });
  await (options.sleep ?? defaultSleep)(SYNC_RETRY_DELAY_MS);
  if (stillCurrent && !stillCurrent()) throw new SyncAborted();
  if (!online()) {
    const log = options.log ?? ((message: string) => console.warn(message));
    log(
      `The browser is offline, so ${ACTION_NAME[options.action].toLowerCase()} will wait for the next sync.`,
    );
    return { ok: false, failure: first.failure };
  }

  const second = await once();
  if (second.kind === "response") return { ok: true, response: second.response };
  logTransportFailure(options.action, second.failure, {
    ...options,
    retried: true,
    status: second.response?.status,
  });
  return {
    ok: false,
    failure: second.failure,
    ...(second.response ? { response: second.response } : {}),
  };
}
