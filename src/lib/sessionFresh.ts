import { SESSION_FRESH_AGE_SECONDS } from "@/lib/config";

/**
 * Same rule as Better Auth's fresh-session check: the session is fresh while
 * it is strictly younger than `SESSION_FRESH_AGE_SECONDS`, measured from
 * `session.createdAt`.
 */
export function sessionIsFresh(
  createdAt: Date | string | number,
  now = Date.now(),
): boolean {
  const created = new Date(createdAt).getTime();
  if (Number.isNaN(created)) return false;
  return now - created < SESSION_FRESH_AGE_SECONDS * 1000;
}
