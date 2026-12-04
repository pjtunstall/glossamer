/**
 * A state-changing request must name an allowed `Origin`. A missing header is
 * rejected: browsers send `Origin` on these methods, and a client that omits
 * it would otherwise depend only on the cookie's SameSite attribute.
 * The allow-list is the request URL and `BETTER_AUTH_URL` only. Forwarded
 * host headers are client-settable, so they are not trusted.
 */
export function mutationOriginAllowed(
  request: Request,
  authUrl: string | undefined = process.env.BETTER_AUTH_URL,
): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;

  let sent: string;
  try {
    sent = new URL(origin).origin;
  } catch {
    return false;
  }

  const allowed = new Set<string>();
  try {
    allowed.add(new URL(request.url).origin);
  } catch {
    // Ignore a URL the runtime could not parse.
  }
  const configured = authUrl?.trim();
  if (configured) {
    try {
      allowed.add(new URL(configured).origin);
    } catch {
      // A bad configured origin does not widen the allow-list.
    }
  }
  return allowed.has(sent);
}
