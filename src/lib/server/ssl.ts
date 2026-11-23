/**
 * Neon (and `neon env pull`) still emit `sslmode=require`. Current `pg`
 * treats that as verify-full but warns that a future major will weaken it.
 * Pin verify-full in code so pulls don't reintroduce the warning.
 */
export function withVerifyFullSsl(connectionString: string): string {
  const url = new URL(connectionString);
  const mode = url.searchParams.get("sslmode");
  if (mode === "require" || mode === "prefer" || mode === "verify-ca") {
    url.searchParams.set("sslmode", "verify-full");
  } else if (!mode) {
    url.searchParams.set("sslmode", "verify-full");
  }
  return url.toString();
}
