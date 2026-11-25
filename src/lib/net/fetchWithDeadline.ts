/**
 * One fetch. The abort fires once when `timeoutMs` elapses.
 * The caller does not try again.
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

export function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}
