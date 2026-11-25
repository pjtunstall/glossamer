/** Production sessions must be issued for an https origin. Development may use localhost. */
export function assertProductionAuthUrl(env: {
  NODE_ENV?: string;
  BETTER_AUTH_URL?: string;
}): void {
  if (env.NODE_ENV !== "production") return;
  const url = env.BETTER_AUTH_URL?.trim() ?? "";
  if (!url.startsWith("https://")) {
    throw new Error(
      "BETTER_AUTH_URL must be an https:// origin in production.",
    );
  }
}
