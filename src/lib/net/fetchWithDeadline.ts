/**
 * One fetch. The abort fires once when `timeoutMs` elapses.
 * A caller that wants another attempt calls this again.
 */
type DeadlineInit = RequestInit & {
  next?: { revalidate?: number | false };
};

export async function fetchWithDeadline(
  input: RequestInfo | URL,
  init: DeadlineInit | undefined,
  timeoutMs: number,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  return fetchImpl(input, { ...init, signal });
}

/** A deadline abort. A caller's own `AbortError` is not a timeout. */
export function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && error.name === "TimeoutError";
}
