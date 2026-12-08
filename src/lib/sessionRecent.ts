import { SESSION_RECENT_AGE_SECONDS } from "@/lib/config";
import { epochMillisecondsOf, type EpochInput } from "@/lib/time";

/**
 * A session is recent while it is strictly younger than
 * `SESSION_RECENT_AGE_SECONDS`, measured from `session.createdAt`.
 * Better Auth applies the same window through `session.freshAge`.
 */
export function sessionIsRecent(
  createdAt: EpochInput,
  now = Temporal.Now.instant().epochMilliseconds,
): boolean {
  const created = epochMillisecondsOf(createdAt);
  if (Number.isNaN(created)) return false;
  return now - created < SESSION_RECENT_AGE_SECONDS * 1000;
}

/**
 * The account and this session were created together. A later sign-in has a
 * new session and an older user, so the guest-library prompt is not offered
 * again.
 */
export function isNewAccountSession(
  userCreatedAt: EpochInput | null | undefined,
  sessionCreatedAt: EpochInput | null | undefined,
  slackMs = 60_000,
): boolean {
  if (userCreatedAt == null || sessionCreatedAt == null) return false;
  const userCreated = epochMillisecondsOf(userCreatedAt);
  const sessionCreated = epochMillisecondsOf(sessionCreatedAt);
  if (Number.isNaN(userCreated) || Number.isNaN(sessionCreated)) return false;
  return Math.abs(sessionCreated - userCreated) <= slackMs;
}
