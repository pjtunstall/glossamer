import { listAccounts, signIn } from "@/lib/auth-client";

export type OAuthProviderId = "github" | "google";

export type OAuthFlags = {
  github: boolean;
  google: boolean;
};

function configuredProviders(oauth: OAuthFlags): OAuthProviderId[] {
  const providers: OAuthProviderId[] = [];
  if (oauth.github) providers.push("github");
  if (oauth.google) providers.push("google");
  return providers;
}

/**
 * Providers the user can use to mint a recent session. Prefer linked accounts
 * when both GitHub and Google are configured; fall back to every configured
 * provider if the account list is unavailable or empty.
 */
export async function resolveReauthProviders(
  oauth: OAuthFlags,
): Promise<OAuthProviderId[]> {
  const configured = configuredProviders(oauth);
  if (configured.length <= 1) return configured;

  try {
    const result = await listAccounts();
    const accounts = result.data;
    if (!Array.isArray(accounts)) return configured;
    const linked = new Set<OAuthProviderId>();
    for (const account of accounts) {
      const id = (account as { providerId?: string }).providerId;
      if (id === "github" || id === "google") linked.add(id);
    }
    const preferred = configured.filter((id) => linked.has(id));
    return preferred.length > 0 ? preferred : configured;
  } catch {
    return configured;
  }
}

/** Start the OAuth redirect. Caller should keep a busy indicator until unload. */
export async function startSocialSignIn(
  provider: OAuthProviderId,
): Promise<boolean> {
  try {
    const result = await signIn.social({ provider, callbackURL: "/" });
    return Boolean(result.data?.redirect && result.data.url && !result.error);
  } catch {
    return false;
  }
}
