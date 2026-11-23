/** Which social providers have credentials in the environment. */
export function getConfiguredOAuthProviders(): {
  github: boolean;
  google: boolean;
} {
  return {
    github: Boolean(
      process.env.GITHUB_CLIENT_ID?.trim() &&
        process.env.GITHUB_CLIENT_SECRET?.trim(),
    ),
    google: Boolean(
      process.env.GOOGLE_CLIENT_ID?.trim() &&
        process.env.GOOGLE_CLIENT_SECRET?.trim(),
    ),
  };
}
