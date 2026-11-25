/**
 * A browser mutation whose `Origin` is some other site is rejected.
 * A missing `Origin` is allowed: non-browser clients omit it, and SameSite
 * already withholds the session cookie on a cross-site POST.
 * The allow-list is the request URL and `BETTER_AUTH_URL` only. Forwarded
 * host headers are client-settable, so they are not trusted.
 */
export function mutationOriginAllowed(
  request: Request,
  authUrl: string | undefined = process.env.BETTER_AUTH_URL,
): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;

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
