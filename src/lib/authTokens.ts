type TokenFields = {
  accessToken?: string | null;
  refreshToken?: string | null;
  idToken?: string | null;
};

/** Provider tokens are not used after sign-in. Store null instead of the credential. */
export function withoutOAuthTokens<T extends TokenFields>(account: T): T {
  return {
    ...account,
    accessToken: null,
    refreshToken: null,
    idToken: null,
  };
}
