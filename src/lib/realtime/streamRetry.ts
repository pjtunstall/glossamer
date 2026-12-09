/**
 * A hidden tab or an offline browser should not count down a reconnect.
 * An open stream is a separate case: the caller leaves that request alone.
 */
export function streamRetryPaused(online: boolean, visible: boolean): boolean {
  return !online || !visible;
}

/** Browser snapshot for {@link streamRetryPaused}. Missing APIs count as clear. */
export function streamRetryPausedNow(): boolean {
  const online =
    typeof navigator === "undefined" || typeof navigator.onLine !== "boolean"
      ? true
      : navigator.onLine;
  const visible =
    typeof document === "undefined"
      ? true
      : document.visibilityState === "visible";
  return streamRetryPaused(online, visible);
}

/**
 * The first failed attempt in a series asks the shell to refetch the session.
 * Later failures in that series do not. An open stream starts a new series.
 */
export function sessionRefetchForStreamStatus(
  previous: string,
  next: string,
  checkedThisSeries: boolean,
): { checkedThisSeries: boolean; refetch: boolean } {
  if (next === "connected") {
    return { checkedThisSeries: false, refetch: false };
  }
  const attemptFailed =
    (next === "disconnected" || next === "error") &&
    (previous === "connecting" || previous === "connected");
  if (!attemptFailed || checkedThisSeries) {
    return { checkedThisSeries, refetch: false };
  }
  return { checkedThisSeries: true, refetch: true };
}
